package org.biovision.zovlesa;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.NotificationManager;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Exercises the real WebView bridge, RemoteViews and AlarmManager on Android. */
public final class NativeChecks extends Instrumentation {
    private WebView web;
    @Override public void onCreate(Bundle args) { super.onCreate(args); start(); }
    private String js(String source) throws Exception {
        CountDownLatch latch=new CountDownLatch(1);AtomicReference<String> value=new AtomicReference<>();
        runOnMainSync(()->web.evaluateJavascript(source,result->{value.set(result);latch.countDown();}));
        if(!latch.await(30,TimeUnit.SECONDS))throw new AssertionError("WebView timeout: "+source.substring(0,Math.min(source.length(),120)));
        return value.get();
    }
    private void waitForBundledUI() throws InterruptedException {
        String ready="document.readyState==='complete'&&!!window.B?.shad?.plan?.length&&!!window.B?.alberts?.book";
        long deadline=android.os.SystemClock.elapsedRealtime()+60_000;
        while(android.os.SystemClock.elapsedRealtime()<deadline){
            CountDownLatch latch=new CountDownLatch(1);
            AtomicReference<String> result=new AtomicReference<>();
            web.post(()->web.evaluateJavascript(ready,value->{result.set(value);latch.countDown();}));
            if(latch.await(2500,TimeUnit.MILLISECONDS)&&"true".equals(result.get()))return;
            Thread.sleep(250);
        }
        throw new AssertionError("Bundled planner did not become ready in the emulator");
    }
    private void check(boolean ok,String message){if(!ok)throw new AssertionError(message);}
    private void markStep(String label) {
        Bundle status=new Bundle();
        status.putString("stream","Focus background check · "+label+"\n");
        sendStatus(1,status);
    }
    private long visibleFocusDeadline() throws Exception {
        // WebView can serialize epoch milliseconds in scientific notation.
        return new java.math.BigDecimal(js("B.focus.current().timer.until")).longValueExact();
    }
    private void expectFocusAlarm(Context context, long deadline, String step) throws Exception {
        long scheduled = 0;
        for (int attempt = 0; attempt < 50; attempt++) {
            JSONArray items = new JSONArray(context.getSharedPreferences("reminders", Context.MODE_PRIVATE)
                    .getString("schedule", "[]"));
            scheduled = 0;
            for (int i = 0; i < items.length(); i++) {
                org.json.JSONObject item = items.getJSONObject(i);
                if ("board/focus".equals(item.optString("id"))) scheduled = item.getLong("start");
            }
            if (scheduled == deadline) return;
            Thread.sleep(100);
        }
        throw new AssertionError(step + ": expected native focus deadline " + deadline + ", got " + scheduled
                + "; WebView state " + js("({notifications:B.focus.notifications(),running:B.focus.current()?.timer?.running,"
                +"until:B.focus.current()?.timer?.until,visibility:document.visibilityState})"));
    }

