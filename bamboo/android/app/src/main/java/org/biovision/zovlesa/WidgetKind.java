package org.biovision.zovlesa;

import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.widget.RemoteViews;
import java.time.LocalDate;
import static org.biovision.zovlesa.WidgetPalette.Field.*;

enum WidgetKind {
    MONTH("Календарь на месяц",MonthWidget.class,0,240,BACKGROUND,TITLE,DATE,WEEKDAY,DAY,OUTSIDE,WidgetPalette.Field.TODAY,TODAY_BG,
        BUSY,BUSY_DOT,AGENDA_BG,AGENDA_EMPTY,AGENDA_DATE,AGENDA_TIME,AGENDA_NAME),
    TODAY_LIST("Дела на сегодня",TodayWidget.class,0,230,agenda()),
    AGENDA("Ближайшие события",AgendaWidget.class,0,230,agenda()),
    FOREST("Лес фокуса",ForestWidget.class,0,208,CARD,STATUS,DETAIL,CLOCK,PAUSED_CLOCK,ARROW,REFRESH,REFRESH_BG,
        SKY,CLOUDS,STAR,SUN,RIDGE,GRASS,TREES,SHADE),
    TIMER("Фокус",FocusWidget.class,0,165,BACKGROUND,ICON,TITLE,CLOCK,DETAIL),
    HABITS("Привычки",HabitWidget.class,0,230,BACKGROUND,ICON,TITLE,DATE,CARD,NAME,CHECK,ENTRY,
        ACTIVE_CARD,ACTIVE_NAME,HALF,DONE,ACTIVE_ENTRY,EMPTY,LINK),
    SHAD_TODAY("ШАД сегодня",ShadTodayWidget.class,StudyWidget.TODAY,232,study()),
    SHAD_WEEK("ШАД на неделю",ShadWeekWidget.class,StudyWidget.WEEK,232,study()),
    SHAD_PROGRESS("Прогресс ШАДа",ShadProgressWidget.class,StudyWidget.COURSE,232,study()),
    READING("Альбертс",AlbertsWidget.class,StudyWidget.ALBERTS,232,study()),
    BOOKMARK("Закладка Альбертса",BookmarkWidget.class,StudyWidget.BOOKMARK,210,study());

    final String label;
    final Class<? extends AppWidgetProvider> provider;
    final WidgetPalette.Field[] fields;
    final int mode,height;
    WidgetKind(String label,Class<? extends AppWidgetProvider> provider,int mode,int height,WidgetPalette.Field... fields){
        this.label=label;this.provider=provider;this.mode=mode;this.height=height;this.fields=fields;
    }
    private static WidgetPalette.Field[] agenda(){
        return new WidgetPalette.Field[]{BACKGROUND,ICON,TITLE,DATE,CARD,NAME,TIME,PLACE,TEACHER,
            ACTIVE_CARD,ACTIVE_NAME,ACTIVE_TIME,ACTIVE_PLACE,ACTIVE_TEACHER,EMPTY,LINK};
    }
    private static WidgetPalette.Field[] study(){
        return new WidgetPalette.Field[]{BACKGROUND,ICON,TITLE,DATE,METRIC,VALUE,CAPTION,PROGRESS,TRACK,
            CARD,NAME,TIME,PLACE,ACTIVE_CARD,ACTIVE_NAME,ACTIVE_TIME,ACTIVE_PLACE,EMPTY,LINK};
    }
    static WidgetKind find(ComponentName component,String packageName){
        if(component==null||!packageName.equals(component.getPackageName()))return null;
        for(WidgetKind kind:values())if(kind.provider.getName().equals(component.getClassName()))return kind;
        return null;
    }
    ComponentName component(Context context){return new ComponentName(context,provider);}
    int sample(WidgetPalette.Field field){
        if(this==TIMER)return switch(field){
            case BACKGROUND->0xFF173F34;case TITLE->0xFFD3E2CB;case ICON->0xFF639A6E;default->field.sample;
        };
        if(this==FOREST)return switch(field){
            case CARD->0xE01B332B;case DETAIL,CLOCK->0xFFF4F7E5;default->field.sample;
        };
        return (this==BOOKMARK||this==READING)&&field==BACKGROUND?0xFFF1E6D2:field.sample;
    }

    RemoteViews preview(Context c,int instance,int width,int height,WidgetPalette colors){
        return switch(this){
            case MONTH -> MonthWidget.build(c,LocalDate.now(),MonthWidget.snapshot(c),width,height,colors);
            case TODAY_LIST,AGENDA -> ZovWidget.buildViews(c,this==AGENDA,width,height,colors);
            case FOREST -> ForestWidget.views(c,ForestWidget.snapshot(c),System.currentTimeMillis(),width,height,colors);
            case TIMER -> FocusWidget.views(c,height,colors);
            case HABITS -> HabitWidget.buildViews(c,instance,width,height,colors);
            default -> StudyWidget.buildViews(c,mode,width,height,colors);
        };
    }

    void refresh(Context c){
        switch(this){
            case MONTH -> MonthWidget.refresh(c);
            case FOREST -> ForestWidget.refresh(c);
            default -> ZovWidget.refresh(c);
        }
    }
}
