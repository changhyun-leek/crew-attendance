package kr.saebyeokiseul.attendance;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import android.widget.Button;
import android.widget.LinearLayout;
import java.io.IOException;
import java.io.OutputStream;
import org.json.JSONException;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://changhyun-leek.github.io";
    private static final String APP_URL = ORIGIN + "/crew-attendance/";
    private static final int SAVE_REQUEST = 14;
    private static final int PICK_REQUEST = 15;
    private static final int MAX_EXPORT_BYTES = 12_000_000;
    private WebView web;
    private WebMessagePort exportPort;
    private byte[] pendingFile;
    private ValueCallback<Uri[]> fileChooser;
    private AlertDialog connectionDialog;
    private AndroidUpdater updater;
    private Button updateButton;

    @Override public void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        web = new WebView(this);
        web.setBackgroundColor(0xfff5f6f8);
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        updateButton = new Button(this);
        updateButton.setVisibility(View.GONE);
        updateButton.setOnClickListener(view -> updater.requestInstall());
        layout.addView(updateButton, new LinearLayout.LayoutParams(-1, -2));
        layout.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(layout);
        updater = new AndroidUpdater(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setUserAgentString(settings.getUserAgentString() + " SaebyeokiseulAndroid/1.1");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return true;
                Uri target = request.getUrl();
                if (isAppPage(target)) return false;
                if ("https".equals(target.getScheme()) && request.hasGesture()) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, target)); }
                    catch (ActivityNotFoundException ignored) { toast("링크를 열 브라우저가 없습니다."); }
                }
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                closeExportPort();
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (isAppPage(Uri.parse(url)) && web.getUrl() != null && isAppPage(Uri.parse(web.getUrl()))) {
                    openExportPort();
                    updater.offer();
                }
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showConnectionError();
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) showConnectionError();
            }
        });
        web.setDownloadListener((url, userAgent, disposition, mime, length) -> {
            if ((APP_URL + "guide/roster-template.csv").equals(url)) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
                catch (ActivityNotFoundException ignored) { toast("예시 양식을 열 브라우저가 없습니다."); }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams parameters) {
                if (fileChooser != null) fileChooser.onReceiveValue(null);
                fileChooser = null;
                try {
                    startActivityForResult(parameters.createIntent(), PICK_REQUEST);
                    fileChooser = callback;
                    return true;
                } catch (ActivityNotFoundException ignored) {
                    callback.onReceiveValue(null);
                    toast("파일 선택 앱을 열지 못했습니다.");
                    return true;
                }
            }
        });
        web.loadUrl(APP_URL);
    }

    @Override protected void onResume() {
        super.onResume();
        if (updater != null) updater.onResume();
    }

    @Override protected void onPause() {
        if (updater != null) updater.onPause();
        super.onPause();
    }

    void showNativeUpdate(String title) {
        updateButton.setVisibility(title == null ? View.GONE : View.VISIBLE);
        if (title != null) {
            updateButton.setText(title);
            updateButton.setEnabled(!title.endsWith("…"));
        }
    }

    void runWhenUpdateIdle(Runnable install) {
        if (web.getUrl() == null || !isAppPage(Uri.parse(web.getUrl()))) return;
        web.evaluateJavascript("document.visibilityState === 'visible' && " +
            "document.documentElement.dataset.appUpdateIdle === 'true' && " +
            "!document.querySelector('[aria-modal=true]') && " +
            "!(document.activeElement && document.activeElement.matches('input,select,textarea'))",
            result -> { if ("true".equals(result) && !isFinishing() && !isDestroyed()) install.run(); });
    }

    private static boolean isAppPage(Uri uri) {
        if (uri == null || !"https".equals(uri.getScheme()) || !"changhyun-leek.github.io".equals(uri.getHost())) return false;
        String path = uri.getPath();
        return (uri.getPort() == -1 || uri.getPort() == 443) && path != null && path.startsWith("/crew-attendance/");
    }

    private void openExportPort() {
        closeExportPort();
        WebMessagePort[] ports = web.createWebMessageChannel();
        exportPort = ports[0];
        exportPort.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort port, WebMessage message) {
                if (port != exportPort || web.getUrl() == null || !isAppPage(Uri.parse(web.getUrl()))) return;
                if ("attendance-update-idle".equals(message.getData())) updater.offer();
                else handleExport(message.getData());
            }
        });
        web.postWebMessage(new WebMessage("saebyeokiseul-export-port", new WebMessagePort[]{ports[1]}), Uri.parse(ORIGIN));
    }

    private void closeExportPort() {
        if (exportPort != null) {
            exportPort.close();
            exportPort = null;
        }
    }

    private void handleExport(String message) {
        if (pendingFile != null || message == null || message.length() > 16_100_000) return;
        try {
            JSONObject file = new JSONObject(message);
            String name = file.getString("filename");
            if (!name.matches("[\\p{L}\\p{N} _-]{1,110}\\.(xlsx|txt|csv)")) throw new JSONException("invalid file name");
            String extension = name.substring(name.lastIndexOf('.') + 1);
            String mime = "xlsx".equals(extension) ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                : "csv".equals(extension) ? "text/csv" : "text/plain";
            String dataUrl = file.getString("dataUrl");
            int separator = dataUrl.indexOf(',');
            if (separator < 0 || !dataUrl.startsWith("data:") || !dataUrl.substring(0, separator).endsWith(";base64")) throw new JSONException("invalid data");
            byte[] bytes = Base64.decode(dataUrl.substring(separator + 1), Base64.DEFAULT);
            if (bytes.length > MAX_EXPORT_BYTES) throw new JSONException("file too large");
            pendingFile = bytes;
            Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mime).putExtra(Intent.EXTRA_TITLE, name);
            startActivityForResult(save, SAVE_REQUEST);
        } catch (JSONException | IllegalArgumentException | ActivityNotFoundException ignored) {
            pendingFile = null;
            toast("파일 저장을 열지 못했습니다.");
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == AndroidUpdater.INSTALL_PERMISSION_REQUEST) {
            updater.permissionResult();
            return;
        }
        if (requestCode == PICK_REQUEST && fileChooser != null) {
            fileChooser.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            fileChooser = null;
        }
        if (requestCode != SAVE_REQUEST) return;
        byte[] bytes = pendingFile;
        pendingFile = null;
        if (resultCode != RESULT_OK || data == null || data.getData() == null || bytes == null) return;
        try (OutputStream file = getContentResolver().openOutputStream(data.getData(), "w")) {
            if (file == null) throw new IOException("no output stream");
            file.write(bytes);
            toast("파일을 저장했습니다.");
        } catch (IOException | SecurityException ignored) {
            toast("파일을 저장하지 못했습니다. 다시 시도해주세요.");
        }
    }

    private void showConnectionError() {
        if (isFinishing() || (connectionDialog != null && connectionDialog.isShowing())) return;
        connectionDialog = new AlertDialog.Builder(this).setTitle("출석 앱에 연결할 수 없어요")
            .setMessage("인터넷 연결을 확인한 뒤 다시 시도해주세요.")
            .setPositiveButton("다시 시도", (dialog, button) -> web.loadUrl(APP_URL))
            .setNegativeButton("닫기", null).show();
    }

    private void toast(String message) { Toast.makeText(this, message, Toast.LENGTH_SHORT).show(); }

    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override protected void onDestroy() {
        closeExportPort();
        web.destroy();
        super.onDestroy();
    }
}
