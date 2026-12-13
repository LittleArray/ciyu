package com.cet4.vocab;

import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import java.io.File;
import java.io.FileOutputStream;
import java.io.FileWriter;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends BridgeActivity {
    private WebView webView;
    private int safeTop = 0;
    private int safeBottom = 0;
    private int imeHeight = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webView = getBridge().getWebView();
        if (webView != null) {
            webView.addJavascriptInterface(new ThemeBridge(), "AndroidTheme");
        }
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        enableEdgeToEdge();
        applySystemBarTheme(false);
    }

    private void enableEdgeToEdge() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        View decorView = getWindow().getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(decorView, (view, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            float density = getResources().getDisplayMetrics().density;
            safeTop = Math.round(bars.top / density);
            safeBottom = Math.round(bars.bottom / density);
            imeHeight = Math.round(ime.bottom / density);
            if (webView != null) {
                webView.post(() -> webView.evaluateJavascript(
                        "window.__setSafeArea&&window.__setSafeArea(" + safeTop + "," + safeBottom + ");"
                                + "window.__setImeHeight&&window.__setImeHeight(" + imeHeight + ")",
                        null));
            }
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(decorView);
    }

    private void applySystemBarTheme(final boolean dark) {
        runOnUiThread(() -> {
            WindowInsetsControllerCompat controller =
                    WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
            controller.setAppearanceLightStatusBars(!dark);
            controller.setAppearanceLightNavigationBars(!dark);
            controller.setSystemBarsBehavior(
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                getWindow().setStatusBarContrastEnforced(false);
                getWindow().setNavigationBarContrastEnforced(false);
            }
        });
    }

    public class ThemeBridge {
        @JavascriptInterface
        public void setDark(boolean dark) {
            applySystemBarTheme(dark);
        }

        @JavascriptInterface
        public void shareSummary(int left, int top, int width, int height, String filename) {
            final String safeName = (filename == null ? "cet4-stats.png" : filename)
                    .replaceAll("[^a-zA-Z0-9._-]", "_");
            runOnUiThread(() -> {
                try {
                    if (webView == null || width <= 0 || height <= 0) return;
                    float density = getResources().getDisplayMetrics().density;
                    int x = Math.max(0, Math.round(left * density));
                    int y = Math.max(0, Math.round(top * density));
                    int w = Math.min(Math.round(width * density), webView.getWidth() - x);
                    int h = Math.min(Math.round(height * density), webView.getHeight() - y);
                    if (w <= 0 || h <= 0) return;
                    Bitmap bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                    Canvas canvas = new Canvas(bitmap);
                    canvas.translate(-x, -y);
                    webView.draw(canvas);

                    File dir = new File(getCacheDir(), "shared");
                    if (!dir.exists() && !dir.mkdirs()) throw new Exception("cache dir");
                    File file = new File(dir, safeName);
                    try (FileOutputStream out = new FileOutputStream(file)) {
                        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
                    }
                    Uri uri = FileProvider.getUriForFile(
                            MainActivity.this,
                            getPackageName() + ".fileprovider",
                            file);
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType("image/png");
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(Intent.createChooser(send, "分享学习总结"));
                } catch (Exception error) {
                    Toast.makeText(MainActivity.this, "截图生成失败", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public String getSafeArea() {
            return "{\"top\":" + safeTop + ",\"bottom\":" + safeBottom + "}";
        }

        @JavascriptInterface
        public String getImeHeight() {
            return String.valueOf(imeHeight);
        }

        @JavascriptInterface
        public String saveText(String filename, String content) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/CET4");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) return "";
                    try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                        if (out == null) return "";
                        out.write(content.getBytes(StandardCharsets.UTF_8));
                    }
                    return "Download/CET4/" + filename;
                }
                File dir = new File(getExternalFilesDir(null), "exports");
                if (!dir.exists() && !dir.mkdirs()) return "";
                File target = new File(dir, filename);
                try (FileWriter writer = new FileWriter(target)) {
                    writer.write(content);
                }
                return target.getAbsolutePath();
            } catch (Exception error) {
                return "";
            }
        }
    }
}
