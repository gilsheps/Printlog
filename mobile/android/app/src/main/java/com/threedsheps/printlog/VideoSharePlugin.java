package com.threedsheps.printlog;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The assembly animation (a video recorded in the WebView) out of the app: save({ name, mime, data: base64,
 * share? }) keeps it in the phone's Movies/PrintLog (Android 10+, through MediaStore: no storage
 * permission), or in the app's cache on older Android, then opens the share sheet so it can be sent
 * (WhatsApp, e-mail...). Resolves { uri, gallery: true when it is in Movies }.
 */
@CapacitorPlugin(name = "VideoShare")
public class VideoSharePlugin extends Plugin {
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        io.shutdown();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void save(PluginCall call) {
        String data = call.getString("data");
        if (data == null || data.isEmpty()) { call.reject("no data"); return; }
        String mime = "video/mp4".equals(call.getString("mime")) ? "video/mp4" : "video/webm";
        String ext = "video/mp4".equals(mime) ? ".mp4" : ".webm";
        String name = clean(call.getString("name", "assembly")) + ext;
        boolean share = call.getBoolean("share", true);
        io.execute(() -> {
            try {
                byte[] bytes = Base64.decode(data, Base64.DEFAULT);
                Context ctx = getContext();
                Uri uri;
                boolean gallery;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver cr = ctx.getContentResolver();
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Video.Media.DISPLAY_NAME, name);
                    v.put(MediaStore.Video.Media.MIME_TYPE, mime);
                    v.put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/PrintLog");
                    v.put(MediaStore.Video.Media.IS_PENDING, 1);
                    uri = cr.insert(MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
                    if (uri == null) throw new IllegalStateException("MediaStore refused the file");
                    try (OutputStream out = cr.openOutputStream(uri)) {
                        if (out == null) throw new IllegalStateException("cannot write");
                        out.write(bytes);
                    } catch (Exception e) {
                        cr.delete(uri, null, null); // no half-written, pending entry left in the gallery
                        throw e;
                    }
                    v.clear();
                    v.put(MediaStore.Video.Media.IS_PENDING, 0);
                    cr.update(uri, v, null, null);
                    gallery = true;
                } else {
                    File dir = new File(ctx.getCacheDir(), "exports");
                    if (!dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("no cache folder");
                    File f = new File(dir, name);
                    try (FileOutputStream out = new FileOutputStream(f)) { out.write(bytes); }
                    uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", f);
                    gallery = false;
                }
                final Uri shared = uri;
                final android.app.Activity act = getActivity();
                if (share && act != null) { // no activity (being recreated): saved, just no share sheet
                    act.runOnUiThread(() -> {
                        Intent send = new Intent(Intent.ACTION_SEND);
                        send.setType(mime);
                        send.putExtra(Intent.EXTRA_STREAM, shared);
                        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        Intent chooser = Intent.createChooser(send, null);
                        chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        act.startActivity(chooser);
                    });
                }
                JSObject ret = new JSObject();
                ret.put("uri", uri.toString());
                ret.put("gallery", gallery);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("save failed: " + e.getMessage());
            }
        });
    }

    // a file name the gallery and the share targets accept
    private static String clean(String s) {
        String t = s == null ? "" : s.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", " ").trim();
        if (t.length() > 100) t = t.substring(0, 100);
        return t.isEmpty() ? "assembly" : t;
    }
}
