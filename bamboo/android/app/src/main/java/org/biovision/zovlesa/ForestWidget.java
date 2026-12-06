package org.biovision.zovlesa;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.util.TypedValue;
import android.widget.RemoteViews;
import static org.biovision.zovlesa.WidgetPalette.Field.*;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.time.LocalDate;
import java.util.Locale;

public final class ForestWidget extends AppWidgetProvider {
    private static final String TICK = "org.biovision.zovlesa.FOREST_TICK";
    private static final String REFRESH_ACTION = "org.biovision.zovlesa.FOREST_REFRESH";
    private static final String DEADLINE = "org.biovision.zovlesa.FOREST_DEADLINE";
    private static final long SKY_INTERVAL = 3*60_000L;

    static void save(Context c, JSONObject snapshot) {
        if(snapshot==null)return;
        c.getSharedPreferences("widgets",0).edit().putString("grove",snapshot.toString()).apply();
        refresh(c);
    }

    private static PendingIntent broadcast(Context c,String action) {
        return PendingIntent.getBroadcast(c,0,new Intent(c,ForestWidget.class).setAction(action),PendingIntent.FLAG_IMMUTABLE);
    }
    private static int[] installed(Context c, AppWidgetManager manager) {
        return manager.getAppWidgetIds(new ComponentName(c,ForestWidget.class));
    }

    static void refresh(Context c) {
        AppWidgetManager manager=AppWidgetManager.getInstance(c);
        new ForestWidget().onUpdate(c,manager,installed(c,manager));
    }

    @Override public void onReceive(Context c,Intent intent) {
        String action=intent.getAction();
        if(TICK.equals(action)||DEADLINE.equals(action)||REFRESH_ACTION.equals(action))refresh(c);
        else super.onReceive(c,intent);
    }

    @Override public void onDeleted(Context c,int[] ids){WidgetPalette.remove(c,ids);}
    @Override public void onUpdate(Context c,AppWidgetManager manager,int[] ids) {
        if(ids.length==0)return;
        JSONObject snapshot=snapshot(c);
        long now=System.currentTimeMillis();
        Session session=Session.read(c,snapshot,now);
        for(int id:ids)render(c,manager,id,snapshot,now);
        AlarmManager alarms=c.getSystemService(AlarmManager.class);
        // Keep the landscape current while the device is awake. Android can batch these alarms.
        alarms.set(AlarmManager.RTC,(now/SKY_INTERVAL+1)*SKY_INTERVAL,broadcast(c,TICK));
        PendingIntent deadline=broadcast(c,DEADLINE);
        if(session.running){
            JSONObject active=snapshot.optJSONObject("session");
            long sprout=active==null?0:active.optLong("visualFrom");
            long refreshAt=sprout>now?Math.min(session.until,sprout):session.until;
            if(Build.VERSION.SDK_INT<31||alarms.canScheduleExactAlarms()){
                try {alarms.setExact(AlarmManager.RTC,refreshAt,deadline);}
                catch(SecurityException ignored){alarms.set(AlarmManager.RTC,refreshAt,deadline);}
            }else alarms.set(AlarmManager.RTC,refreshAt,deadline);
        }else alarms.cancel(deadline);
    }

    @Override public void onAppWidgetOptionsChanged(Context c,AppWidgetManager manager,int id,Bundle options) {
        onUpdate(c,manager,new int[]{id});
    }

    @Override public void onDisabled(Context c) {
        AlarmManager alarms=c.getSystemService(AlarmManager.class);
        alarms.cancel(broadcast(c,TICK));alarms.cancel(broadcast(c,DEADLINE));
    }

    private record Session(boolean running, boolean paused, boolean interrupted, boolean complete, boolean rest,
                           String title, long until, long left) {
        static Session read(Context c,JSONObject snapshot,long now) {
            JSONObject data=snapshot.optJSONObject("session");
            if(data==null)return new Session(false,false,false,false,false,"",0,0);
            long until=data.optLong("until"), left=Math.max(0,data.optLong("left"));
            boolean interrupted=ReminderScheduler.focusInterrupted(c,data.optLong("strictSince"),until);
            return new Session(!interrupted&&until>now,until==0&&left>0,interrupted,!interrupted&&until>0&&until<=now,
                "break".equals(data.optString("phase")),data.optString("title"),until,left);
        }

        String status() {
            if(interrupted)return "ФОКУС ПРЕРВАН";
            if(complete)return rest?"ПЕРЕРЫВ ЗАВЕРШЁН":"СЕАНС ЗАВЕРШЁН";
            if(paused)return rest?"ПЕРЕРЫВ НА ПАУЗЕ":"ФОКУС НА ПАУЗЕ";
            if(running)return rest?"ПЕРЕРЫВ":"В ФОКУСЕ";
            return "ПОЛЯНА";
        }

        String detail(int count) {
            if(running||paused||complete||interrupted)return title.isEmpty()?(rest?"Помодоро":"Сеанс фокуса"):title;
            if(count==0)return "Деревьев пока нет";
            int suffix=count%100;
            return count+" "+(suffix>=11&&suffix<=14?"деревьев":switch(count%10){
                case 1->"дерево";case 2,3,4->"дерева";default->"деревьев";
            });
        }
    }

