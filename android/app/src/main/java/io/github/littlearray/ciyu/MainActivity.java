package io.github.littlearray.ciyu;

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

import androidx.activity.OnBackPressedCallback;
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
    /* 最近一次收到的 insets 与待补发标记：insets 往往在 WebView 加载完页面之前
       就到了，那时页面还没注册 __setSafeArea，evaluateJavascript 等于白跑。
       这里先记下来，等页面加载完成再补发一次。 */
    private int pendingLeftPx = 0;
    private int pendingTopPx = 0;
    private int pendingRightPx = 0;
    private int pendingBottomPx = 0;
    private int pendingImePx = 0;
    private boolean insetsPending = false;
    private boolean webReady = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webView = getBridge().getWebView();
        if (webView != null) {
            webView.addJavascriptInterface(new ThemeBridge(), "AndroidTheme");
            /* insets 回调往往早于页面注册 __setSafeArea（实测 evaluateJavascript 返回 null）。
               轮询到页面真正有文档且 JS 注入成功后补发一次缓存值。 */
            final Runnable readyPoll = new Runnable() {
                private int attempts = 0;

                @Override
                public void run() {
                    if (webReady) return;
                    attempts++;
                    if (webView.getUrl() != null) {
                        webView.evaluateJavascript("typeof window.__setSafeArea", value -> {
                            if (!webReady && value != null && value.contains("function")) {
                                webReady = true;
                                flushInsets();
                            }
                        });
                    }
                    if (!webReady && attempts < 40) webView.postDelayed(this, 150);
                }
            };
            webView.postDelayed(readyPoll, 300);
        }
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        registerBackDispatch();
        enableEdgeToEdge();
        // 首帧就按系统配色出图；等 JS 读完 settings 再切会先闪一帧浅色
        applySystemBarTheme(systemDark());
    }

    /* WebView 的媒体查询跟随系统深浅色；用它与 JS 的 prefers-color-scheme 保持一致 */
    private boolean systemDark() {
        int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    /* 上报两组数：IME 高度与系统栏安全区。

       为什么不只靠 CSS 的 env()：本机 WebView 实测 env(safe-area-inset-top)
       恒为 0，decorView 无论消费不消费 insets，页面拿到的都是 0；而原来的实现
       又漏了侧边，导致横屏刘海区域被内容压住。所以安全区由原生量好，
       以 CSS 变量发布，页面只读变量、不再引用 env()，避免两头算或两头都不算。

       像素要换成 CSS px：WebView 的 layout 尺寸不一定等于屏幕宽度（平板分屏、
       折叠屏内屏），所以用「实际布局宽 / window.innerWidth」，和 JS 同一把尺子。 */
    private void reportInsets(Insets bars, int ime) {
        pendingLeftPx = bars.left;
        pendingTopPx = bars.top;
        pendingRightPx = bars.right;
        pendingBottomPx = bars.bottom;
        pendingImePx = ime;
        insetsPending = true;
        flushInsets();
    }

    /* 把最近一次 insets 发给页面。页面没准备好时不做任何事，等 readyPoll 再调。 */
    private void flushInsets() {
        if (!insetsPending || webView == null) return;
        /* 页面还没就绪就保留 pending，readyPoll 之后会再试 */
        if (!webReady && webView.getUrl() == null) return;
        final int left = pendingLeftPx, top = pendingTopPx, right = pendingRightPx, bottom = pendingBottomPx;
        String js = "(function(l,t,r,b,i){var w=window.innerWidth||0;var k=w>0?w/"
                + webView.getWidth() + ":0;var s=function(v){return Math.round(v*k)};"
                + "window.__setSafeArea&&window.__setSafeArea(s(" + left + "),s(" + top + "),s(" + right + "),s(" + bottom + "));"
                + "window.__setImeHeight&&window.__setImeHeight(s(" + pendingImePx + "));})()";
        final String script = js;
        webView.post(() -> {
            if (webView != null) webView.evaluateJavascript(script, null);
        });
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
            reportInsets(bars, ime.bottom);
            /* 返回原 insets，不要在这里 CONSUMED。实测：返回 CONSUMED 后这个监听
               再也不会被调用（后续布局、键盘弹出都收不到），页面永远拿不到
               安全区和键盘高度；返回原值则每次都正常回调。 */
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(decorView);
        /* 首次启动时 requestApplyInsets 常常在 WebView 创建之前就派发完了，
           窗口一直拿不到 insets；首帧后再补一次。 */
        decorView.post(() -> ViewCompat.requestApplyInsets(decorView));
    }

    /* 页面 CSS 像素宽（window.innerWidth 的近似值）：evaluateJavascript 是异步的，
       截屏前拿不到，只能用「设备宽 / 屏幕密度」代理。全屏竖屏下二者一致。 */
    private int cssWidthOf(WebView view) {
        float density = getResources().getDisplayMetrics().density;
        return Math.max(1, Math.round(view.getWidth() / density));
    }

    /* Capacitor 的 BridgeActivity 没有重写返回键（源码里搜不到 onBackPressed），
       系统返回会直接 finish 掉 Activity——页面里 pushState 压的历史拦不住它，
       用户点开总结弹窗 / 候选面板后按返回就直接退出到桌面。

       这里接管返回：先问页面「有没有浮层要关」——页面返回 "true" 表示它关了一个
       浮层，我们不退出；返回 "false" 或没有可关的浮层，才交给系统（退出应用）。
       页面侧对应 window.__handleBack()。 */
    private void registerBackDispatch() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                dispatchBackToPage(this);
            }
        });
    }

    private void dispatchBackToPage(OnBackPressedCallback callback) {
        if (webView == null) {
            callback.setEnabled(false);
            getOnBackPressedDispatcher().onBackPressed();
            return;
        }
        webView.evaluateJavascript(
                "(function(){try{return String(window.__handleBack?window.__handleBack():false);}catch(e){return 'false';}})()",
                value -> {
                    boolean consumed = value != null && value.contains("true");
                    if (consumed) return;
                    /* 页面没有浮层要关：放开这个回调，让系统按默认行为退出应用 */
                    callback.setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    callback.setEnabled(true);
                });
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
            /* CSS px → 视图像素：换算比例 = WebView 宽 / 页面 innerWidth。
               这里用「设备宽 / 密度」代理 innerWidth——它在全屏竖屏下与 innerWidth 一致，
               分屏时也按同一把尺子缩放，比直接用 DisplayMetrics.density 更贴近页面坐标系。 */
            final float scale = webView != null && webView.getWidth() > 0
                    ? webView.getWidth() / (float) Math.max(1, cssWidthOf(webView))
                    : getResources().getDisplayMetrics().density;
            runOnUiThread(() -> {
                try {
                    if (webView == null || width <= 0 || height <= 0) return;

                    int x = Math.max(0, Math.round(left * scale));
                    int y = Math.max(0, Math.round(top * scale));
                    int w = Math.min(Math.round(width * scale), webView.getWidth() - x);
                    int h = Math.min(Math.round(height * scale), webView.getHeight() - y);
                    if (w <= 0 || h <= 0) return;

                    /* 先把 dialog 的绘制状态备好：WebView 截图前要关闭硬件加速，
                       截完再恢复；否则 draw() 可能只拿到空白或前台缓冲。
                       恢复必须放在 finally 里——上面任何一步提前 return，
                       都会让 WebView 永久停在软件渲染。 */
                    boolean wasLayerTypeHardware = webView.getLayerType() == View.LAYER_TYPE_HARDWARE;
                    Bitmap bitmap;
                    try {
                        if (wasLayerTypeHardware) webView.setLayerType(View.LAYER_TYPE_SOFTWARE, null);

                        /* 宽高按卡片矩形取图；卡片可能比视口高，此时由 CSS 保证它不被
                           dialog 的 max-height 裁剪（见 .stats-dialog），截出来才是整张卡片。 */
                        bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                        Canvas canvas = new Canvas(bitmap);
                        canvas.translate(-x, -y);
                        webView.draw(canvas);
                    } finally {
                        if (wasLayerTypeHardware) webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
                    }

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
            /* 启动时页面还没收到 inset 回调前先问一次；left/right 为横屏刘海 */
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
