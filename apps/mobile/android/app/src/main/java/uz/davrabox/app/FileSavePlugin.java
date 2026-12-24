package uz.davrabox.app;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.widget.Toast;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PermissionState;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * Saves a file made in the page (export, recording, whiteboard image) to the public Downloads folder; the WebView cannot
 * download blob: URLs itself. save({name, mime, data}) takes base64 (the page limit is 25 MB per file). Android 10+ writes
 * through MediaStore (no permission); Android 8-9 (minSdk 26) write the file directly (legacy permission, maxSdk 28).
 */
@CapacitorPlugin(name = "FileSave", permissions = @Permission(alias = FileSavePlugin.STORAGE, strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }))
public class FileSavePlugin extends Plugin {
    static final String STORAGE = "storage";
    private static final int MAX_BYTES = 25 * 1024 * 1024;

    @PluginMethod
    public void save(final PluginCall call) {
        // Android 8-9 ask for the storage permission at the first file; newer versions need none.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && getPermissionState(STORAGE) != PermissionState.GRANTED) {
            requestPermissionForAlias(STORAGE, call, "storageAnswered");
            return;
        }
        store(call);
    }

    @PermissionCallback
    private void storageAnswered(final PluginCall call) {
        if (getPermissionState(STORAGE) == PermissionState.GRANTED) store(call);
        else fail(call, "no permission", call.getString("name"));
    }

    /** The page cannot see a refused save, so the person is told here. */
    private void fail(final PluginCall call, String why, String name) {
        final String shown = name == null ? "" : name;
        getActivity().runOnUiThread(() -> Toast.makeText(getContext(), getContext().getString(R.string.file_save_failed, shown), Toast.LENGTH_LONG).show());
        call.reject(why);
    }

    private void store(final PluginCall call) {
        String name = call.getString("name");
        String mime = call.getString("mime");
        String data = call.getString("data");
        if (name == null || data == null || data.length() > MAX_BYTES * 4L / 3 + 8) {
            fail(call, "bad file", name);
            return;
        }
        // Never a path: the name is only a file name.
        name = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
        if (name.isEmpty() || name.startsWith(".")) name = "file" + name;
        if (mime == null || mime.isEmpty()) mime = "application/octet-stream";
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            if (bytes.length > MAX_BYTES) {
                fail(call, "too large", name);
                return;
            }
            write(name, mime, bytes);
        } catch (Exception e) {
            fail(call, "save failed", name);
            return;
        }
        final String shown = name;
        getActivity().runOnUiThread(() -> Toast.makeText(getContext(), getContext().getString(R.string.file_saved, shown), Toast.LENGTH_LONG).show());
        call.resolve(new JSObject());
    }

    private void write(String name, String mime, byte[] bytes) throws Exception {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver cr = getContext().getContentResolver();
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, name);
            v.put(MediaStore.Downloads.MIME_TYPE, mime);
            v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            v.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new IllegalStateException("insert");
            try (OutputStream out = cr.openOutputStream(uri)) {
                if (out == null) throw new IllegalStateException("open");
                out.write(bytes);
            } catch (Exception e) {
                cr.delete(uri, null, null);
                throw e;
            }
            v.clear();
            v.put(MediaStore.Downloads.IS_PENDING, 0);
            cr.update(uri, v, null, null);
        } else {
            File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("dir");
            File f = new File(dir, name);
            for (int i = 1; f.exists(); i++) f = new File(dir, i + "-" + name);
            try (FileOutputStream out = new FileOutputStream(f)) {
                out.write(bytes);
            }
        }
    }
}
