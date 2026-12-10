package org.biovision.zovlesa;

import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.widget.RemoteViews;
import java.time.LocalDate;
import static org.biovision.zovlesa.WidgetPalette.Field.*;

enum WidgetKind {
    MONTH("Календарь на месяц",MonthWidget.class,240,BACKGROUND,TITLE,DATE,WEEKDAY,DAY,OUTSIDE,WidgetPalette.Field.TODAY,TODAY_BG,
        BUSY,BUSY_DOT,AGENDA_BG,AGENDA_EMPTY,AGENDA_DATE,AGENDA_TIME,AGENDA_NAME),
    TODAY_LIST("Дела на сегодня",TodayWidget.class,230,agenda()),
    AGENDA("Ближайшие события",AgendaWidget.class,230,agenda());

    final String label;
    final Class<? extends AppWidgetProvider> provider;
    final WidgetPalette.Field[] fields;
    final int height;
    WidgetKind(String label,Class<? extends AppWidgetProvider> provider,int height,WidgetPalette.Field... fields){
        this.label=label;this.provider=provider;this.height=height;this.fields=fields;
    }
    private static WidgetPalette.Field[] agenda(){
        return new WidgetPalette.Field[]{BACKGROUND,ICON,TITLE,DATE,CARD,NAME,TIME,PLACE,TEACHER,
            ACTIVE_CARD,ACTIVE_NAME,ACTIVE_TIME,ACTIVE_PLACE,ACTIVE_TEACHER,EMPTY,LINK};
    }
    static WidgetKind find(ComponentName component,String packageName){
        if(component==null||!packageName.equals(component.getPackageName()))return null;
        for(WidgetKind kind:values())if(kind.provider.getName().equals(component.getClassName()))return kind;
        return null;
    }
    ComponentName component(Context context){return new ComponentName(context,provider);}
    RemoteViews preview(Context c,int instance,int width,int height,WidgetPalette colors){
        return switch(this){
            case MONTH -> MonthWidget.build(c,LocalDate.now(),MonthWidget.snapshot(c),width,height,colors);
            case TODAY_LIST,AGENDA -> ZovWidget.buildViews(c,this==AGENDA,width,height,colors);
        };
    }

    void refresh(Context c){
        switch(this){
            case MONTH -> MonthWidget.refresh(c);
            default -> ZovWidget.refresh(c);
        }
    }
}
