package cn.goesm.jcp;

import android.content.Context;
import android.content.pm.*;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.regex.*;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

final class GitHub {
    private static final String SOURCE = "GoesM/J-Personal-CP-APP";
    private static final Pattern ROUTE = Pattern.compile(
        "/repos/[a-zA-Z0-9_-]+/([a-zA-Z0-9_.-]+)(/contents/j-couple\\.json(\\?ref=[a-zA-Z0-9_./%-]+)?)?");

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

    private static JSONObject request(String path, String token, JSONObject body) throws Exception {
        HttpURLConnection http = connect(new URL("https://api.github.com" + path));
        try {
            http.setRequestProperty("Accept", "application/vnd.github+json");
            if (token != null) http.setRequestProperty("Authorization", "Bearer " + token);
            if (body != null) {
                byte[] bytes = body.toString().getBytes(UTF_8);
                http.setRequestMethod("PUT");
                http.setRequestProperty("Content-Type", "application/json");
                http.setFixedLengthStreamingMode(bytes.length);
                http.setDoOutput(true);
                try (OutputStream out = http.getOutputStream()) {
                    out.write(bytes);
                }
            }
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

    static JSONObject sync(JSONObject args, String token) throws Exception {
        String path = args.getString("path");
        String method = args.getString("method");
        Matcher route = ROUTE.matcher(path);
        boolean put = method.equals("PUT");
        if (!route.matches() || route.group(1).matches("\\.+") || !(put || method.equals("GET"))
                || (put && (route.group(2) == null || route.group(3) != null
                   || !(args.getJSONObject("body").opt("content") instanceof String)))) {
            throw new IOException("仅支持指定 GitHub 仓库的情侣数据文件");
        }
        if (!token.matches("[!-~]{1,1024}")) throw new IOException("请先绑定有效令牌");
        return request(path, token, put ? args.getJSONObject("body") : null);
    }

    static JSONObject latest() throws Exception {
        // Never send the data repository's credential to the public releases endpoint.
        JSONObject result = request("/repos/" + SOURCE + "/releases/latest", null, null);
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

    static File download(Context context, JSONObject args) throws Exception {
        String version = args.getString("version");
        String sha256 = args.getString("sha256");
        if (!version.matches("\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}") || !sha256.matches("[0-9a-fA-F]{64}")) {
            throw new IOException("版本号或 SHA-256 校验值无效");
        }
        URL url = new URL("https://github.com/" + SOURCE + "/releases/download/v" + version
            + "/J-Personal-CP-" + version + "-android.apk");
        File temp = File.createTempFile("jcp-", ".apk", context.getCacheDir());
        try {
            fetchApk(url, temp);
            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            try (FileInputStream in = new FileInputStream(temp)) {
                byte[] buf = new byte[8192];
                for (int n; (n = in.read(buf)) >= 0; ) sha.update(buf, 0, n);
            }
            StringBuilder hex = new StringBuilder();
            for (byte b : sha.digest()) hex.append(String.format(Locale.ROOT, "%02x", b));
            if (!hex.toString().equalsIgnoreCase(sha256)) throw new IOException("安装包校验失败，请重新下载");

            PackageManager manager = context.getPackageManager();
            PackageInfo mine = manager.getPackageInfo(context.getPackageName(), PackageManager.GET_SIGNATURES);
            PackageInfo apk = manager.getPackageArchiveInfo(temp.getPath(), PackageManager.GET_SIGNATURES);
            if (apk == null || !mine.packageName.equals(apk.packageName) || !version.equals(apk.versionName)
                    || mine.versionCode >= apk.versionCode || apk.signatures == null
                    || !Arrays.equals(mine.signatures, apk.signatures)) {
                throw new IOException("安装包版本或签名不匹配，已阻止安装");
            }
            File target = UpdateProvider.file(context);
            Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING,
                StandardCopyOption.ATOMIC_MOVE);
            return target;
        } finally {
            temp.delete();
        }
    }
}
