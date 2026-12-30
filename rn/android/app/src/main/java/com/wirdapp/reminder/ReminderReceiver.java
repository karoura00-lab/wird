package com.wirdapp.reminder;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;

import com.wirdapp.MainActivity;

/**
 * Fires the daily reminder. One fixed notification id, so a reminder can never
 * stack up twice on the same device.
 */
public class ReminderReceiver extends BroadcastReceiver {
  static final String CHANNEL = "wird_reminder";
  static final int NOTIFICATION_ID = 7001;

  @Override
  public void onReceive(Context context, Intent intent) {
    try {
      NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm == null) return;

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        NotificationChannel ch = new NotificationChannel(CHANNEL, "تذكير وِرد", NotificationManager.IMPORTANCE_DEFAULT);
        ch.setDescription("تذكير يومي بوردك");
        nm.createNotificationChannel(ch);
      }

      Intent open = new Intent(context, MainActivity.class);
      open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
      int flags = PendingIntent.FLAG_UPDATE_CURRENT;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
      PendingIntent pi = PendingIntent.getActivity(context, NOTIFICATION_ID, open, flags);

      NotificationCompat.Builder b = new NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
        .setContentTitle("وِرد")
        .setContentText("ورد النهاردة مستنيك.")
        .setAutoCancel(true)
        .setContentIntent(pi);
      nm.notify(NOTIFICATION_ID, b.build());
    } catch (Exception ignored) {
      // A missed reminder must never crash the app.
    }
  }
}
