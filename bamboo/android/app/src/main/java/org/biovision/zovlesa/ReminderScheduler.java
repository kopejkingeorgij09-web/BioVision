package org.biovision.zovlesa;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.DateTimeException;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import java.util.regex.Pattern;

/** The next alarm belongs to Android. The WebView only supplies the saved schedule. */
final class ReminderScheduler {
    static final String FIRE = "org.biovision.zovlesa.REMIND";
    static final String TEST_FIRE = "org.biovision.zovlesa.TEST_REMINDER";
    static final String OPEN = "org.biovision.zovlesa.OPEN_REMINDER";
    private static final String CHANNEL = "reminders";
    private static final long DAY = 24 * 60 * 60_000L;
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{1,100}");
    private static final Pattern DATE = Pattern.compile("\\d{4}-\\d{2}-\\d{2}");
    private static final Pattern MINUTE = Pattern.compile("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}");

    private static final Pattern RETIRED_IMPORT = Pattern.compile("^mirea(?:[-_:]|$)", Pattern.CASE_INSENSITIVE);

    private ReminderScheduler() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("reminders", Context.MODE_PRIVATE);
    }

    private static JSONArray entries(Context c) {
        try { return new JSONArray(prefs(c).getString("schedule", "[]")); }
        catch (JSONException e) { return new JSONArray(); }
    }

    private static JSONObject delivered(Context c) {
        try { return new JSONObject(prefs(c).getString("delivered", "{}")); }
        catch (JSONException e) { return new JSONObject(); }
    }

    static Set<String> retiredTargets(Context c) {
        Set<String> targets = new HashSet<>();
        try {
            JSONArray saved = new JSONArray(prefs(c).getString("retiredTargets", "[]"));
            for (int i = 0; i < saved.length(); i++) targets.add(saved.getString(i));
        } catch (JSONException ignored) { }
        return targets;
    }

    static boolean retiredTarget(String kind, String id, Set<String> retired) {
        return id != null && (retired.contains(kind+"/"+id)
                || ("event".equals(kind) && RETIRED_IMPORT.matcher(id).find()));
    }

    private static boolean retiredTag(String tag, Set<String> retired) {
        if (tag == null || (!tag.startsWith("event/") && !tag.startsWith("task/"))) return false;
        int first = tag.indexOf('/'), last = tag.lastIndexOf('/');
        int separator = tag.lastIndexOf('/',last - 1);
        return separator > first + 1
                && retiredTarget(tag.substring(0,first),tag.substring(first+1,separator),retired);
    }

    private static boolean addRetiredTargets(Set<String> retired, String kind, JSONArray input) {
        boolean changed = false;
        for (int i = 0; input != null && i < input.length(); i++) {
            if (input.opt(i) instanceof String id && !id.isEmpty() && id.length() <= 256)
                changed |= retired.add(kind+"/"+id);
        }
        return changed;
    }

    static synchronized boolean retireTargets(Context c, JSONArray eventIds, JSONArray taskIds) {
        if ((eventIds == null || eventIds.length() == 0) && (taskIds == null || taskIds.length() == 0)) return false;
        Set<String> retired = retiredTargets(c);
        boolean eventsChanged = addRetiredTargets(retired,"event",eventIds);
        boolean tasksChanged = addRetiredTargets(retired,"task",taskIds);
        if (!eventsChanged && !tasksChanged) return false;
        prefs(c).edit().putString("retiredTargets",new JSONArray(retired).toString()).commit();
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        for (var notification : manager.getActiveNotifications()) {
            if (retiredTag(notification.getTag(),retired))
                manager.cancel(notification.getTag(),notification.getId());
        }
        return true;
    }

    static void createChannel(Context c) {
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Напоминания", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription(c.getString(R.string.reminder_channel_description));
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(channel);
        Set<String> retired = retiredTargets(c);
        for (var notification : manager.getActiveNotifications()) {
            String tag = notification.getTag();
            if (tag != null && (tag.startsWith("page/board/focus/") || tag.startsWith("shad/")
                    || tag.startsWith("page/study/shad/") || tag.startsWith("page/tasks/shad/") || retiredTag(tag,retired)))
                manager.cancel(tag, notification.getId());
        }
    }

    static boolean enabled(Context c) {
        if (Build.VERSION.SDK_INT >= 33 &&
                c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false;
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return manager.areNotificationsEnabled() && (channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE);
    }

    static boolean exact(Context c) {
        return Build.VERSION.SDK_INT < 31 || c.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    private static long due(JSONObject item) {
        String start = item.optString("start");
        if (!MINUTE.matcher(start).matches()) return -1;
        int minutesBefore = item.optInt("before", 0);
        if (minutesBefore < 0 || minutesBefore > 525600) return -1;
        try {
            return LocalDateTime.parse(start).atZone(ZoneId.systemDefault()).toInstant()
                    .minusSeconds(minutesBefore * 60L).toEpochMilli();
        } catch (DateTimeException e) { return -1; }
    }

    static boolean validTarget(String kind, String id, String date) {
        // The calendar projects advanced planner records as events addressed by their original task ID.
        if ("event".equals(kind) && id != null && id.startsWith("planner/")) id = id.substring("planner/".length());
        return id != null && (("page".equals(kind) && java.util.Arrays.asList("today", "calendar", "study/alberts", "habits", "read",
                "tasks/week", "tasks/calendar", "tasks/alberts").contains(id))
                || ("albertsLog".equals(kind) && "book".equals(id))
                || (("habit".equals(kind) || "task".equals(kind) || "event".equals(kind)) && ID.matcher(id).matches()))
                && (date == null || date.isEmpty() || DATE.matcher(date).matches());
    }

    private static String key(JSONObject item) {
        return item.optString("kind") + "/" + item.optString("id") + "/" + item.optString("start")
                + "/" + item.optInt("before", 0);
    }

    static synchronized void replace(Context c, JSONArray input) {
        JSONArray previous = entries(c), next = new JSONArray();
        HashSet<String> existing = new HashSet<>(), included = new HashSet<>();
        for (int i = 0; i < previous.length(); i++) {
            JSONObject item = previous.optJSONObject(i);
            if (item != null) existing.add(key(item));
        }
        long now = System.currentTimeMillis();
        Set<String> retired = retiredTargets(c);
        for (int i = 0; i < Math.min(input.length(), 1800); i++) {
            JSONObject item = input.optJSONObject(i);
            if (item == null || !validTarget(item.optString("kind"), item.optString("id"), item.optString("date"))
                    || retiredTarget(item.optString("kind"),item.optString("id"),retired)) continue;
            long at = due(item);
            String key = key(item);
            if (at < now - (existing.contains(key) ? DAY : 10 * 60_000L) || !included.add(key)) continue;
            next.put(item);
        }
        String json = next.toString();
        if (!json.equals(previous.toString())) prefs(c).edit().putString("schedule", json).commit();
        refresh(c);
    }

    static synchronized void refresh(Context c) {
        AlarmManager alarm = c.getSystemService(AlarmManager.class);
        PendingIntent signal = PendingIntent.getBroadcast(c, 0,
                new Intent(c, ReminderReceiver.class).setAction(FIRE), PendingIntent.FLAG_IMMUTABLE);
        Set<String> retired = retiredTargets(c);
        JSONArray previous = entries(c), reminders = new JSONArray();
        for (int i = 0; i < previous.length(); i++) {
            JSONObject item = previous.optJSONObject(i);
            if (item != null && !retiredTarget(item.optString("kind"),item.optString("id"),retired)) reminders.put(item);
        }
        if (reminders.length() != previous.length())
            prefs(c).edit().putString("schedule",reminders.toString()).commit();
        if (!enabled(c)) { alarm.cancel(signal); return; }
        long now = System.currentTimeMillis(), next = Long.MAX_VALUE;
        JSONObject seen = delivered(c);
        boolean changed = false;
        Iterator<String> keys = seen.keys();
        while (keys.hasNext()) {
            String tag = keys.next();
            if (seen.optLong(tag) < now - 2 * DAY || retiredTag(tag,retired)) { keys.remove(); changed = true; }
        }
        for (int i = 0; i < reminders.length(); i++) {
            JSONObject item = reminders.optJSONObject(i);
            if (item == null || !validTarget(item.optString("kind"), item.optString("id"), item.optString("date"))) continue;
            long at = due(item);
            String key = key(item);
            if (at < now - DAY) continue;
            if (seen.has(key)) continue;
            if (at > now) {
                next = Math.min(next, at);
            } else if (post(c, item, key)) {
                try { seen.put(key, now); changed = true; }
                catch (JSONException ignored) { }
            }
        }
        if (changed) prefs(c).edit().putString("delivered", seen.toString()).commit();
        if (next == Long.MAX_VALUE) { alarm.cancel(signal); return; }
        if (exact(c)) {
            try { alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, signal); return; }
            catch (SecurityException ignored) { }
        }
        alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, signal);
    }

    private static boolean post(Context c, JSONObject item, String key) {
        String kind = item.optString("kind"), title = item.optString("title").trim();
        if (title.isEmpty()) title = "event".equals(kind) ? "Событие" : "Задача";
        if (title.length() > 160) title = title.substring(0, 160);
        Intent open = new Intent(c, MainActivity.class)
                .setAction(OPEN).setData(Uri.parse("zov-lesa://reminder/" + Uri.encode(key)))
                .putExtra("kind", kind).putExtra("id", item.optString("id")).putExtra("date", item.optString("date"))
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String label = "event".equals(kind) ? "Событие календаря" : "Напоминание о задаче";
        if ("test".equals(kind)) label = "Уведомления включены";
        Notification notification = new Notification.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.zov_notification).setContentTitle(title).setContentText(label)
                .setCategory(Notification.CATEGORY_REMINDER).setVisibility(Notification.VISIBILITY_PRIVATE)
                .setAutoCancel(true).setContentIntent(tap).build();
        try { c.getSystemService(NotificationManager.class).notify(key, 0, notification); return true; }
        catch (SecurityException e) { return false; }
    }

    static void test(Context c) {
        if (!enabled(c)) return;
        PendingIntent signal = PendingIntent.getBroadcast(c, 1, new Intent(c, ReminderReceiver.class).setAction(TEST_FIRE), PendingIntent.FLAG_IMMUTABLE);
        AlarmManager alarm = c.getSystemService(AlarmManager.class);
        long at = System.currentTimeMillis() + 15000;
        if (exact(c)) {try {alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, signal); return;} catch (SecurityException ignored) {}}
        alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, signal);
    }

    static void showTest(Context c) {
        if (!enabled(c)) return;
        JSONObject item = new JSONObject();
        try { item.put("kind", "test").put("title", c.getString(R.string.app_name)); }
        catch (JSONException ignored) { }
        post(c, item, "test");
    }
}
