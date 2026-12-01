package org.biovision.bioviz;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;

public final class MainActivity extends Activity {
    private static final String SITE = "https://kopejkingeorgij09-web.github.io/BioVision/";
    private static final Uri ORIGIN = Uri.parse(SITE);
    private static final String LAB_SITE = SITE + "?app=labs#/labs";
    private static final int PICK_FILE = 1;

    private WebView webView;
    private ValueCallback<Uri[]> filePicker;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        webView = new WebView(this);
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
            root.requestApplyInsets();
        }

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) {
                    return false;
                }
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if (isCourse(uri)) {
                    return false;
                }
                if ("https".equals(scheme) || "http".equals(scheme) || "mailto".equals(scheme)) {
                    openExternal(uri);
                }
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                    WebResourceError error) {
                if (!request.isForMainFrame() || isFinishing()) {
                    return;
                }
                Uri url = request.getUrl();
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage("Не удалось открыть БиоВиз. Проверь подключение к интернету.")
                        .setPositiveButton("Повторить", (dialog, button) -> view.loadUrl(url.toString()))
                        .setNegativeButton("Закрыть", (dialog, button) -> finish())
                        .show();
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                    FileChooserParams params) {
                completeFilePicker(null);
                filePicker = callback;
                try {
                    startActivityForResult(params.createIntent(), PICK_FILE);
                } catch (ActivityNotFoundException error) {
                    completeFilePicker(null);
                }
                return true;
            }
        });

        if (state == null || !state.getBoolean("labMode") || webView.restoreState(state) == null) {
            webView.loadUrl(LAB_SITE);
        }
    }

    private static boolean isCourse(Uri uri) {
        return "https".equals(uri.getScheme()) && ORIGIN.getHost().equals(uri.getHost())
                && (uri.getPort() == -1 || uri.getPort() == 443)
                && (ORIGIN.getPath().equals(uri.getPath()) || (ORIGIN.getPath() + "index.html").equals(uri.getPath()))
                && "labs".equals(uri.getQueryParameter("app"));
    }

    private void openExternal(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException error) {
            new AlertDialog.Builder(this).setMessage("Нет приложения для этой ссылки.")
                    .setPositiveButton(android.R.string.ok, null).show();
        }
    }

    private void completeFilePicker(Uri[] files) {
        if (filePicker != null) {
            ValueCallback<Uri[]> callback = filePicker;
            filePicker = null;
            callback.onReceiveValue(files);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == PICK_FILE) {
            completeFilePicker(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putBoolean("labMode", true);
        webView.saveState(state);
    }

    @Override
    public void onBackPressed() {
        goBack();
    }

    private void goBack() {
        if (webView.canGoBack()) {
            webView.goBack();
        } else {
            finish();
        }
    }

    @Override
    protected void onDestroy() {
        completeFilePicker(null);
        ((FrameLayout) webView.getParent()).removeView(webView);
        webView.destroy();
        super.onDestroy();
    }
}