    private void expectTaskAlarm(Context context, String id, String day, boolean present) throws Exception {
        for (int attempt = 0; attempt < 50; attempt++) {
            JSONArray items = new JSONArray(context.getSharedPreferences("reminders", Context.MODE_PRIVATE)
                    .getString("schedule", "[]"));
            boolean found = false;
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.getJSONObject(i);
                if (!id.equals(item.optString("id"))) continue;
                check("task".equals(item.getString("kind")) && day.equals(item.getString("date"))
                                && (day + "T09:00").equals(item.getString("start")) && item.getInt("before") == 0,
                        "Calendar reminder has the wrong AlarmManager target or local time: " + item);
                found = true;
            }
            if (found == present) return;
            Thread.sleep(100);
        }
        throw new AssertionError("Calendar reminder " + id + " expected in native schedule: " + present);
    }

    private void checkCalendarReminder(Context context) throws Exception {
        String created = js("(()=>{const day=B.add(B.today(),2), title='Calendar reminder '+Date.now();"
                +"B.calendarView.selectDate(day);location.hash='#/calendar';B.render(true);"
                +"B.acts.acMode({dataset:{v:'day'}});"
                +"const cell=B.$('[data-all=\"'+day+'\"]');"
                + "if(!cell.querySelector('.ac-all-new'))B.$('.ac-axis-label').click();"
                +"B.$('[data-all=\"'+day+'\"] .ac-all-new').click();"
                +"B.$('.ac-create-menu [data-kind=reminder]').click();"
                +"const form=B.$('#acEditor');form.elements.title.value=title;form.requestSubmit();"
                +"const task=B.tasks().find(t=>t.title===title);return [task.id,day,task.due,task.time];})()");
        check(created != null && created.startsWith("["), "All-day menu did not create a reminder");
        JSONArray result = new JSONArray(created);
        String id = result.getString(0), day = result.getString(1);
        String task = "B.get('t_'+" + JSONObject.quote(id) + ")";
        try {
            check(day.equals(result.getString(2)) && result.getString(3).isEmpty(), "All-day task date or time changed");
            expectTaskAlarm(context, id, day, true);
        } finally {
            js("B.removeCalendarTask(" + task + ");B.calendarView.selectDate(B.today());location.hash='#/today';true");
        }
        expectTaskAlarm(context, id, day, false);
    }

    private void checkCalendarFullscreen(Activity activity) throws Exception {
        js("location.hash='#/calendar';B.calendarView.selectDate('2028-02-29');B.render(true);"
            +"B.acts.acMode({dataset:{v:'day'}});"
            +"B.put('e_fullscreen_fixture',{id:'fullscreen_fixture',title:'Событие в календаре',"
            +"start:'2028-02-29T11:00',end:'2028-02-29T12:00'},true,true);B.render(true);true");
        try {
            check("true".equals(js("(()=>{const expand=B.$('.ac-day-expand'),sc=B.$('.ac-scroll');if(!expand)return false;"
                +"sc.scrollTop=520;window.dayPreview={height:sc.clientHeight,top:sc.scrollTop};expand.click();"
                +"const full=B.$('.ac-scroll');return !!B.$('.ac[data-day-fullscreen] .ac-item[data-id=fullscreen_fixture]')"
                +"&&getComputedStyle(B.$('#topbar')).display==='none'&&getComputedStyle(B.$('#bottom')).display==='none'"
                +"&&full.clientHeight>dayPreview.height+50&&Math.abs(full.scrollTop-dayPreview.top)<2;})()")),
                "Android day did not expand or lost its event/scroll");
            js("B.$('.ac-day-date').click();true");
            runOnMainSync(activity::onBackPressed);
            for(int i=0;i<30&&"true".equals(js("B.sheetOpen()"));i++)Thread.sleep(70);
            check("true".equals(js("!B.sheetOpen()&&!!B.$('.ac[data-day-fullscreen]')")),"Back should first close the date picker");
            runOnMainSync(activity::onBackPressed);
            for(int i=0;i<30&&"true".equals(js("!!B.$('.ac[data-day-fullscreen]')"));i++)Thread.sleep(70);
            check("true".equals(js("!!B.$('.ac-day-expand')&&getComputedStyle(B.$('#topbar')).display!=='none'"
                +"&&Math.abs(B.$('.ac-scroll').scrollTop-dayPreview.top)<2&&location.hash==='#/calendar'")),
                "Back should restore the ordinary day on the same calendar route");
            check("true".equals(js("B.$('[data-act=acMode][data-v=year]').click();"
                +"!!B.$('.ac-year-month[aria-label=\"Февраль, 29 дней\"] [data-d=\"2028-02-29\"]')"
                +"&&document.querySelectorAll('.ac-year-month').length===12&&!B.$('.ac-day-expand')")),
                "Android year overview missing leap day");
        } finally {
            js("B.put('e_fullscreen_fixture',null);B.acts.acMode({dataset:{v:'day'}});location.hash='#/today';true");
        }
    }

    private void checkWorkoutBack(Activity activity) throws Exception {
        String day = new JSONArray(js("[B.add(B.today(),-2)]")).getString(0);
        js("location.hash='#/sport/"+day.substring(0,7)+"';B.render(true);"
                +"B.$('.sport-date[data-d=\""+day+"\"]').click()");
        String field="textarea[data-in=sportEntry]";
        for(int i=0;i<40 && !"true".equals(js("!!B.$('"+field+"')"));i++)Thread.sleep(100);
        check("true".equals(js("(()=>{const add=B.$('[data-act=sportPlanDay]');if(!add)return false;"
                +"add.click();B.render(true);"
                +"window.nativeWorkoutId=B.calData.events().find(e=>e.sportPlan&&e.start==='"+day+"')?.id;"
                +"return !!nativeWorkoutId&&!!B.$('.sport-date[data-sport-state=missed][data-d=\""+day+"\"]')"
                +"&&!B.workouts().some(w=>w.date==='"+day+"');})()")),"A past plan should appear as missed without adding a workout record");
        check("true".equals(js("(()=>{const field=B.$('"+field+"');if(!field)return false;"
                +"field.value='Native workout';field.dispatchEvent(new Event('input',{bubbles:true}));return true;})()")),
                "Workout day did not open");
        runOnMainSync(activity::onBackPressed);
        for(int i=0;i<40 && !"true".equals(js("!B.$('.sport-editor')"));i++)Thread.sleep(100);
        check("true".equals(js("!!B.$('.sport-date[data-sport-state=done][data-d=\""+day+"\"]') && !B.$('.sport-editor')"
                +" && B.workouts().filter(w=>w.date==='"+day+"').length===1"
                +" && B.workouts().some(w=>w.date==='"+day+"' && w.calendarId===nativeWorkoutId && w.note==='Native workout')")),
                "Android Back must retain the workout and return to its month");
        js("B.workouts().filter(w=>w.date==='"+day+"' && w.note==='Native workout').forEach(w=>B.put('w_'+w.id,null));"
                +"B.put('e_'+nativeWorkoutId,null);delete window.nativeWorkoutId;location.hash='#/today';true");
    }

    private void checkFocusAlarms(Context context) throws Exception {
        js("B.put('focuspref_notify',{value:true});B.put('focuspref_work',{value:20});"
                +"location.hash='#/board/focus';B.render(true);true");
        for (String mode : new String[]{"timer","pomo"}) {
            js("document.querySelector('[data-act=focusMode][data-mode="+mode+"]').click();"
                    +"B.acts.focusContinueTree({dataset:{id:backgroundTree}});"
                    +"document.querySelector('[data-act=focusToggle]').click();true");
            check("true".equals(js("B.focus.current().timer.mode==='"+mode+"'")), "Timer mode selection");
            expectFocusAlarm(context, visibleFocusDeadline(), "Start " + mode);
            js("document.querySelector('[data-act=focusToggle]').click();true");
            expectFocusAlarm(context, 0, "Pause " + mode);
            if ("timer".equals(mode)) {
                js("document.querySelector('[data-act=focusReset]').click();"
                        +"document.querySelector('[data-act=dlgYes]').click();true");
                check("true".equals(js("!B.focus.current().timer")), "Confirmed interruption did not reset focus");
            } else {
                // Resume a saved twenty-minute session with one minute left, then close the WebView.
                js("(()=>{const op=B.focus.current();"
                        +"B.put('focusop_'+op.id,{...op,timer:{...op.timer,left:60000}});"
                        +"document.querySelector('[data-act=focusToggle]').click();return true;})()");
                expectFocusAlarm(context, visibleFocusDeadline(), "Resume " + mode);
            }
        }
    }

    private void checkLegacyFocusAlarmRecovery(Context context) throws Exception {
        var prefs=context.getSharedPreferences("reminders",Context.MODE_PRIVATE);
        long now=System.currentTimeMillis(), departure=now-30_000, future=now+120_000, past=now-5_000;
        String focusKey="page/board/focus/"+future+"/0", pastKey="page/board/focus/"+past+"/0";
        String taskStart=LocalDateTime.now().plusMinutes(5).format(DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm"));
        String taskKey="task/restore-control/"+taskStart+"/0";
        JSONObject task=new JSONObject().put("kind","task").put("id","restore-control").put("start",taskStart);
        JSONObject active=new JSONObject().put("kind","page").put("id","board/focus").put("start",String.valueOf(future))
                .put("strictSince",departure-30_000);
        var notifications=context.getSystemService(NotificationManager.class);
        JSONObject initial=new JSONObject(prefs.getString("delivered","{}"));
        JSONArray originalSchedule=new JSONArray(prefs.getString("schedule","[]"));
        long previousDeparture=prefs.getLong("focusLeftAt",0);
        try {
            JSONObject seeded=new JSONObject(initial.toString()).put(taskKey,departure);
            prefs.edit().putLong("focusLeftAt",departure).putString("delivered",seeded.toString()).commit();
            JSONArray schedule=new JSONArray().put(active).put(task);
            ReminderScheduler.replace(context,schedule);
            JSONObject seen=new JSONObject(prefs.getString("delivered","{}"));
            check(seen.getLong(focusKey)<future,"Legacy departure did not create an early receipt");

            active.put("strictSince",0);
            ReminderScheduler.replace(context,schedule);
            ReminderScheduler.replace(context,schedule);
            seen=new JSONObject(prefs.getString("delivered","{}"));
            check(!seen.has(focusKey),"Early strict cancellation still suppresses the confirmed timer");
            check(seen.getLong(taskKey)==departure,"Resuming focus changed an ordinary task receipt");

            // An upgrade may first reconcile just after the deadline.
            active.put("start",String.valueOf(past));
            seen.put(pastKey,past-1000);
            prefs.edit().putString("delivered",seen.toString()).commit();
            ReminderScheduler.replace(context,schedule);
            long posted=new JSONObject(prefs.getString("delivered","{}")).getLong(pastKey);
            check(posted>past,"Recovered focus alarm did not deliver after its deadline");
            notifications.cancel(pastKey,0);
            ReminderScheduler.replace(context,schedule);
            check(new JSONObject(prefs.getString("delivered","{}")).getLong(pastKey)==posted,"Replayed a delivered focus alarm");
            // A real receipt may equal the deadline exactly. Replaying must retain that timestamp.
            seen=new JSONObject(prefs.getString("delivered","{}")).put(pastKey,past);
            prefs.edit().putString("delivered",seen.toString()).commit();
            ReminderScheduler.replace(context,schedule);
            check(new JSONObject(prefs.getString("delivered","{}")).getLong(pastKey)==past,"Replayed an already delivered focus alarm");
        } finally {
            notifications.cancel(pastKey,0);
            var restore=prefs.edit().putString("delivered",initial.toString());
            if(previousDeparture>0)restore.putLong("focusLeftAt",previousDeparture);
            else restore.remove("focusLeftAt");
            restore.commit();
            ReminderScheduler.replace(context,originalSchedule);
        }
    }

    private void shell(String command) throws Exception {
        try (java.io.InputStream out = new ParcelFileDescriptor.AutoCloseInputStream(
                getUiAutomation().executeShellCommand(command))) {
            byte[] bytes = new byte[128];
            while (out.read(bytes) != -1) { }
        }
    }

    private void expectWindowVisible(boolean expected) throws InterruptedException {
        AtomicReference<Boolean> visible = new AtomicReference<>();
        for (int attempt = 0; attempt < 50; attempt++) {
            runOnMainSync(() -> visible.set(web.getWindowVisibility() == View.VISIBLE));
            if (visible.get() == expected) return;
            Thread.sleep(100);
        }
        throw new AssertionError("WebView window visibility did not become " + expected);
    }

    private void checkFocusDeparture(Activity activity) throws Exception {
        markStep("opening the forest and starting the timer");
        check("true".equals(js("typeof window.ZovFocus?.postMessage === 'function'")), "Focus bridge missing");
        js("window.nativeFocusLeaves=[];addEventListener('zov-focus-leave',e=>nativeFocusLeaves.push(e.detail.at));"
                +"B.put('focuspref_notify',{value:true});B.put('focuspref_strict',{value:true});"
                +"location.hash='#/board/focus';B.render(true);"
                +"document.querySelector('.gr-actions [data-act=focusNursery]').click();"
                +"document.querySelector('#sheet [data-act=focusSpecies][data-species=spruce]').click();"
                +"document.querySelector('[data-focus-grove] canvas').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));"
                +"B.focus.append('start');window.backgroundSession=B.focus.current().timer.id;"
                +"window.backgroundTree=B.focus.current().timer.target.id;true");
        markStep("timer started, checking native deadline");
        long backgroundDeadline = visibleFocusDeadline();
        expectFocusAlarm(activity, backgroundDeadline, "Before leaving the app");
        PowerManager power = activity.getSystemService(PowerManager.class);
        markStep("sending sleep");
        shell("input keyevent KEYCODE_SLEEP");
        try {
            for (int attempt = 0; attempt < 50 && power.isInteractive(); attempt++) Thread.sleep(100);
            check(!power.isInteractive(), "Emulated device did not go to sleep");
            expectWindowVisible(false);
            markStep("asleep, WebView hidden");
        } finally {
            markStep("sending wakeup");
            shell("input keyevent KEYCODE_WAKEUP");
            markStep("dismissing keyguard");
            shell("wm dismiss-keyguard");
        }
        expectWindowVisible(true);
        markStep("awake, WebView visible");
        check("0".equals(js("nativeFocusLeaves.length")), "Locking the screen was reported as an app switch");
        check("true".equals(js("B.focus.current()?.timer?.id===backgroundSession")), "Sleep interrupted the focus session");

        long beforeHome = System.currentTimeMillis();
        markStep("sending Home");
        shell("input keyevent KEYCODE_HOME");
        expectWindowVisible(false);
        markStep("in launcher, returning to foreground");
        shell("am start --activity-single-top --activity-reorder-to-front -n " + activity.getComponentName().flattenToString());
        expectWindowVisible(true);
        markStep("in foreground, checking original session");
        for (int attempt = 0; attempt < 50 && "0".equals(js("nativeFocusLeaves.length")); attempt++) Thread.sleep(100);
        check("true".equals(js("nativeFocusLeaves.some(at=>at>=" + beforeHome + " && at<=Date.now())")),
                "Returning from the launcher did not deliver the original departure time");
        check("true".equals(js("B.focus.current()?.timer?.id===backgroundSession && B.focus.strictSince()===0")),
                "Switching apps interrupted the focus timer");
        expectFocusAlarm(activity, backgroundDeadline, "After returning from the launcher");
        js("B.focus.append('reset');B.put('focuspref_strict',{value:false});B.render(true);true");
        markStep("complete");
    }
    private String visibleText(View v){
        if(v.getVisibility()!=View.VISIBLE)return "";
        if(v instanceof TextView)return ((TextView)v).getText().toString()+"\n";
        StringBuilder text=new StringBuilder();
        if(v instanceof ViewGroup)for(int i=0;i<((ViewGroup)v).getChildCount();i++)text.append(visibleText(((ViewGroup)v).getChildAt(i)));
        return text.toString();
    }
    private void preview(Context c,boolean agenda,int width,int height,String name) throws Exception {
        AtomicReference<Throwable> error=new AtomicReference<>();
        runOnMainSync(()->{try {
            View widget=ZovWidget.buildViews(c,agenda,width,height).apply(c,null);
            float density=c.getResources().getDisplayMetrics().density;
            int w=Math.round(width*density),h=Math.round(height*density);
            widget.measure(View.MeasureSpec.makeMeasureSpec(w,View.MeasureSpec.EXACTLY),View.MeasureSpec.makeMeasureSpec(h,View.MeasureSpec.EXACTLY));
            widget.layout(0,0,w,h);
            ViewGroup rows=widget.findViewById(R.id.widget_rows);
            check(rows.getChildCount()>0,"Widget has no visible cards at "+width+"x"+height);
            for(int i=0;i<rows.getChildCount();i++)check(rows.getChildAt(i).getBottom()<=rows.getHeight(),"Widget card clipped at "+width+"x"+height);
            String text=visibleText(widget);
            check(text.contains("Корпус В-86")&&text.contains("К-215")&&text.contains("Кожухарь"),"Calendar details missing from rendered widget");
            android.graphics.Bitmap bitmap=android.graphics.Bitmap.createBitmap(w,h,android.graphics.Bitmap.Config.ARGB_8888);
            widget.draw(new android.graphics.Canvas(bitmap));
            try(java.io.FileOutputStream out=new java.io.FileOutputStream(new java.io.File(c.getExternalFilesDir(null),name+".png"))){bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);}
            bitmap.recycle();
        }catch(Throwable e){error.set(e);}});
        if(error.get()!=null)throw new AssertionError(error.get());
    }
    private void savePreview(Context c,View widget,int width,int height,String name) {
        int w=ZovWidget.dp(c,width),h=ZovWidget.dp(c,height);
        widget.measure(View.MeasureSpec.makeMeasureSpec(w,View.MeasureSpec.EXACTLY),View.MeasureSpec.makeMeasureSpec(h,View.MeasureSpec.EXACTLY));
        widget.layout(0,0,w,h);
        android.graphics.Bitmap image=android.graphics.Bitmap.createBitmap(w,h,android.graphics.Bitmap.Config.ARGB_8888);
        try(java.io.FileOutputStream file=new java.io.FileOutputStream(new java.io.File(c.getExternalFilesDir(null),name+".png"))){
            widget.draw(new android.graphics.Canvas(image));image.compress(android.graphics.Bitmap.CompressFormat.PNG,100,file);
        }catch(java.io.IOException ex){throw new RuntimeException(ex);}finally{image.recycle();}
    }
    private void checkForestWidget(Context context) throws Exception {
        long day=java.time.Instant.parse("2026-06-10T09:30:00Z").toEpochMilli();
        long night=java.time.Instant.parse("2026-06-10T22:00:00Z").toEpochMilli();
        JSONArray trees=new JSONArray(js("Array.from({length:48},(_,i)=>FocusGrove.widgetTree({id:'tree'+i,"
            +"species:B.focus.planting.species[i%B.focus.planting.species.length].id,scale:.6+(i%6)*.18},i))"));
        check(trees.length()==48&&trees.getJSONArray(0).getDouble(0)==0,"Meadow coordinates absent");
        check(context.getSharedPreferences("widgets",0).contains("grove"),"Forest snapshot absent");
        check(ForestPanorama.sun(day).up()>.6&&ForestPanorama.sun(night).up()<0,"Solar position");
        JSONObject scene=new JSONObject().put("trees",trees);
        JSONObject session=new JSONObject().put("title","Чтение главы").put("phase","work")
            .put("until",day+720_000).put("total",1_500_000);
        JSONObject active=new JSONObject().put("trees",trees).put("session",session);
        AtomicReference<Throwable> error=new AtomicReference<>();
        runOnMainSync(()->{
            try {
                View dayView=ForestWidget.views(context,active,day,330,218).apply(context,null);
                check(visibleText(dayView).contains("Чтение главы"),"Current task title");
                android.widget.Chronometer timer=dayView.findViewById(R.id.forest_countdown);
                check(timer.getVisibility()==View.VISIBLE&&timer.isCountDown(),"Live countdown absent");
                {
                    var image=ForestPanorama.render(context,scene,day,false,660,390);
                    try(var file=new java.io.FileOutputStream(new java.io.File(context.getExternalFilesDir(null),"forest-widget-landscape.png"))){
                        image.compress(android.graphics.Bitmap.CompressFormat.PNG,100,file);
                    }
                }
                savePreview(context,dayView,330,218,"forest-widget-day");
                View nightView=ForestWidget.views(context,scene,night,330,218).apply(context,null);
                check(visibleText(nightView).contains("48 деревьев"),"Tree count absent");
                savePreview(context,nightView,330,218,"forest-widget-night");
                JSONArray witheredOnly=new JSONArray().put(new JSONArray("[0,0,0,\"withered\",0.3,0]"));
                JSONObject interrupted=new JSONObject().put("trees",witheredOnly);
                View interruptedView=ForestWidget.views(context,interrupted,night,330,218).apply(context,null);
                check(visibleText(interruptedView).contains("Деревьев пока нет"),"A withered seedling counted as a grown tree");
                witheredOnly.put(trees.getJSONArray(0));
                View mixedView=ForestWidget.views(context,interrupted,night,330,218).apply(context,null);
                check(visibleText(mixedView).contains("1 дерево"),"The widget must count only the grown tree");
                session.put("until",0).put("left",719_000);
                View paused=ForestWidget.views(context,active,day,172,140).apply(context,null);
                check(visibleText(paused).contains("11:59")&&visibleText(paused).contains("ФОКУС НА ПАУЗЕ"),"Paused focus state");
                savePreview(context,paused,172,140,"forest-widget-compact");
                session.put("until",day-1).put("phase","break");
                View ended=ForestWidget.views(context,active,day,330,218).apply(context,null);
                check(visibleText(ended).contains("ПЕРЕРЫВ ЗАВЕРШЁН")&&ended.findViewById(R.id.forest_countdown)
                    .getVisibility()==View.GONE,"Countdown not replaced at the deadline");
            } catch(Throwable ex){error.set(ex);}
        });
        if(error.get()!=null)throw new AssertionError(error.get());
    }

    private void checkWidgetColors(Context context) throws Exception {
        final int fakeId=9001,otherId=9002, plum=0xFF68456F, mint=0xFFC9DED1;
        var colors=new WidgetPalette();
        colors.change(WidgetPalette.Field.TITLE,plum);colors.save(context,fakeId);
        check(WidgetPalette.read(context,fakeId).color(WidgetPalette.Field.TITLE,0)==plum
            &&!WidgetPalette.read(context,otherId).has(WidgetPalette.Field.TITLE),"Widget colors leaked to another instance");
        WidgetPalette.remove(context,new int[]{fakeId});
        check(!WidgetPalette.read(context,fakeId).has(WidgetPalette.Field.TITLE),"Removed widget palette was retained");
        AtomicReference<Throwable> error=new AtomicReference<>();
        runOnMainSync(()->{
            try {
                for(var kind:WidgetKind.values()){
                    WidgetPalette themed=new WidgetPalette();
                    for(var field:kind.fields)themed.change(field,field==WidgetPalette.Field.BACKGROUND?plum:mint);
                    var built=kind.preview(context,fakeId,330,kind.height,themed);
                    View widget=built.apply(context,null);
                    check(widget!=null&&kind.fields.length>0,kind.label+" palette did not render");
                    var restored=kind.preview(context,fakeId,330,kind.height,new WidgetPalette());
                    restored.reapply(context,widget);
                }
                colors.change(WidgetPalette.Field.BACKGROUND,mint);
                View timer=WidgetKind.TIMER.preview(context,fakeId,320,160,colors).apply(context,null);
                check(((TextView)timer.findViewById(R.id.focus_title)).getCurrentTextColor()==plum,"Timer title color ignored");
                WidgetKind.TIMER.preview(context,fakeId,320,160,new WidgetPalette()).reapply(context,timer);
                check(((TextView)timer.findViewById(R.id.focus_title)).getCurrentTextColor()==0xFFD3E2CB,"Default timer color not restored");
            }catch(Throwable ex){error.set(ex);}
        });
        if(error.get()!=null)throw new AssertionError(error.get());
    }

    @Override public void onStart() {
        Bundle result=new Bundle();
        try {
            Context c=getTargetContext();
            Activity activity=startActivitySync(new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            java.lang.reflect.Field field=MainActivity.class.getDeclaredField("web");field.setAccessible(true);web=(WebView)field.get(activity);
            waitForBundledUI();
            check("true".equals(js("(()=>{const day=B.add(B.today(),-1);"
                +"B.saveDay(day,{notebook:'Прежняя личная запись'});"
                +"B.saveTask(B.newTask({id:'nativetoday',title:'Дело дня',due:B.today()}));"
                +"location.hash='#/today';B.render(true);"
                +"const focus=B.$('.day-focus h2')?.textContent==='Фокус дня';"
                +"B.acts.dayNotes({dataset:{act:'dayNotes',d:day}});"
                +"const note=B.$('.day-notes-editor .note-editor-input')?.textContent==='Прежняя личная запись';"
                +"B.closeSheet();B.put('t_nativetoday',null,true);return focus&&note;})()")),"Updated Today did not open an existing personal diary entry");
            check("true".equals(js("(()=>{const day=B.today(), start=day+'T10:00';"
                +"const source={id:'nativeboard',type:'task',title:'Дело из календаря',start,end:day+'T11:00'};"
                +"B.put('e_nativeboard',source);B.calendarView.selectDate(day);location.hash='#/calendar';B.render(true);"
                +"B.acts.acMode({dataset:{v:'day'}});B.$('.ac-item[data-id=nativeboard] .ac-card-menu').click();"
                +"B.$('[data-act=acBoardCopy]').click();B.$('[data-board-choice=active]').click();"
                +"location.hash='#/board';B.render(true);const card=B.$('[data-board-lane=active] .bd-card-title');"
                +"const copied=card?.textContent===source.title && getComputedStyle(B.$('.bd-grid')).display==='grid';"
                +"const linked=B.boardData.get(card?.closest('[data-board-card]').dataset.boardCard);"
                +"B.put('e_nativeboard',null);location.hash='#/today';return copied && linked?.ref===source.id && !B.boardData.get(linked.id);})()")),
                "Calendar and board must share the same occurrence in the bundled WebView");
            checkCalendarReminder(c);
            checkCalendarFullscreen(activity);
            checkWorkoutBack(activity);
            checkFocusDeparture(activity);
            String start=LocalDateTime.now().plusSeconds(90).withSecond(0).withNano(0).format(DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm"));
            String date=start.substring(0,10);
            c.getSystemService(NotificationManager.class).cancelAll();
            checkFocusAlarms(c);
            checkForestWidget(c);
            checkWidgetColors(c);
            js("B.put('t_nativecheck',{id:'nativecheck',title:'Native task',due:'"+date+"',remind:{at:'"+start+"'}});"
                +"B.put('e_nativeevent',{id:'nativeevent',title:'Информатика · практика',location:'К-215 (В-86)',notes:'РТУ МИРЭА · ХББО-04-26\\n4-я пара · чётная неделя\\nКожухарь О. Ю.',start:'"+start+"',end:'"+LocalDateTime.parse(start).plusHours(1)+"',alerts:[0]});true");
            check("true".equals(js("B.put('study_alberts',AlbertsPlan.log(B.alberts.book,B.alberts.state(),35,B.today()));"
                +"B.alberts.pagesOn(B.today())===18 && B.habitDone(B.get('h_read'),B.today()) && !!B.exportAll().docs.study_alberts")),
                "Reading history no longer contributes to experience or backup");
            Thread.sleep(1800);
            String schedule=c.getSharedPreferences("reminders",Context.MODE_PRIVATE).getString("schedule","");
            check(schedule.contains("nativecheck")&&schedule.contains("nativeevent"),"WebView did not schedule task and event");
            check(c.getSharedPreferences("widgets",Context.MODE_PRIVATE).getString("items","").contains("Native task"),"Widget bridge did not persist task");
            AtomicReference<View> view=new AtomicReference<>();
            runOnMainSync(()->view.set(ZovWidget.buildViews(c,AppWidgetManager.getInstance(c),999,false).apply(c,null)));
            check(((TextView)view.get().findViewById(R.id.widget_title)).getText().toString().equals("Дела на сегодня"),"Today RemoteViews render failed");
            runOnMainSync(()->view.set(ZovWidget.buildViews(c,AppWidgetManager.getInstance(c),999,true).apply(c,null)));
            check(((TextView)view.get().findViewById(R.id.widget_title)).getText().toString().equals("Ближайшие события"),"Agenda RemoteViews render failed");
            org.json.JSONObject monthData = new org.json.JSONObject(c.getSharedPreferences("widgets",0).getString("month","{}"));
            check(monthData.getJSONObject("days").getJSONObject(date).getInt("count")>0,"Calendar month snapshot missing");
            java.time.LocalDate fixtureDay=java.time.LocalDate.of(2026,11,19);
            org.json.JSONObject dayPlan=new org.json.JSONObject().put("count",2).put("rows",new JSONArray()
                .put(new org.json.JSONObject().put("time","09:00").put("title","Линейная алгебра"))
                .put(new org.json.JSONObject().put("time","14:30").put("title","Практикум")));
            org.json.JSONObject sample=new org.json.JSONObject().put("to","2026-12-31").put("days",new org.json.JSONObject().put(fixtureDay.toString(),dayPlan));
            JSONArray agenda=dayPlan.getJSONArray("rows");
            for(String title : new String[]{"Метод математической индукции","Подготовка к практикуму","Занятие по биологии","Разбор задач"}) {
                agenda.put(new JSONObject().put("time","17:40").put("title",title));
            }
            for(int i=1;i<19;i+=2) sample.getJSONObject("days").put(fixtureDay.withDayOfMonth(i).toString(),dayPlan);
            for(int[] size : new int[][]{{200,184},{380,220},{220,400},{400,400}}){
                runOnMainSync(()->view.set(MonthWidget.build(c,fixtureDay,sample,size[0],size[1]).apply(c,null)));
                check(((ViewGroup)view.get().findViewById(R.id.month_weeks)).getChildCount()==6,"Six-week month truncated");
                runOnMainSync(()->savePreview(c,view.get(),size[0],size[1],"month-"+size[0]+"x"+size[1]));
                ViewGroup weeks=view.get().findViewById(R.id.month_weeks);
                check(weeks.getChildAt(5).getHeight()>0,"Last week has zero height");
                if(size[0]==400) {
                    View panel=view.get().findViewById(R.id.month_agenda);
                    check(panel.getTop() >= weeks.getBottom(),"Square calendar needs a full-width agenda below the grid");
                    check(panel.getWidth() > ZovWidget.dp(c,350),"Square agenda too narrow");
                    check(visibleText(panel).contains("Линейная алгебра"),"First event lost on resize");
                }
                boolean expanded=size[0]>300 || size[1]>300;
                check((view.get().findViewById(R.id.month_agenda).getVisibility()==View.VISIBLE)==expanded,"Month agenda resize failed");
            }
            String snapshot=c.getSharedPreferences("widgets",Context.MODE_PRIVATE).getString("items","[]");
            check(snapshot.contains("Кожухарь")&&snapshot.contains("Корпус В-86"),"WebView did not extract calendar details");
            // Fixtures exercise long titles, two subgroups, narrow widgets and large system text.
            JSONArray fixtures=new JSONArray(snapshot);
            fixtures.put(new org.json.JSONObject().put("kind","event").put("id","preview-long").put("date",date).put("time","23:40")
                .put("title","Линейная алгебра и аналитическая геометрия · лекция").put("location","Корпус В-86 · ауд. К-7").put("teacher","Тишаева И. Р."));
            fixtures.put(new org.json.JSONObject().put("kind","event").put("id","preview-lab").put("date",date).put("time","23:50")
                .put("title","Физика · лабораторная").put("location","Ауд. В-321 / В-324").put("teacher","1-я п/г · Санжаровский, В-321\n2-я п/г · Савинов, В-324"));
            ZovWidget.replace(c,fixtures);
            preview(c,false,320,440,"today");preview(c,true,320,540,"agenda");
            preview(c,true,180,200,"narrow");preview(c,true,320,150,"compact");
            android.content.res.Configuration config=new android.content.res.Configuration(c.getResources().getConfiguration());config.fontScale=1.3f;
            preview(c.createConfigurationContext(config),true,320,440,"large-text");
            js("B.setShadOver(5,{w:{date:'"+date+"',from:'18:00'},h:{date:'"+date+"'}});true");Thread.sleep(500);
            for(int mode=0;mode<StudyWidget.TYPES.length;mode++){
                final int kind=mode;AtomicReference<View> study=new AtomicReference<>();
                runOnMainSync(()->{View w=StudyWidget.buildViews(c,kind,320,440).apply(c,null);int width=Math.round(320*c.getResources().getDisplayMetrics().density),height=Math.round(440*c.getResources().getDisplayMetrics().density);w.measure(View.MeasureSpec.makeMeasureSpec(width,View.MeasureSpec.EXACTLY),View.MeasureSpec.makeMeasureSpec(height,View.MeasureSpec.EXACTLY));w.layout(0,0,width,height);study.set(w);
                    try{android.graphics.Bitmap b=android.graphics.Bitmap.createBitmap(width,height,android.graphics.Bitmap.Config.ARGB_8888);w.draw(new android.graphics.Canvas(b));try(java.io.FileOutputStream out=new java.io.FileOutputStream(new java.io.File(c.getExternalFilesDir(null),"study-"+kind+".png"))){b.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);}b.recycle();}catch(Exception e){throw new RuntimeException(e);}});
                check(visibleText(study.get()).contains("ШАД"),"Study widget title missing");
                check(!((TextView)study.get().findViewById(R.id.study_label)).getText().toString().isEmpty(),"Study widget snapshot not loaded");
            }
            js("B.put('h_widgettest',{id:'widgettest',name:'Прогулка',created:B.today()});true");
            String habitDate=js("B.today()").replace("\"","");
            JSONObject queued=new JSONObject().put("id","widgettest").put("date",habitDate)
                .put("checked",true).put("token","legacy-mark");
            c.getSharedPreferences("widgets",Context.MODE_PRIVATE).edit()
                .putString("habitQueue",new JSONObject().put(habitDate+"/widgettest",queued).toString()).commit();
            check(HabitWidget.pending(c).length()==1,"Upgrade fixture needs a queued habit mark");
            for(RetiredTrackerWidget provider:new RetiredTrackerWidget[]{new HabitWidget(),new AlbertsWidget(),new BookmarkWidget()}){
                android.content.ComponentName component = new android.content.ComponentName(c,provider.getClass());
                check(WidgetKind.find(component,c.getPackageName())==null,"Retired widget still offered in preferences");
                check(AppWidgetManager.getInstance(c).getInstalledProviders().stream().noneMatch(info->component.equals(info.provider)),
                    "Retired widget still offered on the home screen");
                AtomicReference<View> retiredView=new AtomicReference<>();
                runOnMainSync(()->retiredView.set(provider.views(c).apply(c,null)));
                check(visibleText(retiredView.get()).trim().equals("Открыть Зов леса"),"Retired widget still shows tracker data");
                js("location.hash='#/notes';B.render(true);true");
                runOnMainSync(()->retiredView.get().performClick());
                for(int i=0;i<30 && !"true".equals(js("location.hash==='#/"+provider.destination()+"'"));i++)Thread.sleep(100);
                check("true".equals(js("location.hash==='#/"+provider.destination()+"'")),"Retired widget shortcut did not open the app");
            }
            for(int i=0;i<60 && HabitWidget.pending(c).length()>0;i++)Thread.sleep(100);
            check(HabitWidget.pending(c).length()==0,"Legacy habit mark not acknowledged");
            check("true".equals(js("!!B.day(B.today()).h.widgettest && !!JSON.parse(localStorage.getItem('bamboo-docs'))['d_'+B.today()].h.widgettest")),
                "Legacy widget mark not persisted by the diary");
            ZovWidget.open(c,"page","habits","").send();
            for(int i=0;i<30 && !"true".equals(js("location.hash==='#/today'"));i++)Thread.sleep(100);
            check("true".equals(js("location.hash==='#/today'")),"Legacy habits shortcut did not open Today");
            ZovWidget.open(c,"albertsLog","book",habitDate).send();
            for(int i=0;i<30 && !"true".equals(js("location.hash==='#/study/shad'"));i++)Thread.sleep(100);
            check("true".equals(js("location.hash==='#/study/shad' && !B.$('#albertsPage')")),"Legacy reading shortcut did not open study");
            ZovWidget.open(c,"task","nativecheck",date).send();
            for(int i=0;i<30 && !"true".equals(js("B.$('#acEditor')?.elements.title.value==='Native task'"));i++)Thread.sleep(100);
            check("true".equals(js("location.hash==='#/today'&&B.$('#acEditor')?.elements.title.value==='Native task'")),"Reminder could not open a task from Today");
            check("true".equals(js("(()=>{const nav=B.$('#bottom'),style=getComputedStyle(nav);"
                +"const widths=[...nav.children].map(el=>el.getBoundingClientRect().width);"
                +"const available=nav.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);"
                +"return [...nav.children].map(el=>el.textContent.trim()).join('·')==='Сегодня·Заметки·Календарь·Доска·Ещё'"
                +"&& widths.every(width=>Math.abs(width-available/5)<1);})()")),
                "Bottom navigation must fill five equally sized slots");
            check(c.getPackageManager().getApplicationIcon(c.getPackageName()) instanceof android.graphics.drawable.AdaptiveIconDrawable,"Launcher icon is not adaptive");
            java.io.File installed=new java.io.File(c.getApplicationInfo().sourceDir);
            AppUpdater.validate(activity,installed,AppUpdater.hash(installed),c.getPackageManager().getPackageInfo(c.getPackageName(),0).versionCode);
            boolean rejected=false;try{AppUpdater.validate(activity,installed,"0".repeat(64),5);}catch(Exception expected){rejected=true;}check(rejected,"Wrong update digest accepted");
            js("window.ZovReminder.postMessage(JSON.stringify({op:'clear'}));true");Thread.sleep(300);
            check(!c.getSharedPreferences("widgets",Context.MODE_PRIVATE).contains("habits") && HabitWidget.pending(c).length()==0,"Habit snapshot not cleared");
            check(!c.getSharedPreferences("widgets",Context.MODE_PRIVATE).contains("study"),"Study snapshot not cleared");
            check(c.getSharedPreferences("widgets",Context.MODE_PRIVATE).getString("items","[]").equals("[]"),"Widget private snapshot not cleared");
            check(new JSONArray(c.getSharedPreferences("reminders",Context.MODE_PRIVATE).getString("schedule","[]")).length()==0,"Reminder schedule not cleared");
            ReminderScheduler.replace(c,new JSONArray(schedule));
            c.startActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            // Finish is asynchronous; destroy the renderer explicitly so no browser
            // timer can deliver the notifications under test.
            runOnMainSync(()->{web.stopLoading();web.destroy();activity.finishAndRemoveTask();});
            check(activity.isFinishing(),"Activity must be closing before alarm delivery");
            long deadline=System.currentTimeMillis()+110000;boolean task=false,event=false,focus=false;
            while(System.currentTimeMillis()<deadline){
                for(android.service.notification.StatusBarNotification n:c.getSystemService(NotificationManager.class).getActiveNotifications()) {
                    task|=n.getTag()!=null&&n.getTag().startsWith("task/nativecheck/");
                    event|=n.getTag()!=null&&n.getTag().startsWith("event/nativeevent/");
                    focus|=n.getTag()!=null&&n.getTag().startsWith("page/board/focus/");
                }
                if(task&&event&&focus)break;Thread.sleep(1000);
            }
            check(task&&event,"Task/event notification was not delivered with Activity in background");
            check(focus,"Focus completion was not delivered after the WebView closed");
            ZovWidget.clear(c);ReminderScheduler.replace(c,new JSONArray());
            checkLegacyFocusAlarmRecovery(c);
            check(!ReminderScheduler.validTarget("page","bad/page",""),"Invalid navigation accepted");
            check(ReminderScheduler.validTarget("event","planner/native_task-42",date),
                "A converted planner task cannot receive a calendar reminder");
            check(!ReminderScheduler.validTarget("event","planner/../native_task",date),
                "Invalid planner event identifier accepted");
            check(!ReminderScheduler.validTarget("task","planner/native_task-42",date),
                "Planner event identifier accepted as an ordinary task");
            check(!ReminderScheduler.validTarget("shad","../5",date),"Invalid SHAD id accepted");
            result.putString("stream","PASS: WebView bridge, task/event background notifications, native widgets, live forest and offline habit actions, private snapshot cleanup\n");
            finish(Activity.RESULT_OK,result);
        } catch(Throwable e) {result.putString("stream","FAIL: "+e+"\n");finish(Activity.RESULT_CANCELED,result);}
    }
}
