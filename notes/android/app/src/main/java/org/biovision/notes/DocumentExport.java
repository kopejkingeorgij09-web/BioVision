package org.biovision.notes;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.Executor;

// The web editor streams a PDF or library archive into the cache. Keep exactly
// one session open until the user chooses a destination and the copy completes.
final class DocumentExport {
    static final int PICK_DESTINATION = 12;
    interface Listener { void finished(int request, boolean saved, String error); }

    private final Activity activity;
    private final Executor worker;
    private final Listener listener;
    private File file;
    private FileOutputStream stream;
    private String name;
    private int request;

    DocumentExport(Activity activity, Executor worker, Listener listener) {
        this.activity = activity;
        this.worker = worker;
        this.listener = listener;
    }

    synchronized boolean begin(int id, String filename) {
        if (file != null || filename == null) return false;
        try {
            file = File.createTempFile("polya-export-", ".tmp", activity.getCacheDir());
            stream = new FileOutputStream(file);
            name = filename.replaceAll("[\\\\/:*?\"<>|]", "_");
            request = id;
            return true;
        } catch (IOException error) {
            clear();
            return false;
        }
    }

    synchronized boolean append(String base64) {
        if (stream == null || base64 == null || base64.length() > 65536) return false;
        try {
            stream.write(Base64.decode(base64, Base64.DEFAULT));
            return true;
        } catch (IOException | IllegalArgumentException error) {
            clear();
            return false;
        }
    }

    synchronized void finish() {
        if (stream == null) return;
        try {
            stream.close();
            stream = null;
        } catch (IOException error) {
            complete(false, "Не удалось записать файл");
            return;
        }
        final String mime = request == 0 ? "application/pdf" : "application/octet-stream";
        final Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mime).putExtra(Intent.EXTRA_TITLE, name);
        activity.runOnUiThread(() -> {
            try { activity.startActivityForResult(intent, PICK_DESTINATION); }
            catch (RuntimeException error) { complete(false, "Не удалось открыть диалог сохранения"); }
        });
    }

    synchronized void saveTo(Uri target) {
        if (file == null) return;
        if (target == null) {
            complete(false, "");
            return;
        }
        final File source = file;
        worker.execute(() -> {
            String failure = "";
            try (FileInputStream input = new FileInputStream(source);
                 OutputStream output = activity.getContentResolver().openOutputStream(target, "wt")) {
                if (output == null) throw new IOException("Не удалось открыть файл");
                byte[] buffer = new byte[65536];
                int count;
                while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            } catch (Exception error) {
                failure = "Не удалось сохранить файл: " + error.getMessage();
            }
            complete(failure.isEmpty(), failure);
        });
    }

    private synchronized void complete(boolean saved, String message) {
        final int id = request;
        clear();
        activity.runOnUiThread(() -> {
            if (!activity.isFinishing() && !activity.isDestroyed()) listener.finished(id, saved, message);
        });
    }

    synchronized void clear() {
        try { if (stream != null) stream.close(); } catch (IOException ignored) {}
        stream = null;
        if (file != null) file.delete();
        file = null;
    }
}
