package cn.goesm.jcp;

import android.app.Activity;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.util.concurrent.*;
import org.json.*;

public final class CoupleActivity extends Activity {
    private static final int NOTIFICATIONS = 32;
    private static final String PERMISSION = "android.permission.POST_NOTIFICATIONS";
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final ExecutorService local = Executors.newSingleThreadExecutor();
    private static final ExecutorService network = Executors.newSingleThreadExecutor();
    private static final ExecutorService cloud = Executors.newSingleThreadExecutor();
    private WebView web;
    private ProgressBar loading;
    private Vault vault;
    private long permissionRequest = -1;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        vault = new Vault(this);
        web = new WebView(this);
        installLayout();
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUseWideViewPort(true);
        settings.setDomStorageEnabled(true);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String url) {
                if (isDestroyed()) return;
                v.postVisualStateCallback(1, new WebView.VisualStateCallback() {
                    @Override public void onComplete(long id) { loading.setVisibility(View.GONE); }
                });
            }

            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri uri = req.getUrl();
                String path = uri.getPath();
                if (uri.toString().startsWith(ORIGIN + "/") && path != null && !path.contains("..")
                        && !path.contains("\\") && "GET".equals(req.getMethod())) {
                    try {
                        String ext = MimeTypeMap.getFileExtensionFromUrl(uri.toString());
                        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                        if ("js".equals(ext) || "mjs".equals(ext)) mime = "text/javascript";
                        if ("css".equals(ext)) mime = "text/css";
                        if ("svg".equals(ext)) mime = "image/svg+xml";
                        if ("html".equals(ext)) mime = "text/html";
                        return new WebResourceResponse(mime, "UTF-8", getAssets().open(path.substring(1)));
                    } catch (IOException ignored) {}
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, null);
            }
        });
        web.addJavascriptInterface(new Bridge(), "CoupleNative");
        web.loadUrl(ORIGIN + "/index.html");
    }

    // Own the insets on Android 15+ so modal sheets and the keyboard never
    // overlap the navigation bar, cutouts or bottom tabs.
    private void installLayout() {
        int frost = Color.rgb(240, 249, 255);
        FrameLayout container = new FrameLayout(this);
        container.setBackgroundColor(frost);
        web.setBackgroundColor(frost);
        container.addView(web, new FrameLayout.LayoutParams(-1, -1));
        loading = new ProgressBar(this);
        loading.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(Color.rgb(45, 128, 234)));
        loading.setContentDescription("正在打开我们的日历");
        container.addView(loading, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        Window window = getWindow();
        window.setStatusBarColor(frost);
        window.setNavigationBarColor(frost);
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false);
            container.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
            container.post(() -> {
                WindowInsetsController controller = window.getInsetsController();
                int light = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
                if (controller != null) controller.setSystemBarsAppearance(light, light);
            });
        } else {
            window.getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
        setContentView(container);
        container.requestApplyInsets();
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("!!(window.cpBack && window.cpBack())", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override protected void onDestroy() {
        web.removeJavascriptInterface("CoupleNative");
        web.destroy();
        super.onDestroy();
    }

    private void reply(long id, Object value, String error) {
        String json = new JSONArray().put(id).put(value == null ? JSONObject.NULL : value)
            .put(error == null ? JSONObject.NULL : error).toString();
        String script = "window.cpResult.apply(null,JSON.parse(" + JSONObject.quote(json) + "))";
        runOnUiThread(() -> {
            if (!isDestroyed()) web.evaluateJavascript(script, null);
        });
    }

    private void requestNotifications(long id) {
        if (isDestroyed()) return;
        SharedPreferences prompts = getSharedPreferences("notification-prompt", MODE_PRIVATE);
        // Saving an unrelated diary entry must not repeatedly prompt after a refusal.
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(PERMISSION) != PackageManager.PERMISSION_GRANTED
                && permissionRequest == -1 && !prompts.getBoolean("asked", false)) {
            prompts.edit().putBoolean("asked", true).apply();
            permissionRequest = id;
            requestPermissions(new String[]{PERMISSION}, NOTIFICATIONS);
        } else reply(id, false, null);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(code, permissions, grants);
        if (code != NOTIFICATIONS || permissionRequest < 0) return;
        long id = permissionRequest;
        permissionRequest = -1;
        try {
            reply(id, Reminders.refresh(this, null), null);
        } catch (Exception e) {
            reply(id, false, null);
        }
    }

    public final class Bridge {
        @JavascriptInterface public void post(String message) {
            try {
                JSONObject req = new JSONObject(message);
                long id = req.getLong("id");
                String method = req.getString("method");
                JSONObject args = req.optJSONObject("args");
                boolean update = method.equals("latest") || method.equals("download");
                ExecutorService queue = method.startsWith("cloud") ? cloud : update ? network : local;
                queue.execute(() -> invoke(id, method, args));
            } catch (JSONException ignored) {}
        }
    }

    private void invoke(long id, String method, JSONObject args) {
        try {
            Object value = null;
            switch (method) {
                case "load": value = vault.load(); break;
                case "save": vault.save(args.getJSONObject("state")); break;
                case "setCoupleIcon": value = CoupleIcons.set(this, args == null ? null : args.opt("key")); break;
                case "cloudInfo": case "cloudConnect": case "cloudRead": case "cloudWrite": case "cloudForget":
                    value = Cloud.invoke(vault, method, args); break;
                case "latest": value = GitHub.latest(); break;
                case "download": {
                    String path = GitHub.download(this, args).getPath();
                    runOnUiThread(() -> {
                        if (isDestroyed()) return;
                        try {
                            startActivity(UpdateProvider.installer());
                            reply(id, path, null);
                        } catch (RuntimeException e) {
                            reply(id, null, "无法打开安装器，请检查系统安装权限");
                        }
                    });
                    return;
                }
                case "reminders":
                    if (!args.getBoolean("enabled")) {
                        getSharedPreferences("notification-prompt", MODE_PRIVATE).edit().remove("asked").apply();
                    }
                    if (!Reminders.refresh(this, args)) {
                        runOnUiThread(() -> requestNotifications(id));
                        return;
                    }
                    value = true;
                    break;
                default: throw new IOException("不支持的操作");
            }
            reply(id, value, null);
        } catch (Exception e) {
            String hint = e instanceof IOException ? e.getMessage() : null;
            reply(id, null, hint == null ? "操作失败，请检查本机存储和网络" : hint);
        }
    }
}