    private static int grownCount(JSONArray trees) {
        if(trees==null)return 0;
        int grown=0;
        for(int i=0;i<trees.length();i++){
            JSONArray tree=trees.optJSONArray(i);
            String species=tree==null?"":tree.optString(3);
            if(!species.isEmpty()&&!"withered".equals(species))grown++;
        }
        return grown;
    }

    private static void render(Context c,AppWidgetManager manager,int id,JSONObject snapshot,long now) {
        // One bitmap per widget instance. RemoteViews size maps would send several copies to the launcher.
        Bundle options=manager.getAppWidgetOptions(id);
        boolean wide=c.getResources().getConfiguration().orientation==android.content.res.Configuration.ORIENTATION_LANDSCAPE;
        int width=Math.max(170,options.getInt(wide?AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH:AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH,320));
        int height=Math.max(140,options.getInt(wide?AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT:AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT,230));
        manager.updateAppWidget(id,views(c,snapshot,now,width,height,WidgetPalette.read(c,id)));
    }

    static JSONObject snapshot(Context c){
        try{return new JSONObject(c.getSharedPreferences("widgets",0).getString("grove","{}"));}
        catch(JSONException ignored){return new JSONObject();}
    }

    static RemoteViews views(Context c,JSONObject snapshot,long now,int width,int height){
        return views(c,snapshot,now,width,height,new WidgetPalette());
    }

    static RemoteViews views(Context c,JSONObject snapshot,long now,int width,int height,WidgetPalette colors) {
        Session session=Session.read(c,snapshot,now);
        float pixelScale=Math.min(1.7f,Math.min(700f/width,600f/height));
        RemoteViews views=new RemoteViews(c.getPackageName(),R.layout.widget_forest);
        views.setImageViewBitmap(R.id.forest_landscape,ForestPanorama.render(c,snapshot,now,session.interrupted,
            Math.round(width*pixelScale),Math.round(height*pixelScale),colors));
        colors.surface(views,R.id.forest_card,CARD,R.drawable.widget_forest_card);colors.surface(views,R.id.forest_refresh,REFRESH_BG,R.drawable.widget_forest_action);
        colors.text(views,R.id.forest_refresh,REFRESH);colors.text(views,R.id.forest_status,STATUS);
        colors.text(views,R.id.forest_detail,DETAIL,0xFFF4F7E5);colors.text(views,R.id.forest_countdown,CLOCK,0xFFF4F7E5);
        colors.text(views,R.id.forest_paused_clock,PAUSED_CLOCK);colors.text(views,R.id.forest_chevron,ARROW);
        JSONArray trees=snapshot.optJSONArray("trees");
        boolean compact=width<225;
        if(compact){
            views.setViewVisibility(R.id.forest_chevron,View.GONE);
            views.setTextViewTextSize(R.id.forest_countdown,TypedValue.COMPLEX_UNIT_SP,20);
            views.setTextViewTextSize(R.id.forest_paused_clock,TypedValue.COMPLEX_UNIT_SP,20);
            views.setTextViewTextSize(R.id.forest_detail,TypedValue.COMPLEX_UNIT_SP,13);
        }
        views.setTextViewText(R.id.forest_status,session.status());
        views.setTextViewText(R.id.forest_detail,session.detail(grownCount(trees)));
        views.setViewVisibility(R.id.forest_countdown,session.running?View.VISIBLE:View.GONE);
        views.setViewVisibility(R.id.forest_paused_clock,session.paused?View.VISIBLE:View.GONE);
        views.setChronometerCountDown(R.id.forest_countdown,true);
        views.setChronometer(R.id.forest_countdown,SystemClock.elapsedRealtime()+Math.max(0,session.until-now),null,session.running);
        if(session.paused){
            long seconds=(session.left+999)/1000;
            views.setTextViewText(R.id.forest_paused_clock,String.format(Locale.ROOT,"%02d:%02d",seconds/60,seconds%60));
        }
        PendingIntent focus=ZovWidget.open(c,"page","board/focus",LocalDate.now().toString());
        views.setOnClickPendingIntent(R.id.forest_root,focus);
        views.setOnClickPendingIntent(R.id.forest_card,focus);
        views.setOnClickPendingIntent(R.id.forest_refresh,broadcast(c,REFRESH_ACTION));
        return views;
    }
}
