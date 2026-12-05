package org.biovision.notes;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class AppUpdate {
    static final int INSTALL_PERMISSION = 13;
    static final int INSTALL_PACKAGE = 14;
    private static final long MAX_BYTES = 192L * 1024 * 1024;
    private static final Pattern RELEASE_URL = Pattern.compile(
        "https://github\\.com/kopejkingeorgij09-web/BioVision/releases/download/"
            + "polya-v([0-9]+\\.[0-9]+\\.[0-9]+)/Polya-(Sasha-)?Android-\\1-([0-9]+)\\.apk");
    private static final String APK_MIME = "application/vnd.android.package-archive";

    interface Status {
        void show(String phase, String message);
    }

    private final Activity activity;
    private final Status status;
    private volatile boolean closed;
    private boolean busy;
    private File pending;
    private boolean installerOpened;

    AppUpdate(Activity activity, Status status) {
        this.activity = activity;
        this.status = status;
    }

    static boolean accepts(String url, String packageName, int build) {
        if (url == null || url.length() > 200) return false;
        Matcher match = RELEASE_URL.matcher(url);
        if (!match.matches() || !String.valueOf(build).equals(match.group(3))) return false;
        return (match.group(2) == null ? "org.biovision.notes" : "org.biovision.notes.student").equals(packageName);
    }

    void start(String url, String sha256, int build) {
        if (closed || busy) return;
        if (!accepts(url, activity.getPackageName(), build) || build <= BuildConfig.VERSION_CODE
                || sha256 == null || !sha256.matches("[a-f0-9]{64}")) {
            status.show("error", "Не удалось проверить параметры обновления.");
            return;
        }
        busy = true;
        status.show("downloading", "Скачиваю и проверяю обновление…");
        new Thread(() -> stage(url, sha256, build), "polya-update").start();
    }

    private void stage(String url, String sha256, int build) {
        File temporary = null;
        try {
            File directory = new File(activity.getCacheDir(), "polya-updates");
            if (!directory.mkdirs() && !directory.isDirectory()) throw new IOException();
            temporary = File.createTempFile("download-", ".apk", directory);
            download(url, temporary, sha256);
            verifyPackage(temporary, build);
            File apk = new File(directory, "update.apk");
            if (closed || !temporary.renameTo(apk)) throw new IOException();
            activity.runOnUiThread(() -> {
                if (closed) return;
                pending = apk;
                openInstaller();
            });
        } catch (UpdateFailure failure) {
            activity.runOnUiThread(() -> finish("error", failure.getMessage()));
        } catch (Exception failure) {
            activity.runOnUiThread(() -> finish("error", "Не удалось скачать или проверить обновление. Попробуй ещё раз."));
        } finally {
            if (temporary != null) temporary.delete();
        }
    }

    private void download(String source, File file, String sha256) throws Exception {
        HttpURLConnection connection = connect(source);
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        long length = 0;
        try {
            long declaredLength = connection.getContentLengthLong();
            if (declaredLength > MAX_BYTES) throw new UpdateFailure("Файл обновления слишком большой.");
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(file)) {
                byte[] buffer = new byte[64 * 1024];
                for (int count; (count = input.read(buffer)) != -1;) {
                    if (closed) throw new IOException();
                    length += count;
                    if (length > MAX_BYTES) throw new UpdateFailure("Файл обновления слишком большой.");
                    sha.update(buffer, 0, count);
                    output.write(buffer, 0, count);
                }
            }
            if (length == 0 || (declaredLength >= 0 && length != declaredLength)) throw new IOException();
        } finally {
            connection.disconnect();
        }
        StringBuilder actual = new StringBuilder(64);
        for (byte value : sha.digest()) {
            actual.append(Character.forDigit((value & 0xFF) >>> 4, 16));
            actual.append(Character.forDigit(value & 0xF, 16));
        }
        if (!sha256.contentEquals(actual)) throw new UpdateFailure("Контрольная сумма обновления не совпала.");
    }

    private static HttpURLConnection connect(String source) throws IOException {
        URL url = new URL(source);
        for (int redirects = 0; redirects < 4; redirects++) {
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(35_000);
            connection.setRequestProperty("Accept-Encoding", "identity");
            try {
                int response = connection.getResponseCode();
                if (response == HttpURLConnection.HTTP_OK) return connection;
                String location = connection.getHeaderField("Location");
                if (response != 301 && response != 302 && response != 303 && response != 307 && response != 308) {
                    throw new IOException();
                }
                if (location == null) throw new IOException();
                url = new URL(url, location);
                if (!"https".equals(url.getProtocol()) || !"release-assets.githubusercontent.com".equals(url.getHost())
                        || url.getUserInfo() != null || (url.getPort() != -1 && url.getPort() != 443)
                        || !url.getPath().startsWith("/github-production-release-asset/")) {
                    throw new IOException();
                }
            } catch (IOException failure) {
                connection.disconnect();
                throw failure;
            }
            connection.disconnect();
        }
        throw new IOException();
    }

    @SuppressWarnings("deprecation")
    private void verifyPackage(File apk, int build) throws PackageManager.NameNotFoundException, UpdateFailure {
        PackageManager manager = activity.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo installed = manager.getPackageInfo(activity.getPackageName(), flags);
        PackageInfo update = manager.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        if (update == null || !installed.packageName.equals(update.packageName)
                || versionCode(update) != build || versionCode(update) <= versionCode(installed)) {
            throw new UpdateFailure("Файл не подходит для установленной редакции «Полей».");
        }
        Signature[] expected = signers(installed);
        Signature[] actual = signers(update);
        if (expected == null || expected.length == 0 || actual == null
                || !new HashSet<>(Arrays.asList(expected)).equals(new HashSet<>(Arrays.asList(actual)))) {
            throw new UpdateFailure("Подпись обновления не совпала с подписью установленного приложения.");
        }
    }

    @SuppressWarnings("deprecation")
    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT < 28) return info.signatures;
        return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
    }

    @SuppressWarnings("deprecation")
    private void openInstaller() {
        if (closed || pending == null) return;
        if (!pending.isFile()) {
            finish("error", "Файл обновления удалён. Скачай его ещё раз.");
            return;
        }
        try {
            if (!activity.getPackageManager().canRequestPackageInstalls()) {
                status.show("permission", "Разреши установку приложений из «Полей» в настройках Android.");
                Uri source = Uri.fromParts("package", activity.getPackageName(), null);
                activity.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, source), INSTALL_PERMISSION);
                return;
            }
            Uri apk = FileProvider.getUriForFile(activity, activity.getPackageName() + ".updates", pending);
            Intent install = new Intent(Intent.ACTION_INSTALL_PACKAGE).setDataAndType(apk, APK_MIME)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                .putExtra(Intent.EXTRA_RETURN_RESULT, true);
            activity.startActivityForResult(install, INSTALL_PACKAGE);
            installerOpened = true;
            status.show("installing", "Подтверди обновление в системном окне Android.");
        } catch (RuntimeException failure) {
            finish("error", "Android не смог открыть установщик.");
        }
    }

    void onPermissionResult() {
        if (closed || pending == null) return;
        if (activity.getPackageManager().canRequestPackageInstalls()) openInstaller();
        else finish("ready", "Установка отменена. Для обновления разреши установку из «Полей».");
    }

    void onInstallResult(int result) {
        finish(result == Activity.RESULT_OK ? "ready" : "error",
            result == Activity.RESULT_OK ? "Обновление установлено." : "Android отменил установку или не смог установить обновление.");
    }

    private void finish(String phase, String message) {
        if (closed) return;
        if (pending != null) pending.delete();
        pending = null;
        installerOpened = false;
        busy = false;
        status.show(phase, message);
    }

    void close() {
        closed = true;
        if (pending != null && !installerOpened) pending.delete();
    }

    private static final class UpdateFailure extends IOException {
        UpdateFailure(String message) { super(message); }
    }
}
