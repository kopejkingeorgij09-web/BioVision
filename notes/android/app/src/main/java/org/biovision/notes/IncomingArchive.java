package org.biovision.notes;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.provider.OpenableColumns;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

final class IncomingArchive {
    private static final String STATE_KEY = "incomingArchives";
    private static final String PATH = "/incoming-archive/";

    private final Activity activity;
    private final WebView web;
    private final String host;
    private final ArrayDeque<Uri> pending = new ArrayDeque<>();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile Delivery current;
    private boolean ready;
    private boolean closed;

    private static final class Delivery {
        final Uri uri;
        final String token = UUID.randomUUID().toString();
        final AtomicBoolean fetched = new AtomicBoolean();
        final CancellationSignal cancellation = new CancellationSignal();

        Delivery(Uri uri) {
            this.uri = uri;
        }
    }

    IncomingArchive(Activity activity, WebView web, String host) {
        this.activity = activity;
        this.web = web;
        this.host = host;
    }

    void restore(Bundle state, Intent intent) {
        if (state == null) {
            receive(intent);
            return;
        }
        ArrayList<Uri> saved = readState(state);
        if (saved != null) {
            for (Uri uri : saved) {
                if (isContentUri(uri)) pending.addLast(uri);
            }
        }
        deliver();
    }

    void save(Bundle state) {
        state.putParcelableArrayList(STATE_KEY, new ArrayList<>(pending));
    }

    @SuppressWarnings("deprecation")
    private static ArrayList<Uri> readState(Bundle state) {
        return Build.VERSION.SDK_INT >= 33
            ? state.getParcelableArrayList(STATE_KEY, Uri.class)
            : state.getParcelableArrayList(STATE_KEY);
    }

    void receive(Intent intent) {
        Uri uri = extractUri(intent);
        if (isContentUri(uri)) {
            pending.addLast(uri);
            deliver();
        }
    }

    private static boolean isContentUri(Uri uri) {
        return uri != null && "content".equals(uri.getScheme()) && uri.getAuthority() != null;
    }

    @SuppressWarnings("deprecation")
    private static Uri extractUri(Intent intent) {
        if (intent == null) return null;
        String action = intent.getAction();
        if (!Intent.ACTION_VIEW.equals(action) && !Intent.ACTION_SEND.equals(action)) return null;
        try {
            Uri uri = intent.getData();
            if (Intent.ACTION_SEND.equals(action)) {
                Object stream = Build.VERSION.SDK_INT >= 33
                    ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
                    : intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (stream instanceof Uri) uri = (Uri) stream;
            }
            if (uri != null) return uri;
            ClipData clip = intent.getClipData();
            return clip == null || clip.getItemCount() == 0 ? null : clip.getItemAt(0).getUri();
        } catch (RuntimeException error) {
            return null;
        }
    }

    void pageStarted() {
        ready = false;
        clearDelivery();
    }

    void pageReady() {
        ready = true;
        deliver();
    }

    void done(String token) {
        Delivery delivery = current;
        if (delivery == null || !delivery.token.equals(token)) return;
        pending.removeFirst();
        clearDelivery();
        deliver();
    }

    void close() {
        closed = true;
        pending.clear();
        clearDelivery();
        worker.shutdownNow();
    }

    private void clearDelivery() {
        Delivery delivery = current;
        current = null;
        if (delivery != null) delivery.cancellation.cancel();
    }

    private void deliver() {
        if (closed || !ready || current != null || pending.isEmpty()) return;
        Delivery delivery = new Delivery(pending.getFirst());
        current = delivery;
        worker.execute(() -> {
            String name = fileName(delivery);
            activity.runOnUiThread(() -> {
                if (delivery != current) return;
                String token = JSONObject.quote(delivery.token);
                String url = JSONObject.quote(PATH + delivery.token);
                web.evaluateJavascript(
                    "Promise.resolve().then(() => window.notesOpenPackage({url:" + url
                        + ",name:" + JSONObject.quote(name) + "}))"
                        + ".finally(() => window.NotesAndroid.incomingArchiveDone(" + token + "));",
                    null);
            });
        });
    }

    private String fileName(Delivery delivery) {
        String name = null;
        try (Cursor cursor = activity.getContentResolver().query(delivery.uri,
                new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null, delivery.cancellation)) {
            if (cursor != null && cursor.moveToFirst()) {
                int column = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (column >= 0) name = cursor.getString(column);
            }
        } catch (RuntimeException ignored) {
            // Some document providers support streams without a metadata query.
        }
        if (name == null || name.trim().isEmpty()) name = delivery.uri.getLastPathSegment();
        if (name == null) return "Папка.polya";
        name = name.replace('/', '_').replace('\\', '_').replaceAll("[\\p{Cntrl}\\p{Cf}]", "_").trim();
        if (name.isEmpty() || ".".equals(name) || "..".equals(name)) return "Папка.polya";
        return name.length() <= 160 ? name : name.substring(0, 100) + "…" + name.substring(name.length() - 50);
    }

    WebResourceResponse intercept(WebResourceRequest request) {
        Uri url = request.getUrl();
        String path = url.getPath();
        if (!"https".equals(url.getScheme()) || !host.equals(url.getHost())
                || url.getPort() != -1 || path == null || !path.startsWith(PATH)) return null;
        Delivery delivery = current;
        if (request.isForMainFrame() || !"GET".equals(request.getMethod())
                || delivery == null || !path.equals(PATH + delivery.token)
                || !delivery.fetched.compareAndSet(false, true)) {
            return unavailable(404, "Not Found");
        }
        try {
            InputStream stream = activity.getContentResolver().openInputStream(delivery.uri);
            if (stream == null) return unavailable(404, "Not Found");
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            headers.put("Cross-Origin-Resource-Policy", "same-origin");
            return new WebResourceResponse("application/octet-stream", null, 200, "OK", headers, stream);
        } catch (IOException | RuntimeException error) {
            return unavailable(403, "Forbidden");
        }
    }

    private static WebResourceResponse unavailable(int status, String reason) {
        return new WebResourceResponse("text/plain", "UTF-8", status, reason,
            Collections.singletonMap("Cache-Control", "no-store"), null);
    }
}
