package org.biovision.zovlesa;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Matrix;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LightingColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import org.json.JSONArray;
import static org.biovision.zovlesa.WidgetPalette.Field.*;
import org.json.JSONObject;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Random;

/** A panoramic projection of the saved 3D meadow, drawn locally for RemoteViews. */
final class ForestPanorama {
    private static final double TAU = 2 * Math.PI;
    private static final int TILE = 192;
    private static final List<String> SPECIES = Arrays.asList("spruce","aspen","alder","pine","birch",
        "rowan","maple","oak","linden","larch","willow","fir","withered");
    private static Bitmap ridges, ground, clouds, trees;

    record Sun(double east, double up, double south) {}

    // Matches FocusGrove.solarDirection. Widget snapshots created before the
    // Moscow setting may contain a device location; use the same fixed clearing.
    static Sun sun(long millis) {
        double days = millis / 86400000d - 10957.5;
        double anomaly = Math.toRadians(357.529 + .98560028 * days);
        double mean = 280.459 + .98564736 * days;
        double lon = Math.toRadians(mean + 1.915 * Math.sin(anomaly) + .020 * Math.sin(2 * anomaly));
        double obliquity = Math.toRadians(23.439 - .00000036 * days);
        double ra = Math.atan2(Math.cos(obliquity) * Math.sin(lon), Math.cos(lon));
        double decl = Math.asin(Math.sin(obliquity) * Math.sin(lon));
        double hourAngle = Math.toRadians((millis % 86400000L) / 240000d + mean + 37.6173 - 180) - ra;
        double phi = Math.toRadians(55.7558), north = Math.cos(decl) * Math.cos(hourAngle);
        return new Sun(-Math.cos(decl) * Math.sin(hourAngle),
            Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * north,
            Math.sin(phi) * north - Math.cos(phi) * Math.sin(decl));
    }

    private static Bitmap asset(Context c, String name) {
        try (InputStream in = c.getAssets().open("www/bamboo/focus/scenes/" + name)) {
            return BitmapFactory.decodeStream(in);
        } catch (IOException ignored) { return null; }
    }

    private static void load(Context c) {
        if (trees != null) return;
        Bitmap ridgeMap = asset(c,"grove-ridges.webp");
        if(ridgeMap!=null){
            int width=ridgeMap.getWidth(),height=ridgeMap.getHeight();
            int[] pixels=new int[width*height];
            ridgeMap.getPixels(pixels,0,width,0,0,width,height);
            for(int y=0;y<height;y++) {
                float fade=1-smooth(.70,1,y/(float)(height-1));
                for(int i=y*width;i<(y+1)*width;i++)
                    pixels[i]=(pixels[i]&0xffffff)|((int)(Color.alpha(pixels[i])*fade)<<24);
            }
            ridges=Bitmap.createBitmap(pixels,width,height,Bitmap.Config.ARGB_8888);
        }
        ground = asset(c,"grove-ground.jpg");
        Bitmap cloudMap = asset(c,"grove-clouds.webp");
        if (cloudMap != null) {
            Bitmap small = Bitmap.createScaledBitmap(cloudMap,1024,256,true);
            int[] mask = new int[small.getWidth()*small.getHeight()];
            small.getPixels(mask,0,small.getWidth(),0,0,small.getWidth(),small.getHeight());
            for(int i=0;i<mask.length;i++) {
                int alpha = Math.max(0, Color.red(mask[i]) - 36);
                mask[i] = Color.argb(alpha,255,255,255);
            }
            clouds = Bitmap.createBitmap(mask,small.getWidth(),small.getHeight(),Bitmap.Config.ARGB_8888);
        }
        trees = BitmapFactory.decodeResource(c.getResources(),R.drawable.widget_forest_trees);
    }

    private static float smooth(double lo, double hi, double x) {
        double t = Math.max(0,Math.min(1,(x-lo)/(hi-lo)));
        return (float)(t*t*(3-2*t));
    }

    private static int mix(int a, int b, float t) {
        return Color.rgb((int)(Color.red(a)+(Color.red(b)-Color.red(a))*t),
            (int)(Color.green(a)+(Color.green(b)-Color.green(a))*t),
            (int)(Color.blue(a)+(Color.blue(b)-Color.blue(a))*t));
    }

    private static void gradient(Canvas c, Paint p, float y, float end, int top, int bottom) {
        p.setColor(Color.WHITE);
        p.setShader(new LinearGradient(0,y,0,end,top,bottom,Shader.TileMode.CLAMP));
        c.drawRect(0,y,c.getWidth(),end,p);p.setShader(null);
    }

