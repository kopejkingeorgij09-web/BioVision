package org.biovision.zovlesa;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.Iterator;

/** Keeps the launcher component and delivers marks queued by versions before retirement. */
public final class HabitWidget extends RetiredTrackerWidget {
    private static final String QUEUE="habitQueue";

    private static SharedPreferences prefs(Context c){return c.getSharedPreferences("widgets",Context.MODE_PRIVATE);}
    private static JSONObject read(Context c,String key){
        try{return new JSONObject(prefs(c).getString(key,"{}"));}
        catch(JSONException ignored){return new JSONObject();}
    }

    static JSONArray pending(Context c){
        JSONObject queue=read(c,QUEUE);JSONArray result=new JSONArray();
        for(Iterator<String> keys=queue.keys();keys.hasNext();)result.put(queue.optJSONObject(keys.next()));
        return result;
    }
    static void acknowledge(Context c,JSONArray acks) {
        if(acks==null || acks.length()==0)return;
        JSONObject queue=read(c,QUEUE);
        if(acks!=null)for(int i=0;i<acks.length();i++){
            JSONObject ack=acks.optJSONObject(i);if(ack==null)continue;
            String key=ack.optString("date")+"/"+ack.optString("id");JSONObject current=queue.optJSONObject(key);
            if(current!=null && current.optString("token").equals(ack.optString("token")))queue.remove(key);
        }
        prefs(c).edit().putString(QUEUE,queue.toString()).commit();
    }
}
