package org.biovision.zovlesa;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.os.Bundle;
import android.view.View;
import android.util.TypedValue;
import android.widget.LinearLayout;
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
    private static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("LLLL", RU);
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
        boolean wide = width >= 360 * scale && width >= height * 1.55f;
        int panelWidth = wide ? (width - 38) / 2 : width - 28;
        int panelRoom = wide ? height - 28 : height - Math.round(205 * scale) - 34;
        boolean compact = height < 225 * scale;
        RemoteViews widget = new RemoteViews(c.getPackageName(),wide ? R.layout.month_wide : R.layout.month_widget);
        String month = today.format(MONTH);
        widget.setTextViewText(R.id.month_title,month.substring(0,1).toUpperCase(RU)+month.substring(1));
        widget.setTextViewText(R.id.month_year,String.valueOf(today.getYear()));
        widget.setTextViewTextSize(R.id.month_title,TypedValue.COMPLEX_UNIT_SP,compact || panelWidth<208 ? 22 : 30);
        widget.setOnClickPendingIntent(R.id.month_header,ZovWidget.open(c,"page","calendar",""));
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
                JSONObject info = days.optJSONObject(day.toString());
                int count = info == null ? 0 : info.optInt("count");
                week.setTextViewText(cell,String.valueOf(day.getDayOfMonth()));
                if (compact) week.setTextViewTextSize(cell,TypedValue.COMPLEX_UNIT_SP,14);
                if (day.isBefore(first) || day.isAfter(end)) {
                    week.setTextColor(cell,0xFF81877C);
                } else if (day.equals(today)) {
                    week.setInt(cell,"setBackgroundResource",compact ? R.drawable.month_today_small : R.drawable.month_today);
                    week.setTextColor(cell,c.getColor(R.color.widget_inverse_ink));
                } else if (count>0) {
                    week.setInt(cell,"setBackgroundResource",R.drawable.month_busy);
                    week.setTextColor(cell,c.getColor(R.color.widget_accent));
                }
                week.setContentDescription(cell,day.format(SHORT_DAY)+(day.equals(today)?", сегодня":"")+", записей: "+count);
                week.setOnClickPendingIntent(cell,ZovWidget.open(c,"page","calendar",day.toString()));
            }
            widget.addView(R.id.month_weeks,week);
        }
        widget.removeAllViews(R.id.month_entries);
        widget.setViewVisibility(R.id.month_agenda,View.GONE);
        if (panelRoom < 56 * scale) return widget;

        LinearLayout parent = new LinearLayout(c);
        int available = ZovWidget.dp(c,panelRoom - 20);
        int contentWidth = ZovWidget.dp(c,Math.max(1,panelWidth - 20));
        boolean stacked = panelWidth < 225;
        boolean hasEntries = false;
        LocalDate previous = null;
        outer: for (LocalDate day=today; !day.isAfter(end); day=day.plusDays(1)) {
            JSONObject info = days.optJSONObject(day.toString());
            JSONArray rows = info == null ? null : info.optJSONArray("rows");
            for (int i=0; rows!=null && i<rows.length(); i++) {
                JSONObject item = rows.optJSONObject(i);
                if (item == null) continue;
                // Keep a date heading with its first item, even for long titles and large system text.
                RemoteViews heading = null;
                int needed = 0;
                if (!day.equals(previous)) {
                    heading = new RemoteViews(c.getPackageName(),R.layout.month_section);
                    String label = day.equals(today) ? "Сегодня" : day.equals(today.plusDays(1)) ? "Завтра" : day.format(SHORT_DAY);
                    heading.setTextViewText(R.id.month_section,label);
                    heading.setOnClickPendingIntent(R.id.month_section,ZovWidget.open(c,"page","calendar",day.toString()));
                    needed = measureHeight(c,heading,parent,contentWidth);
                }
                RemoteViews row = new RemoteViews(c.getPackageName(),stacked ? R.layout.month_entry_stacked : R.layout.month_entry);
                String time = item.optString("time");
                row.setTextViewText(R.id.month_time,time.isEmpty() ? "Весь день" : time);
                row.setTextViewText(R.id.month_entry,item.optString("title"));
                row.setOnClickPendingIntent(R.id.month_entry_row,ZovWidget.open(c,"page","calendar",day.toString()));
                needed += measureHeight(c,row,parent,contentWidth);
                if (needed > available) break outer;
                if (heading != null) widget.addView(R.id.month_entries,heading);
                widget.addView(R.id.month_entries,row);
                available -= needed;
                previous = day;
                hasEntries = true;
            }
        }
        if (!hasEntries) {
            boolean synced = today.toString().compareTo(data.optString("to"))<=0;
            widget.setTextViewText(R.id.month_agenda_title,synced ? "Открыть расписание" : "Загрузить расписание");
        }
        widget.setViewVisibility(R.id.month_agenda_title,hasEntries ? View.GONE : View.VISIBLE);
        widget.setViewVisibility(R.id.month_agenda,View.VISIBLE);
        widget.setOnClickPendingIntent(R.id.month_agenda,ZovWidget.open(c,"page","calendar",today.toString()));
        return widget;
    }

    private static int measureHeight(Context c, RemoteViews item, LinearLayout parent, int width) {
        View view = item.apply(c,parent);
        view.measure(View.MeasureSpec.makeMeasureSpec(width,View.MeasureSpec.EXACTLY),View.MeasureSpec.UNSPECIFIED);
        return view.getMeasuredHeight();
    }
}
