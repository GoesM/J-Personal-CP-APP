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
    private static final Pattern MEDIA_ID = Pattern.compile("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}");
    private static final Pattern JPEG = Pattern.compile("/9j/[A-Za-z0-9+/]+={0,2}");
    private final String url, code, authorization, pin;
    private final Identity identity;

    private Cloud(JSONObject input, Identity identity) throws IOException {
        this.identity = identity;
        code = input.optString("code", "").trim();
        Matcher parsed = CODE.matcher(code);
        if (!parsed.matches()) throw new IOException("请完整粘贴服务器生成的设备授权码。");
        pin = parsed.group(1);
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
        authorization = identity.authorization(url, code, parsed.group(2));
    }

    static Object invoke(Vault vault, String method, JSONObject args) throws Exception {
        if ("cloudForget".equals(method)) {
            vault.setCloud(null);
            return true;
        }
        if ("cloudConnect".equals(method)) {
            // Never forward an existing identity when checking another device.
            Cloud candidate = new Cloud(args, new Identity());
            JSONObject result = candidate.exchange("cloudRead", new JSONObject());
            vault.setCloud(new JSONObject().put("url", candidate.url).put("code", candidate.code));
            return result.put("url", candidate.url);
        }
        try {
            JSONObject stored = vault.cloud();
            if ("cloudInfo".equals(method)) {
                return stored == null ? null : new JSONObject().put("url", new Cloud(stored, vault.identity).url);
            }
            if (stored == null) throw new IOException("UNAUTHORIZED");
            return new Cloud(stored, vault.identity).exchange(method, args == null ? new JSONObject() : args);
        } finally {
            if ("cloudLogout".equals(method)) vault.identity.clear();
        }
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

    private static long number(JSONObject source, String field) throws IOException {
        Object value = source.opt(field);
        if (value instanceof Number) {
            double n = ((Number) value).doubleValue();
            if (n >= 0 && n <= 9007199254740991L && n == (long) n) return (long) n;
        }
        if ("revision".equals(field)) throw new IOException("云端版本号无效。");
        if ("before".equals(field)) throw new IOException("记录页码无效。");
        throw new IOException("照片大小或分片编号无效。");
    }

    private static String actor(JSONObject args) throws IOException {
        Object name = args.opt("actor");
        if ("male".equals(name) || "female".equals(name)) return (String) name;
        throw new IOException("请先选择本机身份。");
    }

    private static String mediaId(JSONObject args) throws IOException {
        Object id = args.opt("id");
        if (id instanceof String && MEDIA_ID.matcher((String) id).matches()) return (String) id;
        throw new IOException("照片编号无效。");
    }

    private static boolean jpeg(Object value) {
        return value instanceof String && ((String) value).length() % 4 == 0 && JPEG.matcher((String) value).matches();
    }

    private static String string(JSONObject source, String field) throws IOException {
        Object value = source.opt(field);
        if (value instanceof String) return (String) value;
        throw new IOException("照片信息不完整，请重试。");
    }

    private static boolean originalFlag(JSONObject source) throws IOException {
        Object value = source.opt("original");
        if (!(value instanceof Boolean)) throw new IOException("无法确认照片版本。");
        return (Boolean) value;
    }

    private static OriginalPhoto metadata(String id, JSONObject source, boolean original) throws IOException {
        return new OriginalPhoto(id, number(source, "size"), string(source, "name"), string(source, "mime"),
            string(source, "sha256"), original);
    }

    private boolean likesScope(JSONObject args, String method) throws IOException {
        if (!args.has("scope")) return false;
        if (!"likes".equals(args.opt("scope")) || !("cloudOriginalPut".equals(method)
                || "cloudOriginalSave".equals(method) || "cloudMediaGet".equals(method)))
            throw new IOException("照片范围无效。");
        identity.requireSession();
        return true;
    }

    private static String originalQuery(String id, long index, boolean like) {
        return (like ? "likeOriginal=" : "original=") + id + "&index=" + index;
    }

    // Read all parts on the cloud queue with one immutable set of credentials.
    // The internal part response never crosses the WebView bridge.
    static OriginalPhoto downloadOriginal(Vault vault, JSONObject args, File file) throws Exception {
        JSONObject stored = vault.cloud();
        if (stored == null) throw new IOException("UNAUTHORIZED");
        Cloud client = new Cloud(stored, vault.identity);
        boolean like = client.likesScope(args, "cloudOriginalSave");
        String id = mediaId(args);
        OriginalPhoto first = null;
        try (FileOutputStream out = new FileOutputStream(file)) {
            for (int index = 0; first == null || index < first.parts; index++) {
                JSONObject part = client.request("cloudOriginalSave", originalQuery(id, index, like), null, -1);
                OriginalPhoto photo = metadata(id, part, originalFlag(part));
                if (first == null) first = photo;
                else first.checkSame(photo);
                out.write(photo.decode(index, string(part, "chunk")));
            }
        }
        first.verify(file);
        return first;
    }

    private JSONObject response(String method, JSONObject args, JSONObject result) throws Exception {
        switch (method) {
            case "cloudIdentity": case "cloudLogin": case "cloudPin":
                return identity.accept(method, args, result, url, code);
            case "cloudLikes": case "cloudLikeWrite":
                return identity.likesResponse(result, number(result, "revision"));
            case "cloudOriginalPut":
                if (!Boolean.TRUE.equals(result.opt("ok")) || !(result.opt("complete") instanceof Boolean))
                    throw new JSONException("complete");
                return new JSONObject().put("ok", true).put("complete", result.get("complete"));
            case "cloudMediaPut": case "cloudTrack": case "cloudLogout":
                if (!Boolean.TRUE.equals(result.opt("ok"))) throw new JSONException("ok");
                return new JSONObject().put("ok", true);
            case "cloudMediaGet":
                if (!jpeg(result.opt("image"))) throw new JSONException("image");
                JSONObject preview = new JSONObject().put("image", result.get("image"));
                if (!args.getBoolean("thumb") && result.has("original")) {
                    String mime = string(result, "mime");
                    String name = OriginalPhoto.safeName(mediaId(args), string(result, "name"), mime);
                    long size = number(result, "size");
                    if (size < 1 || size > OriginalPhoto.MAX) throw new JSONException("size");
                    preview.put("original", originalFlag(result)).put("size", size).put("name", name).put("mime", mime);
                }
                return preview;
            case "cloudAudit":
                if (!(result.opt("more") instanceof Boolean)) throw new JSONException("more");
                return new JSONObject().put("items", result.getJSONArray("items")).put("more", result.get("more"));
            default:
                return new JSONObject().put("revision", number(result, "revision")).put("data", result.getJSONObject("data"));
        }
    }

    private static final class UnsupportedStars extends Exception {}

    private static boolean wholeStars(JSONObject data) {
        JSONArray activities = data.optJSONArray("activities");
        if (activities == null) return false;
        for (int i = 0; i < activities.length(); i++) {
            JSONObject activity = activities.optJSONObject(i);
            Object score = activity == null ? null : activity.opt("score");
            if (!(score instanceof Number)) return false;
            double stars = ((Number) score).doubleValue();
            if (stars < 1 || stars > 5 || stars != (int) stars) return false;
        }
        return true;
    }

    private JSONObject exchange(String method, JSONObject args) throws Exception {
        long rev = -1;
        byte[] body = null;
        String query = "features=stars";
        boolean like = likesScope(args, method);
        switch (method) {
            case "cloudIdentity":
                query = "identity=1";
                break;
            case "cloudLogin":
                query = "identity=login";
                body = new JSONObject().put("actor", actor(args)).put("pin", Identity.pin(args, "pin"))
                    .toString().getBytes(UTF_8);
                break;
            case "cloudPin":
                identity.requireSession();
                String current = Identity.pin(args, "current"), next = Identity.pin(args, "next");
                if (current.isEmpty() && next.isEmpty()) throw new IOException("身份密码须为 6 位数字。");
                query = "identity=pin";
                body = new JSONObject().put("current", current).put("next", next).toString().getBytes(UTF_8);
                break;
            case "cloudLogout":
                query = "identity=logout";
                body = "{}".getBytes(UTF_8);
                break;
            case "cloudLikes": case "cloudLikeWrite":
                identity.requireSession();
                query = "likes=1";
                if ("cloudLikeWrite".equals(method))
                    body = Identity.likesPayload(args, number(args, "revision")).toString().getBytes(UTF_8);
                break;
            case "cloudRead":
                if (args.has("revision")) rev = number(args, "revision");
                break;
            case "cloudWrite":
                if (args.optJSONObject("data") == null) throw new IOException("云端数据格式无效。");
                body = new JSONObject().put("revision", number(args, "revision")).put("data", args.getJSONObject("data"))
                    .put("actor", actor(args)).toString().getBytes(UTF_8);
                break;
            case "cloudMediaGet":
                if (!(args.opt("thumb") instanceof Boolean)) throw new IOException("照片读取参数无效。");
                boolean thumbnail = args.getBoolean("thumb");
                query = (like ? (thumbnail ? "likeThumb=" : "likeMedia=")
                    : (thumbnail ? "thumb=" : "media=")) + mediaId(args);
                break;
            case "cloudMediaPut":
                query = "media=" + mediaId(args);
                if (!jpeg(args.opt("image")) || !jpeg(args.opt("thumb"))) throw new IOException("请重新选择有效的 JPEG 照片。");
                // Android's JSON writer escapes slashes, including every '/' in
                // base64. The validated alphabet needs no escapes on the wire.
                body = ("{\"image\":\"" + args.getString("image") + "\",\"thumb\":\"" +
                    args.getString("thumb") + "\"}").getBytes(UTF_8);
                break;
            case "cloudOriginalPut":
                String id = mediaId(args);
                long index = number(args, "index");
                OriginalPhoto photo = metadata(id, args, true);
                String chunk = string(args, "chunk");
                photo.decode(index, chunk);
                query = originalQuery(id, index, like);
                // Leave validated base64 unescaped, even for an all-0xff part.
                body = ("{\"chunk\":\"" + chunk + "\",\"size\":" + photo.size +
                    ",\"sha256\":\"" + photo.sha256 + "\",\"name\":" + JSONObject.quote(photo.name) +
                    ",\"mime\":" + JSONObject.quote(photo.mime) + "}").getBytes(UTF_8);
                break;
            case "cloudAudit":
                query = "audit=" + number(args, "before");
                break;
            case "cloudTrack":
                Object action = args.opt("action");
                if (!"identity".equals(action) && !"preferences".equals(action) &&
                        !"login".equals(action) && !"logout".equals(action)) throw new IOException("操作类型无效。");
                query = "audit=0";
                body = new JSONObject().put("actor", actor(args)).put("action", action).toString().getBytes(UTF_8);
                break;
            default: throw new IOException("未知操作。");
        }
        JSONObject result;
        try {
            result = request(method, query, body, rev);
        } catch (UnsupportedStars oldServer) {
            if (body != null && !wholeStars(args.getJSONObject("data")))
                throw new IOException("当前私人空间暂不支持半星。请先升级私人空间服务，或选择整星后再保存。");
            result = request(method, "features=plans", body, rev);
        }
        try {
            return result == null ? null : response(method, args, result);
        } catch (JSONException e) {
            throw new IOException("云端数据不完整，请检查服务。");
        }
    }

    private static JSONObject readJson(InputStream source, int limit) throws IOException, JSONException {
        try (InputStream in = source) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[Math.min(limit, 16384)];
            for (int n; (n = in.read(buffer)) >= 0;) {
                if (out.size() + n > limit) throw new JSONException("size");
                out.write(buffer, 0, n);
            }
            return new JSONObject(out.toString("UTF-8"));
        }
    }

    private JSONObject request(String method, String query, byte[] body, long rev) throws Exception {
        if (body != null && body.length > MAX_WRITE) throw new IOException("数据超过 4 MiB，无法保存。");
        HttpsURLConnection http = (HttpsURLConnection) new URL(url + "/v1/data?" + query).openConnection();
        int status;
        String problem = "";
        try {
            if (pin != null) http.setSSLSocketFactory(pinnedFactory());
            http.setConnectTimeout(12000);
            http.setReadTimeout(25000);
            http.setInstanceFollowRedirects(false);
            http.setUseCaches(false);
            http.setRequestProperty("Authorization", authorization);
            http.setRequestProperty("Accept", "application/json");
            http.setRequestProperty("User-Agent", "J-Personal-CP-APP");
            http.setRequestProperty("Cache-Control", "no-store");
            if (body != null) {
                http.setRequestMethod("PUT");
                http.setRequestProperty("Content-Type", "application/json");
                http.setFixedLengthStreamingMode(body.length);
                http.setDoOutput(true);
                try (OutputStream out = http.getOutputStream()) { out.write(body); }
            } else if (rev >= 0) {
                http.setRequestProperty("If-None-Match", "\"" + rev + "\"");
            }
            status = http.getResponseCode();
            if (status == 200) return readJson(http.getInputStream(), MAX_READ);
            if (status == 400 || status == 403 || status == 409 || status == 429) {
                InputStream error = http.getErrorStream();
                try {
                    if (error != null) problem = readJson(error, 1024).optString("error", "");
                } catch (IOException | JSONException ignored) { /* Keep the original status. */ }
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
        if (status == 304 && rev >= 0) return null;
        if (status == 401) {
            identity.clear();
            throw new IOException("UNAUTHORIZED");
        }
        if (status == 403) {
            if ("identity_required".equals(problem)) identity.clear();
            throw new IOException(Identity.denied(problem));
        }
        if (status == 429 && "pin_limited".equals(problem)) throw new IOException("PIN_LIMITED");
        if (status == 409 && "category_in_use".equals(problem)) throw new IOException("CATEGORY_IN_USE");
        // Legacy feature fallback is strictly limited to regular shared records.
        if (status == 400 && "invalid_query".equals(problem)) {
            if ("features=stars".equals(query)) throw new UnsupportedStars();
            if ("cloudIdentity".equals(method)) throw new IOException("IDENTITY_UNSUPPORTED");
        }
        if (status == 404 && ("cloudMediaGet".equals(method) || "cloudOriginalSave".equals(method)))
            throw new IOException("云端未找到这张照片。");
        if (status == 409) throw new IOException("CONFLICT");
        if (status == 400 && "cloudRead".equals(method))
            throw new IOException("无法读取约会计划。请核对服务地址，并确认管理员已升级私人空间服务。");
        if (status == 400 || status == 422) throw new IOException("数据未通过服务器校验，请核对记录格式。");
        if (status == 413) throw new IOException("数据过大，无法保存。");
        if (status == 426)
            throw new IOException("应用与私人空间版本不兼容。请管理员更新私人空间服务并完成数据迁移，再用新版应用连接。");
        if (status == 429) throw new IOException("请求过于频繁，请稍后重试。");
        throw new IOException("云服务器响应异常，请检查服务地址和版本。");
    }
}
