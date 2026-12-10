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
import org.json.JSONException;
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
        String ready="document.readyState==='complete'&&!!window.B?.views?.today&&!!window.B?.alberts?.book";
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

    private void checkTheme(String theme, int color) throws Exception {
        check("true".equals(js("window.ZovTheme.set(" + JSONObject.quote(theme)
                + ");window.ZovTheme.current()===" + JSONObject.quote(theme))), "Web theme did not change");
        for (int attempt = 0; attempt < 30; attempt++) {
            AtomicReference<Boolean> matching = new AtomicReference<>(false);
            runOnMainSync(() -> {
                android.graphics.drawable.Drawable background = ((View) web.getParent()).getBackground();
                matching.set(background instanceof android.graphics.drawable.ColorDrawable
                        && ((android.graphics.drawable.ColorDrawable) background).getColor() == color);
            });
            if (matching.get()) return;
            Thread.sleep(100);
        }
        throw new AssertionError("Android system bar background did not switch to " + theme);
    }

    private void checkCalendarReminder(Context context) throws Exception {
        String created = js("(()=>{const day=B.add(B.today(),2), title='Calendar reminder '+Date.now();"
                +"B.calendarView.selectDate(day);location.hash='#/calendar';B.render(true);"
                +"B.acts.acMode({dataset:{v:'day'}});"
                +"const cell=B.$('[data-all=\"'+day+'\"]');"
                + "if(!cell.querySelector('.ac-all-new'))B.$('.ac-axis-label').click();"
                +"B.$('[data-all=\"'+day+'\"] .ac-all-new').click();"
                +"const form=B.$('#acEditor');"
                +"const taskType=form?.querySelector('[data-act=acType][data-v=task]');"
                +"if(!taskType)return 'All-day button did not open the touch editor';"
                +"taskType.click();form.elements.title.value=title;form.querySelector('details.entry-extra').open=true;"
                +"form.elements.absoluteReminder.value=day+'T09:00';form.requestSubmit();"
                +"const task=B.tasks().find(t=>t.title===title);return task?[task.id,day,task.due,task.time]:form.querySelector('.ac-error').textContent;})()");
        check(created != null && created.startsWith("["), "All-day editor did not create a reminder: " + created);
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
                +"&&getComputedStyle(B.$('#topbar')).display!=='none'&&!B.$('#bottom')"
                +"&&full.clientHeight>dayPreview.height&&Math.abs(full.scrollTop-dayPreview.top)<2;})()")),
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

    private boolean hasReminder(JSONArray schedule,String kind,String id) throws JSONException {
        for (int i=0;i<schedule.length();i++) {
            JSONObject item=schedule.getJSONObject(i);
            if (kind.equals(item.optString("kind")) && id.equals(item.optString("id"))) return true;
        }
        return false;
    }

    private void checkRetiredReminders(Context c) throws Exception {
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        android.content.SharedPreferences store = c.getSharedPreferences("reminders",Context.MODE_PRIVATE);
        String previous = store.getString("schedule","[]");
        String previousDelivered = store.getString("delivered","{}");
        String previousRetired = store.getString("retiredTargets","[]");
        String due = LocalDateTime.now().minusMinutes(1).format(DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm"));
        String future = LocalDateTime.now().plusDays(1).format(DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm"));
        String retired = "mirea-native-fixture", alias = "retired-alias-fixture", ordinary = alias+"-ordinary";
        String retiredTask = "retired-task-fixture";
        String retiredTag = "event/"+retired+"/"+due+"/0", aliasTag = "event/"+alias+"/"+future+"/0";
        String retiredTaskTag="task/"+retiredTask+"/"+future+"/0";
        JSONObject prototype = new JSONObject().put("kind","event").put("before",0).put("title","Тестовое событие");
        JSONArray legacy = new JSONArray()
            .put(new JSONObject(prototype.toString()).put("id",retired).put("start",due).put("date",due.substring(0,10)))
            .put(new JSONObject(prototype.toString()).put("id",alias).put("start",future).put("date",future.substring(0,10)))
            .put(new JSONObject(prototype.toString()).put("id",ordinary).put("start",due).put("date",due.substring(0,10)))
            .put(new JSONObject(prototype.toString()).put("kind","task").put("id",retiredTask).put("start",future).put("date",future.substring(0,10)))
            .put(new JSONObject(prototype.toString()).put("kind","task").put("id",alias).put("start",due).put("date",due.substring(0,10)));
        try {
            store.edit().putString("schedule",legacy.toString()).commit();
            android.app.Notification old = new android.app.Notification.Builder(c,"reminders")
                .setSmallIcon(R.drawable.zov_notification).setContentTitle("Предыдущее уведомление").build();
            manager.notify(retiredTag,0,old);
            manager.notify(aliasTag,0,old);
            manager.notify(retiredTaskTag,0,old);
            new ReminderReceiver().onReceive(c,new Intent(Intent.ACTION_MY_PACKAGE_REPLACED));
            JSONArray afterUpgrade = new JSONArray(store.getString("schedule","[]"));
            check(!hasReminder(afterUpgrade,"event",retired) && hasReminder(afterUpgrade,"event",ordinary)
                && hasReminder(afterUpgrade,"event",alias) && hasReminder(afterUpgrade,"task",retiredTask),
                "Upgrade must remove only notifications in the known retired namespace");
            ReminderScheduler.retireTargets(c,new JSONArray().put(alias),new JSONArray().put(retiredTask));
            ReminderScheduler.refresh(c);
            JSONArray afterSync = new JSONArray(store.getString("schedule","[]"));
            check(!hasReminder(afterSync,"event",alias) && !hasReminder(afterSync,"task",retiredTask)
                && hasReminder(afterSync,"event",ordinary) && hasReminder(afterSync,"task",alias),
                "The WebView must retire only exact old targets from the stored schedule");
            boolean keptEvent = false, keptTask = false, oldVisible = false;
            for (int attempt=0;attempt<30;attempt++) {
                keptEvent=false;
                keptTask=false;
                oldVisible=false;
                for (var notification : manager.getActiveNotifications()) {
                    String tag = notification.getTag();
                    oldVisible |= retiredTag.equals(tag) || aliasTag.equals(tag) || retiredTaskTag.equals(tag);
                    keptEvent |= tag != null && tag.startsWith("event/"+ordinary+"/");
                    keptTask |= tag != null && tag.startsWith("task/"+alias+"/");
                }
                if (keptEvent && keptTask && !oldVisible) break;
                Thread.sleep(100);
            }
            check(!oldVisible,"A retired event notification is still visible");
            check(keptEvent && keptTask,"Ordinary event and task reminders must still be delivered after retirement");
        } finally {
            manager.cancelAll();
            store.edit().putString("schedule",previous).putString("delivered",previousDelivered)
                .putString("retiredTargets",previousRetired).apply();
            ReminderScheduler.refresh(c);
        }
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
            check(text.contains("Корпус Главный")&&text.contains("215")&&text.contains("Ирина Н."),"Calendar details missing from rendered widget");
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
            checkTheme("dark", 0xff080808);
            checkTheme("gray", 0xff181818);
            checkTheme("light", 0xffffffff);
            check("true".equals(js("(()=>{const day=B.add(B.today(),-1);"
                +"B.saveDay(day,{notebook:'Прежняя личная запись'});"
                +"B.saveTask(B.newTask({id:'nativetoday',title:'Дело дня',due:B.today()}));"
                +"location.hash='#/today';B.render(true);"
                +"const today=!!B.$('.day-agenda')&&!B.$('[data-act=focusStartCard]');"
                +"B.acts.dayNotes({dataset:{act:'dayNotes',d:day}});"
                +"const note=B.$('.day-notes-editor .note-editor-input')?.textContent==='Прежняя личная запись';"
                +"B.closeSheet();B.put('t_nativetoday',null,true);return today&&note;})()")),"Updated Today did not open an existing personal diary entry");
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
            checkRetiredReminders(c);
            checkCalendarReminder(c);
            checkCalendarFullscreen(activity);
            String start=LocalDateTime.now().plusSeconds(90).withSecond(0).withNano(0).format(DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm"));
            String date=start.substring(0,10);
            c.getSystemService(NotificationManager.class).cancelAll();
            checkWidgetColors(c);
            js("B.put('t_nativecheck',{id:'nativecheck',title:'Native task',due:'"+date+"',remind:{at:'"+start+"'}});"
                +"B.put('e_nativeevent',{id:'nativeevent',title:'Рабочая встреча',building:'Главный',room:'215',teacher:'Ирина Н.',start:'"+start+"',end:'"+LocalDateTime.parse(start).plusHours(1)+"',alerts:[0]});true");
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
            check(snapshot.contains("Ирина Н.")&&snapshot.contains("Корпус Главный"),"WebView did not extract calendar details");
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
                check(visibleText(retiredView.get()).trim().equals("Открыть «не хуйня»"),"Retired widget still shows tracker data");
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
            js("location.hash='#/notes';B.render(true);true");
            ZovWidget.open(c,"albertsLog","book",habitDate).send();
            for(int i=0;i<30 && !"true".equals(js("location.hash==='#/today'"));i++)Thread.sleep(100);
            check("true".equals(js("location.hash==='#/today' && !B.$('#albertsPage')")),"Legacy reading shortcut did not open Today");
            ZovWidget.open(c,"task","nativecheck",date).send();
            for(int i=0;i<30 && !"true".equals(js("B.$('#acEditor')?.elements.title.value==='Native task'"));i++)Thread.sleep(100);
            check("true".equals(js("location.hash==='#/today'&&B.$('#acEditor')?.elements.title.value==='Native task'")),"Reminder could not open a task from Today");
            check("true".equals(js("(()=>{const nav=B.$('#app-tabs'),row=B.$('#app-navigation'),button=B.$('.nav-toggle');"
                +"const tabs=[...nav.querySelectorAll('a')],editor=B.$('#acEditor');"
                +"const initial=tabs[0].textContent===B.todayDateLabel()&&tabs.slice(1).map(a=>a.textContent).join('·')==='Заметки·Календарь·Доска·ШАД'&&!!row.querySelector('a[href='+JSON.stringify('#/search')+']')&&!B.$('#side')&&!B.$('#bottom');"
                +"B.acts.navToggle();const hidden=row.hidden&&button.getAttribute('aria-expanded')==='false';"
                +"B.acts.navToggle();return initial&&hidden&&!row.hidden&&button.getBoundingClientRect().height>=44"
                +"&&editor===B.$('#acEditor');})()")),
                "Top navigation must stay accessible and preserve the open editor");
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
            long deadline=System.currentTimeMillis()+110000;boolean task=false,event=false;
            while(System.currentTimeMillis()<deadline){
                for(android.service.notification.StatusBarNotification n:c.getSystemService(NotificationManager.class).getActiveNotifications()) {
                    task|=n.getTag()!=null&&n.getTag().startsWith("task/nativecheck/");
                    event|=n.getTag()!=null&&n.getTag().startsWith("event/nativeevent/");
                }
                if(task&&event)break;Thread.sleep(1000);
            }
            check(task&&event,"Task/event notification was not delivered with Activity in background");
            ZovWidget.clear(c);ReminderScheduler.replace(c,new JSONArray());
            check(!ReminderScheduler.validTarget("page","board/focus",""),"Retired focus destination accepted");
            for (String widget : new String[]{"FocusWidget","ForestWidget","ShadTodayWidget","ShadWeekWidget","ShadProgressWidget"}) {
                var component = new android.content.ComponentName(c.getPackageName(),c.getPackageName()+"."+widget);
                check(AppWidgetManager.getInstance(c).getInstalledProviders().stream().noneMatch(info->component.equals(info.provider)),
                    "Retired widget still offered on the home screen");
            }
            check(!ReminderScheduler.validTarget("page","bad/page",""),"Invalid navigation accepted");
            check(ReminderScheduler.validTarget("event","planner/native_task-42",date),
                "A converted planner task cannot receive a calendar reminder");
            check(!ReminderScheduler.validTarget("event","planner/../native_task",date),
                "Invalid planner event identifier accepted");
            check(!ReminderScheduler.validTarget("task","planner/native_task-42",date),
                "Planner event identifier accepted as an ordinary task");
            check(!ReminderScheduler.validTarget("shad","5",date),"Retired study widget target accepted");
            check(!ReminderScheduler.validTarget("page","study/shad",date),"Retired study page target accepted");
            result.putString("stream","PASS: WebView bridge, task/event background notifications, native widgets and offline habit actions, private snapshot cleanup\n");
            finish(Activity.RESULT_OK,result);
        } catch(Throwable e) {result.putString("stream","FAIL: "+e+"\n");finish(Activity.RESULT_CANCELED,result);}
    }
}
