package cn.goesm.jcp;

import java.io.*;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.Locale;

import static java.nio.charset.StandardCharsets.UTF_8;

// The WebView and the server both work with bounded parts. A 50 MiB image
// must never become a single JSON message or a decoded in-memory bitmap.
final class OriginalPhoto {
    private static final int PART = 2 * 1024 * 1024;
    static final int MAX = 50 * 1024 * 1024;
    final int size, parts;
    final String name, mime, sha256;
    final boolean original;

    OriginalPhoto(String id, long size, String name, String mime, String sha256, boolean original) throws IOException {
        if (size <= 0 || size > MAX) throw new IOException("照片大小无效，单张上限为 50 MiB。");
        if (!sha256.matches("[a-f0-9]{64}")) throw new IOException("照片校验信息无效。");
        this.size = (int) size;
        this.parts = (this.size + PART - 1) / PART;
        this.name = safeName(id, name, mime);
        this.mime = mime;
        this.sha256 = sha256;
        this.original = original;
    }

    static String safeName(String id, String name, String mime) throws IOException {
        String ext;
        switch (mime) {
            case "image/jpeg": ext = ".jpg"; break;
            case "image/png": ext = ".png"; break;
            case "image/webp": ext = ".webp"; break;
            default: throw new IOException("仅支持 JPG、PNG 和 WebP 照片。");
        }
        String lower = name.toLowerCase(Locale.ROOT);
        if (!name.equals(name.trim()) || name.startsWith(".") || name.getBytes(UTF_8).length > 180 ||
                name.matches("(?s).*[\\p{Cc}\\p{Cf}/\\\\:*?\"<>|].*") ||
                !(lower.endsWith(ext) || (ext.equals(".jpg") && lower.endsWith(".jpeg")))) {
            // The ID is validated as a lower-case UUID by Cloud.mediaId.
            return "JCP-" + id + ext;
        }
        return name;
    }

    void checkSame(OriginalPhoto next) throws IOException {
        if (size != next.size || !name.equals(next.name) || !mime.equals(next.mime) ||
                !sha256.equals(next.sha256) || original != next.original) {
            throw new IOException("下载期间照片信息发生变化，请重新下载。");
        }
    }

    byte[] decode(long index, String chunk) throws IOException {
        if (index < 0 || index >= parts) throw new IOException("照片分片编号无效。");
        int expected = Math.min(PART, size - (int) index * PART);
        try {
            if (chunk.length() != ((expected + 2) / 3) * 4) throw new IllegalArgumentException();
            byte[] bytes = Base64.getDecoder().decode(chunk);
            if (bytes.length != expected) throw new IllegalArgumentException();
            if (index == 0 && !matchesFormat(bytes)) throw new IOException("照片内容与声明的格式不符。");
            return bytes;
        } catch (IllegalArgumentException malformed) {
            throw new IOException("照片分片不完整，请重试。");
        }
    }

    private boolean matchesFormat(byte[] bytes) {
        if (bytes.length < 12) return false;
        if (mime.equals("image/jpeg")) return bytes[0] == (byte) 0xff && bytes[1] == (byte) 0xd8 && bytes[2] == (byte) 0xff;
        if (mime.equals("image/png")) return bytes[0] == (byte) 0x89 && bytes[1] == 'P' && bytes[2] == 'N' &&
            bytes[3] == 'G' && bytes[4] == 13 && bytes[5] == 10 && bytes[6] == 26 && bytes[7] == 10;
        return bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F' &&
            bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P';
    }

    // Hash the bytes actually staged on disk before creating a public file.
    void verify(File file) throws IOException {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IOException("设备无法校验照片。");
        }
        try (InputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[64 * 1024];
            for (int count; (count = input.read(buffer)) != -1;) digest.update(buffer, 0, count);
        }
        StringBuilder actual = new StringBuilder();
        for (byte b : digest.digest()) actual.append(String.format(Locale.ROOT, "%02x", b));
        if (file.length() != size || !sha256.contentEquals(actual))
            throw new IOException("照片 SHA-256 校验失败，未保存。");
    }
}
