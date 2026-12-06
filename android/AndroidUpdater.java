package kr.saebyeokiseul.attendance;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

public final class AndroidUpdater {
    static final int INSTALL_PERMISSION_REQUEST = 16;
    private static final long CHECK_INTERVAL_MS = 10 * 60_000L;
    private static final long MAX_APK_BYTES = 20_000_000L;
    private static final String FEED = "https://changhyun-leek.github.io/crew-attendance/android-release.json";
    private static final String RELEASES = "https://github.com/changhyun-leek/crew-attendance/releases/download/";
    private static WeakReference<AndroidUpdater> active = new WeakReference<>(null);

    private final MainActivity activity;
    private long lastCheck = -CHECK_INTERVAL_MS;
    private Release ready;
    private File stagedApk;
    private boolean checking;
    private boolean foreground;
    private boolean installing;
    private boolean tried;
    private Intent confirmation;

    AndroidUpdater(MainActivity activity) {
        this.activity = activity;
        active = new WeakReference<>(this);
    }

    void onResume() {
        foreground = true;
        offer();
        long now = SystemClock.elapsedRealtime();
        if (checking || now - lastCheck < CHECK_INTERVAL_MS) return;
        lastCheck = now;
        checking = true;
        final Context app = activity.getApplicationContext();
        new Thread(() -> {
            Release release = null;
            File apk = null;
            try {
                release = readRelease();
                if (release.code > installedCode(app)) {
                    apk = loadPackage(app, release);
                }
            } catch (Exception ignored) {
                // The app remains usable offline. A later app launch retries.
            }
            final Release checked = release;
            final File validApk = apk;
            activity.runOnUiThread(() -> {
                checking = false;
                if (activity.isFinishing() || activity.isDestroyed()) return;
                if (validApk != null && (ready == null || checked.code > ready.code)) {
                    stagedApk = validApk;
                    ready = checked;
                    tried = false;
                }
                offer();
            });
        }, "attendance-update-check").start();
    }

    void onPause() { foreground = false; }

    void offer() {
        if (!foreground || ready == null || installing || activity.isDestroyed()) return;
        activity.showNativeUpdate("새 버전 " + ready.version + " 설치");
        if (!tried && confirmation == null && activity.getPackageManager().canRequestPackageInstalls()) {
            activity.runWhenUpdateIdle(() -> {
                if (foreground && !tried && !installing && confirmation == null) install();
            });
        }
    }

