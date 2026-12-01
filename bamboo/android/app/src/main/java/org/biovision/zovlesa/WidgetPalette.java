package org.biovision.zovlesa;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.os.Build;
import android.widget.RemoteViews;
import java.util.EnumMap;

final class WidgetPalette {
    enum Field {
        BACKGROUND("Фон виджета",0xFFFBF8EF), TITLE("Заголовок",0xFF20392F), DATE("Дата",0xFF52665B),
        ICON("Значок",0xFF275841), EMPTY("Текст пустого виджета",0xFF52665B), LINK("Ссылка внизу",0xFF275841),
        CARD("Фон карточки",0xFFEFEEE4), NAME("Название в карточке",0xFF20392F), TIME("Время или метка карточки",0xFF275841),
        PLACE("Место или описание",0xFF52665B), TEACHER("Преподаватель",0xFF52665B),
        ACTIVE_CARD("Фон выделенной карточки",0xFF254F40), ACTIVE_NAME("Название в выделенной карточке",0xFFFFFCF2),
        ACTIVE_TIME("Время или метка выделенной карточки",0xFFDAE9D6),
        ACTIVE_PLACE("Место или описание выделенной карточки",0xFFDAE9D6),
        ACTIVE_TEACHER("Преподаватель в выделенной карточке",0xFFDAE9D6),
        CHECK("Значок привычки без отметки",0xFF20392F), HALF("Значок частичного выполнения",0xFFFFFCF2),
        DONE("Значок выполненной привычки",0xFFFFFCF2), ENTRY("Ссылка на запись привычки",0xFF52665B),
        ACTIVE_ENTRY("Ссылка на запись выполненной привычки",0xFFFFFCF2),
        METRIC("Фон блока прогресса",0xFFE6EBD9), VALUE("Число прогресса",0xFF20392F), CAPTION("Подпись прогресса",0xFF52665B),
        PROGRESS("Заполненная часть шкалы",0xFF275841), TRACK("Незаполненная часть шкалы",0xFFBFC8B9),
        WEEKDAY("Дни недели",0xFF52665B), DAY("Даты без событий",0xFF20392F), OUTSIDE("Даты соседнего месяца",0xFF81877C),
        TODAY("Число сегодняшнего дня",0xFFFFFCF2), TODAY_BG("Круг сегодняшнего дня",0xFFB55032),
        BUSY("Даты с событиями",0xFF275841), BUSY_DOT("Точка под датой с событиями",0xFFA34F32),
        AGENDA_BG("Фон расписания",0xFF254F40), AGENDA_EMPTY("Текст пустого расписания",0xFFDAE9D6),
        AGENDA_DATE("Заголовки дат в расписании",0xFFD2E1C1), AGENDA_TIME("Время в расписании",0xFFD5E2BB),
        AGENDA_NAME("Названия в расписании",0xFFFFFCF2),
        CLOCK("Таймер",0xFFFFFCF2), PAUSED_CLOCK("Таймер на паузе",0xFFF4F7E5), DETAIL("Детали",0xFFDEEBDA),
        STATUS("Статус сеанса",0xFFBCD6A6), ARROW("Стрелка перехода",0xFFBED6A7),
        REFRESH("Значок обновления",0xFFF4F7E5), REFRESH_BG("Фон кнопки обновления",0xC01B322D),
        SKY("Небо",0xFF427FA6), CLOUDS("Облака",0xFFF6F7ED), STAR("Звёзды",0xFFE2EFFA), SUN("Солнце",0xFFFFF8DB),
        RIDGE("Хребет",0xFFE6EBDA), GRASS("Поляна",0xFF778E52), TREES("Деревья",0xFFE2E8CD), SHADE("Тени деревьев",0xFF152220);
        final String label;
        final int sample;
        Field(String label,int sample){this.label=label;this.sample=sample;}
    }

    private final EnumMap<Field,Integer> colors=new EnumMap<>(Field.class);
    int color(Field field,int fallback){return colors.getOrDefault(field,fallback);}
    boolean has(Field field){return colors.containsKey(field);}
    void change(Field field,int value){colors.put(field,value);}
    void reset(Field field){colors.remove(field);}
    void reset(){colors.clear();}

    private static SharedPreferences prefs(Context c){return c.getSharedPreferences("widget_colors",Context.MODE_PRIVATE);}
    private static String key(int id,Field field){return id+":"+field.name();}
    static WidgetPalette read(Context c,int id){
        WidgetPalette result=new WidgetPalette();
        SharedPreferences store=prefs(c);
        for(Field field:Field.values()){
            String key=key(id,field);
            if(store.contains(key))result.change(field,store.getInt(key,field.sample));
        }
        return result;
    }
    void save(Context c,int id){
        SharedPreferences.Editor editor=prefs(c).edit();
        for(Field field:Field.values()){
            String key=key(id,field);
            if(has(field))editor.putInt(key,colors.get(field));else editor.remove(key);
        }
        editor.commit();
    }
    static void remove(Context c,int[] ids){
        SharedPreferences.Editor editor=prefs(c).edit();
        for(int id:ids)for(Field field:Field.values())editor.remove(key(id,field));
        editor.apply();
    }

    void text(RemoteViews v,int id,Field f){text(v,id,f,f.sample);}
    void text(RemoteViews v,int id,Field f,int fallback){v.setTextColor(id,color(f,fallback));}

    void icon(Context c,RemoteViews v,int id,int resource){
        if(!has(Field.ICON)){v.setImageViewResource(id,resource);return;}
        var icon=c.getDrawable(resource).mutate();
        icon.setTint(color(Field.ICON,Field.ICON.sample));
        int width=Math.max(1,icon.getIntrinsicWidth()),height=Math.max(1,icon.getIntrinsicHeight());
        var bitmap=android.graphics.Bitmap.createBitmap(width,height,android.graphics.Bitmap.Config.ARGB_8888);
        icon.setBounds(0,0,width,height);
        icon.draw(new android.graphics.Canvas(bitmap));
        v.setImageViewBitmap(id,bitmap);
    }

    void surface(RemoteViews v,int id,Field f,int drawable){
        v.setInt(id,"setBackgroundResource",drawable);
        if(Build.VERSION.SDK_INT>=31){
            ColorStateList tint=has(f)?ColorStateList.valueOf(colors.get(f)):null;
            v.setColorStateList(id,"setBackgroundTintList",tint);
        }else if(has(f))v.setInt(id,"setBackgroundColor",colors.get(f));
    }
    void header(RemoteViews v,int background){
        surface(v,R.id.widget_root,Field.BACKGROUND,background);
        text(v,R.id.widget_title,Field.TITLE);text(v,R.id.widget_date,Field.DATE);
        text(v,R.id.widget_empty,Field.EMPTY);text(v,R.id.widget_open,Field.LINK);
    }
    void row(RemoteViews row,boolean active){
        surface(row,R.id.widget_row,active?Field.ACTIVE_CARD:Field.CARD,active?R.drawable.widget_card_active:R.drawable.widget_card);
        text(row,R.id.widget_event_title,active?Field.ACTIVE_NAME:Field.NAME);
        text(row,R.id.widget_time,active?Field.ACTIVE_TIME:Field.TIME);
        text(row,R.id.widget_location,active?Field.ACTIVE_PLACE:Field.PLACE);
        text(row,R.id.widget_teacher,active?Field.ACTIVE_TEACHER:Field.TEACHER);
    }
}
