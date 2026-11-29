package org.biovision.zovlesa;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.UnderlineSpan;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class MonthWidget extends AppWidgetProvider {
    private static final int[] CELLS = {R.id.month_day_0, R.id.month_day_1, R.id.month_day_2,
        R.id.month_day_3, R.id.month_day_4, R.id.month_day_5, R.id.month_day_6};
    private static final Locale RU = new Locale("ru");
    private static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("LLLL yyyy", RU);
    private static final DateTimeFormatter SHORT_DAY = DateTimeFormatter.ofPattern("d MMM", RU);

    static void refresh(Context c) {
        AppWidgetManager manager = AppWidgetManager.getInstance(c);
        new MonthWidget().onUpdate(c, manager, manager.getAppWidgetIds(new ComponentName(c, MonthWidget.class)));
    }

    @Override public void onUpdate(Context c, AppWidgetManager manager, int[] ids) {
        JSONObject snapshot;
        try { snapshot = new JSONObject(c.getSharedPreferences("widgets",0).getString("month","{}")); }
        catch (JSONException ignored) { snapshot = new JSONObject(); }
        final JSONObject data = snapshot;
        LocalDate today = LocalDate.now();
        for (int id : ids) WidgetLayout.update(c, manager, id, (w,h) -> build(c,today,data,w,h));
    }

    @Override public void onAppWidgetOptionsChanged(Context c, AppWidgetManager manager, int id, Bundle options) {
        onUpdate(c,manager,new int[]{id});
    }

    static RemoteViews build(Context c, LocalDate today, JSONObject data, int width, int height) {
        float scale = Math.max(1f,c.getResources().getConfiguration().fontScale);
        boolean wide = width >= 330 * scale;
        int extra = wide ? height - 72 : height - Math.round(212 * scale);
        int limit = Math.min(8,(int)(extra / (46 * scale)));
        RemoteViews widget = new RemoteViews(c.getPackageName(),wide ? R.layout.month_wide : R.layout.month_widget);
        String month = today.format(MONTH);
        widget.setTextViewText(R.id.month_title,month.substring(0,1).toUpperCase(RU)+month.substring(1));
        widget.setOnClickPendingIntent(R.id.month_title,ZovWidget.open(c,"page","calendar",""));
        JSONObject days = data.optJSONObject("days");
        if (days == null) days = new JSONObject();
        LocalDate first = today.withDayOfMonth(1);
        LocalDate cursor = first.minusDays(first.getDayOfWeek().getValue()-1);
        LocalDate end = YearMonth.from(today).atEndOfMonth();
        widget.removeAllViews(R.id.month_weeks);
        while (!cursor.isAfter(end)) {
            RemoteViews week = new RemoteViews(c.getPackageName(),R.layout.month_week);
            for (int cell : CELLS) {
                LocalDate day = cursor;
                cursor = cursor.plusDays(1);
                if (day.isBefore(first) || day.isAfter(end)) {
                    week.setViewVisibility(cell,View.INVISIBLE);
                    continue;
                }
                JSONObject info = days.optJSONObject(day.toString());
                int count = info == null ? 0 : info.optInt("count");
                SpannableString number = new SpannableString(String.valueOf(day.getDayOfMonth()));
                if (count > 0) number.setSpan(new UnderlineSpan(),0,number.length(),Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                week.setTextViewText(cell,number);
                if (day.equals(today)) {
                    week.setInt(cell,"setBackgroundResource",R.drawable.widget_card_active);
                    week.setTextColor(cell,c.getColor(R.color.widget_inverse_ink));
                }
                week.setContentDescription(cell,day.format(SHORT_DAY)+(day.equals(today)?", сегодня":"")+", записей: "+count);
                week.setOnClickPendingIntent(cell,ZovWidget.open(c,"page","calendar",day.toString()));
            }
            widget.addView(R.id.month_weeks,week);
        }
        widget.setViewVisibility(R.id.month_agenda,limit > 0 ? View.VISIBLE : View.GONE);
        widget.removeAllViews(R.id.month_entries);
        int shown = 0;
        for (LocalDate day=today; limit>0 && !day.isAfter(end) && shown<limit; day=day.plusDays(1)) {
            JSONObject info = days.optJSONObject(day.toString());
            JSONArray rows = info == null ? null : info.optJSONArray("rows");
            for (int i=0; rows!=null && i<rows.length() && shown<limit; i++) {
                JSONObject item = rows.optJSONObject(i);
                if (item == null) continue;
                String label = day.equals(today) ? "Сегодня" : day.format(SHORT_DAY);
                String time = item.optString("time");
                String line = label + (time.isEmpty() ? "" : " "+time) + "\n" + item.optString("title");
                addEntry(c,widget,day,line);
                shown++;
            }
        }
        if (limit>0 && shown==0) {
            boolean synced = today.toString().compareTo(data.optString("to"))<=0;
            addEntry(c,widget,today,synced ? "До конца месяца дел нет" : "Открой календарь для обновления");
        }
        return widget;
    }

    private static void addEntry(Context c, RemoteViews widget, LocalDate day, String text) {
        RemoteViews row = new RemoteViews(c.getPackageName(),R.layout.month_entry);
        row.setTextViewText(R.id.month_entry,text);
        row.setOnClickPendingIntent(R.id.month_entry,ZovWidget.open(c,"page","calendar",day.toString()));
        widget.addView(R.id.month_entries,row);
    }
}
