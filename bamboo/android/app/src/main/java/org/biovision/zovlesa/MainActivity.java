package org.biovision.zovlesa;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.OutputStream;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String ORIGIN = "https://" + HOST;
    private static final String ASSETS = "/assets/www/";
    private static final String BAMBOO = ASSETS + "bamboo/";
    private static final String HOME = ORIGIN + BAMBOO + "index.html";
    private static final String SITE = "https://kopejkingeorgij09-web.github.io/BioVision/";
    private static final int PICK = 1, SAVE = 2, NOTIFICATIONS = 3, MAX_BASE64 = 8 * 1024 * 1024;

    private WebView web;
    private FrameLayout root;
    private ValueCallback<Uri[]> picker;
    private StringBuilder download;
    private String name, mime;
    private byte[] pendingSave;
    private boolean openSavedPDF;
    private AppUpdater updater;
    void updateStatus(org.json.JSONObject data){web.evaluateJavascript("window.zovUpdateStatus?.("+data.toString()+")",null);}

    private static boolean local(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getHost()) && uri.getPort() == -1;
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        updater=new AppUpdater(this);
        ReminderScheduler.createChannel(this);
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                String path = url.getPath();
                if (!request.isForMainFrame()) return !local(url);
                if (local(url) && path != null && path.startsWith(BAMBOO)) return false;
                if (request.hasGesture()) {
                    if (local(url) && path != null && path.startsWith(ASSETS)) {
                        String encoded = url.getEncodedPath().substring(ASSETS.length());
                        String suffix = (url.getEncodedQuery() == null ? "" : "?" + url.getEncodedQuery())
                                + (url.getEncodedFragment() == null ? "" : "#" + url.getEncodedFragment());
                        openExternal(Uri.parse(SITE + encoded + suffix));
                    } else if ("https".equals(url.getScheme()) || "http".equals(url.getScheme())) {
                        openExternal(url);
                    }
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (picker != null) picker.onReceiveValue(null);
                picker = cb;
                try {
                    startActivityForResult(params.createIntent(), PICK);
                } catch (ActivityNotFoundException e) {
                    cb.onReceiveValue(null);
                    picker = null;
                    toast("Не удалось открыть выбор файла");
                }
                return true;
            }
        });
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "ZovThemeNative", Collections.singleton(ORIGIN),
                    (view, message, origin, mainFrame, reply) -> {
                        if (mainFrame && local(origin)) applyTheme(message.getData(), true);
                    });
            WebViewCompat.addWebMessageListener(web, "ZovAndroid", Collections.singleton(ORIGIN),
                    (view, message, origin, mainFrame, reply) -> {
                        String current = view.getUrl();
                        if (mainFrame && local(origin) && current != null && current.startsWith(ORIGIN + BAMBOO)) {
                            receiveDownload(message.getData());
                        }
                    });
            WebViewCompat.addWebMessageListener(web, "ZovReminder", Collections.singleton(ORIGIN),
                    (view, message, origin, mainFrame, reply) -> {
                        String current = view.getUrl();
                        if (mainFrame && local(origin) && current != null && current.startsWith(ORIGIN + BAMBOO)) {
                            receiveReminder(message.getData(), reply);
                        }
                    });
        }
        root = new FrameLayout(this);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        } else root.setFitsSystemWindows(true);
        setContentView(root);
        applyTheme(getPreferences(MODE_PRIVATE).getString("theme", "light"), false);
        if (state == null || web.restoreState(state) == null) web.loadUrl(HOME);
    }

    private void applyTheme(String theme, boolean persist) {
        if (!"light".equals(theme) && !"dark".equals(theme) && !"gray".equals(theme)) return;
        boolean dark = !"light".equals(theme);
        int color = switch (theme) {
            case "dark" -> 0xff080808;
            case "gray" -> 0xff181818;
            default -> Color.WHITE;
        };
        root.setBackgroundColor(color);
        web.setBackgroundColor(color);
        getWindow().setStatusBarColor(color);
        getWindow().setNavigationBarColor(Build.VERSION.SDK_INT >= 27 || dark ? color : 0xff303030);
        if (Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = getWindow().getInsetsController();
            int flags = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (controller != null) controller.setSystemBarsAppearance(dark ? 0 : flags, flags);
        } else {
            View decor = getWindow().getDecorView();
            int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= 27) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            int current = decor.getSystemUiVisibility();
            decor.setSystemUiVisibility(dark ? current & ~flags : current | flags);
        }
        if (persist) getPreferences(MODE_PRIVATE).edit().putString("theme", theme).apply();
    }

    private void receiveReminder(String text, JavaScriptReplyProxy reply) {
        if (text == null || text.length() > 750000) return;
        try {
            JSONObject packet = new JSONObject(text);
            switch (packet.getString("op")) {
                case "updateStatus": updater.publish(); break;
                case "updateCheck": updater.check(); break;
                case "updateInstall": updater.install(); break;
                case "sync":
                    if (ReminderScheduler.retireTargets(this,packet.optJSONArray("retiredEventIds"),packet.optJSONArray("retiredTaskIds")))
                        ZovWidget.refresh(this);
                    ReminderScheduler.replace(this, packet.getJSONArray("items"));
                    break;
                case "widgets":
                    ZovWidget.replace(this, packet.getJSONArray("items"));
                    HabitWidget.acknowledge(this,packet.optJSONArray("habitAcks"));
                    ZovWidget.refresh(this);
                    break;
                case "widgetColors": WidgetConfigActivity.open(this); break;
                case "pinToday": ZovWidget.pin(this,TodayWidget.class); break;
                case "monthSnapshot":
                    getSharedPreferences("widgets",0).edit().putString("month",packet.getJSONObject("month").toString()).apply();
                    MonthWidget.refresh(this);
                    break;
                case "pinMonth": ZovWidget.pin(this,MonthWidget.class); break;
                case "pinAgenda": ZovWidget.pin(this,AgendaWidget.class); break;
                case "clear":
                    ZovWidget.clear(this);
                    ReminderScheduler.replace(this, new org.json.JSONArray());
                    break;
                case "status":
                    JSONObject status = new JSONObject()
                            .put("habitChanges", HabitWidget.pending(this))
                            .put("enabled", ReminderScheduler.enabled(this))
                            .put("exact", ReminderScheduler.exact(this));
                    Intent intent = getIntent();
                    if (ReminderScheduler.OPEN.equals(intent.getAction())) {
                        String kind = intent.getStringExtra("kind"), id = intent.getStringExtra("id");
                        String date = intent.getStringExtra("date");
                        if (ReminderScheduler.validTarget(kind, id, date)
                                && !ReminderScheduler.retiredTarget(kind,id,ReminderScheduler.retiredTargets(this))) {
                            status.put("open", new JSONObject().put("kind", kind).put("id", id).put("date", date));
                        }
                        setIntent(new Intent(this, MainActivity.class));
                    }
                    reply.postMessage(status.toString());
                    break;
                case "enable":
                    enableNotifications();
                    break;
                case "exact":
                    if (Build.VERSION.SDK_INT >= 31 && !ReminderScheduler.exact(this)) {
                        openSettings(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                                Uri.fromParts("package", getPackageName(), null)));
                    }
                    break;
                case "test":
                    ReminderScheduler.test(this);
                    break;
                default:
                    break;
            }
        } catch (JSONException ignored) { }
    }

    private void enableNotifications() {
        if (ReminderScheduler.enabled(this)) return;
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            android.content.SharedPreferences prefs = getPreferences(MODE_PRIVATE);
            if (!prefs.getBoolean("askedNotifications", false)
                    || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
                prefs.edit().putBoolean("askedNotifications", true).apply();
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS);
                return;
            }
        }
        openSettings(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
    }

    private void openSettings(Intent intent) {
        try { startActivity(intent); }
        catch (ActivityNotFoundException e) { toast("Открой настройки приложения в Android"); }
    }

    private void refreshReminderStatus() {
        if (web != null) web.evaluateJavascript("window.B?.androidReminders?.refresh()", null);
    }

    @Override protected void onResume() {
        super.onResume();
        ReminderScheduler.refresh(this);
        refreshReminderStatus();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        refreshReminderStatus();
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request != NOTIFICATIONS) return;
        ReminderScheduler.refresh(this);
        refreshReminderStatus();
    }

    private void openExternal(Uri url) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, url)); }
        catch (ActivityNotFoundException e) { toast("Не удалось открыть ссылку"); }
    }

    private void receiveDownload(String text) {
        if (text == null || text.length() > 100000 || pendingSave != null) return;
        try {
            JSONObject packet = new JSONObject(text);
            switch (packet.getString("op")) {
                case "updateStatus": updater.publish(); break;
                case "updateCheck": updater.check(); break;
                case "updateInstall": updater.install(); break;
                case "start":
                    openSavedPDF = packet.optBoolean("openPDF");
                    name = packet.getString("name").replaceAll("[\\\\/\\p{Cntrl}]", "_").trim();
                    if (name.isEmpty()) name = "zov-lesa";
                    if (name.length() > 200) name = name.substring(0, 200);
                    mime = packet.getString("mime");
                    if (!mime.matches("[A-Za-z0-9.+-]+/[A-Za-z0-9.+-]+")) mime = "application/octet-stream";
                    download = new StringBuilder();
                    break;
                case "chunk":
                    if (download == null) return;
                    String data = packet.getString("data");
                    if (download.length() + data.length() > MAX_BASE64) {
                        download = null;
                        toast("Файл слишком большой");
                    } else download.append(data);
                    break;
                case "end":
                    if (download == null) return;
                    pendingSave = Base64.decode(download.toString(), Base64.DEFAULT);
                    openSavedPDF &= isPDF(pendingSave);
                    if (openSavedPDF) mime = "application/pdf";
                    download = null;
                    startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE).setType(mime)
                            .putExtra(Intent.EXTRA_TITLE, name), SAVE);
                    break;
                default:
                    break;
            }
        } catch (JSONException | IllegalArgumentException | ActivityNotFoundException e) {
            download = null;
            pendingSave = null;
            openSavedPDF = false;
            toast("Не удалось сохранить файл");
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK && picker != null) {
            ValueCallback<Uri[]> cb = picker;
            picker = null;
            cb.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
        } else if (request == SAVE) {
            byte[] bytes = pendingSave;
            boolean showPDF = openSavedPDF;
            pendingSave = null;
            openSavedPDF = false;
            if (result != RESULT_OK || data == null || data.getData() == null || bytes == null) return;
            Uri target = data.getData();
            new Thread(() -> {
                try (OutputStream stream = getContentResolver().openOutputStream(target, "w")) {
                    if (stream == null) throw new IOException("Missing output");
                    stream.write(bytes);
                } catch (IOException | SecurityException e) {
                    runOnUiThread(() -> toast("Не удалось сохранить файл"));
                    return;
                }
                runOnUiThread(() -> {
                    if (showPDF && "content".equals(target.getScheme())) showSavedPDF(target);
                    else toast("Файл сохранён");
                });
            }).start();
        }
    }

    private static boolean isPDF(byte[] bytes) {
        return bytes.length >= 5 && bytes[0] == '%' && bytes[1] == 'P'
                && bytes[2] == 'D' && bytes[3] == 'F' && bytes[4] == '-';
    }

    private void showSavedPDF(Uri target) {
        Intent view = new Intent(Intent.ACTION_VIEW).setDataAndType(target,"application/pdf")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try { startActivity(view); }
        catch (ActivityNotFoundException | SecurityException e) { toast("PDF сохранён. Открой его в разделе «Файлы»"); }
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        web.saveState(state);
        super.onSaveInstanceState(state);
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("(function(){if (!window.B) return false;"
                + "if (!document.getElementById('dlgScrim').hidden) {B.closeDialog(false); return true;}"
                + "if (B.sheetOpen()) {B.closeSheet(); return true;} return !!B.calendarView?.closeDayFullscreen?.();})()", handled -> {
            if ("true".equals(handled)) return;
            if (web.canGoBack()) web.goBack();
            else {
                finish();
            }
        });
    }

    @Override protected void onDestroy() {
        if (picker != null) picker.onReceiveValue(null);
        web.destroy();
        super.onDestroy();
    }
}