    private static void wrap(Canvas c, Paint p, Bitmap image, double center, double span, float y, float height) {
        if (image == null) return;
        float width = c.getWidth();
        double u = center / TAU;
        u -= Math.floor(u);
        float tileWidth = (float)(width/span);
        float left = width/2 - (float)u*tileWidth;
        // One continuous filtered sample across the longitude wrap. Drawing two
        // touching bitmaps can leave an antialiased column between their edges.
        BitmapShader texture = new BitmapShader(image, Shader.TileMode.REPEAT, Shader.TileMode.CLAMP);
        Matrix position = new Matrix();
        position.setScale(tileWidth/image.getWidth(),height/image.getHeight());
        position.postTranslate(left,y);
        texture.setLocalMatrix(position);
        p.setShader(texture);
        c.drawRect(0,y,width,y+height,p);
        p.setShader(null);
    }

    private record Plant(float x,float y,float depth,float height,int row,String species,float growth) {}

    private static void seedling(Canvas c, Paint p, Plant t, int opacity) {
        boolean needles = switch (t.species) {
            case "spruce","blue-spruce","serbian-spruce","fir","pine","larch" -> true;
            default -> false;
        };
        float h=t.height;
        int seedAlpha=(int)(opacity*(1-smooth(.18,.40,t.growth)));
        if(seedAlpha>0){
            boolean acorn=t.species.equals("oak");
            float size=acorn?3.6f:2.6f;
            p.setColor(Color.argb(seedAlpha,111,79,44));
            c.drawOval(t.x-size,t.y-size*.48f,t.x+size,t.y+size*.32f,p);
            if(needles){
                p.setColor(Color.argb(seedAlpha,192,169,113));
                c.drawOval(t.x-2*size,t.y-size*.66f,t.x-size*.52f,t.y-size*.20f,p);
            }
        }
        float emergence=smooth(.065,.20,t.growth);
        if(emergence>0){
            h*=emergence;
            p.setStrokeWidth(Math.max(.65f,h*.030f));
            p.setColor(Color.argb(opacity,104,116,63));
            c.drawLine(t.x,t.y,t.x+h*.035f,t.y-h,p);
            p.setColor(Color.argb(opacity,needles?86:103,needles?121:139,65));
            int leaves=needles?6:2;
            if(!t.species.equals("oak"))for(int i=0;i<leaves;i++){
                double angle=i*TAU/leaves+.22;
                float len=Math.max(1,h*.35f)*(1-smooth(.35,.57,t.growth));
                float dx=(float)Math.cos(angle)*len, dy=(float)Math.sin(angle)*len*.28f;
                c.drawLine(t.x,t.y-h*.85f,t.x+dx,t.y-h*.86f+dy,p);
            }
            int count=(int)(8*smooth(.17,.45,t.growth));
            for(int i=0;i<count;i++) {
                int side=i%2==0?-1:1;
                float f=.22f+i*.10f, y=t.y-f*h, x=t.x+f*h*.035f, length=(.28f-.15f*f)*h;
                if(needles)c.drawLine(x,y,x+side*length,y-length*.37f,p);
                else {
                    c.save();c.rotate(side*48,x,y);
                    c.drawOval(x-length*.29f,y-length,x+length*.29f,y,p);c.restore();
                }
            }
        }
        p.setColor(Color.WHITE);
    }

