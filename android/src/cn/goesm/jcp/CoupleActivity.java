package cn.goesm.jcp;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.concurrent.*;
import org.json.*;

public final class CoupleActivity extends Activity {
    private static final int NOTIFICATIONS = 32;
    private static final int PICK_IMAGES = 33;
    private static final int SAVE_PHOTO = 34;
    private static final String PERMISSION = "android.permission.POST_NOTIFICATIONS";
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final ExecutorService local = Executors.newSingleThreadExecutor();
    private static final ExecutorService network = Executors.newSingleThreadExecutor();
    private static final ExecutorService cloud = Executors.newSingleThreadExecutor();
    private WebView web;
    private ProgressBar loading;
    private Vault vault;
    private long permissionRequest = -1;
    private ValueCallback<Uri[]> fileSelection;
    private boolean multiple;
    private PhotoDownload pendingPhoto;
    private long pendingPhotoId;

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
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback, FileChooserParams params) {
                int mode = params.getMode();
                if (fileSelection != null || !(ORIGIN + "/index.html").equals(v.getUrl()) ||
                        (mode != FileChooserParams.MODE_OPEN && mode != FileChooserParams.MODE_OPEN_MULTIPLE)) {
                    callback.onReceiveValue(null);
                    return true;
                }
                fileSelection = callback;
                multiple = mode == FileChooserParams.MODE_OPEN_MULTIPLE;
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("image/*")
                    .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/jpeg", "image/png", "image/webp"})
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try {
                    startActivityForResult(picker, PICK_IMAGES);
                } catch (ActivityNotFoundException | SecurityException unavailable) {
                    completeSelection(null);
                    Toast.makeText(CoupleActivity.this, "无法打开系统照片选择器", Toast.LENGTH_SHORT).show();
                }
                return true;
            }
        });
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
        completeSelection(null);
        if (pendingPhoto != null) pendingPhoto.close();
        pendingPhoto = null;
        web.removeJavascriptInterface("CoupleNative");
        web.destroy();
        // Run after pending requests on this Activity's serial queue. A new
        // Activity has its own Vault and cannot inherit this session.
        cloud.execute(vault.identity::clear);
        super.onDestroy();
    }

    private void completeSelection(Uri[] images) {
        ValueCallback<Uri[]> callback = fileSelection;
        fileSelection = null;
        if (callback != null) callback.onReceiveValue(images);
    }

    // Only pass temporary, picker-granted content URIs to the form. Neither
    // filesystem access nor general access to the photo library is needed.
    private boolean readablePhoto(Uri uri) {
        if (uri == null || !"content".equals(uri.getScheme()) || uri.getAuthority() == null ||
                (getPackageName() + ".update").equals(uri.getAuthority()) ||
                checkUriPermission(uri, android.os.Process.myPid(), android.os.Process.myUid(),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED) return false;
        String type = getContentResolver().getType(uri);
        return "image/jpeg".equals(type) || "image/png".equals(type) || "image/webp".equals(type);
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent result) {
        super.onActivityResult(requestCode, resultCode, result);
        if (requestCode == SAVE_PHOTO && pendingPhoto != null) {
            PhotoDownload download = pendingPhoto;
            long id = pendingPhotoId;
            pendingPhoto = null;
            if (resultCode != RESULT_OK || result == null) {
                download.close();
                reply(id, new JSONObject(java.util.Collections.singletonMap("cancelled", true)), null);
            } else {
                Uri target = result.getData();
                local.execute(() -> {
                    try (PhotoDownload photo = download) {
                        reply(id, photo.saveToDocument(this, target), null);
                    } catch (Exception e) {
                        reply(id, null, "照片另存失败，请检查所选位置和剩余空间。");
                    }
                });
            }
            return;
        }
        if (requestCode != PICK_IMAGES || fileSelection == null) return;
        Uri[] selected = null;
        if (resultCode == RESULT_OK && result != null) {
            try {
                LinkedHashSet<Uri> images = new LinkedHashSet<>();
                ClipData clip = result.getClipData();
                if (clip != null) {
                    for (int i = 0; i < clip.getItemCount(); i++) images.add(clip.getItemAt(i).getUri());
                } else {
                    images.add(result.getData());
                }
                if (!images.isEmpty() && (multiple || images.size() == 1) &&
                        images.stream().allMatch(this::readablePhoto)) selected = images.toArray(new Uri[0]);
            } catch (RuntimeException ignored) {
                // A third-party document provider may revoke access or return malformed metadata.
            }
            if (selected == null) Toast.makeText(this, "无法读取所选照片，请重新选择", Toast.LENGTH_SHORT).show();
        }
        completeSelection(selected);
    }

    private void chooseSaveLocation(long id, PhotoDownload download) {
        if (isDestroyed() || isFinishing() || pendingPhoto != null) {
            download.close();
            if (!isDestroyed()) reply(id, null, "请先完成上一张照片的保存。");
            return;
        }
        pendingPhotoId = id;
        pendingPhoto = download;
        try {
            startActivityForResult(download.createDocument(), SAVE_PHOTO);
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            pendingPhoto = null;
            download.close();
            reply(id, null, "无法打开系统的另存为窗口。");
        }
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
                case "cloudIdentity": case "cloudLogin": case "cloudPin": case "cloudLogout":
                case "cloudLikes": case "cloudLikeWrite":
                case "cloudMediaGet": case "cloudMediaPut": case "cloudTrack": case "cloudAudit":
                case "cloudOriginalPut":
                    value = Cloud.invoke(vault, method, args); break;
                case "cloudOriginalSave": {
                    PhotoDownload download = PhotoDownload.fetch(this, vault, args);
                    if (Build.VERSION.SDK_INT < 29) {
                        runOnUiThread(() -> chooseSaveLocation(id, download));
                        return;
                    }
                    try (PhotoDownload photo = download) {
                        value = photo.saveToPictures(getContentResolver());
                    } catch (Exception e) {
                        throw new IOException("无法保存到相册，请检查存储空间后重试。");
                    }
                    break;
                }
                case "latest": value = GitHub.latest(); break;
                case "download": {
                    File apk = GitHub.download(this, args);
                    String filename = "";
                    try {
                        filename = UpdateDownloads.publish(this, apk, args.getString("version"), args.getString("sha256"));
                    } catch (Exception ignored) {
                        // Publishing a copy is optional. Install only the verified private file.
                    }
                    HashMap<String, Object> result = new HashMap<>();
                    result.put("filename", filename == null ? "" : filename);
                    runOnUiThread(() -> {
                        if (isDestroyed()) return;
                        try {
                            startActivity(UpdateProvider.installer(apk));
                            result.put("installerOpened", true);
                        } catch (RuntimeException e) {
                            result.put("installerOpened", false);
                        }
                        reply(id, new JSONObject(result), null);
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
