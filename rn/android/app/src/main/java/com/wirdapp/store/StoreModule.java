package com.wirdapp.store;

import android.content.Context;
import android.content.SharedPreferences;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

/**
 * Private key/value storage for this app only (SharedPreferences, MODE_PRIVATE).
 * Used to keep the session token and the last known state across restarts.
 */
public class StoreModule extends ReactContextBaseJavaModule {
  private static final String PREFS = "wird_store";
  private final ReactApplicationContext ctx;

  public StoreModule(ReactApplicationContext context) {
    super(context);
    this.ctx = context;
  }

  @Override
  public String getName() {
    return "WirdStore";
  }

  private SharedPreferences prefs() {
    return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
  }

  @ReactMethod
  public void get(String key, Promise promise) {
    try {
      promise.resolve(prefs().getString(key, null));
    } catch (Exception e) {
      promise.reject("read_failed", e.getMessage());
    }
  }

  @ReactMethod
  public void set(String key, String value, Promise promise) {
    try {
      prefs().edit().putString(key, value).apply();
      promise.resolve(true);
    } catch (Exception e) {
      promise.reject("write_failed", e.getMessage());
    }
  }

  @ReactMethod
  public void remove(String key, Promise promise) {
    try {
      prefs().edit().remove(key).apply();
      promise.resolve(true);
    } catch (Exception e) {
      promise.reject("remove_failed", e.getMessage());
    }
  }
}
