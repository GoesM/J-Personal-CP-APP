package cn.goesm.jcp;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import java.io.*;
import java.nio.file.Files;
import org.json.*;

final class PhotoDownload implements AutoCloseable {
    private final File file;
    private final OriginalPhoto photo;

    private PhotoDownload(File file, OriginalPhoto photo) {
        this.file = file;
        this.photo = photo;
    }

    static PhotoDownload fetch(Context context, Vault vault, JSONObject args) throws Exception {
        File file = File.createTempFile("jcp-photo-", ".part", context.getCacheDir());
        try {
            OriginalPhoto photo = Cloud.downloadOriginal(vault, args, file);
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(file.getPath(), bounds);
            if (!photo.mime.equals(bounds.outMimeType) || bounds.outWidth < 1 || bounds.outHeight < 1)
                throw new IOException("下载的文件不是有效的照片，未保存。");
            return new PhotoDownload(file, photo);
        } catch (Exception error) {
            file.delete();
            throw error;
        }
    }

    @Override public void close() {
        file.delete();
    }

    private JSONObject copy(ContentResolver resolver, Uri target) throws Exception {
        String name = photo.name;
        try (Cursor cursor = resolver.query(target, new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE},
                null, null, null)) {
            if (cursor == null || !cursor.moveToFirst() || (!cursor.isNull(1) && cursor.getLong(1) != 0))
                throw new IOException("目标文件已存在或不可写，请另选位置。");
            // The provider may add a suffix to keep an existing file intact.
            if (!cursor.isNull(0)) name = cursor.getString(0);
        }
        try (OutputStream output = resolver.openOutputStream(target, "w")) {
            if (output == null || Files.copy(file.toPath(), output) != photo.size)
                throw new IOException("照片写入不完整。");
        }
        return new JSONObject().put("ok", true).put("name", name).put("original", photo.original);
    }

    // API 29+. Insert a fresh row and let MediaStore allocate a unique name.
    // The gallery sees the image only after writing and closing it successfully.
    JSONObject saveToPictures(ContentResolver resolver) throws Exception {
        ContentValues values = new ContentValues();
        values.put(MediaStore.Images.Media.DISPLAY_NAME, photo.name);
        values.put(MediaStore.Images.Media.MIME_TYPE, photo.mime);
        values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/J人情侣APP");
        values.put(MediaStore.Images.Media.IS_PENDING, 1);
        Uri target = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        if (target == null) throw new IOException("无法在系统相册中创建照片。");
        boolean published = false;
        try {
            JSONObject result = copy(resolver, target);
            values.clear();
            values.put(MediaStore.Images.Media.IS_PENDING, 0);
            if (resolver.update(target, values, null, null) != 1) throw new IOException("无法在系统相册中保存照片。");
            published = true;
            return result;
        } finally {
            if (!published) resolver.delete(target, null, null);
        }
    }

    // Android 8/9: the system's "Create document" picker grants write access
    // to one new file without requesting shared-storage permissions.
    Intent createDocument() {
        return new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(photo.mime).putExtra(Intent.EXTRA_TITLE, photo.name)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
    }

    JSONObject saveToDocument(Context context, Uri target) throws Exception {
        if (target == null || !"content".equals(target.getScheme()) || target.getAuthority() == null ||
                (context.getPackageName() + ".update").equals(target.getAuthority()) ||
                context.checkUriPermission(target, android.os.Process.myPid(), android.os.Process.myUid(),
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != android.content.pm.PackageManager.PERMISSION_GRANTED)
            throw new IOException("无法写入所选位置。");
        return copy(context.getContentResolver(), target);
    }
}