    static Bitmap render(Context context, JSONObject snapshot, long now, boolean interrupted, int width, int height) {
        return render(context,snapshot,now,interrupted,width,height,new WidgetPalette());
    }
    static Bitmap render(Context context, JSONObject snapshot, long now, boolean interrupted, int width, int height,
                         WidgetPalette colors) {
        load(context);
        Bitmap frame = Bitmap.createBitmap(width,height,Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(frame);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        Sun sun = sun(now);
        float day = smooth(-.16,.22,sun.up), direct = smooth(0,.20,sun.up);
        float gold = (1-smooth(.09,.56,sun.up))*smooth(-.14,.04,sun.up);
        double heading = 1.10, cos = Math.cos(heading), sin = Math.sin(heading);
        float horizon = height*.46f, foot = height*.98f;
        int zenith = mix(colors.has(SKY)?mix(0xff08152b,colors.color(SKY,0xff427fa6),.26f):0xff08152b,colors.color(SKY,0xff427fa6),day);
        int haze = mix(mix(0xff273953,0xffcbdedb,day),0xfff0a773,gold*.85f);
        gradient(c,p,0,horizon,zenith,haze);
        Random random = new Random(14);
        if(day<.55f){
            for(int i=0;i<90;i++) {
                int star=colors.color(STAR,0xffe2effa);
                p.setColor((star&0xFFFFFF)|((int)((1-day/.55f)*(38+random.nextInt(140))*Color.alpha(star)/255f)<<24));
                c.drawCircle(random.nextFloat()*width,random.nextFloat()*horizon*.96f,
                    (i%9==0?1.1f:.46f)*width/520f,p);
            }
        }
        if(clouds!=null){
            p.setColor(Color.WHITE);
            p.setColorFilter(new LightingColorFilter(mix(mix(0xff233149,colors.color(CLOUDS,0xfff6f7ed),day),0xffffd09b,gold*.7f),0));
            p.setAlpha((int)(76+112*day));
            wrap(c,p,clouds,heading+Math.PI*.61,.39,0,horizon*1.10f);
            p.setAlpha(255);p.setColorFilter(null);
        }
        if(sun.up>Math.sin(Math.toRadians(-.833))){
            double bearing=Math.atan2(sun.south,sun.east)-heading;
            float x=width*(.5f+(float)(Math.atan2(Math.sin(bearing),Math.cos(bearing))/(TAU*.215)));
            float altitude=(float)(Math.asin(sun.up)/(Math.PI/2));
            float y=horizon*(.88f-.73f*altitude), radius=Math.max(1,width*.00465f/(float)(TAU*.215));
            int fringe=colors.color(SUN,mix(0xffffb16b,0xffffefb9,direct));
            p.setShader(new RadialGradient(x,y,radius*(4+2*gold),
                new int[]{Color.argb(208,Color.red(fringe),Color.green(fringe),Color.blue(fringe)),
                    (fringe&0x00ffffff)|0x44000000,fringe&0x00ffffff},new float[]{0,.32f,1},Shader.TileMode.CLAMP));
            c.drawCircle(x,y,radius*(4+2*gold),p);p.setShader(null);
            p.setColor(colors.color(SUN,mix(0xffffc887,0xfffff8db,direct)));c.drawCircle(x,y,radius,p);
        }

        int far = mix(mix(0xff182940,colors.color(GRASS,0xff778e52),day),0xffbfa179,gold*.38f);
        int near = mix(mix(0xff223747,colors.has(GRASS)?mix(0xff35492f,colors.color(GRASS,0xff567148),.60f):0xff567148,day),0xff8a8650,gold*.32f);
        float turf=horizon-height*.065f;
        gradient(c,p,turf,height,far,near);
        if(ground!=null){
            p.setColorFilter(new LightingColorFilter(mix(0xff586c91,0xffd5e0b7,day),0));
            p.setAlpha(124);
            int unit=ground.getWidth()/2;
            c.drawBitmap(ground,new Rect(unit/2,unit/3,unit+unit/2,unit),new RectF(0,turf,width,height),p);
            p.setAlpha(255);p.setColorFilter(null);
            p.setShader(new LinearGradient(0,turf,0,height,far,far&0xffffff,Shader.TileMode.CLAMP));
            c.drawRect(0,turf,width,height,p);p.setShader(null);
        }
        if(ridges!=null){
            float top=horizon-height*.26f, bottom=horizon+height*.065f;
            p.setColor(Color.WHITE);
            p.setColorFilter(new LightingColorFilter(mix(mix(0xff3d527b,colors.color(RIDGE,0xffe6ebda),day),0xfff6cea4,gold*.50f),0));
            wrap(c,p,ridges,heading+.62,.215,top,bottom-top);
            p.setColorFilter(null);

        }

        JSONArray entries=snapshot.optJSONArray("trees");
        int count=entries==null?0:entries.length();
        JSONObject session=snapshot.optJSONObject("session");
        JSONArray seed=session==null?null:session.optJSONArray("seed");
        long until=session==null?0:session.optLong("until"),total=session==null?0:session.optLong("total");
        long left=until>0?Math.max(0,until-now):session==null?0:session.optLong("left");
        float progress=total<=0?0:Math.max(0,1-left/(float)total);
        // Fit both the most distant existing trunk and the tallest nearby canopy.
        double extent=5+2.85*Math.sqrt(count+(seed==null?0:1));
        float unit=(float)Math.min(width*.44/extent,height*.36/(extent*.42+3));
        int grass=mix(0x00162e39,0x00344326,day);
        random.setSeed(37);
        for(int i=0;i<600;i++){
            float y=horizon+(foot-horizon)*(float)Math.sqrt(random.nextFloat());
            float x=random.nextFloat()*width, v=(y-horizon)/(foot-horizon);
            p.setColor((grass&0xFFFFFF)|((int)(20+v*63)<<24));
            float grassHeight=(.35f+random.nextFloat())*v*height*.013f;
            c.drawLine(x,y,x+grassHeight*.36f,y-grassHeight,p);
        }
        List<Plant> plants=new ArrayList<>(count+1);
        for(int i=0;i<count;i++){
            JSONArray entry=entries.optJSONArray(i);
            if(entry!=null)project(plants,entry,(float)entry.optDouble(6,1),false,width,height,unit,cos,sin);
        }
        long visualFrom=session==null?0:session.optLong("visualFrom");
        if(seed!=null && now>=visualFrom){
            if(visualFrom>0){
                long elapsed=until==0?0:Math.max(0,Math.min(now,until)-visualFrom);
                progress=(float)Math.min(1,session.optDouble("visualProgress",0)+elapsed*session.optDouble("visualPerMs",0));
            }
            project(plants,seed,interrupted?.30f:progress,interrupted,width,height,unit,cos,sin);
        }
        plants.sort(Comparator.comparingDouble(Plant::depth));
        if(sun.up>0 && direct>.02f){
            double eastOnScreen = -sin*sun.east + cos*sun.south;
            double farFromCamera = cos*sun.east + sin*sun.south;
            double slope = Math.hypot(eastOnScreen,farFromCamera*.40)/sun.up;
            float bearing = (float)Math.toDegrees(Math.atan2(farFromCamera*.40,-eastOnScreen));
            int shade=colors.color(SHADE,0xff152220);
            p.setColor((shade&0xFFFFFF)|((int)(77*direct*Color.alpha(shade)/255f)<<24));
            for(Plant t:plants) {
                float reach=(float)Math.min(width,t.height*slope);
                c.save();c.translate(t.x,t.y);c.rotate(bearing);
                c.drawOval(0,-t.height*.075f,reach,t.height*.062f,p);c.restore();
            }
        }
        if(trees!=null){
            p.setColor(Color.WHITE);
            p.setColorFilter(new LightingColorFilter(mix(mix(0xff546ca3,colors.color(TREES,0xffe2e8cd),day),0xffffd69a,gold*.68f),0));
            Rect src=new Rect();
            RectF dst=new RectF();
            for(Plant t:plants){
                int column=t.row%7*TILE,row=t.row/7*TILE;
                src.set(column,row,column+TILE,row+TILE);
                float rise=t.height/162*TILE;
                dst.set(t.x-rise/2,t.y-rise*182/192,t.x+rise/2,t.y+rise*10/192);
                float crown=smooth(.42,.69,t.growth);
                if(crown<1)seedling(c,p,t,(int)(255*(1-crown)));
                if(crown>0){
                    p.setAlpha(Math.round(255*crown));
                    c.drawBitmap(trees,src,dst,p);
                    p.setAlpha(255);
                }
            }
            p.setColorFilter(null);
        }
        // Keep the landscape visible under the small information card.
        p.setColor(Color.WHITE);
        p.setShader(new LinearGradient(0,height*.68f,0,height,0x00162427,0xd8091718,Shader.TileMode.CLAMP));
        c.drawRect(0,height*.68f,width,height,p);
        return frame;
    }

    private static void project(List<Plant> plants, JSONArray data, float growth, boolean interrupted, int w, int h,
                                float unit,double cos,double sin) {
        if(data==null)return;
        double x=data.optDouble(0,0),z=data.optDouble(1,0),elev=data.optDouble(2,0);
        double depth=x*cos+z*sin, sideways=-x*sin+z*cos;
        String species=interrupted?"withered":data.optString(3);
        int index=SPECIES.indexOf(switch(species){
            case "blue-spruce","serbian-spruce" -> "spruce";
            default -> species;
        });
        int tile=Math.max(0,index)*2+(data.optInt(5)&1);
        float height=(float)((species.equals("withered")?2.4:3.45)*Math.max(.2,Math.min(2.6,data.optDouble(4,1)))*unit*(interrupted?growth:.025f+.975f*smooth(.065,1,growth)));
        float sx=w*.5f+(float)sideways*unit;
        float sy=h*.64f-(float)(depth*.34+elev*.50)*unit;
        plants.add(new Plant(sx,sy,(float)sy,Math.max(2,height),tile,species,interrupted?1:growth));
    }
}
