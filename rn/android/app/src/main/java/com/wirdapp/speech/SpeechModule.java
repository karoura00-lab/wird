package com.wirdapp.speech;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import java.util.ArrayList;

/**
 * A thin wrapper over Android's own SpeechRecognizer. The recognised text is
 * compared with the ayah on the JS side; this module only listens and reports.
 */
public class SpeechModule extends ReactContextBaseJavaModule implements RecognitionListener {
  private final ReactApplicationContext ctx;
  private SpeechRecognizer recognizer;

  public SpeechModule(ReactApplicationContext context) {
    super(context);
    this.ctx = context;
  }

  @Override
  public String getName() {
    return "WirdSpeech";
  }

  // NativeEventEmitter requires these two on the native module.
  @ReactMethod public void addListener(String eventName) { }
  @ReactMethod public void removeListeners(int count) { }

  private void emit(String event, WritableMap payload) {
    if (!ctx.hasActiveReactInstance()) return;
    ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit(event, payload);
  }

  private void emitSimple(String event, String key, String value) {
    WritableMap m = Arguments.createMap();
    m.putString(key, value == null ? "" : value);
    emit(event, m);
  }

  @ReactMethod
  public void isAvailable(Promise promise) {
    boolean ok = SpeechRecognizer.isRecognitionAvailable(ctx);
    promise.resolve(ok);
  }

  @ReactMethod
  public void start(final String lang, final Promise promise) {
    if (!SpeechRecognizer.isRecognitionAvailable(ctx)) {
      promise.reject("unavailable", "no recogniser");
      return;
    }
    ctx.runOnUiQueueThread(new Runnable() {
      @Override public void run() {
        try {
          if (recognizer == null) {
            recognizer = SpeechRecognizer.createSpeechRecognizer(ctx);
            recognizer.setRecognitionListener(SpeechModule.this);
          }
          Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
          intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
          intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang == null ? "ar-SA" : lang);
          intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang == null ? "ar-SA" : lang);
          intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
          intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
          intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.getPackageName());
          recognizer.startListening(intent);
          promise.resolve(true);
        } catch (Exception e) {
          promise.reject("start_failed", e.getMessage() == null ? "start failed" : e.getMessage());
        }
      }
    });
  }

  @ReactMethod
  public void stop() {
    ctx.runOnUiQueueThread(new Runnable() {
      @Override public void run() {
        try { if (recognizer != null) recognizer.stopListening(); } catch (Exception ignored) { }
      }
    });
  }

  @ReactMethod
  public void destroy() {
    ctx.runOnUiQueueThread(new Runnable() {
      @Override public void run() {
        try {
          if (recognizer != null) { recognizer.destroy(); recognizer = null; }
        } catch (Exception ignored) { }
      }
    });
  }

  // ------------------------------------------------------------ listener
  @Override public void onReadyForSpeech(Bundle params) { emitSimple("wirdSpeech", "type", "ready"); }
  @Override public void onBeginningOfSpeech() { emitSimple("wirdSpeech", "type", "speech"); }
  @Override public void onRmsChanged(float rmsdB) { }
  @Override public void onBufferReceived(byte[] buffer) { }
  @Override public void onEndOfSpeech() { emitSimple("wirdSpeech", "type", "end"); }

  @Override
  public void onError(int error) {
    WritableMap m = Arguments.createMap();
    m.putString("type", "error");
    m.putInt("code", error);
    emit("wirdSpeech", m);
  }

  private void sendResults(Bundle results, String type) {
    ArrayList<String> list = results == null
      ? null : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
    String text = (list != null && !list.isEmpty()) ? list.get(0) : "";
    WritableMap m = Arguments.createMap();
    m.putString("type", type);
    m.putString("text", text == null ? "" : text);
    emit("wirdSpeech", m);
  }

  @Override public void onPartialResults(Bundle partialResults) { sendResults(partialResults, "partial"); }
  @Override public void onResults(Bundle results) { sendResults(results, "result"); }
  @Override public void onEvent(int eventType, Bundle params) { }
}
