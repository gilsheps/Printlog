package com.threedsheps.printlog;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/**
 * STL / 3MF files from the device into the app's own library (files/library/): the system picker
 * (pick) and files opened or shared from other apps (ACTION_VIEW / SEND / SEND_MULTIPLE).
 * No storage permission: the picker and the share grant give access to each file, which is copied
 * once, on a background thread. Results: { files: [{ path, name, size, existed? }], skipped: [not STL /
 * 3MF], failed: [could not be read or copied] }. Incoming files go to JS exactly once: as an "open" event when a
 * listener is registered, otherwise kept until takePending().
 */
@CapacitorPlugin(name = "DeviceFiles")
public class DeviceFilesPlugin extends Plugin {
    private static final String HANDLED = "com.threedsheps.printlog.devicefiles.handled";
    // one thread: copies run in order, so two files never pick the same name
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final List<JSObject> pending = new ArrayList<>();

    @Override
    public void load() {
        Activity a = getActivity();
        if (a != null) handleIntent(a.getIntent());
    }

    @Override
    protected void handleOnDestroy() {
        io.shutdown(); // a copy already running finishes
        super.handleOnDestroy();
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleIntent(intent);
    }

    @PluginMethod
    public void pick(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true); // any type: many apps call an .stl octet-stream; filtered by name
        startActivityForResult(call, i, "pickResult");
    }

    @ActivityCallback
    private void pickResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) { call.resolve(empty()); return; }
        List<Uri> uris = new ArrayList<>();
        ClipData clip = data.getClipData();
        if (clip != null) for (int k = 0; k < clip.getItemCount(); k++) add(uris, clip.getItemAt(k).getUri());
        else add(uris, data.getData());
        try { io.execute(() -> call.resolve(copyAll(uris))); } catch (RejectedExecutionException e) { call.reject("closing"); }
    }

    @PluginMethod
    public void takePending(PluginCall call) {
        JSObject out = empty();
        synchronized (pending) {
            for (JSObject o : pending) for (String k : KEYS) append((JSArray) out.opt(k), o.optJSONArray(k));
            pending.clear();
        }
        call.resolve(out);
    }

    /* ---------------- incoming: "Open with" and Share */
    @SuppressWarnings("deprecation")
    private void handleIntent(Intent intent) {
        // a malformed intent from another app must never stop the app from starting
        try {
            if (intent == null || intent.getBooleanExtra(HANDLED, false)) return;
            // reopened from Recents: the same launch intent again, already imported
            if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
            String act = intent.getAction();
            List<Uri> uris = new ArrayList<>();
            if (Intent.ACTION_VIEW.equals(act)) add(uris, intent.getData());
            else if (Intent.ACTION_SEND.equals(act)) { Object o = intent.getParcelableExtra(Intent.EXTRA_STREAM); if (o instanceof Uri) add(uris, (Uri) o); }
            else if (Intent.ACTION_SEND_MULTIPLE.equals(act)) {
                ArrayList<?> l = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (l != null) for (Object o : l) if (o instanceof Uri) add(uris, (Uri) o);
            } else return;
            // some apps put the files only in the ClipData
            ClipData clip = intent.getClipData();
            if (clip != null) for (int k = 0; k < clip.getItemCount(); k++) add(uris, clip.getItemAt(k).getUri());
            intent.putExtra(HANDLED, true);
            if (uris.isEmpty()) return;
            io.execute(() -> deliver(copyAll(uris)));
        } catch (Exception ignored) { }
    }

    private void deliver(JSObject r) {
        boolean any = false;
        for (String k : KEYS) any |= r.optJSONArray(k).length() > 0;
        if (!any) return;
        // on the plugin thread, like addListener and takePending: an event or the queue, never both, never neither
        getBridge().execute(() -> {
            synchronized (pending) {
                if (hasListeners("open")) notifyListeners("open", r);
                else pending.add(r);
            }
        });
    }

    /* ---------------- copying */
    private JSObject copyAll(List<Uri> uris) {
        JSObject r = empty();
        JSArray files = (JSArray) r.opt("files"), skipped = (JSArray) r.opt("skipped"), failed = (JSArray) r.opt("failed");
        for (Uri u : uris) {
            String name = displayName(u);
            if (name == null || name.isEmpty()) name = "?";
            String clean = clean(name);
            if (!isModel(clean)) {
                // some apps (e.g. a chat app's download) hand over a model without its extension: go by the content
                String ext = sniff(u);
                if (ext == null) { skipped.put(name); continue; }
                clean = clean.replaceAll("(?i)\\.(stl|3mf)\\.[a-z0-9]{1,5}$", ""); // "x.stl.txt" -> "x"
                clean = (clean.isEmpty() || "?".equals(clean) ? "model" : clean) + ext;
            }
            try { files.put(copy(u, clean)); } catch (Exception e) { failed.put(name); }
        }
        return r;
    }

    private JSObject copy(Uri u, String clean) throws Exception {
        File dir = new File(getContext().getFilesDir(), "library");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new Exception("no library folder");
        File part = new File(dir, ".part-" + Long.toString(System.nanoTime(), 36));
        ContentResolver cr = getContext().getContentResolver();
        try (InputStream in = cr.openInputStream(u); OutputStream os = new FileOutputStream(part)) {
            if (in == null) throw new Exception("cannot open");
            byte[] buf = new byte[1 << 16];
            for (int n; (n = in.read(buf)) > 0; ) os.write(buf, 0, n);
        } catch (Exception e) { part.delete(); throw e; }
        try {
            long size = part.length();
            String lower = clean.toLowerCase(Locale.ROOT);
            String ext = lower.endsWith(".gcode.3mf") ? clean.substring(clean.length() - 10) : clean.substring(clean.length() - 4);
            String base = utf8Cut(clean.substring(0, clean.length() - ext.length()).trim(), 200).trim();
            if (base.isEmpty()) base = "model";
            // "name (2).stl" when the name is taken; only a byte-identical file is the same file, kept once
            String fname = base + ext;
            boolean existed = false;
            for (int k = 2; ; k++) {
                File f = new File(dir, fname);
                if (!f.exists()) { if (!part.renameTo(f)) throw new Exception("rename failed"); break; }
                if (f.isFile() && f.length() == size && same(f, part)) { existed = true; break; }
                fname = base + " (" + k + ")" + ext;
            }
            JSObject o = new JSObject();
            o.put("path", fname);
            o.put("name", clean);
            o.put("size", size);
            if (existed) o.put("existed", true);
            return o;
        } finally { if (part.exists()) part.delete(); }
    }

    private static boolean same(File a, File b) throws Exception {
        try (InputStream x = new FileInputStream(a); InputStream y = new FileInputStream(b)) {
            byte[] p = new byte[1 << 16], q = new byte[1 << 16];
            while (true) {
                int n = readFull(x, p), m = readFull(y, q);
                if (n != m) return false;
                if (n <= 0) return true;
                for (int k = 0; k < n; k++) if (p[k] != q[k]) return false; // Arrays.equals with ranges needs API 33
            }
        }
    }

    private static int readFull(InputStream in, byte[] b) throws Exception {
        int t = 0;
        for (int n; t < b.length && (n = in.read(b, t, b.length - t)) > 0; ) t += n;
        return t;
    }

    // at most max UTF-8 bytes, never cutting a character in half
    private static String utf8Cut(String s, int max) {
        if (s.getBytes(StandardCharsets.UTF_8).length <= max) return s;
        int end = 0, bytes = 0;
        while (end < s.length()) {
            int cp = s.codePointAt(end), n = new String(Character.toChars(cp)).getBytes(StandardCharsets.UTF_8).length;
            if (bytes + n > max) break;
            bytes += n;
            end += Character.charCount(cp);
        }
        return s.substring(0, end);
    }

    private String displayName(Uri u) {
        if ("file".equals(u.getScheme())) return u.getLastPathSegment();
        try (Cursor c = getContext().getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) { String n = c.getString(0); if (n != null && !n.isEmpty()) return n; }
        } catch (Exception ignored) { }
        return u.getLastPathSegment();
    }

    // no folders, no leading dot, nothing a file name can't hold
    private static String clean(String n) {
        if (n == null) return "";
        int s = Math.max(n.lastIndexOf('/'), n.lastIndexOf('\\'));
        n = n.substring(s + 1).replaceAll("[\\x00-\\x1f:*?\"<>|]+", " ").replaceAll("^[.\\s]+", "").trim();
        return n;
    }

    private static boolean isModel(String n) {
        String l = n.toLowerCase(Locale.ROOT);
        return l.endsWith(".stl") || l.endsWith(".3mf");
    }

    // ".stl" / ".3mf" from the first bytes, or null: binary STL (size = 84 + 50 x triangles), ASCII STL, a 3MF zip
    private String sniff(Uri u) {
        ContentResolver cr = getContext().getContentResolver();
        byte[] h = new byte[1024];
        int n;
        try (InputStream in = cr.openInputStream(u)) { if (in == null) return null; n = readFull(in, h); } catch (Exception e) { return null; }
        if (n >= 4 && h[0] == 'P' && h[1] == 'K' && h[2] == 3 && h[3] == 4) {
            try (java.util.zip.ZipInputStream z = new java.util.zip.ZipInputStream(cr.openInputStream(u))) {
                for (java.util.zip.ZipEntry e; (e = z.getNextEntry()) != null; )
                    if (e.getName().toLowerCase(Locale.ROOT).endsWith(".model") && e.getName().toLowerCase(Locale.ROOT).startsWith("3d/")) return ".3mf";
            } catch (Exception ignored) { }
            return null;
        }
        String head = new String(h, 0, n, StandardCharsets.ISO_8859_1).trim().toLowerCase(Locale.ROOT);
        if (head.startsWith("solid") && head.contains("facet")) return ".stl";
        if (n < 84) return null;
        long tris = (h[80] & 0xffL) | (h[81] & 0xffL) << 8 | (h[82] & 0xffL) << 16 | (h[83] & 0xffL) << 24;
        long size = 0;
        try (InputStream in = cr.openInputStream(u)) {
            byte[] buf = new byte[1 << 16];
            for (int k; (k = in.read(buf)) > 0; ) size += k;
        } catch (Exception e) { return null; }
        return tris > 0 && size == 84 + 50 * tris ? ".stl" : null;
    }

    private static void add(List<Uri> l, Uri u) { if (u != null && !l.contains(u)) l.add(u); }

    private static void append(JSArray to, org.json.JSONArray from) {
        if (from == null) return;
        for (int k = 0; k < from.length(); k++) to.put(from.opt(k));
    }

    private static final String[] KEYS = { "files", "skipped", "failed" };

    private static JSObject empty() {
        JSObject r = new JSObject();
        for (String k : KEYS) r.put(k, new JSArray());
        return r;
    }
}
