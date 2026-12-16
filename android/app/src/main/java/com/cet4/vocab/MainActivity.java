package com.cet4.vocab;

import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.content.res.Configuration;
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
    private int safeLeft = 0;
    private int safeRight = 0;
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
        // 首帧就按系统配色出图；等 JS 读完 settings 再切会先闪一帧浅色
        applySystemBarTheme(systemDark());
    }

    /* WebView 的媒体查询跟随系统深浅色；用它与 JS 的 prefers-color-scheme 保持一致 */
    private boolean systemDark() {
        int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    /* WindowInsets 的像素要除以 density 才是 CSS px。WebView 的 layout 尺寸不一定
       等于屏幕宽度（平板分屏、折叠屏内屏），所以这里不用 DisplayMetrics.density，
       而用「实际布局宽 / window.innerWidth」，和 JS 用同一把尺子。 */
    private void reportInsets(int left, int top, int right, int bottom, int ime) {
        if (webView == null) return;
        String leftPx = String.valueOf(left);
        String topPx = String.valueOf(top);
        String rightPx = String.valueOf(right);
        String bottomPx = String.valueOf(bottom);
        String imePx = String.valueOf(ime);
        webView.post(() -> webView.evaluateJavascript(
                "(function(l,t,r,b,i){var w=window.innerWidth||0;var k=w>0?w/"
                        + webView.getWidth() + ":0;var s=function(v){return Math.round(v*k)};"
                        + "window.__setSafeArea&&window.__setSafeArea(s(" + leftPx + "),s(" + topPx + "),s(" + rightPx + "),s(" + bottomPx + "));"
                        + "window.__setImeHeight&&window.__setImeHeight(s(" + imePx + "));})()",
                null));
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
            safeLeft = Math.round(bars.left / density);
            safeRight = Math.round(bars.right / density);
            imeHeight = Math.round(ime.bottom / density);
            reportInsets(bars.left, bars.top, bars.right, bars.bottom, ime.bottom);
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
            /* left/right 为横屏刘海的安全区；竖屏恒为 0 */
            return "{\"top\":" + safeTop + ",\"bottom\":" + safeBottom
                    + ",\"left\":" + safeLeft + ",\"right\":" + safeRight + "}";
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
