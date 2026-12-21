package cn.goesm.jcp;

import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;

// A single read-only content URI. No user-supplied path ever reaches the filesystem.
public final class UpdateProvider extends ContentProvider {
    private static final Uri APK = Uri.parse("content://cn.goesm.jcp.update/update.apk");
    private static final String MIME = "application/vnd.android.package-archive";

    static File file(Context context) { return new File(context.getCacheDir(), "update.apk"); }

    static Intent installer() {
        return new Intent(Intent.ACTION_VIEW).setDataAndType(APK, MIME)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    public boolean onCreate() { return true; }
    public String getType(Uri uri) { return APK.equals(uri) ? MIME : null; }

    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!APK.equals(uri) || !"r".equals(mode)) throw new FileNotFoundException();
        return ParcelFileDescriptor.open(file(getContext()), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        if (!APK.equals(uri)) return null;
        if (projection == null) projection = new String[]{ OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
        MatrixCursor cursor = new MatrixCursor(projection);
        MatrixCursor.RowBuilder row = cursor.newRow();
        File apk = file(getContext());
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
