package cn.goesm.jcp;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.MediaStore.Downloads;
import java.io.*;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.regex.Pattern;

final class UpdateDownloads {
    private static final String MIME = "application/vnd.android.package-archive";

    // Installation always uses the verified private APK. This public copy is optional.
    static synchronized String publish(Context context, File apk, String version, String sha256) throws Exception {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || version == null || sha256 == null ||
                !version.matches("\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}") || !sha256.matches("[0-9a-fA-F]{64}"))
            return "";
        try {
            long size = apk.length();
            if (!apk.isFile() || size <= 0) return "";
            ContentResolver resolver = context.getContentResolver();
            Uri downloads = Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
            String stem = "J-Personal-CP-" + version + "-android";
            String existing = findVerified(resolver, downloads, context.getPackageName(), stem, size, sha256);
            if (!existing.isEmpty()) return existing;

            // Always insert. MediaStore allocates a unique name on collision.
            ContentValues values = new ContentValues();
            values.put(Downloads.DISPLAY_NAME, stem + ".apk");
            values.put(Downloads.MIME_TYPE, MIME);
            values.put(Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/");
            values.put(Downloads.IS_PENDING, 1);
            Uri item = resolver.insert(downloads, values);
            if (item == null) return "";
            boolean published = false;
            try {
                try (OutputStream output = resolver.openOutputStream(item, "w")) {
                    if (output == null || Files.copy(apk.toPath(), output) != size) return "";
                }
                if (!verified(resolver, item, size, sha256)) return "";
                values.clear();
                values.put(Downloads.IS_PENDING, 0);
                if (resolver.update(item, values, null, null) != 1) return "";
                published = true;
                try (Cursor row = resolver.query(item, new String[]{Downloads.DISPLAY_NAME}, null, null, null)) {
                    return row != null && row.moveToFirst() && !row.isNull(0) ? row.getString(0) : "";
                }
            } finally {
                // Never remove a published download, even if querying its final name failed.
                if (!published) resolver.delete(item, Downloads.IS_PENDING + " = 1", null);
            }
        } catch (IOException | RuntimeException unavailable) {
            return "";
        }
    }

    private static String findVerified(ContentResolver resolver, Uri downloads, String owner,
            String stem, long size, String sha256) throws Exception {
        String[] columns = {Downloads._ID, Downloads.DISPLAY_NAME, Downloads.OWNER_PACKAGE_NAME};
        String filter = Downloads.IS_PENDING + " = 0 AND " + Downloads.RELATIVE_PATH + " = ? AND "
                + Downloads.DISPLAY_NAME + " LIKE ?";
        String[] args = {Environment.DIRECTORY_DOWNLOADS + "/", stem + "%.apk"};
        Pattern name = Pattern.compile(Pattern.quote(stem) + "(?: ?\\([0-9]+\\))?\\.apk");
        try (Cursor rows = resolver.query(downloads, columns, filter, args, null)) {
            while (rows != null && rows.moveToNext()) {
                String actual = rows.getString(1);
                if (!owner.equals(rows.getString(2)) || actual == null || !name.matcher(actual).matches()) continue;
                Uri item = ContentUris.withAppendedId(downloads, rows.getLong(0));
                try {
                    if (verified(resolver, item, size, sha256)) return actual;
                } catch (IOException | SecurityException ignored) {
                    // The user may have moved or removed this file since the query.
                }
            }
        }
        return "";
    }

    private static boolean verified(ContentResolver resolver, Uri item, long size, String sha256) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = resolver.openInputStream(item)) {
            if (input == null) return false;
            byte[] buffer = new byte[32768];
            for (int count; (count = input.read(buffer)) >= 0; ) {
                size -= count;
                if (size < 0) return false;
                digest.update(buffer, 0, count);
            }
        }
        if (size != 0) return false;
        StringBuilder hex = new StringBuilder();
        for (byte b : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", b));
        return sha256.equalsIgnoreCase(hex.toString());
    }
}
