package com.wirdapp.reminder;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

import java.util.Calendar;

/**
 * A local daily reminder. The app only uses it when the account has no active
 * browser push subscription — otherwise the learner would be reminded twice,
 * which is exactly what must not happen.
 */
public class ReminderModule extends ReactContextBaseJavaModule {
  private static final int REQUEST_CODE = 7001;
  private static final String PREFS = "wird_reminder";
  private final ReactApplicationContext ctx;

  public ReminderModule(ReactApplicationContext context) {
    super(context);
    this.ctx = context;
  }

  @Override
  public String getName() {
    return "WirdReminder";
  }

  private SharedPreferences prefs() {
    return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
  }

  private PendingIntent intent() {
    Intent i = new Intent(ctx, ReminderReceiver.class);
    int flags = PendingIntent.FLAG_UPDATE_CURRENT;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
    return PendingIntent.getBroadcast(ctx, REQUEST_CODE, i, flags);
  }

  @ReactMethod
  public void setDaily(int hour, int minute, Promise promise) {
    try {
      AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
      if (am == null) { promise.reject("no_alarm", "no alarm service"); return; }

      Calendar next = Calendar.getInstance();
      next.set(Calendar.HOUR_OF_DAY, hour);
      next.set(Calendar.MINUTE, minute);
      next.set(Calendar.SECOND, 0);
      next.set(Calendar.MILLISECOND, 0);
      if (next.getTimeInMillis() <= System.currentTimeMillis()) {
        next.add(Calendar.DAY_OF_YEAR, 1);
      }

      // Inexact repeating: Android batches it, which needs no special permission
      // and is fine for a reminder.
      am.setInexactRepeating(AlarmManager.RTC_WAKEUP, next.getTimeInMillis(),
        AlarmManager.INTERVAL_DAY, intent());

      prefs().edit().putBoolean("enabled", true).putInt("hour", hour).putInt("minute", minute).apply();
      promise.resolve(true);
    } catch (Exception e) {
      promise.reject("set_failed", e.getMessage());
    }
  }

  @ReactMethod
  public void cancel(Promise promise) {
    try {
      AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
      if (am != null) am.cancel(intent());
      prefs().edit().remove("enabled").remove("hour").remove("minute").apply();
      promise.resolve(true);
    } catch (Exception e) {
      promise.reject("cancel_failed", e.getMessage());
    }
  }

  @ReactMethod
  public void getState(Promise promise) {
    SharedPreferences p = prefs();
    com.facebook.react.bridge.WritableMap m = com.facebook.react.bridge.Arguments.createMap();
    m.putBoolean("enabled", p.getBoolean("enabled", false));
    m.putInt("hour", p.getInt("hour", 20));
    m.putInt("minute", p.getInt("minute", 0));
    promise.resolve(m);
  }
}
