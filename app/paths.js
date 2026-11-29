// Pure path checks for the window's file requests (fs:* / archive:move in main.js).
// The library folder may sit on a case-insensitive disk (mac, Windows), so '.shelf' and the
// history file name are compared ignoring case, and paths are compared after resolving them.
const path = require('path');

const HISTORY_FILE = 'printer-sync.json';

// the parts of `p` below `root`, or null when `p` is not inside it
function segmentsUnder(root, p, P = path) {
  if (!root || !p) return null;
  const rel = P.relative(P.resolve(root), P.resolve(p));
  if (!rel) return [];
  if (rel === '..' || rel.startsWith('..' + P.sep) || P.isAbsolute(rel)) return null;
  return rel.split(P.sep).filter(Boolean);
}

const isShelf = (s) => String(s).toLowerCase() === '.shelf';

// <library>/.shelf/printer-sync.json (and its .shelf-tmp / backup siblings): read and written by the app only
function isHistoryFile(library, p, P = path) {
  const segs = segmentsUnder(library, p, P);
  return !!segs && segs.length === 2 && isShelf(segs[0]) && segs[1].toLowerCase().startsWith(HISTORY_FILE);
}

// a model file of the user's in the library folder: not PrintLog's own .shelf data, the archive or Drive.
// `rel` comes from the window and always uses '/', so a backslash is refused outright.
function isUserModel(library, rel, P = path) {
  rel = String(rel || '');
  if (!rel || rel.startsWith('@') || rel.includes('\\') || !/\.(stl|3mf)$/i.test(rel)) return false;
  if (rel.split('/').some(isShelf)) return false;
  const segs = segmentsUnder(library, P.resolve(library || '', ...rel.split('/').filter(Boolean)), P);
  return !!segs && segs.length > 0 && !segs.some(isShelf);
}

// fs:remove may only delete from inside a .shelf folder (the app's own data), never the history file.
// Here '.shelf' must match exactly: this is an allow-list, and on a case-sensitive disk '.SHELF' is the user's.
function isRemovable(library, p, P = path) {
  if (isHistoryFile(library, p, P)) return false;
  const parts = P.resolve(p).split(P.sep);
  const i = parts.indexOf('.shelf');
  return i >= 0 && i < parts.length - 1;
}

module.exports = { HISTORY_FILE, segmentsUnder, isHistoryFile, isUserModel, isRemovable };
