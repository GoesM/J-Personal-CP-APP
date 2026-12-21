package cn.goesm.jcp;

import android.content.Context;
import android.content.pm.*;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

final class GitHub {
    private static final String SOURCE = "GoesM/J-Personal-CP-APP";

    private static HttpURLConnection connect(URL url) throws IOException {
        HttpURLConnection http = (HttpURLConnection) url.openConnection();
        http.setConnectTimeout(20000);
        http.setReadTimeout(45000);
        http.setInstanceFollowRedirects(false);
        http.setUseCaches(false);
        http.setRequestProperty("User-Agent", "J-Personal-CP-APP");
        return http;
    }

    private static void copy(InputStream in, OutputStream out, int limit) throws IOException {
        byte[] buf = new byte[8192];
        for (int count; (count = in.read(buf)) >= 0; ) {
            limit -= count;
            if (limit < 0) throw new IOException("返回的数据过大");
            out.write(buf, 0, count);
        }
    }

    private static JSONObject releaseInfo() throws Exception {
        HttpURLConnection http = connect(new URL("https://api.github.com/repos/" + SOURCE + "/releases/latest"));
        try {
            http.setRequestProperty("Accept", "application/vnd.github+json");
            int status = http.getResponseCode();
            JSONObject result = new JSONObject().put("status", status).put("data", JSONObject.NULL);
            if (status >= 200 && status < 300) {
                try (InputStream in = http.getInputStream()) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    copy(in, out, 4 * 1024 * 1024);
                    result.put("data", new JSONObject(out.toString("UTF-8")));
                }
            }
            return result;
        } catch (IOException | JSONException e) {
            throw new IOException("无法连接 GitHub，请检查网络后重试");
        } finally {
            http.disconnect();
        }
    }

    static JSONObject latest() throws Exception {
        JSONObject result = releaseInfo();
        int code = result.getInt("status");
        if (code == 404) throw new IOException("暂未找到正式发布版本");
        JSONObject data = result.optJSONObject("data");
        if (code != 200 || data == null || data.optBoolean("draft") || data.optBoolean("prerelease")) {
            throw new IOException("暂时无法获取正式版信息，请稍后再试");
        }
        return data;
    }

    private static void fetchApk(URL url, File file) throws IOException {
        for (int hop = 0; hop < 5; hop++) {
            if (!url.getProtocol().equals("https") || url.getUserInfo() != null ||
                    (url.getPort() != -1 && url.getPort() != 443) ||
                    !Arrays.asList("github.com", "release-assets.githubusercontent.com",
                        "objects.githubusercontent.com").contains(url.getHost())) {
                throw new IOException("不支持的更新地址");
            }
            HttpURLConnection http = connect(url);
            try {
                int code = http.getResponseCode();
                if (code >= 300 && code < 400 && http.getHeaderField("Location") != null) {
                    url = new URL(url, http.getHeaderField("Location"));
                    continue;
                }
                if (code != 200) throw new IOException("下载失败，请重新检查更新");
                try (InputStream in = http.getInputStream(); FileOutputStream out = new FileOutputStream(file)) {
                    copy(in, out, 128 * 1024 * 1024);
                }
                return;
            } finally {
                http.disconnect();
            }
        }
        throw new IOException("下载重定向过多");
    }

    private static void verify(Context context, File file, String version, String sha256) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (FileInputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) >= 0; ) sha.update(buf, 0, n);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : sha.digest()) hex.append(String.format(Locale.ROOT, "%02x", b));
        if (!hex.toString().equalsIgnoreCase(sha256)) throw new IOException("安装包校验失败，请重新下载");

        PackageManager manager = context.getPackageManager();
        PackageInfo mine = manager.getPackageInfo(context.getPackageName(), PackageManager.GET_SIGNATURES);
        PackageInfo apk = manager.getPackageArchiveInfo(file.getPath(), PackageManager.GET_SIGNATURES);
        if (apk == null || !mine.packageName.equals(apk.packageName) || !version.equals(apk.versionName)
                || mine.versionCode >= apk.versionCode || apk.signatures == null || apk.signatures.length == 0
                || !Arrays.equals(mine.signatures, apk.signatures)) {
            throw new IOException("安装包版本或签名不匹配，已阻止安装");
        }
    }

    static File download(Context context, JSONObject args) throws Exception {
        String version = args.getString("version");
        String sha256 = args.getString("sha256");
        if (!sha256.matches("[0-9a-fA-F]{64}")) throw new IOException("SHA-256 校验值无效");
        File target = UpdateProvider.file(context, version);
        if (Files.isRegularFile(target.toPath(), LinkOption.NOFOLLOW_LINKS)) {
            try {
                verify(context, target, version, sha256);
                UpdateProvider.prune(context, target);
                return target;
            } catch (IOException invalid) {
                // Never install an unverified cached file, even on a retry.
                target.delete();
            }
        }
        URL url = new URL("https://github.com/" + SOURCE + "/releases/download/v" + version
            + "/" + target.getName());
        File temp = File.createTempFile("jcp-part-", ".apk", target.getParentFile());
        try {
            fetchApk(url, temp);
            verify(context, temp, version, sha256);
            Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING,
                StandardCopyOption.ATOMIC_MOVE);
            UpdateProvider.prune(context, target);
            return target;
        } finally {
            temp.delete();
        }
    }
}
