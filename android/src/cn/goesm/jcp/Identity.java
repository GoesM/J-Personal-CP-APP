package cn.goesm.jcp;

import java.io.IOException;
import org.json.*;

/** One Activity's authenticated identity. Only used on the serial cloud queue.
 * A device code persists across runs, but an identity session never does. */
final class Identity {
    private String actor, token, boundUrl, boundCode;

    void clear() {
        boundUrl = boundCode = token = actor = null;
    }

    String authorization(String url, String code, String device) {
        if (token != null && (!url.equals(boundUrl) || !code.equals(boundCode))) clear();
        return "Bearer " + device + (token == null ? "" : "." + token);
    }

    void requireSession() throws IOException {
        if (token == null) throw new IOException("IDENTITY_REQUIRED");
    }

    static String pin(JSONObject args, String key) throws IOException {
        Object value = args.opt(key);
        if (!(value instanceof String) || !((String) value).matches("(?:[0-9]{6})?"))
            throw new IOException("身份密码须为 6 位数字。");
        return (String) value;
    }

    JSONObject accept(String method, JSONObject args, JSONObject reply, String url, String code)
            throws IOException, JSONException {
        String account = text(reply, "actor");
        JSONObject flags = reply.getJSONObject("locked");
        JSONObject locked = new JSONObject().put("male", flag(flags, "male")).put("female", flag(flags, "female"));
        if ("cloudIdentity".equals(method)) {
            if (account.isEmpty()) clear();
            else if (!account.equals(actor)) {
                clear();
                throw new IOException("IDENTITY_REQUIRED");
            }
        } else {
            String session = text(reply, "token");
            if (!session.matches("[A-Za-z0-9_-]{43}")) throw new JSONException("session");
            if ("cloudLogin".equals(method) && !account.equals(args.getString("actor")))
                throw new JSONException("actor");
            if ("cloudPin".equals(method) && !account.equals(actor)) {
                clear();
                throw new IOException("IDENTITY_REQUIRED");
            }
            actor = account;
            token = session;
            boundUrl = url;
            boundCode = code;
        }
        // Never forward the unfiltered response (including the session) to JS.
        return new JSONObject().put("actor", account).put("locked", locked);
    }

    private static String text(JSONObject source, String name) throws JSONException {
        Object value = source.opt(name);
        if (!(value instanceof String)) throw new JSONException(name);
        return (String) value;
    }

    private static boolean flag(JSONObject source, String name) throws JSONException {
        Object value = source.opt(name);
        if (!(value instanceof Boolean)) throw new JSONException(name);
        return (Boolean) value;
    }

    private static JSONArray categories(JSONArray input) throws JSONException {
        JSONArray output = new JSONArray();
        for (int i = 0; i < input.length(); i++) {
            JSONObject row = input.getJSONObject(i);
            output.put(new JSONObject().put("id", text(row, "id")).put("title", text(row, "title"))
                .put("icon", text(row, "icon")));
        }
        return output;
    }

    private static JSONObject item(JSONObject row) throws JSONException {
        JSONObject value = new JSONObject();
        for (String field : new String[]{"id", "subject", "categoryId", "attitude", "title", "notes", "photoId"})
            value.put(field, text(row, field));
        return value.put("private", flag(row, "private")).put("pinned", flag(row, "pinned"));
    }

    // The server assigns authors and timestamps from the authenticated session.
    static JSONObject likesPayload(JSONObject args, long revision) throws IOException {
        try {
            String action = text(args, "action");
            JSONObject data = new JSONObject().put("revision", revision).put("action", action);
            switch (action) {
                case "save": return data.put("item", item(args.getJSONObject("item")));
                case "delete": return data.put("id", text(args, "id"));
                case "categories": return data.put("categories", categories(args.getJSONArray("categories")));
                default: throw new IOException("喜好操作参数无效。");
            }
        } catch (JSONException e) {
            throw new IOException("喜好条目格式无效。");
        }
    }

    JSONObject likesResponse(JSONObject reply, long revision) throws IOException, JSONException {
        JSONArray source = reply.getJSONArray("items"), items = new JSONArray();
        for (int i = 0; i < source.length(); i++) {
            JSONObject row = source.getJSONObject(i);
            JSONObject value = item(row);
            for (String field : new String[]{"author", "editor", "createdAt", "updatedAt"})
                value.put(field, text(row, field));
            if (value.getBoolean("private") && !value.getString("author").equals(actor))
                throw new IOException("FORBIDDEN");
            items.put(value);
        }
        return new JSONObject().put("revision", revision)
            .put("categories", categories(reply.getJSONArray("categories"))).put("items", items);
    }

    // Do not expose arbitrary server text, especially if it includes credentials.
    static String denied(String problem) {
        switch (problem) {
            case "pin_invalid": return "PIN_INVALID";
            case "pin_required": return "PIN_REQUIRED";
            case "private_requires_pin": return "PRIVATE_REQUIRES_PIN";
            case "private_exists": return "PRIVATE_EXISTS";
            case "identity_required": return "IDENTITY_REQUIRED";
            default: return "FORBIDDEN";
        }
    }
}
