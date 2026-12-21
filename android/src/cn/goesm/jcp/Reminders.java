package cn.goesm.jcp;

import android.app.*;
import android.content.*;
import java.time.*;
import org.json.*;

// A single alarm survives application exit. Recompute by local date after each
// delivery, reboot, app upgrade, time change or time-zone change.
public final class Reminders extends BroadcastReceiver {
    private static final String CHANNEL = "couple-days";
    private static final int ID = 521;
    private static final int FLAGS = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;

    static boolean enabled(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return manager.areNotificationsEnabled() &&
            (channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE);
    }

    private static void deliver(Context context, String title, String text) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "每日提醒", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(context, ID, new Intent(context, CoupleActivity.class), FLAGS);
        Notification notification = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.reminder)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text))
            .setVisibility(Notification.VISIBILITY_SECRET)
            .setContentIntent(open)
            .setAutoCancel(true)
            .build();
        manager.notify(ID, notification);
    }

    static synchronized boolean refresh(Context context, JSONObject schedule) throws JSONException {
        SharedPreferences prefs = context.getSharedPreferences("reminders", Context.MODE_PRIVATE);
        if (schedule != null) {
            if (schedule.getBoolean("enabled")) {
                prefs.edit().putString("schedule", schedule.toString()).apply();
            } else {
                prefs.edit().remove("schedule").apply();
                context.getSystemService(NotificationManager.class).cancel(ID);
            }
        } else {
            schedule = new JSONObject(prefs.getString("schedule", "{}"));
        }
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent alarm = PendingIntent.getBroadcast(context, ID, new Intent(context, Reminders.class), FLAGS);
        alarms.cancel(alarm);
        if (!schedule.optBoolean("enabled")) return true;

        LocalTime time = LocalTime.parse(schedule.getString("time"));
        JSONArray days = schedule.getJSONArray("days");
        ZoneId zone = ZoneId.systemDefault();
        long now = System.currentTimeMillis();
        LocalDate today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate();
        String previous = prefs.getString("lastDay", "");
        long next = Long.MAX_VALUE;
        String title = null;
        StringBuilder body = new StringBuilder();
        for (int i = 0; i < days.length(); i++) {
            JSONObject day = days.getJSONObject(i);
            String date = day.getString("date");
            LocalDate local = LocalDate.parse(date);
            if (local.isBefore(today) || date.equals(previous)) continue;
            long when = local.atTime(time).atZone(zone).toInstant().toEpochMilli();
            if (when > now) {
                next = Math.min(next, when);
            } else if (local.equals(today)) {
                if (title == null) title = day.getString("title");
                if (body.length() != 0) body.append('\n');
                body.append(day.getString("body"));
            }
        }
        if (next < Long.MAX_VALUE) {
            // Inexact alarms do not require special exact-alarm access.
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm);
        }
        if (!enabled(context)) return false;
        if (title != null) {
            deliver(context, title, body.toString());
            prefs.edit().putString("lastDay", today.toString()).apply();
        }
        return true;
    }

    @Override public void onReceive(Context context, Intent intent) {
        try {
            refresh(context, null);
        } catch (JSONException | DateTimeException | SecurityException ignored) {
            // The next foreground save rebuilds the schedule from the diary.
        }
    }
}
