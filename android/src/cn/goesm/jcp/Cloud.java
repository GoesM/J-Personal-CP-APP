package cn.goesm.jcp;

import java.io.*;
import java.net.*;
import java.security.*;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.regex.*;
import javax.net.ssl.*;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Methods execute on their own serial queue, separate from updates and reminders. */
final class Cloud {
    private static final int MAX_WRITE = 4 * 1024 * 1024;
    private static final int MAX_READ = 5 * 1024 * 1024;
    private static final Pattern URL_PATTERN = Pattern.compile(
        "(?i)https://(?:[a-z0-9.-]+|\\[[a-f0-9:]+\\])(?::\\d{1,5})?(?:/[\\w.~-]+)*");
    private static final Pattern CODE = Pattern.compile(
        "(?:jcp1\\.([a-f0-9]{64})\\.)?([A-Za-z0-9_-]{43})");
    private final String url, code, token, pin;

    private Cloud(JSONObject input) throws IOException {
        code = input.optString("code", "").trim();
        Matcher parsed = CODE.matcher(code);
        if (!parsed.matches()) throw new IOException("请完整粘贴服务器生成的设备授权码。");
        pin = parsed.group(1);
        token = parsed.group(2);
        url = input.optString("url", "").trim().replaceFirst("/+$", "");
        try {
            if (url.length() > 2048 || !URL_PATTERN.matcher(url).matches()
                    || url.matches(".*/\\.{1,2}(/.*)?")) throw new IllegalArgumentException();
            URI server = URI.create(url);
            if (server.getHost() == null || server.getPort() == 0 || server.getPort() > 65535)
                throw new IllegalArgumentException();
        } catch (IllegalArgumentException invalid) {
            throw new IOException("请填写 HTTPS 服务地址，不能含账号、密码、查询参数或片段。");
        }
    }

    static Object invoke(Vault vault, String method, JSONObject args) throws Exception {
        if ("cloudForget".equals(method)) {
            vault.setCloud(null);
            return true;
        }
        if ("cloudConnect".equals(method)) {
            Cloud candidate = new Cloud(args);
            JSONObject result = candidate.exchange(false, new JSONObject());
            vault.setCloud(new JSONObject().put("url", candidate.url).put("code", candidate.code));
            return result.put("url", candidate.url);
        }
        JSONObject stored = vault.cloud();
        if ("cloudInfo".equals(method)) {
            return stored == null ? null : new JSONObject().put("url", new Cloud(stored).url);
        }
        if (stored == null) throw new IOException("UNAUTHORIZED");
        if (!"cloudRead".equals(method) && !"cloudWrite".equals(method)) throw new IOException("未知操作。");
        return new Cloud(stored).exchange("cloudWrite".equals(method), args);
    }

    // The pin is supplied out-of-band in the device code. A pin applies only
    // to this connection, never to GitHub, the WebView, or other device codes.
    // HttpsURLConnection still uses its default DNS/IP hostname verifier.
    private SSLSocketFactory pinnedFactory() throws GeneralSecurityException {
        X509TrustManager manager = new X509TrustManager() {
            @Override public void checkServerTrusted(X509Certificate[] chain, String authType)
                    throws CertificateException {
                if (chain == null || chain.length == 0) throw new CertificateException();
                chain[0].checkValidity();
                try {
                    byte[] actual = MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded());
                    byte[] expected = new byte[32];
                    for (int i = 0; i < expected.length; i++)
                        expected[i] = (byte) Integer.parseInt(pin.substring(2 * i, 2 * i + 2), 16);
                    if (!MessageDigest.isEqual(expected, actual)) throw new CertificateException();
                } catch (NoSuchAlgorithmException e) {
                    throw new CertificateException(e);
                }
            }
            @Override public void checkClientTrusted(X509Certificate[] chain, String authType)
                    throws CertificateException { throw new CertificateException(); }
            @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
        };
        SSLContext ssl = SSLContext.getInstance("TLS");
        ssl.init(null, new TrustManager[]{manager}, null);
        return ssl.getSocketFactory();
    }

    private static long revision(JSONObject source) throws IOException {
        Object value = source.opt("revision");
        if (value instanceof Number) {
            double n = ((Number) value).doubleValue();
            if (n >= 0 && n <= 9007199254740991L && n == (long) n) return (long) n;
        }
        throw new IOException("云端版本号无效。");
    }

    private JSONObject exchange(boolean put, JSONObject args) throws Exception {
        long rev = put || args.has("revision") ? revision(args) : -1;
        byte[] body = put ? new JSONObject().put("revision", rev)
            .put("data", args.getJSONObject("data")).toString().getBytes(UTF_8) : null;
        if (put && body.length > MAX_WRITE) throw new IOException("数据超过 4 MiB，无法保存。");
        HttpsURLConnection http = (HttpsURLConnection) new URL(url + "/v1/data?features=mbti").openConnection();
        int status;
        try {
            if (pin != null) http.setSSLSocketFactory(pinnedFactory());
            http.setConnectTimeout(12000);
            http.setReadTimeout(25000);
            http.setInstanceFollowRedirects(false);
            http.setUseCaches(false);
            http.setRequestProperty("Authorization", "Bearer " + token);
            http.setRequestProperty("Accept", "application/json");
            http.setRequestProperty("User-Agent", "J-Personal-CP-APP");
            http.setRequestProperty("Cache-Control", "no-store");
            if (put) {
                http.setRequestMethod("PUT");
                http.setRequestProperty("Content-Type", "application/json");
                http.setFixedLengthStreamingMode(body.length);
                http.setDoOutput(true);
                try (OutputStream out = http.getOutputStream()) { out.write(body); }
            } else if (rev >= 0) {
                http.setRequestProperty("If-None-Match", "\"" + rev + "\"");
            }
            status = http.getResponseCode();
            if (status == 200) {
                try (InputStream in = http.getInputStream()) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buffer = new byte[16384];
                    for (int n; (n = in.read(buffer)) >= 0;) {
                        if (out.size() + n > MAX_READ) throw new JSONException("size");
                        out.write(buffer, 0, n);
                    }
                    JSONObject result = new JSONObject(out.toString("UTF-8"));
                    return new JSONObject().put("revision", revision(result))
                        .put("data", result.getJSONObject("data"));
                }
            }
        } catch (SSLException | GeneralSecurityException e) {
            throw new IOException("服务器证书校验失败，请核对地址和设备授权码。");
        } catch (IOException e) {
            throw new IOException("无法连接云服务器，请检查网络与服务器地址。");
        } catch (JSONException e) {
            throw new IOException("云端数据不完整或超过 5 MiB，请检查服务。");
        } finally {
            http.disconnect();
        }
        if (status == 304 && !put && rev >= 0) return null;
        if (status == 401 || status == 403) throw new IOException("UNAUTHORIZED");
        if (status == 409) throw new IOException("CONFLICT");
        if (status == 400 || status == 422) throw new IOException("数据未通过服务器校验，请核对记录格式。");
        if (status == 413) throw new IOException("数据过大，无法保存。");
        if (status == 429) throw new IOException("请求过于频繁，请稍后重试。");
        throw new IOException("云服务器响应异常，请检查服务地址和版本。");
    }
}
