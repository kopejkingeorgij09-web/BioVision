package org.biovision.zovlesa;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;
import static org.biovision.zovlesa.WidgetPalette.Field.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.text.DateFormat;
import java.time.LocalDate;
import java.util.Date;

public final class FocusWidget extends AppWidgetProvider {
    static void save(Context c, JSONObject snapshot) {
        if(snapshot!=null) c.getSharedPreferences("widgets",0).edit().putString("focus",snapshot.toString()).apply();
    }
    static void refresh(Context c) {
        AppWidgetManager manager=AppWidgetManager.getInstance(c);
        new FocusWidget().onUpdate(c,manager,manager.getAppWidgetIds(new ComponentName(c,FocusWidget.class)));
    }
    @Override public void onUpdate(Context c,AppWidgetManager manager,int[] ids) {
        for(int id:ids){
            int height=manager.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT,100);
            manager.updateAppWidget(id,views(c,height,WidgetPalette.read(c,id)));
        }
    }

    static RemoteViews views(Context c,int height,WidgetPalette colors){
        JSONObject s;
        try {s=new JSONObject(c.getSharedPreferences("widgets",0).getString("focus","{}"));}
        catch(Exception ignored){s=new JSONObject();}
        long until=s.optLong("until");
        boolean interrupted=ReminderScheduler.focusInterrupted(c,s.optLong("strictSince"),until);
        RemoteViews views=new RemoteViews(c.getPackageName(),R.layout.widget_focus);
        colors.surface(views,R.id.focus_root,BACKGROUND,R.drawable.widget_focus_background);colors.icon(c,views,R.id.focus_art,R.drawable.widget_focus_art);
        colors.text(views,R.id.focus_title,TITLE,0xFFD3E2CB);colors.text(views,R.id.focus_clock,CLOCK);
        colors.text(views,R.id.focus_details,DETAIL);
        String clock=interrupted?"Сеанс прерван":until>System.currentTimeMillis()?"До "+DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date(until)):
            until>0?"Сеанс завершён":s.optString("clock","25:00");
        views.setTextViewTextSize(R.id.focus_clock,android.util.TypedValue.COMPLEX_UNIT_SP,
            height<100 || clock.length()>8 ? 24 : 38);
        views.setTextViewText(R.id.focus_clock,clock);
        views.setTextViewText(R.id.focus_title,s.optString("title","Фокус"));
        JSONArray plan=s.optJSONArray("plan"),week=s.optJSONArray("week");
        StringBuilder details=new StringBuilder();int minutes=0;
        if(week!=null)for(int i=0;i<week.length();i++)minutes+=week.optInt(i);
        details.append("За 7 дней · ").append(minutes).append(" мин");
        if(plan!=null)for(int i=0;i<Math.min(3,plan.length());i++)details.append("\n").append(plan.optString(i));
        views.setTextViewText(R.id.focus_details,details.toString());
        views.setViewVisibility(R.id.focus_details,height>=100?View.VISIBLE:View.GONE);
        views.setOnClickPendingIntent(R.id.focus_root,ZovWidget.open(c,"page","board/focus",LocalDate.now().toString()));
        return views;
    }
    @Override public void onDeleted(Context c,int[] ids){WidgetPalette.remove(c,ids);}
    @Override public void onAppWidgetOptionsChanged(Context c,AppWidgetManager m,int id,Bundle b){onUpdate(c,m,new int[]{id});}
}
