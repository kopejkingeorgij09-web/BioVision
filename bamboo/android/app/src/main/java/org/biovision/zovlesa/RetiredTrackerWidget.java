package org.biovision.zovlesa;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/** Existing launcher placements keep a working shortcut after the tracker UI is retired. */
public class RetiredTrackerWidget extends AppWidgetProvider {
    String destination(){return "today";}

    RemoteViews views(Context context){
        RemoteViews view=new RemoteViews(context.getPackageName(),R.layout.retired_tracker_widget);
        PendingIntent open=ZovWidget.open(context,"page",destination(),"");
        view.setOnClickPendingIntent(R.id.retired_tracker_open,open);
        return view;
    }

    private void refresh(Context context,AppWidgetManager manager,int[] ids){
        if(ids.length!=0)manager.updateAppWidget(ids,views(context));
    }

    @Override public void onReceive(Context context,Intent intent){
        if(Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())){
            AppWidgetManager manager=AppWidgetManager.getInstance(context);
            refresh(context,manager,manager.getAppWidgetIds(new ComponentName(context,getClass())));
        }else super.onReceive(context,intent);
    }

    @Override public void onUpdate(Context context,AppWidgetManager manager,int[] ids){
        refresh(context,manager,ids);
    }

    @Override public void onDeleted(Context context,int[] ids){
        WidgetPalette.remove(context,ids);
    }
}
