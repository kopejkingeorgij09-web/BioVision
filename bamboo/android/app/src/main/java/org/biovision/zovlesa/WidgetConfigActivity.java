package org.biovision.zovlesa;

import android.app.Activity;
import android.app.AlertDialog;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Context;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.InputFilter;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.GridLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.EnumMap;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class WidgetConfigActivity extends Activity {
    private static final String MANAGE = "org.biovision.zovlesa.MANAGE_WIDGET_COLORS";
    private static final int PAPER=0xFF14221A, PANEL=0xFF20352A, BORDER=0xFF3A5547;
    private static final int INK=0xFFF1F6EC, MUTED=0xFFAEC1B2, ACCENT=0xFFBDE0AA;
    private static final int[] SWATCHES={0xFFFDFBF1,0xFFC9DED1,0xFF8CBE98,0xFF1F5A45,0xFF12352D,
        0xFFE1DCA4,0xFFF3BA71,0xFFD87B54,0xFF893C32,0xFF45362A,
        0xFFBBD8F0,0xFF5985AE,0xFF345573,0xFF202C50,0xFF161E2F,
        0xFFDFC4E3,0xFFBA89C3,0xFF7C569B,0xFF553458,0xFF191A1E};
    private final EnumMap<WidgetPalette.Field,TextView> swatches=new EnumMap<>(WidgetPalette.Field.class);
    private WidgetPalette colors;
    private WidgetKind kind;
    private AppWidgetManager manager;
    private FrameLayout preview;
    private int id=AppWidgetManager.INVALID_APPWIDGET_ID, previewWidth, previewHeight, lightMode;
    private boolean fromSettings;

    static void open(Context c){c.startActivity(new Intent(c,WidgetConfigActivity.class).setAction(MANAGE));}

    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        manager=AppWidgetManager.getInstance(this);
        setResult(RESULT_CANCELED);
        fromSettings=MANAGE.equals(getIntent().getAction());
        id=state==null?getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,AppWidgetManager.INVALID_APPWIDGET_ID)
            :state.getInt("widget",AppWidgetManager.INVALID_APPWIDGET_ID);
        if(id==AppWidgetManager.INVALID_APPWIDGET_ID){
            if(fromSettings)showList();else finish();
            return;
        }
        edit(id);
        if(state!=null&&colors!=null){
            colors.reset();
            Bundle saved=state.getBundle("colors");
            if(saved!=null)for(var field:kind.fields)if(saved.containsKey(field.name()))colors.change(field,saved.getInt(field.name()));
            lightMode=state.getInt("light");
            redraw();
        }
    }

    @Override protected void onSaveInstanceState(Bundle state){
        super.onSaveInstanceState(state);
        state.putInt("widget",id);
        state.putInt("light",lightMode);
        if(colors==null)return;
        Bundle saved=new Bundle();
        for(var field:kind.fields)if(colors.has(field))saved.putInt(field.name(),colors.color(field,0));
        state.putBundle("colors",saved);
    }

    private LinearLayout surface(){
        LinearLayout shell=new LinearLayout(this);
        shell.setOrientation(LinearLayout.VERTICAL);
        shell.setBackgroundColor(PAPER);
        shell.setOnApplyWindowInsetsListener((view,insets)->{
            int top,bottom;
            if(android.os.Build.VERSION.SDK_INT>=30){
                var bars=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                top=bars.top;bottom=bars.bottom;
            }else{top=insets.getSystemWindowInsetTop();bottom=insets.getSystemWindowInsetBottom();}
            shell.setPadding(dp(16),top+dp(12),dp(16),bottom+dp(12));
            return insets;
        });
        setContentView(shell);
        shell.requestApplyInsets();
        return shell;
    }

    private void showList(){
        id=AppWidgetManager.INVALID_APPWIDGET_ID;colors=null;
        LinearLayout shell=surface();
        shell.addView(text("Цвета виджетов",26,INK,true));
        LinearLayout list=scroll(shell);
        int count=0;
        for(var item:WidgetKind.values()){
            int[] instances=manager.getAppWidgetIds(item.component(this));
            for(int i=0;i<instances.length;i++){
                int widget=instances[i];
                TextView row=text(item.label+(instances.length>1?" · "+(i+1):"")+"   ›",16,INK,true);
                row.setGravity(Gravity.CENTER_VERTICAL);row.setPadding(dp(14),0,dp(14),0);
                row.setBackground(shape(PANEL,BORDER,14));
                LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,dp(54));lp.topMargin=dp(8);
                list.addView(row,lp);row.setOnClickListener(v->edit(widget));count++;
            }
        }
        if(count==0){
            TextView empty=text("Добавь виджет на рабочий стол Android, чтобы выбрать его цвета.",16,MUTED,false);
            empty.setPadding(0,dp(16),0,0);list.addView(empty);
        }
        Button close=button("Готово",true);shell.addView(close);close.setOnClickListener(v->finish());
    }

    private void edit(int widget){
        AppWidgetProviderInfo info=manager.getAppWidgetInfo(widget);
        kind=info==null?null:WidgetKind.find(info.provider,getPackageName());
        if(kind==null){if(fromSettings)showList();else finish();return;}
        id=widget;colors=WidgetPalette.read(this,id);lightMode=0;swatches.clear();
        LinearLayout shell=surface();
        shell.addView(text(kind.label,24,INK,true));
        TextView subtitle=text("Цвета элементов",13,MUTED,false);shell.addView(subtitle);

        int screenWidth=getResources().getConfiguration().screenWidthDp;
        int screenHeight=getResources().getConfiguration().screenHeightDp;
        Bundle options=manager.getAppWidgetOptions(id);
        int maxPreview=Math.max(100,Math.min(kind.height,screenHeight/3));
        previewWidth=Math.min(Math.max(180,screenWidth-34),
            Math.max(180,options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH,340)));
        previewHeight=Math.min(maxPreview,Math.max(92,options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT,kind.height)));
        preview=new FrameLayout(this);
        LinearLayout.LayoutParams previewParams=new LinearLayout.LayoutParams(dp(previewWidth),dp(previewHeight));
        previewParams.gravity=Gravity.CENTER_HORIZONTAL;previewParams.topMargin=dp(12);previewParams.bottomMargin=dp(8);
        shell.addView(preview,previewParams);
        if(kind==WidgetKind.FOREST){
            LinearLayout time=new LinearLayout(this);
            String[] labels={"Сейчас","День","Ночь"};
            for(int i=0;i<labels.length;i++){
                final int choice=i;
                Button button=button(labels[i],false);
                time.addView(button,new LinearLayout.LayoutParams(0,dp(44),1));
                button.setOnClickListener(v->{lightMode=choice;refreshPreview();});
            }
            shell.addView(time);
        }

        LinearLayout list=scroll(shell);
        for(var field:kind.fields){
            LinearLayout row=new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);row.setGravity(Gravity.CENTER_VERTICAL);
            row.setBackground(shape(PANEL,BORDER,14));row.setPadding(dp(14),0,dp(12),0);
            LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,dp(52));lp.topMargin=dp(7);
            list.addView(row,lp);
            TextView label=text(field.label,15,INK,false);row.addView(label,new LinearLayout.LayoutParams(0,-2,1));
            TextView value=text("",12,MUTED,false);
            value.setGravity(Gravity.CENTER);row.addView(value,new LinearLayout.LayoutParams(dp(82),dp(32)));
            swatches.put(field,value);row.setOnClickListener(v->picker(field));
            row.setContentDescription(field.label);
            row.setFocusable(true);
        }

        LinearLayout actions=new LinearLayout(this);
        Button restore=button("Сбросить",false), apply=button("Сохранить",true);
        actions.addView(restore,new LinearLayout.LayoutParams(0,dp(48),1));
        actions.addView(apply,new LinearLayout.LayoutParams(0,dp(48),1));
        shell.addView(actions);
        restore.setOnClickListener(v->{colors.reset();redraw();});
        apply.setOnClickListener(v->save());
        redraw();
    }

    private void save(){
        AppWidgetProviderInfo info=manager.getAppWidgetInfo(id);
        if(info==null||WidgetKind.find(info.provider,getPackageName())!=kind){finish();return;}
        colors.save(this,id);
        kind.refresh(this);
        setResult(RESULT_OK,new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,id));
        if(fromSettings)showList();else finish();
    }

    @Override public void onBackPressed(){
        if(fromSettings&&id!=AppWidgetManager.INVALID_APPWIDGET_ID){showList();return;}
        super.onBackPressed();
    }

    private void redraw(){
        for(var field:kind.fields){
            TextView value=swatches.get(field);
            int color=colors.color(field,kind.sample(field));
            value.setText(colors.has(field)?hex(color):"Исходный");
            value.setTextColor(luma(color)>.45f?Color.BLACK:Color.WHITE);
            value.setBackground(shape(color,BORDER,9));
        }
        refreshPreview();
    }

    private void refreshPreview(){
        preview.removeAllViews();
        android.widget.RemoteViews content;
        if(kind==WidgetKind.FOREST&&lightMode!=0){
            long now=java.time.Instant.parse(lightMode==1?"2026-06-10T09:00:00Z":"2026-06-10T22:00:00Z").toEpochMilli();
            content=ForestWidget.views(this,forestExample(now),now,previewWidth,previewHeight,colors);
        }else content=kind.preview(this,id,previewWidth,previewHeight,colors);
        View rendered=content.apply(this,preview);
        rendered.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        preview.addView(rendered,new FrameLayout.LayoutParams(-1,-1));
        View overlay=new View(this);
        overlay.setContentDescription("Предпросмотр виджета");overlay.setClickable(true);
        preview.addView(overlay,new FrameLayout.LayoutParams(-1,-1));
    }

    private JSONObject forestExample(long now){
        JSONObject data=ForestWidget.snapshot(this);
        try{
            data.remove("place");
            JSONArray trees=data.optJSONArray("trees");
            if(trees==null||trees.length()==0){
                trees=new JSONArray();
                for(int i=0;i<18;i++){
                    double angle=i*2.399963, radius=2.85*Math.sqrt(i);
                    trees.put(new JSONArray().put(Math.cos(angle)*radius).put(Math.sin(angle)*radius).put(0)
                        .put(new String[]{"spruce","aspen","birch","pine"}[i%4]).put(.8+i%4*.13).put(i%2));
                }
                data.put("trees",trees);
            }
            data.put("session",new JSONObject().put("title","Чтение главы").put("phase","work")
                .put("until",lightMode==1?now+725_000:0).put("left",725_000).put("total",1_500_000));
        }catch(JSONException ignored){}
        return data;
    }

    private void picker(WidgetPalette.Field field){
        LinearLayout box=new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);box.setPadding(dp(18),0,dp(18),dp(5));
        boolean opacity=switch(field){
            case SKY,CLOUDS,RIDGE,GRASS,TREES->false;
            default->true;
        };
        EditText code=new EditText(this);
        code.setSingleLine(true);code.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        code.setFilters(new InputFilter[]{new InputFilter.LengthFilter(opacity?9:7)});
        code.setText(hex(colors.color(field,kind.sample(field))));code.setHint("#RRGGBB");
        code.setContentDescription("Код цвета HEX");
        box.addView(code,new LinearLayout.LayoutParams(-1,dp(52)));
        TextView hint=text(opacity?"Шесть знаков для цвета, восемь — с прозрачностью.":"Цвет применяется с учётом времени суток.",12,MUTED,false);
        box.addView(hint);
        GridLayout grid=new GridLayout(this);grid.setColumnCount(5);
        for(int shade:SWATCHES){
            TextView dot=new TextView(this);dot.setBackground(shape(shade,BORDER,12));
            dot.setContentDescription(hex(shade));dot.setFocusable(true);
            GridLayout.LayoutParams lp=new GridLayout.LayoutParams(GridLayout.spec(GridLayout.UNDEFINED),GridLayout.spec(GridLayout.UNDEFINED,1f));
            lp.width=0;lp.height=dp(41);lp.setMargins(dp(2),dp(4),dp(2),0);grid.addView(dot,lp);
            dot.setOnClickListener(v->{code.setText(hex(shade));code.setSelection(code.length());});
        }
        box.addView(grid,new LinearLayout.LayoutParams(-1,-2));
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle(field.label).setView(box)
            .setNeutralButton("Исходный",(d,w)->{colors.reset(field);redraw();})
            .setNegativeButton("Отмена",null).setPositiveButton("Применить",null).create();
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            String value=code.getText().toString().trim();
            if(!value.startsWith("#"))value="#"+value;
            if(!value.matches(opacity?"#(?:[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})":"#[0-9A-Fa-f]{6}")){code.setError("Проверь код цвета");return;}
            colors.change(field,Color.parseColor(value));dialog.dismiss();redraw();
        });
    }

    private LinearLayout scroll(LinearLayout shell){
        ScrollView scroll=new ScrollView(this);
        shell.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        LinearLayout list=new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);list.setPadding(0,0,0,dp(8));
        scroll.addView(list,new ScrollView.LayoutParams(-1,-2));return list;
    }
    private TextView text(String value,int size,int color,boolean bold){
        TextView view=new TextView(this);view.setText(value);view.setTextSize(size);view.setTextColor(color);
        if(bold)view.setTypeface(Typeface.DEFAULT,Typeface.BOLD);return view;
    }
    private Button button(String label,boolean primary){
        Button b=new Button(this);b.setText(label);b.setAllCaps(false);b.setTextColor(primary?PAPER:INK);
        b.setBackgroundTintList(ColorStateList.valueOf(primary?ACCENT:PANEL));return b;
    }
    private GradientDrawable shape(int color,int stroke,int radius){
        GradientDrawable background=new GradientDrawable();background.setColor(color);
        background.setCornerRadius(dp(radius));background.setStroke(dp(1),stroke);return background;
    }
    private int dp(float value){return ZovWidget.dp(this,value);}
    private static float luma(int color){return (.2126f*Color.red(color)+.7152f*Color.green(color)+.0722f*Color.blue(color))/255;}
    private static String hex(int color){
        return Color.alpha(color)==255?String.format(Locale.ROOT,"#%06X",color&0xffffff):String.format(Locale.ROOT,"#%08X",color);
    }
}
