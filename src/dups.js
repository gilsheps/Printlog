// Duplicate files in the library: the same bytes under another name or in another folder.
// Certain only: two files are duplicates when their SHA-256 is the same, never by name.
// Cheap: only a file whose size equals another file's size is read at all (a different size can't be the
// same content), and each hash is kept in the library index (library.json, files[path].hash) together with
// the size + mtime it was made for, so the next look reads only files that are new or changed.
// Nothing here runs by itself: the app calls it while the duplicates view is open.

// the size + mtime a stored hash belongs to; a changed file gets a new key and is read again
export const hashKey = (r) => `${r.size}-${r.mtime}`;
// the user's own folder only: not the models downloaded from Bambu (.shelf/models), not the archive or Drive
export const inScope = (path) => !!path && !String(path).startsWith('@');

export function cachedHash(rec) {
  return rec && rec.hash && rec.hashKey === hashKey(rec) ? rec.hash : null;
}

// paths worth hashing: present, not empty, and sharing their size with at least one other such file
export function candidates(files) {
  const bySize = new Map();
  for (const [path, r] of Object.entries(files || {})) {
    if (!inScope(path) || !r || r.missing || !(r.size > 0)) continue;
    const l = bySize.get(r.size);
    if (l) l.push(path); else bySize.set(r.size, [path]);
  }
  const out = [];
  for (const l of bySize.values()) if (l.length > 1) out.push(...l);
  return out.sort();
}

// candidates that have no valid hash yet
export const pending = (files) => candidates(files).filter((p) => !cachedHash(files[p]));

// hash what is missing, one file at a time. hashFn(path) → hex string. Writes into files[path].
// opts.cancelled() is asked between files (the view was closed); opts.progress(done, total).
export async function hashPending(files, hashFn, opts = {}) {
  const todo = pending(files);
  let hashed = 0, failed = 0;
  for (let i = 0; i < todo.length; i++) {
    if (opts.cancelled && opts.cancelled()) return { hashed, failed, total: todo.length, cancelled: true };
    const p = todo[i];
    const r = files[p];
    const key = hashKey(r);
    try {
      const h = await hashFn(p);
      // the file may have changed (rescan) while it was read: keep the hash only for the same version
      if (files[p] === r && hashKey(r) === key && typeof h === 'string' && h) { r.hash = h; r.hashKey = key; hashed++; }
    } catch { failed++; }
    if (opts.progress) opts.progress(i + 1, todo.length);
  }
  return { hashed, failed, total: todo.length, cancelled: false };
}

// groups of 2+ files with the same hash, from the stored hashes only (reads nothing)
// → [{ hash, size, files: [{ path, size, mtime }] }], the most wasted space first; files oldest first
export function groups(files) {
  const by = new Map();
  for (const p of candidates(files)) {
    const h = cachedHash(files[p]);
    if (!h) continue;
    const l = by.get(h);
    if (l) l.push(p); else by.set(h, [p]);
  }
  const out = [];
  for (const [hash, paths] of by) {
    if (paths.length < 2) continue;
    const list = paths.map((path) => ({ path, size: files[path].size, mtime: files[path].mtime || 0 }))
      .sort((a, b) => a.mtime - b.mtime || a.path.localeCompare(b.path));
    out.push({ hash, size: list[0].size, files: list });
  }
  return out.sort((a, b) => b.size * (b.files.length - 1) - a.size * (a.files.length - 1) || a.files[0].path.localeCompare(b.files[0].path));
}

export async function sha256Hex(buf) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  let s = '';
  for (const b of d) s += b.toString(16).padStart(2, '0');
  return s;
}