    void requestInstall() {
        if (installing || ready == null) return;
        if (confirmation != null) {
            launchConfirmation();
            return;
        }
        if (!activity.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.getPackageName()));
                activity.startActivityForResult(settings, INSTALL_PERMISSION_REQUEST);
            } catch (RuntimeException error) { activity.showNativeUpdate("설치 권한을 확인한 뒤 다시 시도해주세요"); }
            return;
        }
        install();
    }

    void permissionResult() {
        if (ready != null && activity.getPackageManager().canRequestPackageInstalls() && !installing) install();
    }

    private void install() {
        if (ready == null || stagedApk == null || installing) return;
        tried = true;
        installing = true;
        activity.showNativeUpdate("업데이트 준비 중…");
        final Context app = activity.getApplicationContext();
        final Release release = ready;
        final File apk = stagedApk;
        new Thread(() -> {
            PackageInstaller installer = app.getPackageManager().getPackageInstaller();
            int id = -1;
            try {
                if (release.code <= installedCode(app) || !verified(app, apk, release)) throw new IOException("Invalid update");
                PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                params.setAppPackageName(app.getPackageName());
                params.setSize(apk.length());
                if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
                id = installer.createSession(params);
                try (PackageInstaller.Session session = installer.openSession(id)) {
                    try (InputStream source = new FileInputStream(apk); OutputStream target = session.openWrite("base.apk", 0, apk.length())) {
                        copy(source, target, MAX_APK_BYTES);
                        session.fsync(target);
                    }
                    Intent result = new Intent(app, InstallResult.class);
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                    if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
                    PendingIntent pending = PendingIntent.getBroadcast(app, id, result, flags);
                    session.commit(pending.getIntentSender());
                }
            } catch (Exception ignored) {
                if (id >= 0) {
                    try { installer.abandonSession(id); } catch (RuntimeException error) { /* already abandoned */ }
                }
                activity.runOnUiThread(() -> {
                    installing = false;
                    if (!activity.isDestroyed()) activity.showNativeUpdate("업데이트 다시 시도");
                });
            }
        }, "attendance-update-install").start();
    }

    private void launchConfirmation() {
        if (!foreground || confirmation == null) return;
        Intent next = confirmation;
        confirmation = null;
        try { activity.startActivity(next); }
        catch (RuntimeException ignored) { activity.showNativeUpdate("업데이트 다시 시도"); }
    }

    public static final class InstallResult extends BroadcastReceiver {
        @Override public void onReceive(Context context, Intent result) {
            AndroidUpdater updater = active.get();
            if (updater == null || updater.activity.isDestroyed()) return;
            updater.installing = false;
            int status = result.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                updater.confirmation = result.getParcelableExtra(Intent.EXTRA_INTENT);
                if (updater.foreground) updater.launchConfirmation();
                else updater.activity.showNativeUpdate("업데이트 설치 확인");
            } else if (status == PackageInstaller.STATUS_SUCCESS) {
                updater.activity.showNativeUpdate(null);
            } else {
                updater.activity.showNativeUpdate("업데이트 다시 시도");
            }
        }
    }

    private static Release readRelease() throws Exception {
        HttpsURLConnection connection = connect(FEED, false);
        try (InputStream input = connection.getInputStream(); ByteArrayOutputStream text = new ByteArrayOutputStream()) {
            copy(input, text, 4096);
            JSONObject json = new JSONObject(new String(text.toByteArray(), StandardCharsets.UTF_8));
            String name = json.getString("versionName");
            String sha = json.getString("sha256");
            int code = json.getInt("versionCode");
            long size = json.getLong("size");
            if (!name.matches("[0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4}") ||
                !sha.matches("[0-9a-fA-F]{64}") || code < 1 || size < 1 || size > MAX_APK_BYTES) {
                throw new IOException("Invalid release metadata");
            }
            return new Release(code, name, sha.toLowerCase(Locale.ROOT), size);
        } finally { connection.disconnect(); }
    }

    private static File loadPackage(Context app, Release release) throws Exception {
        File target = new File(app.getCacheDir(), "attendance-update-" + release.code + ".apk");
        if (verified(app, target, release)) return target;
        File temporary = File.createTempFile("attendance-update-", ".apk", app.getCacheDir());
        try {
            HttpsURLConnection connection = connect(RELEASES + "android-v" + release.version + "/saebyeokiseul-android.apk", true);
            try (InputStream input = connection.getInputStream(); OutputStream output = new FileOutputStream(temporary)) {
                copy(input, output, release.size);
            } finally { connection.disconnect(); }
            if (!verified(app, temporary, release) || !temporary.renameTo(target)) throw new IOException("APK verification failed");
            return target;
        } finally { if (temporary.exists()) temporary.delete(); }
    }

    private static HttpsURLConnection connect(String address, boolean redirects) throws Exception {
        URL url = new URL(address);
        for (int tries = 0; tries < 4; tries++) {
            String host = url.getHost();
            boolean trusted = redirects ? host.equals("github.com") || host.equals("release-assets.githubusercontent.com")
                || host.equals("objects.githubusercontent.com") : host.equals("changhyun-leek.github.io");
            if (!trusted || !url.getProtocol().equals("https") || url.getUserInfo() != null || url.getPort() != -1)
                throw new IOException("Untrusted update URL");
            HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(12000);
            connection.setUseCaches(false);
            connection.setRequestProperty("Cache-Control", "no-cache");
            int response = connection.getResponseCode();
            if (response == 200) return connection;
            String next = connection.getHeaderField("Location");
            connection.disconnect();
            if (!redirects || response < 300 || response >= 400 || next == null) throw new IOException("Update server unavailable");
            url = new URL(url, next);
        }
        throw new IOException("Too many redirects");
    }

    private static long installedCode(Context app) throws PackageManager.NameNotFoundException {
        PackageInfo current = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
        return versionCode(current);
    }

    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    private static Signature[] signatures(PackageInfo info) {
        if (Build.VERSION.SDK_INT < 28) return info.signatures;
        return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
    }

    private static boolean verified(Context app, File candidate, Release release) throws Exception {
        if (!candidate.isFile() || candidate.length() != release.size) return false;
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream file = new BufferedInputStream(new FileInputStream(candidate))) {
            byte[] chunk = new byte[8192];
            int count;
            while ((count = file.read(chunk)) != -1) digest.update(chunk, 0, count);
        }
        StringBuilder hash = new StringBuilder();
        for (byte value : digest.digest()) hash.append(String.format(Locale.ROOT, "%02x", value & 255));
        if (!release.sha.equals(hash.toString())) return false;
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageManager manager = app.getPackageManager();
        PackageInfo archive = manager.getPackageArchiveInfo(candidate.getPath(), flags);
        PackageInfo current = manager.getPackageInfo(app.getPackageName(), flags);
        if (archive == null || !app.getPackageName().equals(archive.packageName) ||
            versionCode(archive) != release.code || versionCode(archive) <= versionCode(current) ||
            !release.version.equals(archive.versionName)) return false;
        Signature[] installed = signatures(current);
        return installed != null && installed.length > 0 && Arrays.equals(installed, signatures(archive));
    }

    private static void copy(InputStream source, OutputStream target, long limit) throws IOException {
        byte[] buffer = new byte[8192];
        long bytes = 0;
        for (int count; (count = source.read(buffer)) != -1; ) {
            bytes += count;
            if (bytes > limit) throw new IOException("Package exceeds size limit");
            target.write(buffer, 0, count);
        }
    }

    private static final class Release {
        final int code;
        final String version;
        final String sha;
        final long size;
        Release(int code, String version, String sha, long size) {
            this.code = code;
            this.version = version;
            this.sha = sha;
            this.size = size;
        }
    }
}
