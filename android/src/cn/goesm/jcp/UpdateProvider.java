package cn.goesm.jcp;

import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;
import java.nio.file.*;
import java.util.regex.Pattern;

// Only exact, versioned URIs in the private updater cache are readable.
public final class UpdateProvider extends ContentProvider {
    private static final Uri BASE = Uri.parse("content://cn.goesm.jcp.update");
    private static final Pattern NAME = Pattern.compile("J-Personal-CP-\\d{1,3}(?:\\.\\d{1,3}){2}-android\\.apk");
    private static final String MIME = "application/vnd.android.package-archive";

    private static File directory(Context context) {
        return new File(context.getCacheDir(), "jcp-updates");
    }

    static File file(Context context, String version) throws IOException {
        String name = "J-Personal-CP-" + version + "-android.apk";
        if (!NAME.matcher(name).matches()) throw new IOException("更新版本号无效");
        File dir = directory(context);
        if (!dir.mkdir() && !Files.isDirectory(dir.toPath(), LinkOption.NOFOLLOW_LINKS))
            throw new IOException("无法创建更新缓存，请检查剩余空间");
        return new File(dir, name);
    }

    static void prune(Context context, File keep) {
        File[] files = directory(context).listFiles();
        if (files != null) for (File item : files) {
            if (!keep.equals(item) && NAME.matcher(item.getName()).matches()
                    && Files.isRegularFile(item.toPath(), LinkOption.NOFOLLOW_LINKS)) item.delete();
        }
        // This was the private updater's single destination through v1.4.0.
        File legacy = new File(context.getCacheDir(), "update.apk");
        if (Files.isRegularFile(legacy.toPath(), LinkOption.NOFOLLOW_LINKS)) legacy.delete();
    }

    static Intent installer(File apk) {
        Uri uri = Uri.withAppendedPath(BASE, apk.getName());
        return new Intent(Intent.ACTION_VIEW).setDataAndType(uri, MIME)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    private File resolve(Uri uri) {
        String name = uri.getLastPathSegment();
        if (name == null || !NAME.matcher(name).matches() || !Uri.withAppendedPath(BASE, name).equals(uri))
            return null;
        File dir = directory(getContext());
        if (!Files.isDirectory(dir.toPath(), LinkOption.NOFOLLOW_LINKS)) return null;
        File apk = new File(dir, name);
        return Files.isRegularFile(apk.toPath(), LinkOption.NOFOLLOW_LINKS) ? apk : null;
    }

    public boolean onCreate() { return true; }
    public String getType(Uri uri) { return resolve(uri) != null ? MIME : null; }

    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File apk = resolve(uri);
        if (apk == null || !"r".equals(mode)) throw new FileNotFoundException();
        return ParcelFileDescriptor.open(apk, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        File apk = resolve(uri);
        if (apk == null) return null;
        if (projection == null) projection = new String[]{ OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
        MatrixCursor cursor = new MatrixCursor(projection);
        MatrixCursor.RowBuilder row = cursor.newRow();
        for (String col : projection) {
            if (OpenableColumns.DISPLAY_NAME.equals(col)) row.add(apk.getName());
            else if (OpenableColumns.SIZE.equals(col)) row.add(apk.length());
            else row.add(null);
        }
        return cursor;
    }

    public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    public int delete(Uri uri, String where, String[] args) { throw new UnsupportedOperationException(); }
    public int update(Uri uri, ContentValues values, String where, String[] args) { throw new UnsupportedOperationException(); }
}
