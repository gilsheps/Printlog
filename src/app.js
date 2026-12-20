import { _t, tx, loc, getLang, heOf } from './i18n.js';
import { Library, kvGet, kvSet, uid, baseName, dirName, stripExt, prettyName } from './store.js';
import { parseModel, read3MFMeta, fileKind } from './parse.js';
import { printerScreenHTML } from './printer.js';
import { renderThumbnail, Viewer, bedLayout, pickVideoMime } from './render.js';
import { findSlots, fitEdge, boxOf, planAssembly, startShifts, dataPlan } from './assemble.js';
import { readSyncFile, importPrints, attach, norm, isGeneric, entryResult } from './sync.js';
import helperSrc from '../helper/shelf_sync.py';
import { native, NativeDirHandle, toBlob } from './native.js';
// the Android app (mobile/, phase 1): cloud only. Folders, LAN, camera, live status and desktop
// options are hidden there; the settings rows stay in the page because saving reads them.
const MOBILE = !!(native && native.mobile);
const hideEl = (el) => { if (el) el.style.display = 'none'; };
function trimForPhone(box) {
  if (!MOBILE) return;
  const seg = $('.seg.modes', box);
  if (seg) { const h = seg.nextElementSibling; if (h && h.classList.contains('hint')) h.textContent = _t('בטלפון PrintLog מתחבר דרך הענן של Bambu: היסטוריית ההדפסות, סטטוס חי ומסך המדפסת. חיבור ברשת הביתית ומצלמה יגיעו בהמשך.'); hideEl(seg); }
  for (const id of ['oautoupd', 'onotify', 'ologin', 'otray']) { const i = $('#' + id, box); hideEl(i && i.closest('label')); }
  hideEl($('.alert-opts', box));
  hideEl($('[data-checkupd]', box));
  if (!native.sync.prefetch) { const i = $('#oautomodels', box); hideEl(i && i.closest('label')); } // models download when a print is opened
  else { const e = $('[data-amtext]', box); if (e) e.textContent = _t('להוריד אוטומטית את המודלים של ההדפסות לתצוגה בתלת-ממד, כשהאפליקציה פתוחה ומחוברת ל-Wi-Fi'); }
  // Google Drive archive and the models folder: from the folder row back to the section title
  const lib = $('[data-changelib]', box);
  for (let el = lib && lib.closest('.acct'); el; ) { const prev = el.previousElementSibling; hideEl(el); if (el.classList.contains('section-title')) break; el = prev; }
}
import { renderStats, costSettings, hasPrices, money, printCostText } from './stats.js';
import { costOfPrint } from '../app/cost.js';
import { printSlice, failVsSuccess, bedName } from './slice.js';

/* ================= helpers ================= */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// a long file name (Some_Model_2Sided_plate-1) may wrap after _ - . instead of in the middle of a word
const brk = (s) => esc(s).replace(/([_.-])(?=\S)/g, '$1<wbr>');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const I = {
  camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>',
  globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H7a5 5 0 1 1 1.1-9.9A6 6 0 0 1 19.6 11 4 4 0 0 1 17.5 19z"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
  // card badges: downloaded from Bambu Cloud / in Google Drive / can be uploaded to Drive
  bambuDl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H7a5 5 0 1 1 1.1-9.9A6 6 0 0 1 19.6 11 4 4 0 0 1 17.5 19z"/><path d="M12 9.5v6M9.5 13l2.5 2.5 2.5-2.5"/></svg>',
  driveOk: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H7a5 5 0 1 1 1.1-9.9A6 6 0 0 1 19.6 11 4 4 0 0 1 17.5 19z"/><path d="M9.3 13.6l1.9 1.9 3.6-3.8"/></svg>',
  driveUp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H7a5 5 0 1 1 1.1-9.9A6 6 0 0 1 19.6 11 4 4 0 0 1 17.5 19z"/><path d="M12 16v-6M9.5 12.5L12 10l2.5 2.5"/></svg>',
  mark: '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"><polygon points="50.00,27.00 76.00,42.00 50.00,57.00 24.00,42.00" fill="#fff"/><polygon points="24.00,42.80 50.00,57.80 50.00,62.20 24.00,47.20" fill="#fff" fill-opacity="0.92"/><polygon points="50.00,57.80 76.00,42.80 76.00,47.20 50.00,62.20" fill="#fff" fill-opacity="0.62"/><polygon points="24.00,48.80 50.00,63.80 50.00,68.20 24.00,53.20" fill="#fff" fill-opacity="0.78"/><polygon points="50.00,63.80 76.00,48.80 76.00,53.20 50.00,68.20" fill="#fff" fill-opacity="0.5"/><polygon points="24.00,54.80 50.00,69.80 50.00,74.20 24.00,59.20" fill="#fff" fill-opacity="0.92"/><polygon points="50.00,69.80 76.00,54.80 76.00,59.20 50.00,74.20" fill="#fff" fill-opacity="0.62"/><polygon points="24.00,60.80 50.00,75.80 50.00,80.20 24.00,65.20" fill="#fff" fill-opacity="0.78"/><polygon points="50.00,75.80 76.00,60.80 76.00,65.20 50.00,80.20" fill="#fff" fill-opacity="0.5"/><polygon points="24.00,66.80 50.00,81.80 50.00,86.20 24.00,71.20" fill="#fff" fill-opacity="0.92"/><polygon points="50.00,81.80 76.00,66.80 76.00,71.20 50.00,86.20" fill="#fff" fill-opacity="0.62"/><polygon points="24.00,72.80 50.00,87.80 50.00,92.20 24.00,77.20" fill="#fff" fill-opacity="0.78"/><polygon points="50.00,87.80 76.00,72.80 76.00,77.20 50.00,92.20" fill="#fff" fill-opacity="0.5"/><polygon points="41.00,11.00 59.00,11.00 54.00,20.00 46.00,20.00" fill="#1f1d1a"/><polygon points="47.80,20.00 52.20,20.00 50.00,24.50" fill="#1f1d1a"/></svg>',
  logo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4 18h16M6 14h12M8 10h8M10 6h4"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>',
  starO: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>',
  cube: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/></svg>',
  // the title names the icon-only close buttons for screen readers (the language changes with a reload)
  close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><title>${_t('סגור')}</title><path d="M6 6l12 12M18 6 6 18"/></svg>`,
  all: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 19h14"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  wire: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 3 4 7.5v9L12 21l8-4.5v-9zM4 7.5l16 9M20 7.5l-16 9M12 3v18"/></svg>',
  target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/></svg>',
  prev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg>',
  next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m15 6-6 6 6 6"/></svg>',
  merge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 4v5a5 5 0 0 0 5 5h7M6 20v-6M15 11l3 3-3 3"/></svg>',
  heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
  bookmark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 4h12v16l-6-4-6 4z"/></svg>',
  ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.5"/></svg>',
  printer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M9 7v6l3 3 3-3V7M7 18h10"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20h16M7 16v-5M12 16V6M17 16v-8"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  theme: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
};

function hueFor(tag) {
  if (lib && lib.data.tagColors[tag] != null) return lib.data.tagColors[tag];
  let h = 0;
  for (const c of tag) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
const tagHTML = (t, removable) => `<span class="tag" style="--h:${hueFor(t)}">${esc(t)}${removable ? _t`<button data-rmtag="${esc(t)}" title="הסר">×</button>` : ''}</span>`;
const fmtBytes = (b) => (b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB');
const fmtDate = (iso) => { try { return new Date(iso).toLocaleDateString(loc(), { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; } };
const fmtDur = (sec) => { if (!sec) return ''; const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60); return h ? _t`${h} ש׳${m ? _t` ${m} ד׳` : ''}` : _t`${m} ד׳`; };
const todayISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const dispPath = (p) => (String(p).startsWith('@models/') ? '⬇ Bambu / ' + p.slice(8) : String(p).startsWith('@archive/') ? _t('☁ ארכיון/') + p.slice(9) : String(p).startsWith('@gdrive/') ? '☁ Google Drive/' + p.split('/').slice(2).join('/') : p);
const isArchived = (p) => /^@(archive|gdrive)\//.test(p);
const RESULT = { ok: _t('הצליחה'), partial: _t('חלקית'), fail: _t('נכשלה'), cancel: _t('בוטלה') };
// build plates of the model's current file (each plate = a separate print)
function platesOf(m) { return (lib.data.files[(m.versions.find((v) => v.path === m.current) || m.versions[m.versions.length - 1]).path]?.meta?.plates) || []; }
function plateStatus(m) {
  const res = {};
  for (const p of [...m.prints].sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.at || '').localeCompare(b.at || ''))) {
    if (!p.plateNo || p.result === 'cancel') continue;
    const cur = res[p.plateNo];
    res[p.plateNo] = cur === 'ok' && p.result !== 'ok' ? 'ok' : p.result; // a plate stays "done" once it printed fine
  }
  return res;
}

// language picker: each language named in itself, so it reads the same in both
// light / dark / follow the system: applied at once (kept per device, like the header button on the desktop)
const THEME_ROW = () => { let t = ''; try { t = localStorage.getItem('shelf-theme') || ''; } catch { } return `<div class="field" style="display:flex;align-items:center;gap:10px;margin:0 0 8px"><label style="margin:0">${_t('מצב תצוגה')}</label><select class="inp" id="otheme" style="width:auto">${[['', _t('לפי המערכת')], ['light', _t('בהיר')], ['dark', _t('כהה')]].map(([k, l]) => `<option value="${k}" ${t === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`; };
document.addEventListener('change', (e) => {
  if (e.target.id !== 'otheme') return;
  const v = e.target.value;
  if (v) document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme;
  try { if (v) localStorage.setItem('shelf-theme', v); else localStorage.removeItem('shelf-theme'); } catch { }
});
const LANG_ROW = () => `<div class="field" style="display:flex;align-items:center;gap:10px;margin:4px 0 8px"><label style="margin:0">שפה · Language</label><select class="inp" id="olang" style="width:auto">${[['he', 'עברית'], ['en', 'English']].map(([k, l]) => `<option value="${k}" ${getLang() === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;

// which screen the app opens on
const START_ROW = (cur) => `<div class="field" style="display:flex;align-items:center;gap:10px;margin:0 0 8px"><label style="margin:0">${_t('מסך פתיחה')}</label><select class="inp" id="ostart" style="width:auto">${[['last', _t('המסך האחרון שהיה פתוח')], ['ok', _t('הדפסות שהצליחו')], ['history', _t('כל ההדפסות')], ['all', _t('כל הקבצים')], ['printer', _t('מסך המדפסת')], ...(native && native.makerworld ? [['mine', _t('המודלים שלי ב-MakerWorld')]] : [])].map(([k, l]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;
// fallback when not signed in to Bambu: the user's MakerWorld profile link, so "My MakerWorld models" knows who they are
const MW_ROW = (cur) => (native && native.makerworld ? `<div class="field" style="margin:0 0 8px"><label>${_t('פרופיל MakerWorld')}</label><input class="inp ltr" id="omwprof" value="${esc(cur || '')}" placeholder="https://makerworld.com/en/@user_…"><div class="hint">${_t('הקישור לפרופיל שלך ב-MakerWorld. צריך אם לא התחברת לחשבון Bambu, או אם יש לך שם פרופיל משלך (makerworld.com/en/@השם).')}</div></div>` : '');

// the phone: no pop-up messages; every message goes to the notifications list behind the bell in the
// header, and a red dot on the bell says there is something new
const NOTES_KEY = 'shelf-notes';
let notes = null;
function loadNotes() {
  if (notes) return notes;
  try { notes = JSON.parse(localStorage.getItem(NOTES_KEY) || '') || null; } catch { }
  if (!notes || !Array.isArray(notes.list)) notes = { list: [], unread: false };
  return notes;
}
function saveNotes() { try { localStorage.setItem(NOTES_KEY, JSON.stringify(notes)); } catch { } }
function addNote(msg, err) {
  const n = loadNotes();
  const text = heOf(msg); // kept in Hebrew (the source), shown in the language of the moment
  const at = new Date().toISOString();
  // the same message again (anywhere in the list): one row, moved to the top, with ×N
  const i = n.list.findIndex((x) => heOf(x.text) === text);
  const prev = i >= 0 ? n.list.splice(i, 1)[0] : null;
  n.list.unshift({ text, err: !!err || !!(prev && prev.err), at, ...(prev ? { n: (prev.n || 1) + 1 } : {}) });
  n.list.length = Math.min(n.list.length, 50);
  n.unread = true;
  saveNotes();
  renderBell();
  const open = $('.dialog[data-notes]');
  if (open) drawNotes(open);
}
function renderBell() {
  const b = $('#notif');
  if (!b) return;
  const n = loadNotes();
  b.classList.toggle('has-new', n.unread);
  b.title = n.unread ? _t('התראות · יש חדשות') : _t('התראות');
}
function drawNotes(d) {
  const n = loadNotes();
  $('.nlist', d).innerHTML = n.list.length
    ? n.list.map((x) => `<div class="note${x.err ? ' err' : ''}"><span class="ndot"></span><div class="ntext">${esc(tx(heOf(x.text)))}${x.n > 1 ? ` <bdi class="ncount">×${x.n}</bdi>` : ''}</div><div class="nwhen">${esc(fmtAgo(x.at))}</div></div>`).join('')
    : `<div class="hint" style="margin:8px 0">${_t('אין התראות')}</div>`;
  const c = $('[data-nclear]', d);
  if (c) c.disabled = !n.list.length;
}
function notesDialog() {
  const old = $('.dialog[data-notes]');
  if (old) { old.remove(); return; }
  const d = document.createElement('div');
  d.className = 'dialog';
  d.dataset.notes = '';
  d.innerHTML = `<div class="box wide notes-box"><div class="dhead"><h3 style="margin:0;flex:1">${_t('התראות')}</h3><button class="btn small ghost" data-nclear>${_t('נקה הכל')}</button><button class="btn icon-btn ghost" data-close>${I.close}</button></div><div class="nlist"></div></div>`;
  d.addEventListener('click', (e) => {
    if (e.target === d || e.target.closest('[data-close]')) { d.remove(); return; }
    if (e.target.closest('[data-nclear]')) { loadNotes().list = []; saveNotes(); drawNotes(d); }
  });
  document.body.appendChild(d);
  drawNotes(d);
  loadNotes().unread = false;
  saveNotes();
  renderBell();
}

function toast(msg, err) {
  if (MOBILE) { addNote(msg, err); return; }
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  t.textContent = tx(msg);
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), err ? 6000 : 3200);
}

function dialog(title, text, buttons) {
  return new Promise((resolve) => {
    const d = document.createElement('div');
    d.className = 'dialog';
    d.innerHTML = `<div class="box"><h3>${esc(title)}</h3>${text ? `<p>${text}</p>` : ''}<div class="actions">${buttons.map((b, i) => `<button class="btn ${b.primary ? 'primary' : ''} ${b.danger ? 'danger' : ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
    d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (b) { d.remove(); resolve(buttons[+b.dataset.i].value); }
      else if (e.target === d) { d.remove(); resolve(null); }
    });
    document.body.appendChild(d);
  });
}

/* ================= parsing in the background ================= */
let workerURL = null;
const parses = new Set();
// parse a model in a Web Worker; `tag` lets a closed window cancel its own work
function parseAsync(name, buf, opts = {}, tag = '') {
  if (typeof Worker === 'undefined' || typeof __WORKER_SRC__ === 'undefined') return Promise.resolve().then(() => parseModel(name, buf, opts));
  if (!workerURL) workerURL = URL.createObjectURL(new Blob([__WORKER_SRC__], { type: 'text/javascript' }));
  return new Promise((resolve, reject) => {
    let w;
    try { w = new Worker(workerURL); } catch (e) { resolve(parseModel(name, buf, opts)); return; }
    const job = { w, tag, reject };
    parses.add(job);
    const done = () => { parses.delete(job); w.terminate(); };
    w.onmessage = (e) => { done(); if (e.data.ok) resolve(e.data.r); else reject(new Error(e.data.error)); };
    w.onerror = (e) => { done(); reject(new Error(e.message || _t('העיבוד נכשל'))); };
    w.postMessage({ name, buf, opts }, [buf]);
  });
}
function cancelParses(tag) {
  for (const j of [...parses]) if (!tag || j.tag === tag) { parses.delete(j); j.w.terminate(); j.reject(new Error('cancelled')); }
}

/* ================= state ================= */
let lib = null;
const S = { q: '', view: 'ok', tag: null, folder: null, sort: 'recent', selected: new Set(), open: null, tab: 'details', viewPath: null, printForm: null, lastScan: 0, mw: null, mwProfile: '', dateF: null, groupBy: null, histLayout: null };
const useOPFS = new URLSearchParams(location.search).has('opfs');

const M = {
  list: () => Object.values(lib.data.models),
  cur: (m) => m.versions.find((v) => v.path === m.current) || m.versions[m.versions.length - 1],
  rec: (path) => lib.data.files[path] || {},
  status(m) {
    if (!m.prints.length) return 'never';
    const real = m.prints.filter((p) => p.result !== 'cancel');
    if (!real.length) return 'cancel';
    const last = [...real].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.at || '').localeCompare(a.at || ''))[0];
    return last.result;
  },
  lastPrint: (m) => m.prints.reduce((a, p) => (p.date > a ? p.date : a), ''),
  mtime: (m) => Math.max(...m.versions.map((v) => M.rec(v.path).mtime || 0)),
  hasOk: (m) => m.prints.some((p) => p.result === 'ok'),
  hasFail: (m) => m.prints.some((p) => p.result === 'fail' || p.result === 'partial'),
  activity: (m) => Math.max(M.mtime(m), ...m.prints.map((p) => Date.parse(p.at || p.date || '') || 0)),
  touch(m) { m.updated = new Date().toISOString(); lib.save(); },
};

/* ================= boot ================= */
async function boot() {
  const root = $('#root');
  if (useOPFS) {
    const dir = await navigator.storage.getDirectory();
    return openLibrary(dir);
  }
  if (native) {
    const info = await native.getLibrary();
    if (info && info.path) {
      S.internalLib = !!info.internal;
      return openLibrary(new NativeDirHandle('', info.name));
    }
  }
  if (native) { S.welcome = true; devWelcomeNote(); return welcomeApp(root); }
  const supported = !!native || 'showDirectoryPicker' in window;
  const saved = !native && supported ? await kvGet('root') : null;
  root.innerHTML = _t`
  <section id="welcome"><div class="welcome-card">
    <div class="logo"><span class="logo-mark">${I.mark}</span>PrintLog</div>
    <h1>כל המודלים שלך, במקום אחד.</h1>
    <p>${native ? _t('כל ההדפסות שלך מ-Bambu, עם תצוגה בתלת-ממד, תגיות והערות. איך להתחיל?') : _t('בוחרים פעם אחת את תיקיית ה-STL וה-3MF. PrintLog סורק אותה, מציג כל מודל בתלת-ממד, ושומר תגיות, הערות, גרסאות ויומן הדפסות בתוך התיקייה עצמה.')}</p>
    <div class="welcome-actions">
      ${native ? _t`<div class="start-choices">
        <button class="choice" id="cloudonly"><span class="ci">${I.cloud}</span><b>הצג את ההדפסות שלי מ-Bambu</b><span>מתחברים לחשבון Bambu ורואים את כל ההיסטוריה בתלת-ממד. בלי לבחור תיקייה.</span></button>
        <button class="choice" id="pick"><span class="ci">${I.folder}</span><b>בחר תיקיית מודלים</b><span>יש לך תיקייה עם קבצי STL / 3MF? PrintLog יסרוק אותה ויחבר אליה את ההדפסות.</span></button>
      </div>` : supported ? (saved ? _t`<button class="btn primary" id="resume">${I.folder} המשך עם „${esc(saved.name)}”</button><button class="btn ghost" id="pick">בחר תיקייה אחרת</button>` : _t`<button class="btn primary" id="pick">${I.folder} בחר תיקיית מודלים</button>`) : ''}
    </div>
    ${supported ? '' : _t`<div class="notice">הדפדפן הזה לא תומך בגישה לתיקיות. פתח את הקובץ ב-<b>Google Chrome</b> או ב-<b>Microsoft Edge</b> (במק או בווינדוס).</div>`}
    <div class="feature-row">
      <div class="feature"><b>תצוגה בתלת-ממד</b>STL ו-3MF, כולל צבעי פילמנט ותמונת הפלטה של Bambu.</div>
      <div class="feature"><b>יומן הדפסות</b>הצליח / נכשל, עם ההגדרות שנשלפות מקובץ ה-3MF.</div>
      <div class="feature"><b>גרסאות ותגיות</b>מאחדים v1, v2, v3 למודל אחד, ומוצאים הכל בחיפוש.</div>
    </div>
  </div></section>`;
  const pick = async () => {
    if (native) {
      const info = await native.pickFolder();
      if (info) openLibrary(new NativeDirHandle('', info.name));
      return;
    }
    try {
      const dir = await window.showDirectoryPicker({ id: 'shelf-root', mode: 'readwrite' });
      await kvSet('root', dir);
      openLibrary(dir);
    } catch (e) { if (e.name !== 'AbortError') toast(_t('לא ניתן לפתוח את התיקייה: ') + e.message, true); }
  };
  $('#pick') && ($('#pick').onclick = pick);
  $('#cloudonly') && ($('#cloudonly').onclick = async () => {
    const info = await native.useCloud();
    S.internalLib = true;
    await openLibrary(new NativeDirHandle('', info.name));
    printerDialog();
  });
  $('#resume') && ($('#resume').onclick = async () => {
    try {
      const p = await saved.requestPermission({ mode: 'readwrite' });
      if (p === 'granted') openLibrary(saved);
      else toast(_t('צריך לאשר גישה לתיקייה כדי להמשיך'), true);
    } catch (e) { pick(); }
  });
}

/* first run in the desktop app: signing in to Bambu is the main path, right on this screen;
   a folder of models (or no account at all) is the quieter second choice */
function welcomeApp(root) {
  window.printlogBack = goBack; // Android Back on the start screen too (the code step goes back to e-mail + password)
  const art = `<div class="w2-art" aria-hidden="true">
      <div class="w2-glow"></div>
      <div class="w2-printer">
        <div class="w2-gantry"><div class="w2-head"></div></div>
        <div class="w2-model">${Array.from({ length: 14 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>
        <div class="w2-bed"></div>
      </div>
      <div class="w2-chip c1"><span class="sdot ok"></span>Benchy · ${_t('הצליחה')}</div>
      <div class="w2-chip c2">${_t('שכבה')} <b class="ltr">142/180</b></div>
      <div class="w2-chip c3"><span class="swatch" style="background:#ff6a13"></span>PLA · <span class="ltr">12 g</span></div>
    </div>`;
  const form = (step) => step === 'code' || step === 'tfa' ? _t`
      <label class="w2-lbl" for="wcode">${step === 'tfa' ? _t('קוד מאפליקציית האימות') : _t('קוד שנשלח למייל')}</label>
      <input class="inp ltr w2-inp" id="wcode" inputmode="numeric" autocomplete="one-time-code">
      <button class="btn primary w2-go" data-wverify>אמת והמשך</button>
      <button class="w2-link" data-wback>חזרה</button>` : _t`
      <label class="w2-lbl" for="wemail">מייל של חשבון Bambu</label>
      <input class="inp ltr w2-inp" id="wemail" autocomplete="username" placeholder="name@example.com">
      <label class="w2-lbl" for="wpass">סיסמה</label>
      <input class="inp ltr w2-inp" id="wpass" type="password" autocomplete="current-password">
      <div class="w2-row"><select class="inp w2-region" id="wregion" aria-label="אזור"><option value="global">bambulab.com</option><option value="china">bambulab.cn</option></select>
      <button class="w2-link" data-wcode>אין סיסמה? שלח לי קוד למייל</button></div>
      <button class="btn primary w2-go" data-wlogin>${I.cloud}התחבר ל-Bambu</button>`;
  let step = 'login', email = '';
  const draw = () => {
    root.innerHTML = _t`<section id="welcome" class="w2">
    ${art}
    <div class="w2-panel">
      <div class="logo"><span class="logo-mark">${I.mark}</span>PrintLog</div>
      <h1>כל הדפסה שלך, <em>במקום אחד.</em></h1>
      <p>מתחברים פעם אחת לחשבון Bambu, וכל היסטוריית ההדפסות מופיעה כאן: בתלת-ממד, עם תגיות, הערות והתראות בזמן אמת.</p>
      <div class="w2-form">${form(step)}<div class="w2-err" id="werr"></div></div>
      <div class="w2-note">הסיסמה לא נשמרת. ההתחברות נעשית ישירות מול Bambu.</div>
      ${native.sync.demo ? _t`<button class="w2-link w2-demo" data-wdemo>אין חשבון Bambu? הצצה עם נתוני הדגמה</button>` : ''}
      <div class="w2-or"><span>או</span></div>
      <button class="btn w2-alt" id="pick">${I.folder}יש לי תיקיית מודלים (STL / 3MF)</button>
      <div class="w2-foot">${[['he', 'עברית'], ['en', 'English']].map(([k, l]) => `<button class="w2-lang ${getLang() === k ? 'on' : ''}" data-wlang="${k}">${l}</button>`).join('')}</div>
    </div>
  </section>`;
    const canFile = !MOBILE || !!native.deviceFiles;
    if (MOBILE) hideEl($('#pick'));
    if (MOBILE && !canFile) hideEl($('.w2-or'));
    // no account, no printer: open a 3D file and look at it (added here, not in the _t template)
    if (canFile) $('.w2-or').insertAdjacentHTML('afterend', `<button class="btn w2-alt" data-wfile>${I.cube}${_t('פתח קובץ תלת-ממד (STL / 3MF)')}</button>`);
    // accounts made with Google / Apple / Facebook: the Bambu sign-in page itself, no code by e-mail (added here, not in the _t template)
    if (native.sync.loginWeb && $('[data-wlogin]')) $('[data-wlogin]').insertAdjacentHTML('afterend', `<button class="btn w2-alt w2-web" data-wweb>${I.globe}<span>${_t('כניסה דרך האתר של Bambu')} <bdi>(Google, Apple, Facebook)</bdi></span></button>`);
    if (email && $('#wemail')) $('#wemail').value = email;
    const f = $('#wcode') || $('#wemail');
    if (f) f.focus();
  };
  const err = (m) => { const e = $('#werr'); if (e) e.textContent = m ? tx(m) : ''; };
  const busy = (b, on, label) => { if (!b) return; b.disabled = on; if (label) b.innerHTML = label; };
  // signed in: show everything from the cloud, no folder needed (a folder can be chosen later in Settings)
  const leave = () => { root.onclick = root.onkeydown = root.ondragover = root.ondrop = null; };
  const openFiles = async (b) => {
    err('');
    if (!MOBILE) {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.multiple = true; inp.accept = '.stl,.3mf';
      inp.onchange = () => desktopFiles([...inp.files]);
      inp.click();
      return;
    }
    let r;
    busy(b, true);
    try { r = await native.deviceFiles.pick(); } catch (e) { busy(b, false); err(_t('ההוספה נכשלה: ') + ((e && e.message) || e)); return; }
    busy(b, false);
    const n = (k) => ((r && r[k]) || []).length;
    if (!n('files')) { if (n('skipped')) err(_t('אפשר לפתוח רק קבצי STL או 3MF')); else if (n('failed')) err(_t('לא הצלחנו לקרוא את הקובץ')); return; } // cancelled: stay here
    try { await startFilesOnly(); } catch (e) { err((e && e.message) || String(e)); return; }
    await libReadyP;
    await addDeviceFiles(r, true);
  };
  const desktopFiles = (files) => {
    files = files.filter((f) => fileKind(f.name));
    if (!files.length) { err(_t('אפשר לפתוח רק קבצי STL או 3MF')); return; }
    openPickedFiles(files).catch((e) => toast((e && e.message) || String(e), true));
  };
  const done = async (demo) => {
    leave();
    const info = await native.useCloud();
    S.internalLib = true;
    await openLibrary(new NativeDirHandle('', info.name));
    toast(demo ? _t('מצב הדגמה: נתונים לדוגמה, בלי חשבון Bambu. יוצאים ממנו בהגדרות.') : _t('מחובר ל-Bambu. מייבא את היסטוריית ההדפסות…'));
  };
  const handle = async (r) => {
    if (r && r.ok) return done(r.demo);
    if (r && r.need) { step = r.need; draw(); if (r.need === 'code') toast(_t('שלחנו קוד למייל שלך')); return; }
    err((r && r.error) || _t('ההתחברות נכשלה'));
  };
  root.onclick = async (e) => {
    const t = e.target;
    if (t.closest('#pick')) { const info = await native.pickFolder(); if (info) { leave(); openLibrary(new NativeDirHandle('', info.name)); } return; }
    const lg = t.closest('[data-wlang]');
    if (lg) { if (lg.dataset.wlang !== getLang()) { await native.sync.setConfig({ options: { lang: lg.dataset.wlang } }); location.reload(); } return; }
    if (t.closest('[data-wback]')) { step = 'login'; draw(); return; }
    const fb = t.closest('[data-wfile]');
    if (fb) return openFiles(fb);
    const dm = t.closest('[data-wdemo]');
    if (dm) { err(''); busy(dm, true); const r = await native.sync.demo(); if ($('#welcome')) busy(dm, false); return handle(r); }
    const wb = t.closest('[data-wweb]');
    if (wb) {
      err('');
      const label = wb.innerHTML;
      busy(wb, true, _t('מחכה לאתר של Bambu…'));
      const r = await native.sync.loginWeb({ region: $('#wregion').value });
      if ($('#welcome')) busy(wb, false, label);
      if (r && r.cancelled) return;
      return handle(r);
    }
    const b = t.closest('[data-wlogin],[data-wcode],[data-wverify]');
    if (!b) return;
    err('');
    if (b.matches('[data-wverify]')) {
      const code = $('#wcode').value.trim();
      if (!code) { err(_t('צריך למלא את הקוד')); return; }
      busy(b, true, _t('מתחבר…'));
      const r = await native.sync.verify({ step, code });
      busy(b, false, _t('אמת והמשך'));
      return handle(r);
    }
    email = $('#wemail').value.trim();
    if (!email) { err(_t('צריך למלא מייל')); $('#wemail').focus(); return; }
    const codeOnly = b.matches('[data-wcode]');
    const pass = $('#wpass').value;
    if (!codeOnly && !pass) { err(_t('צריך למלא סיסמה, או לבקש קוד למייל')); $('#wpass').focus(); return; }
    const label = b.innerHTML;
    busy(b, true, codeOnly ? _t('שולח…') : _t('מתחבר…'));
    const r = await native.sync.login({ email, password: codeOnly ? '' : pass, region: $('#wregion').value, codeOnly });
    if ($('#welcome')) busy(b, false, label);
    handle(r);
  };
  // desktop: a file dropped on the start screen opens too
  if (!MOBILE) {
    root.ondragover = (e) => { if (hasFiles(e)) e.preventDefault(); };
    root.ondrop = (e) => { if (!hasFiles(e)) return; e.preventDefault(); desktopFiles([...e.dataTransfer.files]); };
  }
  root.onkeydown = (e) => {
    if (e.key !== 'Enter' || !e.target.closest('.w2-inp')) return;
    const b = $('[data-wverify]') || $('[data-wlogin]');
    if (b) b.click();
  };
  draw();
}

async function openLibrary(dir) {
  lib = new Library(dir);
  if (native) {
    try { const st = await native.sync.getState(); S.archiveDir = st.archiveDir || ''; if (st.archiveDir) lib.archive = new NativeDirHandle('@archive', _t('ארכיון')); } catch { }
    lib.models = new NativeDirHandle('@models', 'Bambu');
    try { S.gdrive = await native.gdrive.status(); } catch { S.gdrive = null; }
  }
  try { await lib.init(); } catch (e) { toast(_t('שגיאה בפתיחת הספרייה: ') + e.message, true); libReady(); return; }
  S.libOk = true; S.welcome = false;
  lib.on((t, e) => { if (t === 'save-error') toast(_t('השמירה נכשלה: ') + (e && e.message), true); });
  // before the first import: these options change what it does
  let opts = {};
  if (native) { try { opts = (await native.sync.getState()).options || {}; S.autoModels = opts.autoModels !== false; S.autoMatch = opts.autoMatch !== false; S.autoUpdate = opts.autoUpdate !== false; S.mwProfile = opts.mwProfile || ''; } catch { } }
  S.costOpts = native ? { filamentPrices: opts.filamentPrices, electricity: opts.electricity, currency: opts.currency } : lib.data.prefs?.cost || {};
  // first screen: the user's choice in Settings, or the last one used
  const sv = opts.startView || 'last';
  if (sv === 'last' || sv === 'printer') { if (lib.data.prefs?.view && lib.data.prefs.view !== 'inbox') S.view = lib.data.prefs.view; }
  else S.view = sv;
  if (S.view === 'mine' && !(native && native.makerworld)) S.view = 'ok';
  renderShell();
  await rescan(true);
  if (sv === 'printer' && native && native.sync.printer && !S.bound) {
    const sn = Object.keys((S.sync && S.sync.printers) || {})[0];
    if (sn) printerScreen(sn);
  }
  libReady();
  if (S.bound) return;
  S.bound = true;
  window.addEventListener('focus', () => { if (Date.now() - S.lastScan > 8000) rescan(false); });
  setInterval(() => { if (!document.hidden) syncPrints(false); }, 20000);
  if (native) {
    native.onSync(() => syncPrints(false));
    if (native.sync.onModel) native.sync.onModel(onModelEvent);
    // updates: soon after opening, every hour, and when the window comes back after a while
    setTimeout(() => checkUpdate(false, true), 8000);
    setInterval(() => checkUpdate(false), 3600 * 1000);
    window.addEventListener('focus', () => { if (Date.now() - (S.lastUpdCheck || 0) > 30 * 60000) checkUpdate(false); });
  }
}

async function rescan(first, quiet) {
  if (S.scanning) return;
  S.scanning = true;
  setProgress(_t('סורק את התיקייה…'), null);
  try {
    const r = await lib.scan((n) => setProgress(_t`סורק… ${n} קבצים`, null));
    S.lastScan = Date.now();
    autoNames();
    renderAll();
    if (!first && !quiet && (r.added || r.moved)) toast(`${r.added ? (r.added === 1 ? _t('מודל חדש אחד') : r.added + _t(' מודלים חדשים')) : ''}${r.added && r.moved ? ' · ' : ''}${r.moved ? r.moved + _t(' קבצים שהוזזו זוהו') : ''}`);
    // a cloud library (the phone, cloud view) has no folder to be empty
    if (first && r.total === 0 && !S.internalLib && !MOBILE) toast(_t('לא נמצאו קבצי STL או 3MF בתיקייה הזו'));
  } catch (e) {
    toast(_t('הסריקה נכשלה: ') + e.message, true);
  }
  S.scanning = false;
  setProgress(null);
  queueThumbs();
  syncPrints(true);
}

// what happened to the saved history file, told once each (app/history-store.js keeps it safe; this only explains)
const HIST_TOLD = new Set();
function histNotice(reset, state, restorable, encrypted) {
  const once = (k, msg) => { if (HIST_TOLD.has(k)) return; HIST_TOLD.add(k); toast(msg, true); };
  const kind = (reset && reset.kind) || '';
  // the saved history couldn't be opened here (another computer, a reinstall): it was set aside, not overwritten
  if (kind === 'aside' || (reset && !kind)) toast(_t`לא הצלחנו לפתוח את היסטוריית ההדפסות השמורה (היא הוצפנה במחשב אחר או לפני התקנה מחדש). הקובץ נשמר בצד בשם ${reset.name}, וההיסטוריה נבנית מחדש מהענן של Bambu.`, true);
  if (kind === 'locked' || state === 'locked') once('locked', _t('לא הצלחנו לפתוח את מפתח ההצפנה של היסטוריית ההדפסות (אולי נלחץ „דחה” בבקשת הגישה למחזיק המפתחות). ההיסטוריה השמורה לא נמחקה ולא שונתה, אבל עד שהמפתח ייפתח הדפסות חדשות לא יישמרו בה. ננסה שוב בהפעלה הבאה, או עכשיו מההגדרות ← היסטוריית ההדפסות.'));
  if (kind === 'conflict' || state === 'conflict') once('conflict', _t('נראה שמחשב אחר משתמש באותה תיקיית מודלים עם מפתח הצפנה משלו: ההיסטוריה שבה לא נפתחת כאן, והיא כבר הועברה הצידה כמה פעמים לאחרונה. כדי לא לדרוס אותה, PrintLog לא כותב אליה במחשב הזה. אפשר להתחיל כאן היסטוריה חדשה מההגדרות ← היסטוריית ההדפסות.'));
  if (kind === 'stuck' || state === 'stuck') once('stuck', _t('לא הצלחנו לפתוח את היסטוריית ההדפסות השמורה, וגם לא להעביר אותה הצידה. כדי לא לדרוס אותה, PrintLog לא כותב אליה. העבר את הקובץ printer-sync.json מהתיקייה ‎.shelf‎ שבתיקיית המודלים למקום אחר, ואז הפעל מחדש את PrintLog.'));
  if (state === 'refused') once('refused', _t('קובץ היסטוריית ההדפסות הוחלף בקובץ שלא נפתח כאן, ולכן PrintLog לא כותב אליו עכשיו. הפעל מחדש את PrintLog.'));
  if (restorable && restorable.length) once('restore', _t`נמצאה היסטוריית הדפסות ישנה שאפשר לשחזר (${restorable[0].prints} הדפסות). אפשר לשחזר אותה מההגדרות ← היסטוריית ההדפסות.`);
  if (encrypted) once('encrypted', _t('היסטוריית ההדפסות מוצפנת על ידי אפליקציית PrintLog במחשב, ואפשר לראות אותה רק שם.'));
}

async function syncPrints(force) {
  if (!lib) return;
  const { data, changed, reset, state, restorable, encrypted } = await readSyncFile(lib);
  histNotice(reset, state, restorable, encrypted);
  S.sync = data;
  if (data && (changed || force)) {
    lib.autoMatch = S.autoMatch;
    const r = importPrints(lib, data);
    const hadInbox = (S.unmatched || []).length;
    const tlKey = JSON.stringify(tlUnmatched().map((u) => u.name + (u.link || '') + u.reason));
    const tlChanged = tlKey !== S.tlKey;
    S.tlKey = tlKey;
    S.unmatched = r.unmatched;
    if (r.added || r.updated) {
      lib.save();
      toast(r.added > 1 ? _t`נרשמו ${r.added} הדפסות מהמדפסת` : r.added ? _t('נרשמה הדפסה חדשה מהמדפסת') : _t('פרטי הדפסות עודכנו מהענן'));
    }
    if (r.added || r.updated || hadInbox !== r.unmatched.length || tlChanged) {
      renderSidebar();
      renderToolbar();
      if (!S.open) renderGrid(); else renderInfo();
    } else if (isStatsView() && !S.open) renderGrid(); // stats read S.sync directly
  }
  renderPrinterPill();
  schedulePrefetch();
}

const PSTATE = { running: _t('מדפיס'), prepare: _t('מתכונן'), pause: _t('מושהה'), finish: _t('סיים'), failed: _t('ההדפסה האחרונה לא הושלמה'), idle: _t('פנוי'), slicing: _t('פורס'), offline: _t('לא מחובר'), error: _t('שגיאת חיבור'), unknown: _t('לא ידוע'), connecting: _t('מתחבר…'), silent: _t('לא מגיבה (כבויה?)') };
function helperState() {
  const d = S.sync;
  if (!d) return { kind: 'none' };
  const h = d.helper || {};
  const written = Date.parse(h.written || '') || 0;
  const stopped = h.stopped && Date.parse(h.stopped) >= Date.parse(h.started || 0);
  if (h.needsLogin) return { kind: 'login', h };
  if (stopped || Date.now() - written > 20 * 60 * 1000) return { kind: 'stale', h };
  return { kind: 'ok', h };
}
function renderPrinterPill() {
  const el = $('#ppill');
  if (!el) return;
  const st = helperState();
  if (st.kind === 'none') { el.innerHTML = _t`${I.printer}<span>חבר מדפסת</span>`; el.className = 'btn ghost ppill'; return; }
  const printers = Object.values(S.sync.printers || {});
  let dot = 'idle', text = '';
  if (st.kind === 'login') { dot = 'bad'; text = _t('צריך להתחבר מחדש'); }
  else if (st.kind === 'stale') { dot = 'off'; text = _t('הסנכרון לא פועל'); }
  else if (printers.length) {
    const p = printers.find((x) => ['running', 'prepare', 'pause'].includes(x.state)) || printers[0];
    const live = Date.now() - (Date.parse(p.updated || '') || 0) < 10 * 60 * 1000;
    // no report yet: still connecting, or the printer is off / not answering
    const quiet = !p.state || p.state === 'unknown';
    const state = p.conn === 'error' ? 'error' : !live || p.conn === 'offline' ? 'offline' : quiet ? (Date.now() - (Date.parse(S.sync.helper?.started || '') || 0) < 90000 ? 'connecting' : 'silent') : p.state;
    dot = state === 'running' || state === 'prepare' ? 'run' : state === 'error' ? 'bad' : state === 'offline' || state === 'silent' ? 'off' : 'idle';
    text = `${p.name || _t('מדפסת')} · ${PSTATE[state] || state}${state === 'running' && p.progress != null ? ` ${p.progress}%` : ''}${['running', 'pause', 'prepare'].includes(state) && p.job ? ` · ${p.job}` : ''}`;
  } else { text = _t('מסונכרן'); }
  const perr = printers.map((x) => x.conn === 'error' && x.error).find(Boolean);
  el.title = tx(perr || '') || _t('חיבור למדפסת');
  el.className = 'btn ppill';
  el.innerHTML = `${MOBILE ? `<span class="pico">${I.printer}</span>` : ''}<span class="pdot ${dot}"></span><span>${esc(text)}</span>`;
}

function fmtAgo(iso) {
  const t = Date.parse(iso || '');
  if (!t) return '–';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return _t('עכשיו');
  if (m < 60) return _t`לפני ${m} דק׳`;
  if (m < 60 * 24) return _t`לפני ${Math.round(m / 60)} שע׳`;
  return fmtDate(iso);
}

/* ---------- printer screen (click the printer name in the header) ---------- */
async function printerScreen(serial) {
  const list = Object.entries((S.sync && S.sync.printers) || {}).map(([s, p]) => ({ serial: s, name: p.name || s }));
  if (!list.length) return printerDialog();
  let cur = serial || (list.find((p) => ['running', 'pause', 'prepare'].includes((S.sync.printers[p.serial] || {}).state)) || list[0]).serial;
  const d = document.createElement('div');
  d.className = 'dialog';
  d.innerHTML = _t`<div class="box printer-screen"><div class="ps-head"><h3 data-pname></h3><div class="pr-tabs"></div><button class="btn small ghost" data-psettings>${I.gear}הגדרות</button><button class="btn icon-btn ghost" data-close>${I.close}</button></div><div class="pr-cam" data-cam></div><div class="pr-body"><div class="spin"></div></div></div>`;
  document.body.appendChild(d);
  let timer = null;
  const close = () => { clearInterval(timer); d.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  const cam = { serial: null, playing: false, kind: '' };
  const camEl = () => $('[data-cam]', d);
  const stopCam = () => {
    if (cam.serial) { native.sync.cameraStop(cam.serial); cam.serial = null; cam.playing = false; }
  };
  const renderCamIdle = (info) => {
    const el = camEl(); if (!el) return;
    if (MOBILE) { el.remove(); return; } // no camera on the phone yet (it needs a LAN connection)
    const canCam = info && info.cam;
    el.className = 'pr-cam';
    el.innerHTML = canCam
      ? _t`<button class="cam-start" data-camstart>${I.camera || I.printer}<span>הצג מצלמה</span></button>`
      : _t`<div class="cam-note">${I.camera || I.printer}<span>${_t('כדי לצפות במצלמה, הגדירו את המדפסת עם IP וקוד גישה (רשת ביתית), והפעילו את PrintLog באותה רשת')}</span></div>`;
  };
  const startCam = async () => {
    const el = camEl(); if (!el) return;
    el.className = 'pr-cam live';
    el.innerHTML = _t`<div class="cam-stage"><div class="spin"></div><span class="cam-msg">מתחבר למצלמה…</span></div><button class="cam-x" data-camstop title="${_t('סגור מצלמה')}">${I.close}</button>`;
    const r = await native.sync.cameraStart(cur);
    if (!el.isConnected || cam.serialPending !== cur) return;
    if (!r.ok) { el.className = 'pr-cam'; el.innerHTML = _t`<div class="cam-note err">${tx(r.error) || _t('המצלמה לא זמינה')} <button class="btn small" data-camstart>${_t('נסה שוב')}</button></div>`; return; }
    cam.serial = cur; cam.playing = true; cam.kind = r.kind;
    const stage = $('.cam-stage', el);
    if (r.kind === 'webrtc') stage.innerHTML = `<iframe class="cam-frame" allow="autoplay" src="${esc(r.url)}"></iframe>`;
    else stage.innerHTML = `<img class="cam-img" alt="">`;
    const tip = $('.cam-tip', el); if (tip) tip.remove();
    const tipHtml = r.kind === 'webrtc'
      ? _t`<div class="cam-tip">מסך שחור? המצלמה של המדפסת לא משדרת ברשת המקומית, או שהמחשב והמדפסת לא באותה רשת.</div>`
      : _t`<div class="cam-tip">מסך שחור? ודא שהמצלמה מופעלת בהגדרות המדפסת, ושהמחשב והמדפסת מחוברים לאותה רשת.</div>`;
    el.insertAdjacentHTML('beforeend', tipHtml);
  };
  // one global route for X1 JPEG frames
  if (native.sync.onCameraFrame && !window.__camHook) {
    window.__camHook = (f) => {};
    native.sync.onCameraFrame((f) => window.__camHook(f));
  }
  window.__camHook = (f) => { if (cam.playing && cam.kind === 'mjpeg' && f.serial === cam.serial) { const img = $('.cam-img', d); if (img) img.src = f.dataUrl; } };

  const draw = async () => {
    const info = await native.sync.printer(cur).catch(() => null);
    if (!d.isConnected) return;
    if (!info) { $('.pr-body', d).innerHTML = _t('<div class="hint">אין נתונים מהמדפסת.</div>'); return; }
    $('[data-pname]', d).textContent = info.name;
    if (cam.renderedFor !== cur) { cam.renderedFor = cur; if (!cam.playing) renderCamIdle(info); }
    $('.pr-tabs', d).innerHTML = list.length > 1 ? list.map((p) => `<button class="btn small ${p.serial === cur ? 'on' : 'ghost'}" data-ptab="${esc(p.serial)}">${esc(p.name)}</button>`).join('') : '';
    const body = $('.pr-body', d);
    const top = body.scrollTop;
    body.innerHTML = printerScreenHTML(info, { esc, fmtDur, I, prints: (S.sync && S.sync.prints) || [] });
    body.scrollTop = top;
  };
  d.addEventListener('click', (e) => {
    const t = e.target;
    if (t === d || t.closest('[data-close]')) { stopCam(); close(); return; }
    if (t.closest('[data-camstart]')) { cam.serialPending = cur; startCam(); return; }
    if (t.closest('[data-camstop]')) { stopCam(); cam.renderedFor = null; draw(); return; }
    if (t.closest('[data-psettings]')) { stopCam(); close(); printerDialog(); return; }
    const tab = t.closest('[data-ptab]');
    if (tab) { stopCam(); cam.renderedFor = null; cur = tab.dataset.ptab; draw(); return; }
    const h = t.closest('[data-hms]');
    if (h) { e.preventDefault(); native.openUrl(`https://e.bambulab.com/index.php?e=${h.dataset.hms.replace(/_/g, '')}&s=device_hms&lang=en`); }
  });
  await draw();
  timer = setInterval(draw, 2000);
}

function printerDialog() {
  if (native) return nativeSettings();
  const st = helperState();
  const d = S.sync;
  const h = (d && d.helper) || {};
  const printers = d ? Object.values(d.printers || {}) : [];
  const count = d ? (d.prints || []).length : 0;
  const isWin = /Win/i.test(navigator.platform || navigator.userAgent);
  const cmds = (os) => os === 'win'
    ? ['', 'py "%USERPROFILE%\\Downloads\\shelf_sync.py" setup', 'py "%USERPROFILE%\\Downloads\\shelf_sync.py" autostart on']
    : ['', 'python3 ~/Downloads/shelf_sync.py setup', 'python3 ~/Downloads/shelf_sync.py autostart on'];
  const box = document.createElement('div');
  box.className = 'dialog';
  const steps = (os) => _t`
      <ol class="steps">
        <li>הורד את תוכנת הסנכרון: <button class="btn small primary" data-dlhelper>${I.download}shelf_sync.py</button></li>
        <li>פתח ${os === 'win' ? '<b>Command Prompt</b>' : '<b>Terminal</b>'} והרץ הגדרה ראשונית. היא תבקש את הנתיב של תיקיית המודלים, ואת דרך החיבור:${code(cmds(os)[1])}
          <div class="hint" style="margin:6px 0 0"><b>ענן Bambu</b> (מומלץ): מייל + קוד שנשלח למייל, מייבא את כל ההיסטוריה ומתעדכן. הסיסמה לא נשמרת.<br><b>רשת ביתית</b>: IP + Access Code מהמסך של המדפסת, בלי חשבון. רושם הדפסות כל עוד התוכנה רצה.<br><b>שניהם</b>: היסטוריה מהענן + האזנה ישירה למדפסת.</div></li>
        <li>הפעלה אוטומטית בכל כניסה למחשב:${code(cmds(os)[2])}</li>
      </ol>
      <div class="hint">צריך רק Python 3.8 ומעלה, בלי חבילות נוספות${os === 'win' ? _t(' (python.org, לסמן "Add to PATH")') : _t(' (במק: אם אין, הפקודה תציע להתקין)')}. ההדפסות מופיעות כאן אוטומטית, לפי שם הקובץ.</div>`;
  const code = (c) => `<div class="code"><code class="ltr">${esc(c)}</code><button class="btn small ghost" data-copy="${esc(c)}">${I.copy}</button></div>`;
  box.innerHTML = _t`<div class="box wide">
    <div style="display:flex;align-items:center;gap:8px"><h3 style="margin:0;flex:1">חיבור למדפסת</h3><button class="btn icon-btn ghost" data-close>${I.close}</button></div>
    ${d ? _t`<div class="pstatus">
      <div class="prow"><span class="pdot ${st.kind === 'ok' ? 'run' : st.kind === 'login' ? 'bad' : 'off'}"></span><b>${st.kind === 'ok' ? _t('הסנכרון פועל') : st.kind === 'login' ? _t('צריך להתחבר מחדש לחשבון Bambu') : _t('תוכנת הסנכרון לא פועלת כרגע')}</b></div>
      <dl class="kv">
        <dt>מצב</dt><dd>${{ cloud: _t('ענן Bambu'), lan: _t('רשת ביתית'), both: _t('ענן + רשת ביתית') }[h.mode] || '–'}</dd>
        <dt>מחשב</dt><dd>${esc(h.host || '–')}</dd>
        ${h.lastSync ? _t`<dt>סנכרון היסטוריה</dt><dd>${fmtAgo(h.lastSync)}</dd>` : ''}
        <dt>עדכון אחרון</dt><dd>${fmtAgo(h.written)}</dd>
        <dt>הדפסות שנקלטו</dt><dd>${count}${(S.unmatched || []).length ? _t` · <a href="#" data-goinbox>${S.unmatched.length} לא משויכות</a>` : ''}</dd>
        ${printers.map((p) => `<dt>${esc(p.name || _t('מדפסת'))}</dt><dd>${PSTATE[p.state] || p.state || '–'}${p.state === 'running' && p.progress != null ? ` ${p.progress}%` : ''}${p.job ? ` · ${esc(p.job)}` : ''} <span style="color:var(--ink3)">(${p.conn === 'lan' ? _t('רשת ביתית') : p.conn === 'cloud' ? _t('ענן') : esc(p.conn || '')})</span></dd>`).join('')}
      </dl>
      ${h.lastError ? `<div class="notice" style="margin-top:10px">${esc(h.lastError)}</div>` : ''}
      ${st.kind === 'login' ? _t`<div class="hint">הרץ שוב את ההגדרה כדי להתחבר:${code(cmds(isWin ? 'win' : 'mac')[1])}</div>` : ''}
      ${st.kind === 'stale' ? _t`<div class="hint">הפעל את התוכנה שוב (או את ההפעלה האוטומטית):${code(cmds(isWin ? 'win' : 'mac')[2])}</div>` : ''}
    </div>` : _t`<p>PrintLog יכול לרשום הדפסות לבד: לייבא את כל היסטוריית ההדפסות מחשבון Bambu, ולרשום כל הדפסה חדשה שמסתיימת או נכשלת. בשביל זה צריך תוכנת עזר קטנה שרצה ברקע במחשב, כי דף בדפדפן לא יכול להתחבר למדפסת או לענן בעצמו.</p>`}
    <details ${d ? '' : 'open'} class="setup"><summary>${d ? _t('הוראות התקנה') : _t('התקנה')}</summary>
      <div class="ostabs"><button class="btn small ${isWin ? '' : 'on'}" data-os="mac">Mac</button><button class="btn small ${isWin ? 'on' : ''}" data-os="win">Windows</button></div>
      <div id="steps">${steps(isWin ? 'win' : 'mac')}</div>
    </details>
  </div>`;
  box.addEventListener('click', (e) => {
    const t = e.target;
    if (t === box || t.closest('[data-close]')) { box.remove(); return; }
    if (t.closest('[data-dlhelper]')) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([helperSrc], { type: 'text/x-python' }));
      a.download = 'shelf_sync.py';
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      return;
    }
    const c = t.closest('[data-copy]');
    if (c) { navigator.clipboard?.writeText(c.dataset.copy).then(() => toast(_t('הועתק'))); return; }
    const os = t.closest('[data-os]');
    if (os) { $$('[data-os]', box).forEach((b) => b.classList.toggle('on', b === os)); $('#steps', box).innerHTML = steps(os.dataset.os); return; }
    if (t.closest('[data-goinbox]')) { e.preventDefault(); box.remove(); rememberScreen(); S.view = 'inbox'; S.tag = null; S.folder = null; renderAll(); }
  });
  document.body.appendChild(box);
}

/* ---------- desktop app: cloud archive ---------- */
// models that printed successfully but still have files in the working folder
const archiveOn = () => !!((S.gdrive && S.gdrive.connected) || S.archiveDir);
// strip Electron's "Error invoking remote method 'x': Error: " wrapper
const cleanErr = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const hasLocal = (m) => m.versions.some((v) => !isArchived(v.path) && !v.path.startsWith('@models/') && !M.rec(v.path).missing);
function toArchive() { return M.list().filter((m) => M.hasOk(m) && hasLocal(m)); }
async function archiveModels(models) {
  const useDrive = S.gdrive && S.gdrive.connected;
  const files = models.flatMap((m) => m.versions.filter((v) => !isArchived(v.path) && !v.path.startsWith('@models/') && !M.rec(v.path).missing).map((v) => ({ m, v })));
  const size = files.reduce((a, { v }) => a + (M.rec(v.path).size || 0), 0);
  const where = useDrive ? _t`לתיקייה <b>PrintLog Archive</b> ב-Google Drive (${esc(S.gdrive.email || '')})` : _t`לתיקייה <span class="mono">${esc(S.archiveDir)}</span>`;
  const ok = await dialog(_t('להעביר לארכיון?'), _t`${files.length} קבצים (${fmtBytes(size)}) יועלו ${where} ויימחקו מהמחשב אחרי שההעלאה תיבדק.<br>ההיסטוריה, התגיות וההערות נשמרות, והכרטיסים ממשיכים להופיע עם ☁ ולהיפתח בתלת-ממד.`, [{ label: _t('העבר'), value: true, primary: true }, { label: _t('ביטול'), value: false }]);
  if (!ok) return;
  let done = 0, failed = 0, lastErr = '';
  for (const { m, v } of files) {
    setProgress(`${useDrive ? _t('מעלה ל-Google Drive') : _t('מעביר לארכיון')} ${done + failed + 1}/${files.length}`, (done + failed) / files.length);
    try {
      const old = v.path;
      let np, meta = {};
      if (useDrive) { const r = await native.gdrive.archive(old); np = r.path; meta = { size: r.size, mtime: r.mtime }; }
      else np = await native.archive.move(old);
      lib.data.files[np] = { ...(lib.data.files[old] || {}), ...meta, origPath: old, missing: false };
      delete lib.data.files[old];
      for (const p of m.prints) if (p.versionPath === old) p.versionPath = np;
      if (m.current === old) m.current = np;
      for (const k of [...lib.thumbURLs.keys()]) if (k === old || k.startsWith(old + '#')) lib.thumbURLs.delete(k);
      v.path = np;
      done++;
      lib.save();
    } catch (e) { failed++; lastErr = cleanErr(e); console.warn(e); if (/הרשאה|permission/i.test(lastErr)) break; }
  }
  if (useDrive) { try { S.gdrive = await native.gdrive.status(); } catch { } renderToolbar(); }
  setProgress(null);
  lib.save(true);
  if (failed && /הרשאה|permission/i.test(lastErr)) toast(lastErr, true); else
  toast(failed ? _t`${done} קבצים הועברו, ${failed} נכשלו: ${lastErr}` : _t`${done} קבצים הועברו לארכיון ופינו ${fmtBytes(size)}`, !!failed);
  if (S.open) closeModal();
  await rescan(false);
}
async function restoreModel(m) {
  const vs = m.versions.filter((v) => v.path.startsWith('@gdrive/'));
  let done = 0;
  for (const v of vs) {
    setProgress(_t`מוריד מ-Google Drive ${done + 1}/${vs.length}`, done / vs.length);
    try {
      const rec = lib.data.files[v.path] || {};
      const r = await native.gdrive.restore(v.path, rec.origPath || baseName(v.path));
      lib.data.files[r.path] = { ...rec, size: r.size, mtime: r.mtime, origPath: undefined };
      delete lib.data.files[v.path];
      for (const p of m.prints) if (p.versionPath === v.path) p.versionPath = r.path;
      if (m.current === v.path) m.current = r.path;
      v.path = r.path;
      done++;
    } catch (e) { toast(_t('ההחזרה נכשלה: ') + e.message, true); }
  }
  setProgress(null);
  lib.save(true);
  if (done) toast(_t`${done} קבצים הוחזרו לתיקייה`);
  if (S.open) closeModal();
  await rescan(false);
}

/* ---------- desktop app: updates ---------- */
async function installUpdate(r) {
  if (S.updating) return;
  S.updating = true;
  if (native.onUpdateProgress && !S.updHook) { S.updHook = 1; native.onUpdateProgress((p) => setProgress(_t`מוריד את גרסה ${r.latest}…`, p)); }
  setProgress(_t`מוריד את גרסה ${r.latest}…`, 0);
  const res = await native.installUpdate(r.installUrl);
  if (res.ok) { setProgress(_t('מתקין ומפעיל מחדש…'), 1); lib.save(true); return; }
  S.updating = false;
  setProgress(null);
  toast(_t('העדכון האוטומטי נכשל: ') + res.error + _t('. פותח את דף ההורדה.'), true);
  native.openUrl(r.url);
}
function markSettingsUpdate() {
  const b = $('#settings');
  if (!b) return;
  b.classList.toggle('has-update', !!S.updateAvail);
  b.title = S.updateAvail ? _t`הגדרות · גרסה ${S.updateAvail.latest} זמינה` : _t('הגדרות');
}
// atOpen: the check right after the app opens, the one moment an automatic update doesn't interrupt anything
async function checkUpdate(manual, atOpen) {
  if (!native || !native.checkUpdate) return;
  S.lastUpdCheck = Date.now();
  const r = await native.checkUpdate();
  // red ring on the settings button while a newer version is waiting
  S.updateAvail = r.update ? r : null;
  markSettingsUpdate();
  if (r.update) {
    if (atOpen && r.canInstall && S.autoUpdate !== false && !S.updating) { toast(_t`מתקין את גרסה ${r.latest}…`); installUpdate(r); return; }
    if (!manual && S.updateShown === r.latest) return;
    S.updateShown = r.latest;
    const t = document.createElement('div');
    t.className = 'toast';
    t.innerHTML = _t`גרסה חדשה זמינה: ${esc(r.latest)} (יש לך ${esc(r.current)}) <button class="btn small" style="margin-inline-start:8px;background:transparent;color:inherit">${r.canInstall ? _t('עדכן עכשיו') : _t('הורד')}</button><div style="font-size:12px;opacity:.75;margin-top:4px">${r.canInstall ? _t('האפליקציה תוריד את הגרסה, תיסגר ותיפתח מחדש. ') : ''}ההגדרות, החיבור ל-Bambu והספרייה נשמרים.</div>`;
    $('button', t).onclick = () => { t.remove(); if (r.canInstall) installUpdate(r); else native.openUrl(r.url); };
    t.onclick = (e) => { if (!e.target.closest('button')) t.remove(); };
    $('#toasts').appendChild(t); // stays until used: it was easy to miss
  } else if (manual) {
    toast(r.error === 'private' ? _t('עדיין לא פורסמו גרסאות ציבוריות') : r.error ? _t('בדיקת העדכונים נכשלה') : _t`יש לך את הגרסה האחרונה (${r.current})`, !!r.error && r.error !== 'private');
  }
}

/* ---------- desktop app: settings ---------- */
// Claude connector (local MCP server, read-only). Off by default; Claude starts it only when it needs it.
const MCP_SECTION = (m) => (!m ? '' : `<div class="mcp-sec"><div class="section-title">${_t('חיבור ל-Claude')}</div>
    <label class="chk"><input type="checkbox" id="omcp" ${m.enabled ? 'checked' : ''} ${m.hasLibrary ? '' : 'disabled'}> ${_t('לאפשר ל-Claude Desktop לקרוא את היסטוריית ההדפסות והטיימלפסים (קריאה בלבד, רק במחשב הזה)')}</label>
    <div class="hint">${_t('Claude מפעיל את החיבור רק בזמן שהוא משתמש בו, ושום דבר לא רץ ברקע. החיבור לא רואה את החשבון ב-Bambu, לא משנה כלום ולא פונה למדפסת.')}</div>
    ${m.enabled ? `<div class="hint">${_t('כדי להוסיף אותו: לחץ „העתק הגדרות”, ב-Claude Desktop פתח <bdi dir="ltr">Settings → Developer → Edit Config</bdi>, הדבק את החלק של printlog בתוך mcpServers בקובץ claude_desktop_config.json, שמור והפעל מחדש את Claude.')}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn small" data-mcpcopy ${m.available ? '' : 'disabled'}>${_t('העתק הגדרות')}</button></div>
    ${m.available ? '' : `<div class="hint">${_t('קובץ החיבור חסר בגרסה הזו.')}</div>`}` : ''}</div>`);
// print history: how long it is kept, and a plain copy (the file itself is encrypted, desktop only)
// the saved history can't be opened (or an older one can be restored): what the user can do about it
const HIST_STATUS = (hs) => {
  if (!hs) return '';
  const row = (text, btns) => `<div class="hint" style="margin:0 0 8px">${text}</div><div style="display:flex;gap:8px;flex-wrap:wrap;margin:0 0 10px">${btns}</div>`;
  if (hs.state === 'locked') return row(_t('מפתח ההצפנה של ההיסטוריה לא נפתח במחשב הזה (מחזיק המפתחות סירב או נעול). ההיסטוריה השמורה לא שונתה, והדפסות חדשות לא נשמרות בה עד שהמפתח ייפתח.'), `<button class="btn small" data-histretry>${_t('נסה שוב')}</button><button class="btn small" data-histnewkey>${_t('צור מפתח חדש')}</button>`);
  if (hs.state === 'conflict') return row(_t('ההיסטוריה בתיקייה הזו הוצפנה במחשב אחר, ו-PrintLog לא כותב אליה כאן כדי לא לדרוס אותה.'), `<button class="btn small" data-histfresh>${_t('התחל כאן היסטוריה חדשה')}</button>`);
  if (hs.state === 'stuck') return row(_t('ההיסטוריה השמורה לא נפתחת ולא הועברה הצידה, ולכן PrintLog לא כותב אליה. העבר את printer-sync.json מהתיקייה ‎.shelf‎ למקום אחר והפעל מחדש.'), '');
  if (hs.restorable && hs.restorable.length) return hs.restorable.map((r) => row(_t`נמצאה היסטוריה ישנה שהועברה הצידה (${r.name}, ${r.prints} הדפסות), ואפשר לפתוח אותה במחשב הזה.`, `<button class="btn small" data-histrestore="${esc(r.name)}">${_t('שחזר אותה')}</button>`)).join('');
  return '';
};
const HIST_ROWS = (st, hs) => (native && native.history ? `<div class="section-title">${_t('היסטוריית ההדפסות')}</div>${HIST_STATUS(hs)}
    <div class="field" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 8px"><label style="margin:0">${_t('לשמור הדפסות מ-')}</label><select class="inp" id="ohistkeep" style="width:auto">${[[3, _t('3 החודשים האחרונים')], [6, _t('6 החודשים האחרונים')], [12, _t('השנה האחרונה')], [0, _t('כל הזמן')]].map(([k, l]) => `<option value="${k}" ${(+st.options.historyMonths || 0) === k ? 'selected' : ''}>${l}</option>`).join('')}</select><button class="btn small" data-histexport>${I.download}${_t('ייצא היסטוריה')}</button></div>
    <div class="hint">${_t('ההיסטוריה נשמרת מוצפנת במחשב הזה. „ייצא היסטוריה” שומר עותק לא מוצפן (JSON ו-CSV) במקום שתבחר, לגיבוי או למעבר למחשב אחר. הדפסות ישנות יוצאות רק מההיסטוריה: המודלים והטיימלפסים נשארים.')}</div>` : '');
async function nativeSettings() {
  let st = await native.sync.getState();
  let gd = await native.gdrive.status().catch(() => null);
  let mcp = native.mcp ? await native.mcp.get().catch(() => null) : null;
  let histSt = native.history && native.history.status ? await native.history.status().catch(() => null) : null;
  let login = { step: 'form', msg: '' };
  let printers = (st.printers || []).map((p) => ({ ...p }));
  const box = document.createElement('div');
  box.className = 'dialog';
  const hs = helperState();
  const d = S.sync;
  const h = (d && d.helper) || {};
  const draw = () => {
    const usesCloud = st.mode === 'cloud' || st.mode === 'both';
    const usesLan = st.mode === 'lan' || st.mode === 'both';
    box.innerHTML = _t`<div class="box wide settings">
    <div class="dhead"><h3 style="margin:0;flex:1">הגדרות וחיבור למדפסת</h3><button class="btn icon-btn ghost" data-close>${I.close}</button></div>
    ${d && st.mode !== 'off' ? _t`<div class="pstatus"><div class="prow"><span class="pdot ${hs.kind === 'ok' ? 'run' : hs.kind === 'login' ? 'bad' : 'off'}"></span><b>${hs.kind === 'ok' ? _t('הסנכרון פועל') : hs.kind === 'login' ? _t('צריך להתחבר מחדש לחשבון Bambu') : _t('הסנכרון לא פעיל')}</b><span style="margin-inline-start:auto;color:var(--ink3);font-size:12px">${h.lastSync ? _t('היסטוריה סונכרנה ') + fmtAgo(h.lastSync) : ''}</span></div>
      <dl class="kv"><dt>הדפסות שנקלטו</dt><dd>${(d.prints || []).length}${(S.unmatched || []).length ? _t` · <a href="#" data-goinbox>${S.unmatched.length} לא משויכות</a>` : ''}</dd>
      ${Object.values(d.printers || {}).map((p) => `<dt>${esc(p.name || _t('מדפסת'))}</dt><dd>${PSTATE[p.state] || p.state || '–'}${p.state === 'running' && p.progress != null ? ` ${p.progress}%` : ''}${p.job ? ` · ${esc(p.job)}` : ''} <span style="color:var(--ink3)">(${p.conn === 'lan' ? _t('רשת ביתית') : p.conn === 'cloud' ? _t('ענן') : esc(p.conn || '')})</span></dd>`).join('')}</dl>
      ${h.lastError ? `<div class="notice" style="margin-top:10px">${esc(h.lastError)}</div>` : ''}</div>` : ''}

    <div class="section-title">איך להתחבר למדפסת</div>
    <div class="seg modes">${[['cloud', _t('ענן Bambu')], ['lan', _t('רשת ביתית')], ['both', _t('שניהם')], ['off', _t('כבוי')]].map(([k, l]) => `<button data-mode="${k}" class="${st.mode === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="hint">${{ cloud: _t('מייבא את כל היסטוריית ההדפסות מחשבון Bambu, ומתעדכן בזמן אמת דרך הענן. מומלץ.'), lan: _t('מתחבר ישירות למדפסת ברשת הביתית, בלי חשבון. רושם הדפסות כל עוד האפליקציה פועלת.'), both: _t('היסטוריה מהענן, ובנוסף חיבור ישיר למדפסת ברשת הביתית.'), off: _t('בלי חיבור. אפשר לרשום הדפסות ידנית.') }[st.mode]}</div>

    ${usesCloud ? _t`<div class="section-title">חשבון Bambu</div>
      ${st.cloud && st.cloud.loggedIn ? _t`<div class="acct"><span>${st.cloud.demo ? _t('מצב הדגמה (נתונים לדוגמה)') : _t`מחובר בתור <b class="ltr">${esc(st.cloud.email)}</b>`}</span><button class="btn small" data-syncnow>${I.refresh}סנכרן עכשיו</button><button class="btn small ghost danger" data-logout>התנתק</button></div>`
      : login.step === 'form' ? _t`<div class="form-grid">
          <div class="full"><label>מייל (או טלפון)</label><input class="inp ltr" id="lemail" value="${esc((st.cloud && st.cloud.email) || '')}" autocomplete="username"></div>
          <div class="full"><label>סיסמה (לא נשמרת)</label><input class="inp ltr" id="lpass" type="password" autocomplete="current-password"></div>
          <div><label>אזור</label><select class="inp" id="lregion"><option value="global">בינלאומי (bambulab.com)</option><option value="china" ${(st.cloud && st.cloud.region) === 'china' ? 'selected' : ''}>סין (bambulab.cn)</option></select></div>
          <div style="align-self:end"><button class="btn primary" data-login>התחבר</button></div>
          <div class="full hint" style="margin-top:2px">נרשמת ל-Bambu עם Google, Apple או Facebook ואין לך סיסמה? מלא רק מייל ו<button class="btn small" data-logincode>שלח לי קוד למייל</button></div></div>`
      : _t`<div class="form-grid"><div class="full"><label>${login.step === 'code' ? _t('קוד שנשלח למייל') : _t('קוד מאפליקציית האימות')}</label><input class="inp ltr" id="lcode" inputmode="numeric" autocomplete="one-time-code"></div>
          <div><button class="btn primary" data-verify>אמת</button> <button class="btn ghost" data-back>חזרה</button></div></div>`}
      ${login.msg ? `<div class="notice" style="margin-top:8px">${esc(login.msg)}</div>` : ''}` : ''}

    ${st.mode !== 'off' ? _t`<div class="section-title">מדפסות</div>
      ${printers.length ? printers.map((p, i) => _t`<div class="printer-row">
        <div class="pr-head">${I.printer}<b>${esc(p.name || p.serial)}</b><span class="mono" style="color:var(--ink3)">${esc(p.model || '')} · ${esc(p.serial)}</span>${native.sync.printer && S.sync && (S.sync.printers || {})[p.serial] ? _t`<button class="btn small" data-openps="${esc(p.serial)}" style="margin-inline-start:auto">מסך המדפסת</button>` : ''}<button class="btn small ghost danger" data-rmp="${i}" style="${native.sync.printer && S.sync && (S.sync.printers || {})[p.serial] ? '' : 'margin-inline-start:auto'}">הסר</button></div>
        ${usesLan ? `<div class="form-grid"><div><label>IP</label><input class="inp ltr" data-pf="ip" data-i="${i}" value="${esc(p.ip || '')}" placeholder="192.168.1.50"></div><div><label>Access Code</label><input class="inp ltr" data-pf="access_code" data-i="${i}" value="${esc(p.access_code || '')}"></div></div>` : ''}
      </div>`).join('') : `<div class="hint">${usesCloud ? _t('אחרי ההתחברות המדפסות מהחשבון יופיעו כאן.') : _t('עוד אין מדפסות.')}</div>`}
      ${usesLan ? _t`<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn small" data-discover>${I.search}חפש מדפסות ברשת</button><button class="btn small ghost" data-addp>${I.plus}הוסף ידנית</button></div>
        <div class="hint">את ה-IP וה-Access Code מוצאים במסך המדפסת: הגדרות ← רשת (WLAN / LAN).</div>` : ''}` : ''}

    <div class="section-title">כללי</div>
    ${LANG_ROW()}
    ${START_ROW(st.options.startView || 'last') + THEME_ROW() + MW_ROW(st.options.mwProfile)}
    <label class="chk"><input type="checkbox" id="oautoupd" ${st.options.autoUpdate !== false ? 'checked' : ''}> ${_t('לעדכן אוטומטית כשיש גרסה חדשה (בפתיחת האפליקציה)')}</label>
    <label class="chk"><input type="checkbox" id="onotify" ${st.options.notify ? 'checked' : ''}> התראה כשהדפסה מסתיימת או נכשלת</label>
    <div class="alert-opts">
      <label class="chk"><input type="checkbox" id="oapause" ${st.options.alertPause !== false ? 'checked' : ''}> התראה כשהדפסה נעצרת או יש תקלה (עם קוד התקלה)</label>
      <label class="chk"><input type="checkbox" id="oafirst" ${st.options.alertFirstLayer !== false ? 'checked' : ''}> התראה כשהשכבה הראשונה מסתיימת</label>
      <label class="chk"><input type="checkbox" id="oaten" ${st.options.alertTenMin !== false ? 'checked' : ''}> התראה 10 דקות לפני סוף ההדפסה</label>
      <label class="chk"><input type="checkbox" id="oaams" ${st.options.alertAms !== false ? 'checked' : ''}> התראה כשפילמנט ב-AMS עומד להיגמר או כשהלחות גבוהה</label>
    </div>
    ${!S.internalLib ? _t`<label class="chk"><input type="checkbox" id="oautomatch" ${st.options.autoMatch !== false ? 'checked' : ''}> לחפש בתיקייה קובץ שמתאים לכל הדפסה (לפי השם), ולהציג אותו במקום להוריד מ-Bambu</label>` : ''}
    ${usesLan ? _t`<label class="chk"><input type="checkbox" id="otimelapse" ${st.options.timelapse !== false ? 'checked' : ''}> לייבא טיימלפס מהמדפסת לכל הדפסה (רק כשהמדפסת זמינה ברשת הביתית)</label>
    <label class="chk" style="margin-inline-start:22px"><input type="checkbox" id="otldelete" ${st.options.timelapseDelete ? 'checked' : ''}> אחרי הייבוא, למחוק את הטיימלפס מהמדפסת כדי לפנות מקום</label>` : ''}
    ${usesCloud ? _t`<label class="chk"><input type="checkbox" id="oautomodels" ${st.options.autoModels !== false ? 'checked' : ''}><span><span data-amtext>להוריד ברקע מ-Bambu את המודלים של ההדפסות, לתצוגה בתלת-ממד</span> <span class="hint" data-msize style="display:inline;white-space:nowrap"></span></span></label>` : ''}
    <label class="chk"><input type="checkbox" id="ologin" ${st.options.openAtLogin ? 'checked' : ''}> הפעל עם המחשב (ברקע)</label>
    <label class="chk"><input type="checkbox" id="otray" ${st.options.closeToTray ? 'checked' : ''}> כשסוגרים את החלון, להמשיך לרוץ ברקע. בלי זה, ההיסטוריה נמשכת מ-Bambu בכל פתיחה ובלחיצה על „רענן”.</label>
    <div class="section-title">ארכיון ב-Google Drive</div>
    ${!gd || !gd.available ? _t`<div class="hint">בגרסה הזו לא מוגדר מפתח Google, ולכן הארכיון לא זמין.</div>`
      : gd.connected ? _t`<div class="acct"><span>מחובר בתור <b class="ltr">${esc(gd.email || '')}</b> · הקבצים נשמרים בתיקייה <b>PrintLog Archive</b></span><button class="btn small" data-gdnow>☁ העלה עכשיו (${toArchive().length})</button><button class="btn small ghost danger" data-gdout>התנתק</button></div>`
      : _t`<div class="acct"><span>לא מחובר</span><button class="btn small primary" data-gdin>התחבר ל-Google Drive</button></div>`}
    <div class="hint">קבצים שהצליחו אפשר להעלות ל-Drive ולמחוק מהמחשב (בטאב „הדפסות שהצליחו”, או מתוך קובץ). הם ממשיכים להופיע עם ☁ ונפתחים כרגיל. בחלון של Google חשוב לסמן את התיבה של Google Drive. PrintLog רואה ב-Drive רק את הקבצים שהוא עצמו העלה, ולא נוגע בהגדרות של Google Drive במחשב.</div>
    ${st.archiveDir ? _t`<div class="acct" style="margin-top:6px"><span>תיקיית ארכיון מקומית: <b class="ltr mono">${esc(st.archiveDir)}</b></span><button class="btn small ghost" data-cleararchive>הסר</button></div>` : ''}
    <div class="acct" style="margin-top:10px">${st.libraryInternal ? _t`<span>תצוגת ענן בלבד, בלי תיקייה משלך</span><button class="btn small" data-changelib>בחר תיקיית מודלים</button>` : _t`<span>תיקיית המודלים: <b class="ltr mono">${esc(st.library || '')}</b></span><button class="btn small" data-changelib>החלף תיקייה</button>`}</div>
    ${HIST_ROWS(st, histSt)}
    <div class="actions" style="margin-top:16px"><button class="btn primary" data-save>שמור</button><button class="btn" data-close>סגור</button><span style="margin-inline-start:auto;color:var(--ink3);font-size:12px;align-self:center">גרסה ${esc(st.version || '')}</span>${S.updateAvail ? _t`<button class="btn small upd-btn" data-doupd>עדכן לגרסה ${esc(S.updateAvail.latest)}</button>` : _t`<button class="btn small ghost" data-checkupd>בדוק עדכונים</button>`}</div>
    ${native.wipe ? _t`<div class="hint" style="margin-top:14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">רוצה להסיר את PrintLog לגמרי? <button class="btn small ghost danger" data-wipe>מחק את כל הנתונים של PrintLog</button></div>` : ''}
  </div>`;
    // added after the big template so its text (and its English entry) stays as it is
    const acts = $('.settings > .actions', box);
    if (acts && mcp) acts.insertAdjacentHTML('beforebegin', MCP_SECTION(mcp));
    trimForPhone(box);
    const lc = $('[data-logincode]', box);
    if (native.sync.loginWeb && lc) lc.parentElement.insertAdjacentHTML('afterend', `<div class="full">${`<button class="btn small" data-loginweb>${I.globe}<span>${_t('כניסה דרך האתר של Bambu')} <bdi>(Google, Apple, Facebook)</bdi></span></button>`}</div>`);
    if (native.sync.modelsSize) native.sync.modelsSize().then((b) => { const e = $('[data-msize]', box); if (e && b) e.textContent = _t`(${fmtBytes(b)} שמורים)`; }).catch(() => {});
  };
  const collect = () => {
    for (const inp of $$('[data-pf]', box)) printers[+inp.dataset.i][inp.dataset.pf] = inp.value.trim();
  };
  const save = async (quiet) => {
    collect();
    st = await native.sync.setConfig({ mode: st.mode, printers, options: { notify: $('#onotify', box).checked, alertPause: $('#oapause', box).checked, alertFirstLayer: $('#oafirst', box).checked, alertTenMin: $('#oaten', box).checked, alertAms: $('#oaams', box).checked, openAtLogin: $('#ologin', box).checked, closeToTray: $('#otray', box).checked, ...($('#oautomodels', box) ? { autoModels: $('#oautomodels', box).checked } : {}), ...($('#oautomatch', box) ? { autoMatch: $('#oautomatch', box).checked } : {}), ...($('#otimelapse', box) ? { timelapse: $('#otimelapse', box).checked, timelapseDelete: $('#otldelete', box).checked } : {}), startView: $('#ostart', box).value, autoUpdate: $('#oautoupd', box).checked } });
    S.autoUpdate = $('#oautoupd', box).checked;
    if ($('#oautomodels', box)) { S.autoModels = $('#oautomodels', box).checked; schedulePrefetch(); }
    if ($('#oautomatch', box) && S.autoMatch !== $('#oautomatch', box).checked) { S.autoMatch = $('#oautomatch', box).checked; syncPrints(true); }
    printers = (st.printers || []).map((p) => ({ ...p }));
    // a new language: reload so every screen is drawn in it
    const lang = $('#olang', box) && $('#olang', box).value;
    if (lang && lang !== getLang()) { await native.sync.setConfig({ options: { lang } }); location.reload(); return; }
    if (!quiet) toast(_t('ההגדרות נשמרו'));
  };
  box.addEventListener('change', async (e) => {
    if (e.target.id !== 'omcp') return;
    try {
      mcp = { ...mcp, ...(await native.mcp.set(e.target.checked)) };
      toast(mcp.enabled ? _t('החיבור ל-Claude פעיל') : _t('החיבור ל-Claude כבוי'));
    } catch (err) { toast(_t('השמירה נכשלה: ') + (err && err.message), true); }
    const sec = $('.mcp-sec', box); // redraw only this part: other unsaved changes in the dialog stay
    if (sec) sec.outerHTML = MCP_SECTION(mcp);
  });
  box.addEventListener('change', async (e) => {
    if (e.target.id === 'ohistkeep') {
      const sel = e.target, months = +sel.value, cur = +st.options.historyMonths || 0;
      // a shorter period removes prints: say how many and ask first
      if (months && (!cur || months < cur)) {
        const pv = await native.history.retentionPreview(months).catch(() => null);
        if (pv && pv.remove > 0) {
          const r = await dialog(_t('לקצר את תקופת ההיסטוריה?'), pv.remove === 1 ? _t('הדפסה ישנה אחת תימחק מההיסטוריה.') + ' ' + _t('המודלים, הקבצים והטיימלפסים לא יימחקו. אי אפשר לבטל את זה, אז כדאי לייצא קודם את ההיסטוריה.') : _t`${pv.remove} הדפסות ישנות יימחקו מההיסטוריה.` + ' ' + _t('המודלים, הקבצים והטיימלפסים לא יימחקו. אי אפשר לבטל את זה, אז כדאי לייצא קודם את ההיסטוריה.'), [{ label: _t('מחק אותן'), value: 'yes', primary: true }, { label: _t('ביטול'), value: false }]);
          if (r !== 'yes') { sel.value = String(cur); return; }
        }
      }
      const res = await native.history.setRetention(months).catch(() => null);
      if (!res || !res.ok) { sel.value = String(cur); toast(_t('השמירה נכשלה'), true); return; }
      st.options = { ...st.options, historyMonths: months };
      toast(res.removed ? _t`${res.removed} הדפסות ישנות הוסרו מההיסטוריה` : _t('ההגדרות נשמרו'));
      if (res.removed) syncPrints(true);
      return;
    }
    if (e.target.id !== 'omwprof') return;
    const v = e.target.value.trim();
    try { await native.sync.setConfig({ options: { mwProfile: v } }); } catch (err) { toast(_t('השמירה נכשלה: ') + (err && err.message), true); return; }
    st.options = { ...st.options, mwProfile: v };
    S.mwProfile = v;
    mwReset();
  });
  box.addEventListener('click', async (e) => {
    const t = e.target;
    if (t === box || t.closest('[data-close]')) { box.remove(); return; }
    const m = t.closest('[data-mode]');
    if (m) { collect(); st.mode = m.dataset.mode; draw(); return; }
    if (t.closest('[data-goinbox]')) { e.preventDefault(); box.remove(); rememberScreen(); S.view = 'inbox'; S.tag = null; S.folder = null; renderAll(); return; }
    const lw = t.closest('[data-loginweb]');
    if (lw) {
      collect();
      lw.disabled = true; lw.textContent = _t('מחכה לאתר של Bambu…');
      const r = await native.sync.loginWeb({ region: $('#lregion', box).value });
      const typed = { email: $('#lemail', box).value, region: $('#lregion', box).value };
      login = r.ok || r.cancelled ? { step: 'form', msg: '' } : { step: 'form', msg: r.error || _t('ההתחברות נכשלה') };
      if (r.ok) { await save(true); st = await native.sync.getState(); printers = st.printers.map((p) => ({ ...p })); toast(_t('מחובר ל-Bambu. מייבא את היסטוריית ההדפסות…')); mwReset(); }
      draw();
      // cancelled or failed: what was typed stays (draw() rebuilds the form from the saved settings)
      if (!r.ok && $('#lemail', box)) { $('#lemail', box).value = typed.email; $('#lregion', box).value = typed.region; }
      return;
    }
    if (t.closest('[data-login]') || t.closest('[data-logincode]')) {
      collect();
      const codeOnly = !!t.closest('[data-logincode]');
      const b = t.closest('[data-login],[data-logincode]'); b.disabled = true; b.textContent = codeOnly ? _t('שולח…') : _t('מתחבר…');
      const r = await native.sync.login({ email: $('#lemail', box).value.trim(), password: codeOnly ? '' : $('#lpass', box).value, region: $('#lregion', box).value, codeOnly });
      login = r.ok ? { step: 'form', msg: '' } : r.need ? { step: r.need, msg: r.need === 'code' ? _t('שלחנו קוד למייל שלך') : '' } : { step: 'form', msg: r.error || _t('ההתחברות נכשלה') };
      if (login.msg === _t('שלחנו קוד למייל שלך')) { toast(login.msg); login.msg = ''; }
      if (r.ok) { await save(true); st = await native.sync.getState(); printers = st.printers.map((p) => ({ ...p })); toast(_t('מחובר ל-Bambu. מייבא את היסטוריית ההדפסות…')); mwReset(); }
      draw();
      return;
    }
    if (t.closest('[data-verify]')) {
      const r = await native.sync.verify({ step: login.step, code: $('#lcode', box).value.trim() });
      if (r.ok) { login = { step: 'form', msg: '' }; await save(true); st = await native.sync.getState(); printers = st.printers.map((p) => ({ ...p })); toast(_t('מחובר ל-Bambu. מייבא את היסטוריית ההדפסות…')); mwReset(); }
      else login.msg = r.error || _t('הקוד לא התקבל');
      draw();
      return;
    }
    if (t.closest('[data-back]')) { login = { step: 'form', msg: '' }; draw(); return; }
    if (t.closest('[data-logout]')) { st = await native.sync.logout(); mwReset(); draw(); return; }
    if (t.closest('[data-syncnow]')) { native.sync.syncNow(); toast(_t('מסנכרן…')); return; }
    if (t.closest('[data-mcpcopy]')) { try { await native.mcp.copySetup(); toast(_t('ההגדרות הועתקו. הדבק אותן ב-claude_desktop_config.json')); } catch (err) { toast(_t('ההעתקה נכשלה: ') + (err && err.message), true); } return; }
    if (t.closest('[data-discover]')) {
      collect();
      const b = t.closest('[data-discover]'); b.disabled = true; b.textContent = _t('מחפש ברשת…');
      const found = await native.sync.discover();
      for (const f of found) {
        const ex = printers.find((p) => p.serial === f.serial);
        if (ex) ex.ip = f.ip; else printers.push({ serial: f.serial, name: f.name, model: f.model, ip: f.ip, access_code: '' });
      }
      toast(found.length ? _t`נמצאו ${found.length} מדפסות` : _t('לא נמצאה מדפסת ברשת. בדוק שהמחשב והמדפסת באותה רשת, או הכנס ידנית את ה-IP מהמסך של המדפסת (הגדרות → רשת).'), !found.length);
      draw();
      return;
    }
    if (t.closest('[data-addp]')) {
      collect();
      const serial = await askText(_t('הוספת מדפסת'), _t('מספר סידורי (במסך המדפסת: הגדרות ← Device)'));
      if (serial) printers.push({ serial: serial.trim(), name: serial.trim(), ip: '', access_code: '' });
      draw();
      return;
    }
    const ops = t.closest('[data-openps]');
    if (ops) { box.remove(); printerScreen(ops.dataset.openps); return; }
    const rm = t.closest('[data-rmp]');
    if (rm) { collect(); printers.splice(+rm.dataset.rmp, 1); draw(); return; }
    if (t.closest('[data-gdin]')) {
      const b = t.closest('[data-gdin]'); b.disabled = true; b.textContent = _t('ממתין לאישור בדפדפן…');
      const r = await native.gdrive.connect();
      if (r.ok) toast(_t('מחובר ל-Google Drive')); else toast(_t('ההתחברות ל-Google Drive נכשלה: ') + r.error, true);
      gd = S.gdrive = await native.gdrive.status();
      draw(); renderToolbar();
      return;
    }
    if (t.closest('[data-gdnow]')) {
      if (!toArchive().length) { toast(_t('אין קבצים להעלות: כל הקבצים של הדפסות שהצליחו כבר בארכיון')); return; }
      box.remove(); archiveModels(toArchive()); return;
    }
    if (t.closest('[data-gdout]')) { await native.gdrive.disconnect(); gd = S.gdrive = await native.gdrive.status(); draw(); renderToolbar(); return; }
    if (t.closest('[data-pickarchive]')) {
      const r = await native.archive.pick();
      if (r && r.error) toast(r.error, true);
      else if (r) { S.archiveDir = r.path; lib.archive = new NativeDirHandle('@archive', _t('ארכיון')); st = await native.sync.getState(); draw(); rescan(false); toast(_t('תיקיית הארכיון נשמרה')); }
      return;
    }
    if (t.closest('[data-cleararchive]')) { await native.archive.clear(); S.archiveDir = ''; lib.archive = null; st = await native.sync.getState(); draw(); rescan(false); return; }
    if (t.closest('[data-changelib]')) {
      const info = await native.pickFolder();
      if (info) location.reload();
      return;
    }
    if (t.closest('[data-histretry]')) {
      histSt = await native.history.retry().catch(() => histSt);
      toast(histSt && histSt.state === 'locked' ? _t('המפתח עדיין לא נפתח') : _t('ההיסטוריה נפתחה'), histSt && histSt.state === 'locked');
      draw(); syncPrints(true); return;
    }
    if (t.closest('[data-histnewkey]')) {
      const ok = await dialog(_t('ליצור מפתח הצפנה חדש?'), _t('המפתח הנוכחי יישמר בצד ולא יימחק. ההיסטוריה השמורה תועבר הצידה (לא תימחק) ותיבנה מחדש מהענן של Bambu. אם המפתח הישן ייפתח בעתיד, אפשר יהיה לשחזר אותה.'), [{ label: _t('צור מפתח חדש'), value: 'yes', primary: true }, { label: _t('ביטול'), value: false }]);
      if (ok !== 'yes') return;
      const r = await native.history.newKey().catch((err) => ({ ok: false, error: err && err.message }));
      if (!r || !r.ok) { toast(_t('השמירה נכשלה: ') + ((r && r.error) || ''), true); return; }
      histSt = r; draw(); syncPrints(true); return;
    }
    if (t.closest('[data-histfresh]')) {
      const ok = await dialog(_t('להתחיל כאן היסטוריה חדשה?'), _t('הקובץ הנוכחי יועבר הצידה (לא יימחק), וההיסטוריה תיבנה מחדש מהענן של Bambu. אם מחשב אחר משתמש באותה תיקייה, הוא לא יוכל לפתוח את ההיסטוריה החדשה: עדיף שלכל מחשב תהיה תיקיית מודלים משלו.'), [{ label: _t('התחל היסטוריה חדשה'), value: 'yes', primary: true }, { label: _t('ביטול'), value: false }]);
      if (ok !== 'yes') return;
      const r = await native.history.startFresh().catch(() => null);
      if (!r || !r.ok) { toast(_t('השמירה נכשלה'), true); return; }
      histSt = r; draw(); syncPrints(true); return;
    }
    const rb = t.closest('[data-histrestore]');
    if (rb) {
      const name = rb.dataset.histrestore;
      const ok = await dialog(_t('לשחזר את ההיסטוריה הישנה?'), _t('ההדפסות מהקובץ הישן יתווספו להיסטוריה הנוכחית. שום הדפסה לא נמחקת, והקובץ הישן נשאר בתיקייה ‎.shelf‎.'), [{ label: _t('שחזר'), value: 'yes', primary: true }, { label: _t('ביטול'), value: false }]);
      if (ok !== 'yes') return;
      const r = await native.history.restore(name).catch((err) => ({ ok: false, error: err && err.message }));
      if (!r || !r.ok) { toast(_t('השחזור נכשל: ') + ((r && r.error) || ''), true); return; }
      toast(_t`ההיסטוריה שוחזרה (${r.added} הדפסות נוספו)`);
      histSt = await native.history.status().catch(() => null);
      draw(); syncPrints(true); return;
    }
    if (t.closest('[data-histexport]')) {
      const r = await native.history.export().catch((err) => ({ ok: false, error: err && err.message }));
      if (r && r.ok) toast(_t`ההיסטוריה יוצאה (${r.count} הדפסות, JSON ו-CSV)`);
      else if (r) toast(_t('הייצוא נכשל: ') + (r.error || ''), true);
      return;
    }
    if (t.closest('[data-checkupd]')) { await checkUpdate(true); draw(); return; }
    if (t.closest('[data-doupd]')) { const u = S.updateAvail; box.remove(); if (u.canInstall) installUpdate(u); else native.openUrl(u.url); return; }
    if (t.closest('[data-wipe]')) {
      const own = !st.libraryInternal && st.library;
      let withLib = false;
      const onChg = (ev) => { if (ev.target && ev.target.id === 'wipelib') withLib = ev.target.checked; };
      document.addEventListener('change', onChg);
      const r = await dialog(_t('למחוק את כל הנתונים של PrintLog?'), _t`יימחקו: החיבור ל-Bambu ול-Google Drive, המדפסות, ההעדפות והמטמון${st.libraryInternal ? _t(', וגם ההערות, התגיות והמודלים שהורדו (במצב תצוגת ענן הם שמורים אצל האפליקציה)') : ''}. האפליקציה תיסגר, ואחר כך אפשר למחוק אותה.<br><br>${own ? _t`<label class="chk"><input type="checkbox" id="wipelib"> גם למחוק את נתוני PrintLog מתיקיית המודלים (<span class="mono">.shelf</span>: הערות, תגיות, יומן הדפסות ומודלים שהורדו). קבצי ה-STL / 3MF עצמם לא יימחקו.</label><br>` : ''}הקבצים בתיקיית המודלים וב-Google Drive לא נמחקים.`, [{ label: _t('מחק הכול'), value: 'yes', primary: true }, { label: _t('ביטול'), value: false }]);
      document.removeEventListener('change', onChg);
      if (r !== 'yes') return;
      await native.wipe({ withLibraryData: withLib });
      return;
    }
    if (t.closest('[data-save]')) { await save(); box.remove(); }
  });
  draw();
  document.body.appendChild(box);
}

/* ---------- unmatched prints ("inbox") ---------- */
function renderInbox() {
  const list = [...(S.unmatched || [])].sort((a, b) => (b.start || '').localeCompare(a.start || ''));
  const g = $('#grid');
  if (!list.length) { g.innerHTML = _t`<div class="empty" style="grid-column:1/-1"><b>הכל משויך</b>כל ההדפסות מהמדפסת נרשמו על מודלים.</div>`; return; }
  g.innerHTML = _t`<div class="inbox" style="grid-column:1/-1">
    <div class="inbox-head"><div class="hint" style="margin:0;flex:1">ההדפסות האלה הגיעו מהמדפסת, אבל לא מצאתי מודל עם שם מתאים. אחרי ששייכים הדפסה למודל, השם נשמר והדפסות עתידיות באותו שם ישויכו אוטומטית.</div><button class="btn small ghost" data-ignoreall>התעלם מכולן</button></div>
    ${list.map((e) => _t`<div class="irow">
      ${e.cover ? `<img class="icover" src="${esc(e.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'icover'}))">` : '<div class="icover"></div>'}
      <div class="ii"><div class="it">${brk(e.title || e.design || _t('ללא שם'))}</div>
        <div class="isub">${[e.design && e.design !== e.title ? esc(e.design) : '', esc(e.printer || ''), fmtDate(e.start), e.minutes ? fmtDur(e.minutes * 60) : '', e.grams ? e.grams + ' g' : '', e.source === 'cloud' ? _t('מהענן') : _t('מהמדפסת')].filter(Boolean).map((x) => `<bdi>${x}</bdi>`).join(' · ')}</div></div>
      <span class="pill ${e.result === 'ok' ? 'ok' : e.result === 'unknown' ? 'partial' : 'fail'}">${e.result === 'cancel' ? _t('בוטלה') : e.result === 'ok' ? _t('הצליחה') : e.result === 'unknown' ? _t('לא ידוע') : _t('נכשלה')}</span>
      <button class="btn small" data-assign="${esc(e.key)}">שייך למודל…</button>
      <button class="btn small ghost" data-ignore="${esc(e.key)}">התעלם</button>
    </div>`).join('')}</div>`;
}
async function onInboxClick(e) {
  const t = e.target;
  const D = lib.data;
  D.imported = D.imported || {};
  if (t.closest('[data-ignoreall]')) {
    const ok = await dialog(_t('להתעלם מכל ההדפסות הלא משויכות?'), _t('הן לא יופיעו כאן שוב. אפשר עדיין לרשום הדפסות ידנית.'), [{ label: _t('התעלם מכולן'), value: true, danger: true }, { label: _t('ביטול'), value: false }]);
    if (!ok) return;
    for (const x of S.unmatched) D.imported[x.key] = 'ignored';
    S.unmatched = [];
  }
  const ig = t.closest('[data-ignore]');
  if (ig) { D.imported[ig.dataset.ignore] = 'ignored'; S.unmatched = S.unmatched.filter((x) => x.key !== ig.dataset.ignore); }
  const as = t.closest('[data-assign]');
  if (as) {
    const entry = S.unmatched.find((x) => x.key === as.dataset.assign);
    const m = await pickModel(entry);
    if (!m) return;
    attach(lib, m, entry);
    const alias = entry.title || entry.design;
    if (alias) { m.aliases = m.aliases || []; if (!m.aliases.some((a) => norm(a) === norm(alias))) m.aliases.push(alias); }
    const r = importPrints(lib, S.sync);
    S.unmatched = r.unmatched;
    toast(_t`שויכה ל„${m.name}”${r.added ? _t` · ועוד ${r.added} הדפסות באותו שם` : ''}`);
  }
  if (t.closest('[data-ignoreall]') || ig || as) { lib.save(); renderAll(); }
}
function pickModel(entry) {
  return new Promise((resolve) => {
    const d = document.createElement('div');
    d.className = 'dialog';
    d.innerHTML = _t`<div class="box wide"><h3>לאיזה מודל שייכת „${esc(entry.title || entry.design || '')}”?</h3>
      <input class="inp" id="pmq" placeholder="חיפוש מודל" value="${esc((entry.title || '').replace(/[_-]+/g, ' ').replace(/\s*plate\s*\d+$/i, '').trim())}">
      <div class="pmlist" id="pml"></div>
      <div class="actions" style="margin-top:12px"><button class="btn" data-no>ביטול</button></div></div>`;
    const done = (v) => { d.remove(); resolve(v); };
    const draw = () => {
      const q = $('#pmq', d).value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const list = M.list().filter((m) => { const h = (m.name + ' ' + m.versions.map((v) => v.path).join(' ') + ' ' + (m.aliases || []).join(' ')).toLowerCase(); return q.every((w) => h.includes(w)); }).slice(0, 60);
      $('#pml', d).innerHTML = list.length ? list.map((m) => { const p = M.cur(m).path; const u = lib.thumbURLs.get(p); return `<button class="pmi" data-pick="${m.id}">${u ? `<img src="${u}" alt="">` : '<span class="pmt"></span>'}<span class="pmn">${esc(m.name)}</span><span class="pmp mono">${esc(p)}</span></button>`; }).join('') : _t('<div class="hint">לא נמצאו מודלים. נסה מילה אחרת.</div>');
    };
    d.addEventListener('click', (e) => {
      const p = e.target.closest('[data-pick]');
      if (p) done(lib.data.models[p.dataset.pick]);
      else if (e.target.closest('[data-no]') || e.target === d) done(null);
    });
    document.body.appendChild(d);
    $('#pmq', d).addEventListener('input', draw);
    $('#pmq', d).addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); });
    draw();
    if (!$('#pml .pmi', d)) { $('#pmq', d).value = ''; draw(); }
    $('#pmq', d).focus();
  });
}

function autoNames() {
  // names come from the file name (MakerWorld design titles are shared by many files)
  if ((lib.data.namesVer || 1) >= 2) return;
  for (const m of M.list()) if (m.nameAuto) m.name = prettyName(baseName(m.versions[0].path));
  lib.data.namesVer = 2;
  lib.save();
}

/* ================= thumbnails ================= */
const Q = { list: [], running: false, done: 0, total: 0 };
function queueThumbs() {
  const cur = [], rest = [];
  for (const m of M.list()) for (const v of m.versions) {
    if (!lib.needsThumb(v.path)) continue;
    (v.path === M.cur(m).path ? cur : rest).push(v.path);
  }
  const all = [...cur, ...rest].filter((p) => !Q.list.includes(p));
  if (!all.length) return;
  Q.list.push(...all);
  Q.total = Q.done + Q.list.length;
  runQueue();
}
async function runQueue() {
  if (Q.running) return;
  Q.running = true;
  while (Q.list.length) {
    const path = Q.list.shift();
    setProgress(_t('מכין תמונות'), Q.done / Q.total);
    await makeThumb(path);
    Q.done++;
    refreshThumb(path);
    await sleep(0);
  }
  Q.running = false;
  Q.done = Q.total = 0;
  setProgress(null);
  autoNames();
  renderSidebar();
  renderGrid();
}
async function makeThumb(path) {
  const rec = lib.data.files[path];
  if (!rec) return;
  const key = lib.thumbKey(path);
  try {
    const file = await lib.getFile(path);
    const buf = await file.arrayBuffer();
    const kind = fileKind(path);
    let wrote = false;
    if (kind !== 'stl') {
      const meta = read3MFMeta(buf);
      if (meta && !meta.error) {
        rec.meta = { title: meta.title || '', designer: meta.designer || '', description: meta.description || '', license: meta.license || '', print: meta.print || null, plates: meta.plates || [], slice: meta.slice || null };
        if (meta.thumbPng && meta.thumbPng.length > 200) {
          await lib.writeThumb(path, new Blob([meta.thumbPng], { type: 'image/png' }));
          wrote = true;
        }
        if ((meta.plates || []).length > 1) for (const [id, png] of Object.entries(meta.plateThumbs || {})) await lib.writePlateThumb(path, +id, new Blob([png], { type: 'image/png' }));
      }
    }
    if (!wrote) {
      if (file.size > 400e6) throw new Error(_t('קובץ גדול מדי לתמונה ממוזערת'));
      const parsed = await parseAsync(path, buf.slice(0), { budget: 6e5 }, 'thumb');
      const pl = parsed.meta.plates && parsed.meta.plates[0];
      const { blob, dims } = await renderThumbnail(pl ? parsed.parts.filter((p) => p.plate === pl.id) : parsed.parts);
      rec.dims = dims;
      rec.triangles = parsed.meta.triangles || parsed.parts.reduce((a, p) => a + p.positions.length / 9, 0);
      await lib.writeThumb(path, blob);
    }
    rec.metaKey = key;
    rec.tv = 3;
    rec.failed = null;
    rec.error = null;
    rec.stale = false;
  } catch (e) {
    console.warn('thumb failed', path, e);
    rec.failed = key;
    rec.error = String(e.message || e);
  }
  lib.save();
}
async function refreshThumb(path) {
  const url = await lib.thumbURL(path);
  for (const el of $$(`[data-thumb="${CSS.escape(path)}"]`)) {
    if (url) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
    else el.innerHTML = placeholder(path);
  }
  for (const el of $$(`[data-pthumb^="${CSS.escape(path)}#"]`)) {
    if (el.dataset.pthumb.slice(0, el.dataset.pthumb.lastIndexOf('#')) !== path) continue;
    const u = await lib.plateThumbURL(path, +el.dataset.pthumb.split('#').pop());
    el.innerHTML = u ? `<img src="${u}" alt="" loading="lazy">` : placeholder(path);
  }
}
function placeholder(path) {
  const rec = M.rec(path);
  if (rec.missing) return _t`<div class="ph">${I.cube}<span>הקובץ חסר</span></div>`;
  if (rec.failed) return _t`<div class="ph" title="${esc(rec.error || '')}">${I.cube}<span>אין תצוגה</span></div>`;
  return `<div class="ph"><div class="spin"></div></div>`;
}

/* ================= pull down to refresh (the phone) ================= */
// at the top of the list, pulling down past a threshold does what the desktop's "Refresh" button does
function pullToRefresh() {
  if (document.__ptr) return;
  document.__ptr = 1;
  const ind = document.createElement('div');
  ind.className = 'ptr';
  ind.innerHTML = `<span class="ptr-spin">${I.refresh}</span>`;
  document.body.appendChild(ind);
  const scroller = () => { const m = $('#main'); return m && m.scrollHeight > m.clientHeight ? m : document.scrollingElement; };
  let y0 = null, dy = 0;
  const reset = () => { y0 = null; dy = 0; ind.style.transform = ''; ind.classList.remove('on', 'ready'); };
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || $('.dialog') || $('.modal-wrap') || $('#app.side-open') || !e.target.closest('#main')) return;
    if (scroller().scrollTop > 0) return;
    y0 = e.touches[0].clientY; dy = 0;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    dy = e.touches[0].clientY - y0;
    if (dy <= 0 || scroller().scrollTop > 0) { ind.style.transform = ''; ind.classList.remove('on', 'ready'); return; }
    const d = Math.min(dy * 0.5, 90);
    ind.classList.add('on');
    ind.classList.toggle('ready', d >= 60);
    ind.style.transform = `translate(-50%, ${d}px) rotate(${d * 4}deg)`;
  }, { passive: true });
  document.addEventListener('touchend', () => {
    if (y0 == null) return;
    const go = Math.min(dy * 0.5, 90) >= 60;
    reset();
    if (go && !S.scanning && !S.refreshing) { const b = $('#rescan'); if (b) b.click(); }
  });
  document.addEventListener('touchcancel', reset);
}

/* ================= shell ================= */
function renderShell() {
  $('#root').innerHTML = _t`
  <div id="app">
    <header class="top">
      <div class="logo"><span class="logo-mark">${I.mark}</span>PrintLog</div>
      <div class="search">${I.search}<input id="q" placeholder="חיפוש לפי שם, תגית, הערה, מעצב…" autocomplete="off"><kbd>/</kbd></div>
      <div class="spacer"></div>
      <button class="btn ghost ppill" id="ppill" title="חיבור למדפסת"></button>
      <span class="folder-chip" title="${S.internalLib ? _t('תצוגת ענן, בלי תיקייה') : esc(lib.root.name)}">${S.internalLib ? I.cloud + _t('ענן') : I.folder + esc(lib.root.name)}</span>
      <button class="btn icon-btn ghost" id="theme" title="מצב תצוגה">${I.theme}</button>
      <button class="btn" id="settings" title="הגדרות">${I.gear}<span>הגדרות</span></button>
      <button class="btn" id="rescan" title="סרוק מחדש">${I.refresh}<span>רענן</span></button>
      <label class="btn primary" title="הוסף קבצים לתיקייה">${I.plus}<span>הוסף קבצים</span><input type="file" id="addfiles" accept=".stl,.3mf" multiple hidden></label>
    </header>
    <aside class="side" id="side"></aside>
    <main id="main">
      <div class="toolbar" id="toolbar"></div>
      <div class="grid" id="grid"></div>
    </main>
  </div>
  <div id="bulk"></div>
  <div id="modal"></div>`;

  $('#q').addEventListener('input', (e) => { S.q = e.target.value; renderGrid(); renderToolbar(); });
  $('#rescan').onclick = async () => {
    if (S.refreshing) return; // a second pull while one runs
    S.refreshing = true;
    try { await refreshNow(); } finally { S.refreshing = false; }
  };
  const refreshNow = async () => {
    await rescan(false);
    if (native) {
      const st = await native.sync.getState();
      if (st.cloud?.loggedIn && (st.mode === 'cloud' || st.mode === 'both')) {
        setProgress(_t('מושך היסטוריית הדפסות מ-Bambu…'), null);
        const r = await native.sync.syncNow();
        setProgress(null);
        await syncPrints(true);
        if (r && r.ok === false && !r.skipped) toast(_t('המשיכה מ-Bambu נכשלה: ') + (r.error || ''), true);
        else if (r && r.ok && !r.added && !MOBILE) toast(_t('אין הדפסות חדשות ב-Bambu')); // the phone: the pull itself was the answer, no notification
      }
    }
  };
  $('#theme').onclick = () => {
    const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('shelf-theme', next); } catch { }
  };
  if (MOBILE) hideEl($('#addfiles').closest('label')); // no local library on the phone yet
  if (MOBILE) { hideEl($('#theme')); hideEl($('#rescan')); pullToRefresh(); } // theme is in the settings, refresh is a pull-down
  $('#addfiles').onchange = (e) => { importFiles([...e.target.files]); e.target.value = ''; };

  if (MOBILE) { // the printer screens are in the menu; the header has the notifications bell instead
    hideEl($('#ppill'));
    $('#ppill').insertAdjacentHTML('afterend', `<button class="btn icon-btn ghost" id="notif">${I.bell}<span class="ndot"></span></button>`);
    $('#notif').onclick = notesDialog;
    renderBell();
  }
  $('#ppill').onclick = () => (native && native.sync.printer && S.sync && Object.keys(S.sync.printers || {}).length ? printerScreen() : printerDialog());
  $('#settings').onclick = () => printerDialog();
  // narrow screens (the phone, a small window): the sidebar is hidden; the logo opens it as a drawer
  const narrow = () => matchMedia('(max-width:760px)').matches;
  if (MOBILE) $('#app').classList.add('mobile');
  const logo = $('header.top .logo');
  logo.onclick = () => {
    if (!narrow()) return;
    // the phone: the drawer opens under the header, so the logo stays there to close it again
    if (MOBILE) $('#app').style.setProperty('--hdr', `${Math.round($('header.top').getBoundingClientRect().bottom)}px`);
    $('#app').classList.toggle('side-open');
  };
  if (MOBILE) { logo.setAttribute('role', 'button'); logo.setAttribute('aria-label', _t('תפריט')); }
  window.printlogBack = goBack; // the Android Back button asks this first (MainActivity)
  $('#side').addEventListener('click', (e) => { if (e.target.closest('button')) $('#app').classList.remove('side-open'); });
  // with the menu open, a tap beside it only closes the menu: it must not also open the model under the finger
  $('#main').addEventListener('click', (e) => {
    if (!$('#app').classList.contains('side-open')) return;
    $('#app').classList.remove('side-open');
    e.stopPropagation(); e.preventDefault();
  }, true);
  markSettingsUpdate();
  if (native && native.onOpenSettings) native.onOpenSettings(() => printerDialog());
  if (!document.__settingsKey) { document.__settingsKey = 1; document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === ',' && !(native && navigator.platform.startsWith('Mac'))) { e.preventDefault(); printerDialog(); } }); }
  $('#side').addEventListener('click', (e) => {
    if (e.target.closest('[data-printer]')) { printerDialog(); return; }
    if (e.target.closest('[data-devfiles]')) { pickDeviceFiles(); return; }
    const ps = e.target.closest('[data-pscreen]');
    if (ps) { printerScreen(ps.dataset.pscreen); return; }
    const b = e.target.closest('[data-nav]');
    if (!b) return;
    const [kind, val] = [b.dataset.nav, b.dataset.val];
    rememberScreen();
    if (kind === 'view') { S.view = val; S.tag = null; S.folder = null; if (val !== 'dups') { lib.data.prefs = { ...(lib.data.prefs || {}), view: val }; lib.save(); } }
    if (kind === 'tag') { S.tag = S.tag === val ? null : val; }
    if (kind === 'folder') { S.folder = S.folder === val ? null : val; }
    if (kind === 'src') { S.src = S.src === val ? null : val; if (S.src && ['ok', 'fail', 'history', 'inbox', 'mine', 'stats', 'dups'].includes(S.view)) S.view = 'all'; }
    renderAll();
  });
  $('#grid').addEventListener('click', onGridClick);
  $('#main').addEventListener('scroll', () => { if (SC.el) scrubPing(); toTop(); }, { passive: true });
  window.addEventListener('resize', () => { if (SC.el) { SC.dirty = true; scrubFrame(); } dpopClose(); toTop(); });
  $('#toolbar').addEventListener('change', (e) => {
    if (e.target.id === 'sort') { S.sort = e.target.value; renderGrid(); }
    if (e.target.id === 'splitp') { lib.data.prefs = { ...(lib.data.prefs || {}), splitPlates: e.target.checked }; lib.save(); renderGrid(); }
  });
  $('#toolbar').addEventListener('click', (e) => {
    if (e.target.closest('[data-clear]')) { if (S.tag || S.folder != null) S.view = 'all'; S.tag = null; S.folder = null; S.src = null; S.q = ''; S.dateF = null; $('#q').value = ''; renderAll(); }
    const df = e.target.closest('[data-datef]');
    if (df) datePicker(df);
    if (e.target.closest('[data-dateclr]')) setDateF(null);
    const gb = e.target.closest('[data-groupby]');
    if (gb) setTlPref('groupBy', gb.dataset.groupby);
    const hl = e.target.closest('[data-hlayout]');
    if (hl) setTlPref('histLayout', hl.dataset.hlayout);
    if (e.target.closest('[data-archiveall]')) archiveModels(toArchive());
    if (e.target.closest('[data-mwrefresh]')) loadMine(true);
    const mp = e.target.closest('[data-mwurl]');
    if (mp) native.openUrl(mp.dataset.mwurl);
  });

  // drag & drop import
  let dragDepth = 0;
  const dz = document.createElement('div');
  dz.className = 'dropzone hidden';
  dz.textContent = _t('שחרר כדי להוסיף לתיקייה');
  document.body.appendChild(dz);
  window.addEventListener('dragenter', (e) => { if (S.open || !hasFiles(e)) return; dragDepth++; dz.classList.remove('hidden'); });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; dz.classList.add('hidden'); } });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    dz.classList.add('hidden');
    if (S.open) return;
    importFiles([...e.dataTransfer.files]);
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input,textarea,select')) { if (e.key === 'Escape') e.target.blur(); return; }
    if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
    if (e.key === 'Escape') { if (S.open) closeModal(); else if (S.selected.size) { S.selected.clear(); renderGrid(); renderBulk(); } }
    if (S.open && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) stepModel(e.key === (getLang() === 'en' ? 'ArrowRight' : 'ArrowLeft') ? 1 : -1);
  });
}
const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');

async function importFiles(files) {
  files = files.filter((f) => fileKind(f.name));
  if (!files.length) { toast(_t('אפשר להוסיף רק קבצי STL או 3MF'), true); return; }
  const dir = S.folder || '';
  const paths = [];
  for (const f of files) {
    try { paths.push((await lib.importFile(f, dir)).path); } catch (e) { toast(_t`ההעתקה של ${f.name} נכשלה: ${e.message}`, true); }
  }
  toast((paths.length === 1 ? _t('קובץ אחד נוסף') : _t`${paths.length} קבצים נוספו`) + (dir ? _t(' לתיקייה ') + dir : ''));
  await rescan(false);
  return paths;
}

/* ---- files from the phone (MOBILE && native.deviceFiles): picked in the app, or opened / shared from another app */
let libReady;
const libReadyP = new Promise((r) => (libReady = r)); // resolved after the library's first scan
async function rescanWhenIdle() {
  while (S.scanning) await new Promise((r) => setTimeout(r, 150));
  await rescan(false, true);
}
async function pickDeviceFiles() {
  let r;
  setProgress(_t('מעתיק קבצים…'), null); // copying big files can take a while
  try { r = await native.deviceFiles.pick(); } catch (e) { setProgress(null); toast(_t('ההוספה נכשלה: ') + ((e && e.message) || e), true); return; }
  await addDeviceFiles(r, false);
}
async function addDeviceFiles(r, opened) {
  const files = (r && r.files) || [], skipped = (r && r.skipped) || [], failed = (r && r.failed) || [];
  if (!S.libOk) { setProgress(null); toast(_t('הקובץ יפתח אחרי שתסיים את ההגדרה'), true); return; } // the library could not be opened
  const name = (x) => (x && typeof x === 'object' ? x.name || x.path || '' : String(x || ''));
  if (failed.length) toast(failed.length === 1 ? _t`לא הצלחנו לקרוא את הקובץ ${name(failed[0])}` : _t`לא הצלחנו לקרוא ${failed.length} קבצים`, true);
  if (skipped.length && !files.length) { setProgress(null); toast(opened ? _t('אפשר לפתוח רק קבצי STL או 3MF') : _t('אפשר להוסיף רק קבצי STL או 3MF'), true); return; }
  if (skipped.length) toast(skipped.length === 1 ? _t('קובץ אחד דולג: אפשר להוסיף רק STL או 3MF') : _t`${skipped.length} קבצים דולגו: אפשר להוסיף רק STL או 3MF`, true);
  if (!files.length) { setProgress(null); return; } // the picker was cancelled (or every file failed)
  setProgress(_t('מעתיק קבצים…'), null);
  await rescanWhenIdle(); // clears the progress when the scan ends
  const fresh = files.filter((f) => !f.existed).length;
  if (fresh) toast(fresh === 1 ? _t('קובץ אחד נוסף') : _t`${fresh} קבצים נוספו`);
  else if (files.length > 1) toast(_t('הקבצים כבר נמצאים בספרייה'));
  if (opened || files.length === 1) { S.view = 'all'; S.tag = null; S.folder = null; S.src = null; }
  renderAll();
  if (!opened && files.length !== 1) return;
  const f = files[0];
  const base = (p) => String(p || '').split('/').pop();
  const ms = M.list();
  const m = ms.find((x) => x.versions.some((v) => v.path === f.path)) || ms.find((x) => x.versions.some((v) => base(v.path) === (f.name || base(f.path)) && !dirName(v.path)));
  if (!m) return;
  if (S.open) closeModal();
  S.openPlate = 0; S.tab = 'details';
  openModal(m.id);
}
/* no Bambu account and no printer: just open 3D files ("Open a 3D file" on the start screen, or Open with / Share before setup).
   The app's own library, sync off: nothing goes to Bambu until signing in (Settings) */
let filesOnlyP = null;
function startFilesOnly() {
  if (S.libOk) return libReadyP;
  if (!filesOnlyP) filesOnlyP = (async () => {
    const root = $('#root');
    root.onclick = root.onkeydown = root.ondragover = root.ondrop = null; // the start screen's handlers
    const info = await native.useCloud({ files: true });
    S.internalLib = true;
    await openLibrary(new NativeDirHandle('', info.name));
    // no prints without an account: the next start opens on the files, not on an empty "successful prints"
    if (lib && lib.data && !(lib.data.prefs && lib.data.prefs.view)) { lib.data.prefs = { ...(lib.data.prefs || {}), view: 'all' }; lib.save(); }
  })().catch((e) => { filesOnlyP = null; throw e; });
  return filesOnlyP;
}
// desktop: files chosen or dropped on the start screen (or later) -> into the library, the first one opens in 3D
async function openPickedFiles(files) {
  await startFilesOnly();
  await libReadyP;
  const paths = await importFiles(files);
  const p = paths && paths[0];
  const m = p && M.list().find((x) => x.versions.some((v) => v.path === p));
  if (!m) return;
  S.view = 'all'; S.tag = null; S.folder = null; S.src = null; renderAll();
  if (S.open) closeModal();
  S.openPlate = 0; S.tab = 'details';
  openModal(m.id);
}
// opened / shared before the app is set up (start screen): open it now, no account needed
let devWaiting = 0;
function devWelcomeNote() { if (devWaiting && S.welcome && !S.libOk) startFilesOnly().catch((e) => toast(_t('שגיאה בפתיחת הספרייה: ') + ((e && e.message) || e), true)); }
if (MOBILE && native.deviceFiles && native.deviceFiles.onOpen) {
  // may fire right away (the file that launched the app), before the library is open: queue until its first scan, one at a time
  let devQ = libReadyP;
  native.deviceFiles.onOpen((r) => {
    devWaiting++;
    devWelcomeNote();
    devQ = devQ.then(() => { devWaiting--; return addDeviceFiles(r, true); }).catch((e) => { setProgress(null); console.warn('deviceFiles.onOpen', e); });
  });
}

function renderAll() { renderSidebar(); renderToolbar(); renderGrid(); renderBulk(); }

function setProgress(label, frac) {
  S.progress = label ? { label, frac } : null;
  const el = $('#prog');
  if (!el) return;
  if (!label) { el.innerHTML = ''; return; }
  el.innerHTML = `<span>${esc(label)}</span>${frac != null ? `<span class="bar"><i style="width:${Math.round(frac * 100)}%"></i></span>` : '<span class="spin" style="width:12px;height:12px"></span>'}`;
}

/* ================= sidebar ================= */
function renderSidebar() {
  const models = M.list();
  const tags = new Map(), folders = new Map();
  for (const m of models) {
    for (const t of m.tags) tags.set(t, (tags.get(t) || 0) + 1);
    const d = dirName(M.cur(m).path) || '';
    folders.set(d, (folders.get(d) || 0) + 1);
  }
  const items = printItems();
  const runs = items.reduce((a, it) => a + it.runs.length, 0);
  const okRuns = items.reduce((a, it) => a + it.n.ok, 0);
  const cnt = (fn) => models.filter(fn).length;
  const pv = [
    ['ok', _t('הדפסות שהצליחו'), '<span class="dot sdot ok"></span>', items.filter((it) => it.n.ok).length],
    ['fail', _t('הדפסות שנכשלו'), '<span class="dot sdot fail"></span>', items.filter((it) => it.n.fail + it.n.cancel).length],
    ['history', _t('כל ההדפסות'), I.printer, runs],
    ['stats', _t('סטטיסטיקות ועלות'), I.chart, ''],
  ];
  const fv = [
    ['all', _t('כל הקבצים'), I.all, models.length],
    ['fav', _t('מועדפים'), I.starO, cnt((m) => m.favorite)],
    ['never', _t('עוד לא הודפסו'), '<span class="dot sdot never"></span>', cnt((m) => M.status(m) === 'never')],
    ['versions', _t('עם כמה גרסאות'), I.merge, cnt((m) => m.versions.length > 1)],
    ['dups', _t('כפילויות'), I.copy, dupCount()],
  ];
  const nav = ([k, l, ic, c]) => `<button class="nav-item ${S.view === k && !S.tag && S.folder == null ? 'active' : ''}" data-nav="view" data-val="${k}">${ic}<span class="lbl">${l}</span><span class="count">${c}</span></button>`;
  const folderList = [...folders.entries()].filter(([d]) => !d.startsWith("@gdrive")).sort((a, b) => a[0].localeCompare(b[0], loc()));
  const fname = (d) => (d === '@models' ? _t('הורדו מ-Bambu') : d === '@archive' ? _t('☁ ארכיון') : d.startsWith('@archive/') ? '☁ ' + d.slice(9) : d || _t('תיקייה ראשית'));
  // the phone has no models folder: the files section shows up only once a model was downloaded from Bambu
  // (with files from the device it is always there, with the button that adds them)
  const devFiles = MOBILE && !!native.deviceFiles;
  const showFiles = !MOBILE || devFiles || fv.some((v) => v[3] > 0);
  $('#side').innerHTML = _t`
    <div class="stats">
      <div class="stat"><b>${runs}</b><span>הדפסות</span></div>
      <div class="stat"><b>${runs ? Math.round((okRuns / runs) * 100) + '%' : '–'}</b><span>הצליחו</span></div>
    </div>
    <h4>הדפסות</h4>
    ${pv.map(nav).join('')}
    ${native && native.sync.printer ? Object.entries((S.sync && S.sync.printers) || {}).map(([sn, p]) => _t`<button class="nav-item" data-pscreen="${esc(sn)}" title="מסך המדפסת: טמפרטורות, AMS, תקלות וסטטיסטיקה">${I.printer}<span class="lbl">${esc(p.name || sn)}</span><span class="count"><span class="pdot ${['running', 'prepare'].includes(p.state) ? 'run' : p.conn === 'offline' || p.conn === 'error' ? 'off' : 'idle'}"></span></span></button>`).join('') : ''}
    <button class="nav-item" data-printer style="margin-top:2px">${I.gear}<span class="lbl">הגדרות וחיבור למדפסת</span><span class="count">${S.sync ? '<span class="pdot ' + (helperState().kind === 'ok' ? 'run' : 'off') + '"></span>' : ''}</span></button>
    <h4>${!showFiles ? '' : S.internalLib ? _t('קבצים') : _t('תיקייה')}</h4>
    ${showFiles ? fv.map(nav).join('') : ''}
    ${(showFiles ? srcNav(models) : '') + (devFiles ? _t`<button class="nav-item" data-devfiles>${I.plus}<span class="lbl">הוסף קבצים מהמכשיר</span><span class="count"></span></button>` : '')}
    ${!S.internalLib && folderList.filter(([d]) => !d.startsWith('@')).length > 1 ? folderList.filter(([d]) => !d.startsWith('@')).map(([d, c]) => `<button class="nav-item sub ${S.folder === d ? 'active' : ''}" data-nav="folder" data-val="${esc(d)}">${I.folder}<span class="lbl">${esc(fname(d))}</span><span class="count">${c}</span></button>`).join('') : ''}
    ${mineNav(nav) + (tags.size ? _t`<h4>תגיות</h4>${[...tags.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], loc())).map(([t, c]) => `<button class="nav-item ${S.tag === t ? 'active' : ''}" data-nav="tag" data-val="${esc(t)}"><span class="dot" style="background:hsl(${hueFor(t)} 65% 52%)"></span><span class="lbl">${esc(t)}</span><span class="count">${c}</span></button>`).join('')}` : '')}
  `;
}

/* ================= print items (from Bambu, independent of local files) ================= */
// one item = one thing that was printed (name + plate), with every run of it
function printItems() {
  const D = lib.data;
  const imp = D.imported || {};
  const items = new Map();
  const runKeys = new Set();
  const get = (key, init) => { let it = items.get(key); if (!it) { it = { key, runs: [], n: { ok: 0, fail: 0, cancel: 0, partial: 0 }, ...init }; items.set(key, it); } return it; };
  const add = (it, run) => { it.runs.push(run); it.n[run.result] = (it.n[run.result] || 0) + 1; };
  for (const e of (S.sync && S.sync.prints) || []) {
    if (!e || !e.key || e.result === 'running') continue;
    const mid = imp[e.key] && imp[e.key] !== 'ignored' ? imp[e.key] : null;
    const m = mid && D.models[mid];
    const mp = m && m.prints.find((p) => p.key === e.key || (e.aliasKeys || []).includes(p.key));
    if (mp) runKeys.add(mp.id);
    const plate = (mp && +mp.plateNo) || e.plate || 0;
    const generic = isGeneric(e.title);
    // show Bambu's name for the print (the project title, or the MakerWorld design when the title is just a profile)
    const name = (!generic && e.title) || e.design || (m && m.name) || e.title;
    const key = (m ? 'm:' + m.id : 't:' + norm(name) + '|' + norm(e.design)) + '#' + plate;
    // second line: the design when the name is the project title, or the profile name when the name is the design
    const sub = name === e.design ? (e.title && e.title !== e.design ? e.title : '') : e.design && norm(e.design) !== norm(name) ? e.design : '';
    const it = get(key, { model: m || null, plate, name, design: sub });
    add(it, {
      result: mp ? mp.result : entryResult(e) === 'unknown' ? 'partial' : entryResult(e),
      // the user's corrections in the print's details win over Bambu's numbers (same as the stats view)
      t: Date.parse(e.start || '') || 0, minutes: (mp && +mp.minutes) || e.minutes, grams: (mp && +mp.grams) || e.grams, filaments: e.filaments || [], printer: e.printer,
      coverFile: e.coverFile || '', cover: e.cover || '', title: e.title, source: e.source, entry: e, notes: mp ? mp.notes : '',
    });
  }
  // prints logged by hand (not from Bambu)
  for (const m of Object.values(D.models)) for (const p of m.prints) {
    if (p.key || runKeys.has(p.id)) continue;
    const plate = +p.plateNo || 0;
    const it = get('m:' + m.id + '#' + plate, { model: m, plate, name: m.name, design: '' });
    add(it, { result: p.result, t: Date.parse(p.at || '') || Date.parse(p.date || '') || 0, minutes: p.minutes, grams: p.grams, filaments: p.material ? [{ type: p.material, color: p.color, grams: +p.grams || 0 }] : [], printer: p.printer || '', coverFile: '', title: m.name, source: 'manual', notes: p.notes });
  }
  const platesPerBase = new Map();
  for (const it of items.values()) { const b = it.key.slice(0, it.key.lastIndexOf('#')); platesPerBase.set(b, (platesPerBase.get(b) || 0) + 1); }
  for (const it of items.values()) {
    it.multiPlate = it.plate > 1 || platesPerBase.get(it.key.slice(0, it.key.lastIndexOf('#'))) > 1 || (it.model && platesOf(it.model).length > 1);
    it.runs.sort((a, b) => b.t - a.t);
    it.last = it.runs[0];
    it.lastOk = it.runs.find((r) => r.result === 'ok');
    it.lastFail = it.runs.find((r) => r.result === 'fail' || r.result === 'cancel' || r.result === 'partial');
    it.cover = (it.runs.find((r) => r.coverFile) || {}).coverFile || '';
    it.timelapse = ((it.runs.find((r) => r.entry && r.entry.timelapse) || {}).entry || {}).timelapse || '';
  }
  return [...items.values()];
}

const coverCache = new Map();
async function coverURL(file) {
  if (!file) return null;
  if (coverCache.has(file)) return coverCache.get(file);
  try {
    const dir = await lib.meta.getDirectoryHandle('covers');
    const f = await (await dir.getFileHandle(file.replace(/^covers\//, ''))).getFile();
    const url = URL.createObjectURL(await toBlob(f, /\.webp$/.test(file) ? 'image/webp' : /\.jpg$/.test(file) ? 'image/jpeg' : 'image/png'));
    coverCache.set(file, url);
    return url;
  } catch { coverCache.set(file, null); return null; }
}

// timelapse from the printer: mp4 plays here, anything else (P1 .avi) opens in the system player
async function playTimelapse(rel) {
  if (!/\.mp4$/i.test(rel)) { if (native && native.sync.openTimelapse) native.sync.openTimelapse(rel); return; }
  let url = null;
  try {
    const dir = await lib.meta.getDirectoryHandle('timelapse');
    url = URL.createObjectURL(await (await dir.getFileHandle(rel.replace(/^timelapse\//, ''))).getFile());
  } catch { }
  if (!url) { toast(_t('הטיימלפס לא נמצא במחשב')); return; }
  const d = document.createElement('div');
  d.className = 'dialog';
  d.innerHTML = _t`<div class="box wide"><div style="display:flex;align-items:center;gap:8px;margin-bottom:8px"><h3 style="margin:0;flex:1">טיימלפס</h3><button class="btn icon-btn ghost" data-close>${I.close}</button></div><video src="${url}" controls autoplay style="width:100%;max-height:70vh;border-radius:10px;background:#000"></video></div>`;
  const close = () => { d.remove(); URL.revokeObjectURL(url); };
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) close(); });
  document.body.appendChild(d);
}

/* ---------- timelapses the matcher could not link to exactly one print (app/timelapse.js keeps them in the history file) */
const tlOn = () => !!(native && native.sync && native.sync.linkTimelapse);
const tlUnmatched = () => (tlOn() ? ((S.sync && S.sync.timelapseUnmatched) || []).filter((u) => u && !u.ignored) : []);
const tlWhen = (t) => { try { return new Date(t).toLocaleString(loc(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
// a play button for a print row (the video plays here, or in the system player for .avi)
const tlRowBtn = (rel) => (rel ? `<button class="btn small ghost" data-tl="${esc(rel)}" title="${esc(_t('טיימלפס של ההדפסה'))}">${I.play}${_t('טיימלפס')}</button>` : '');
function tlBanner() {
  const n = tlUnmatched().filter((u) => !u.link).length;
  if (!n) return '';
  return `<div class="tlnote" style="grid-column:1/-1">${I.play}<span>${n === 1 ? _t('טיימלפס אחד מהמדפסת לא שויך להדפסה') : _t`${n} טיימלפסים מהמדפסת לא שויכו להדפסה`}</span><button class="btn small" data-tlunmatched>${_t('הצג')}</button></div>`;
}
function tlReason(u) {
  if (u.link) return _t('ישויך ויועתק בפעם הבאה שהמדפסת זמינה ברשת הביתית');
  if (u.reason === 'several') return _t('יותר מהדפסה אחת מתאימה לשעה של הסרטון');
  if (u.reason === 'linked') return _t('להדפסה שמתאימה לשעה הזו כבר יש טיימלפס');
  if (u.reason === 'clock') return _t`השעון של המדפסת כנראה לא מדויק, בערך ${(u.offset > 0 ? '+' : '') + u.offset} שעות`;
  return _t('אין הדפסה של המדפסת הזו בשעה של הסרטון');
}
// the list of unmatched videos, and the manual "link to print" picker (the only way to fix a wrong printer clock)
function tlDialog() {
  const d = document.createElement('div');
  d.className = 'dialog';
  const head = (title, back) => `<div style="display:flex;align-items:center;gap:8px">${back ? `<button class="btn icon-btn ghost" data-tlback title="${esc(_t('חזרה'))}">‹</button>` : ''}<h3 style="margin:0;flex:1">${title}</h3><button class="btn icon-btn ghost" data-close>${I.close}</button></div>`;
  let list = [];
  const printerName = (u) => u.printer || ((S.sync && S.sync.printers && S.sync.printers[u.serial]) || {}).name || u.serial;
  const drawList = () => {
    list = tlUnmatched().sort((a, b) => (b.t || 0) - (a.t || 0));
    d.innerHTML = `<div class="box wide tl-box">${head(_t('טיימלפסים שלא שויכו'))}
      <div class="hint" style="margin:4px 0 12px">${_t('טיימלפסים זמינים רק כשהמדפסת זמינה ברשת הביתית (ב-Bambu Cloud אין טיימלפסים). סרטון משויך לבד רק כשהשעה שלו נופלת בזמן של הדפסה אחת בדיוק. לכל השאר אפשר לבחור הדפסה כאן.')}</div>
      <div class="inbox">${list.length ? list.map((u, i) => `<div class="irow tlrow" data-tlrow="${i}">
        <div class="ii"><div class="it"><bdi>${esc(printerName(u))}</bdi> · <bdi>${esc(tlWhen(u.t))}</bdi></div>
          <div class="isub"><bdi class="mono">${esc(u.name)}</bdi> · <span data-tlreason>${esc(tlReason(u))}</span></div></div>
        <span class="x" style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn small" data-tlpick="${i}">${_t('שייך להדפסה…')}</button><button class="btn small ghost" data-tlhide="${i}">${_t('הסתר')}</button></span>
      </div>`).join('') : `<div class="empty"><b>${_t('כל הטיימלפסים שויכו')}</b></div>`}</div></div>`;
  };
  const drawPick = (u) => {
    const at = (e) => Date.parse(e.start || '') || 0;
    const ref = (u.t || 0) - (u.offset || 0) * 3600000;
    const ps = ((S.sync && S.sync.prints) || []).filter((e) => e && e.key && e.serial === u.serial && e.result !== 'running')
      .sort((a, b) => (b.key === u.hint) - (a.key === u.hint) || Math.abs(at(a) - ref) - Math.abs(at(b) - ref)).slice(0, 40);
    d.innerHTML = `<div class="box wide tl-box">${head(_t('לאיזו הדפסה שייך הסרטון?'), true)}
      <div class="hint" style="margin:4px 0 12px"><bdi>${esc(printerName(u))}</bdi> · <bdi>${esc(tlWhen(u.t))}</bdi> · <bdi class="mono">${esc(u.name)}</bdi><br>${esc(tlReason(u))}</div>
      <div class="inbox">${ps.length ? ps.map((e) => `<div class="irow tlprint" data-tllink="${esc(e.key)}" style="cursor:pointer">
        <div class="ii"><div class="it">${brk((!isGeneric(e.title) && e.title) || e.design || e.title || e.key)}${e.key === u.hint ? ` <span class="badge accent">${_t('מתאים לפי השעה')}</span>` : ''}${e.timelapse ? ` <span class="badge">${_t('כבר יש טיימלפס')}</span>` : ''}</div>
          <div class="isub"><bdi>${esc(tlWhen(at(e)))}</bdi>${e.minutes ? ' · <bdi>' + fmtDur(e.minutes * 60) + '</bdi>' : ''}</div></div>
        <span class="pill ${esc(entryResult(e))}">${RESULT[entryResult(e)] || ''}</span>
      </div>`).join('') : `<div class="empty"><b>${_t('אין הדפסות של המדפסת הזו בהיסטוריה')}</b></div>`}</div></div>`;
  };
  let cur = null;
  const done = async () => { await syncPrints(true); if (!S.open) renderGrid(); };
  d.addEventListener('click', async (e) => {
    if (e.target === d || e.target.closest('[data-close]')) { d.remove(); return; }
    if (e.target.closest('[data-tlback]')) { cur = null; drawList(); return; }
    const pk = e.target.closest('[data-tlpick]');
    if (pk) { cur = list[+pk.dataset.tlpick]; if (cur) drawPick(cur); return; }
    const hd = e.target.closest('[data-tlhide]');
    if (hd) {
      const u = list[+hd.dataset.tlhide];
      if (!u) return;
      const r = await native.sync.linkTimelapse(u.serial, u.name, '');
      if (!r || !r.ok) { toast(_t('השמירה נכשלה'), true); return; }
      u.ignored = true;
      drawList();
      done();
      return;
    }
    const lk = e.target.closest('[data-tllink]');
    if (lk && cur) {
      const r = await native.sync.linkTimelapse(cur.serial, cur.name, lk.dataset.tllink);
      if (!r || !r.ok) { toast(_t('השיוך נכשל'), true); return; }
      toast(r.pending ? _t('נשמר. הסרטון יורד ויועתק לתיקייה בפעם הבאה שהמדפסת זמינה ברשת הביתית') : _t('נשמר. מוריד את הסרטון מהמדפסת…'));
      cur.link = lk.dataset.tllink;
      cur = null;
      drawList();
      done();
    }
  });
  drawList();
  document.body.appendChild(d);
}

/* ---------- "Open in Bambu Studio" (desktop only; the main process checks which file exists and finds the app) */
// files: the candidates when known; none = a disabled button that says why, instead of an error on click
const studioBtn = (cls = 'btn small', style = '', files) => (native && native.openInStudio ? `<button class="${cls}" data-studio${style ? ` style="${style}"` : ''}${files && !files.length ? ` disabled title="${esc(_t('אין קובץ של ההדפסה הזו לפתיחה ב-Bambu Studio'))}"` : ''}>${I.ext}${_t('פתח ב-Bambu Studio')}</button>` : '');
// candidates in order: the library's project file, the printer's sliced file, the MakerWorld 3MF
function studioFiles(model, entries) {
  const out = [], seen = new Set();
  const add = (rel, kind) => { if (rel && !seen.has(rel)) { seen.add(rel); out.push({ rel, kind }); } };
  const paths = model ? [M.cur(model).path, ...model.versions.map((v) => v.path)] : [];
  for (const p of paths) if (/\.3mf$/i.test(p) && !/^@(models|gdrive)\//.test(p)) add(p, 'project');
  const dl = [...paths, ...entries.map((e) => e && e.modelFile)].filter((p) => p && p.startsWith('@models/') && /\.3mf$/i.test(p));
  for (const p of dl) if (/\.gcode\.3mf$/i.test(p)) add(p, 'slice');
  const mw = !!mwDesignId(entries);
  for (const p of dl) if (!/\.gcode\.3mf$/i.test(p)) add(p, mw ? 'mw' : 'cloud');
  return out;
}
async function openInStudio(model, entries) {
  let r;
  try { r = await native.openInStudio(studioFiles(model, entries.filter(Boolean))); } catch (e) { r = { ok: false, error: e.message }; }
  if (r && r.ok) {
    const what = { project: _t('קובץ הפרויקט מהספרייה'), slice: _t('הקובץ הפרוס מהמדפסת (Bambu Studio מציג אותו כתצוגה מקדימה)'), mw: _t('פרופיל MakerWorld המקורי (לא הפריסה שלך)'), cloud: _t('הקובץ מ-Bambu Cloud (מסלול שעוד לא נבדק)') }[r.kind] || '';
    toast(r.how === 'default' ? _t`Bambu Studio לא נמצא במחשב, ${r.name} נפתח בתוכנה שמוגדרת לקבצי 3MF` : _t`נפתח ב-Bambu Studio: ${what} · ${r.name}`);
  } else if (r && r.code === 'none') toast(_t('אין קובץ לפתוח ב-Bambu Studio: אין להדפסה הזו קובץ פרויקט בספרייה, ולא הורד לה קובץ מהמדפסת או מ-MakerWorld'), true);
  else toast(_t('הפתיחה ב-Bambu Studio נכשלה: ') + ((r && r.error) || ''), true);
}

// where a model's current file lives: the connected folder, downloaded from Bambu Cloud, or Drive / the archive
const SRC = { local: [MOBILE ? _t('במכשיר') : _t('במחשב'), 'folder'], bambu: [_t('מ-Bambu Cloud'), 'bambuDl'], drive: [_t('ב-Drive / ארכיון'), 'driveOk'] };
function srcOf(m) {
  const p = M.cur(m).path;
  return p.startsWith('@models/') ? 'bambu' : isArchived(p) ? 'drive' : 'local';
}
function srcNav(models) {
  const n = { local: 0, bambu: 0, drive: 0 };
  for (const m of models) n[srcOf(m)]++;
  if (S.internalLib && !(MOBILE && native.deviceFiles)) n.local = 0; // no folder connected: nothing "on this computer" to show (the phone's own files are)
  const keys = Object.keys(n).filter((k) => n[k]);
  if (!keys.length) return '';
  return keys.map((k) => `<button class="nav-item sub ${S.src === k ? 'active' : ''}" data-nav="src" data-val="${k}">${I[SRC[k][1]]}<span class="lbl">${SRC[k][0]}</span><span class="count">${n[k]}</span></button>`).join('');
}

// badge on a card: green = downloaded from Bambu Cloud, blue = in Google Drive / the archive,
// grey = only on this computer (click to upload; shown only when Drive or an archive folder is set up)
function cloudBtn(m) {
  if (!native || !m) return '';
  const p = M.cur(m).path;
  if (/^@(gdrive|archive)\//.test(p)) return `<button class="cloudbtn on" data-cloud="${m.id}" title="${p.startsWith('@gdrive/') ? _t('ב-Google Drive. לחיצה: החזר לתיקייה') : _t('בארכיון')}">${I.driveOk}</button>`;
  if (p.startsWith('@models/')) return _t`<span class="cloudbtn bambu" title="הורד מ-Bambu Cloud ונשמר במחשב">${I.bambuDl}</span>`;
  if (!hasLocal(m) || !archiveOn()) return '';
  return _t`<button class="cloudbtn" data-cloud="${m.id}" title="רק במחשב. לחיצה: העלה ל-Google Drive">${I.driveUp}</button>`;
}
async function onCloudBtn(id) {
  const m = lib.data.models[id];
  if (!m) return;
  const p = M.cur(m).path;
  if (p.startsWith('@gdrive/')) {
    const ok = await dialog(_t('להחזיר את הקובץ לתיקייה?'), _t`„${esc(m.name)}” יורד מ-Google Drive לתיקיית המודלים וימחק מ-Drive.`, [{ label: _t('החזר'), value: true, primary: true }, { label: _t('ביטול'), value: false }]);
    if (ok) await restoreModel(m);
    return;
  }
  if (p.startsWith('@archive/')) return;
  if (!archiveOn()) { toast(_t('כדי להעלות לענן, התחבר ל-Google Drive בהגדרות')); printerDialog(); return; }
  await archiveModels([m]);
}
/* ---------- background model downloads (run in the app's main process, not in the window) ---------- */
S.dl = new Map(); // print key -> { state: queued | dl | done | error, p }
S.dlDone = new Set();
function dlKey(it) {
  if (!native || !native.sync.fetchModel) return ''; // the phone has no background queue: it downloads when a print is opened
  // Bambu Cloud prints, and prints seen only on the LAN (their file may still be on the printer)
  const e = it.runs.map((r) => r.entry).find((x) => x && /^cloud-/.test(x.key || '')) || it.runs.map((r) => r.entry).find((x) => x && /^live-/.test(x.key || ''));
  return e ? e.key : '';
}
function dlState(it, k) {
  const s = S.dl.get(k);
  if (s) return s;
  const e = it.runs.map((r) => r.entry).find((x) => x && x.key === k);
  if (e && e.modelGone) return { state: 'error', error: e.modelError, gone: true };
  return { state: S.autoModels === false || !native.sync.prefetch ? 'off' : 'queued' };
}
const dlClass = (s) => ({ queued: 'pending', off: 'pending', dl: 'dl', error: 'nofile', done: 'dl' }[s.state] || '');
const dlLabel = (s) => (s.state === 'dl' || s.state === 'done' ? (s.p != null ? _t`מוריד ${Math.round((s.p || 0) * 100)}%` : _t('מוריד…')) : s.state === 'error' ? (s.gone ? _t('לא נמצא קובץ') : _t('הקובץ לא זמין כרגע')) : s.state === 'off' ? _t('לחץ להורדה') : _t('ממתין להורדה'));
function applyDl(el, s) {
  el.classList.remove('pending', 'dl', 'nofile');
  const c = dlClass(s); if (c) el.classList.add(c);
  el.style.setProperty('--p', s.p == null ? 0 : s.p);
  el.classList.toggle('indet', s.state === 'dl' && s.p == null);
  const m = el.querySelector('.dlmsg'); if (m) m.textContent = dlLabel(s);
}
let prefetchTimer = null;
function schedulePrefetch() { clearTimeout(prefetchTimer); prefetchTimer = setTimeout(prefetchModels, 1500); }
async function prefetchModels() {
  if (!native || !native.sync.prefetch || !S.sync || S.autoModels === false) return;
  // newest prints first: the cards at the top fill in first
  const list = printItems().filter((it) => !it.model).sort((a, b) => (b.last.t || 0) - (a.last.t || 0));
  const keys = [];
  for (const it of list) {
    const k = dlKey(it);
    if (!k) continue;
    const s = dlState(it, k);
    // a file that may still come (printer away, cloud hiccup) is asked for again, but not more than every 10 minutes
    if (s.state === 'done' || (s.state === 'error' && (s.gone || Date.now() - (s.at || 0) < 10 * 60000))) continue;
    keys.push(k);
  }
  if (keys.length) await native.sync.prefetch(keys);
}
function onModelEvent(ev) {
  const prev = S.dl.get(ev.key);
  S.dl.set(ev.key, { ...(prev || {}), gone: false, ...ev, ...(ev.state === 'error' ? { at: Date.now() } : {}) });
  for (const el of document.querySelectorAll(`.card[data-dlkey="${CSS.escape(ev.key)}"]`)) applyDl(el, S.dl.get(ev.key));
  if (ev.state === 'done') { S.dlDone.add(ev.key); clearTimeout(S.dlT); S.dlT = setTimeout(attachDownloads, 1500); }
}
// a finished download becomes a normal model: scan it in and attach its prints
async function attachDownloads() {
  if (S.scanning) { S.dlT = setTimeout(attachDownloads, 2000); return; }
  const keys = new Set(S.dlDone); S.dlDone.clear();
  await rescan(false);
  lib.data.imported = lib.data.imported || {};
  let n = 0;
  for (const it of printItems()) {
    if (it.model) continue;
    const k = dlKey(it);
    if (!keys.has(k)) continue;
    const p = (S.dl.get(k) || {}).path;
    const m = p && M.list().find((x) => x.versions.some((v) => v.path === p));
    if (!m) continue;
    for (const run of it.runs) if (run.entry && !lib.data.imported[run.entry.key]) attach(lib, m, run.entry);
    n++;
  }
  if (!n) return;
  const r = importPrints(lib, S.sync);
  S.unmatched = r.unmatched;
  lib.save();
  renderSidebar(); renderToolbar();
  if (!S.open) renderGrid(); else renderInfo();
}

function itemFileBadge(it) {
  if (!it.model) return _t('<span class="badge" title="אין קובץ מתאים בתיקייה">אין קובץ</span>');
  const p = M.cur(it.model).path;
  if (p.startsWith('@models/')) return _t('<span class="badge" title="המודל הורד מ-Bambu ונשמר אצלך">⬇ Bambu</span>');
  return isArchived(p) ? _t('<span class="badge" title="הקובץ בארכיון בענן">☁ ארכיון</span>') : _t('<span class="badge" title="הקובץ בתיקייה">📁</span>');
}

function itemCardHTML(it, kind) {
  const run = kind === 'ok' ? it.lastOk : kind === 'fail' ? it.lastFail : it.last;
  const count = kind === 'ok' ? it.n.ok : kind === 'fail' ? it.n.fail + it.n.cancel + it.n.partial : kind === 'run' ? 1 : it.runs.length;
  const path = it.model ? M.cur(it.model).path : '';
  const local = it.model ? (it.plate && platesOf(it.model).length > 1 ? lib.thumbURLs.get(path + '#' + it.plate) : lib.thumbURLs.get(path)) : null;
  const cached = coverCache.get(it.cover);
  const url = cached || local;
  const when = (t) => { try { return new Date(t).toLocaleDateString(loc(), { day: 'numeric', month: 'short' }); } catch { return ''; } };
  const sel = it.model && S.selected.has(it.model.id);
  // no file yet: the card stays grey until its model has been downloaded from Bambu in the background
  const dk = !it.model ? dlKey(it) : '';
  const ds = dk ? dlState(it, dk) : null;
  return `<div class="card ${sel ? 'selected' : ''} ${ds ? dlClass(ds) : ''}" data-item="${esc(it.key)}" ${it.model ? `data-id="${it.model.id}"` : ''} ${dk ? `data-dlkey="${esc(dk)}" style="--p:${ds.p || 0}"` : ''}>
    <div class="thumbwrap">${cloudBtn(it.model)}${it.timelapse ? _t`<button class="tlbtn" data-tl="${esc(it.timelapse)}" title="טיימלפס של ההדפסה">${I.play}</button>` : ''}${dk ? `<div class="dlbar"><i></i></div><span class="dlmsg">${dlLabel(ds)}</span>` : ''}<div class="thumb" ${it.cover && !cached ? `data-cover="${esc(it.cover)}"` : path && !url ? (it.plate ? `data-pthumb="${esc(path + '#' + it.plate)}"` : `data-thumb="${esc(path)}"`) : ''}>${url ? `<img src="${url}" alt="" loading="lazy">` : `<div class="ph">${I.cube}</div>`}</div></div>
    <div class="badges">${it.plate && it.multiPlate ? _t`<span class="badge accent">פלטה ${it.plate}</span>` : ''}${count > 1 ? `<span class="badge accent">×${count}</span>` : ''}${it.model || dk ? '' : itemFileBadge(it)}</div>
    ${it.model ? _t`<div class="check" data-check title="בחר">${I.check}</div>` : ''}
    <div class="body">
      <div class="name" title="${esc(it.name)}">${brk(it.name)}</div>
      ${it.design ? `<div class="sub design" style="margin-top:0">${esc(it.design)}</div>` : ''}
      <div class="sub"><span class="st"><span class="sdot ${run.result}"></span>${RESULT[run.result] || ''} · <bdi>${when(run.t)}</bdi>${run.minutes ? ' · <bdi>' + fmtDur(run.minutes * 60) + '</bdi>' : ''}</span>${(() => { const c = printCostText(run, S.costOpts); return c ? ` <span class="cost ltr" title="${esc(_t('עלות ההדפסה'))}"><bdi>${esc(c)}</bdi></span>` : ''; })()}</div>
    </div>
  </div>`;
}

// the ok / fail list: newest first; with a date filter an item counts when one of its runs of this kind falls in it
function itemsList(kind) {
  const q = S.q.trim().toLowerCase();
  const mine = (r) => (kind === 'ok' ? r.result === 'ok' : r.result === 'fail' || r.result === 'cancel' || r.result === 'partial');
  const lk = kind === 'ok' ? 'lastOk' : 'lastFail';
  const out = [];
  for (const it of printItems()) {
    if (!(kind === 'ok' ? it.n.ok : it.n.fail + it.n.cancel + it.n.partial)) continue;
    if (q && !(it.name + ' ' + it.design + ' ' + (it.model ? it.model.tags.join(' ') : '')).toLowerCase().includes(q)) continue;
    if (!S.dateF) { out.push(it); continue; }
    const r = it.runs.find((x) => mine(x) && dateOK(x.t));
    if (r) out.push(r === it[lk] ? it : { ...it, [lk]: r });
  }
  return out.sort((a, b) => b[lk].t - a[lk].t);
}
function renderItems(kind) {
  const list = itemsList(kind);
  S.items = new Map(list.map((it) => [it.key, it]));
  const g = $('#grid');
  g.classList.toggle('tl-month', tlBy() === 'month');
  g.classList.toggle('tl-year', tlBy() === 'year');
  if (!list.length) {
    g.innerHTML = tlBanner() + (S.dateF ? tlEmpty() : `<div class="empty" style="grid-column:1/-1"><b>${kind === 'ok' ? _t('עוד אין הדפסות שהצליחו') : _t('אין הדפסות שנכשלו')}</b>${S.sync ? '' : _t('התחבר ל-Bambu ב„חיבור למדפסת” כדי לייבא את היסטוריית ההדפסות.')}</div>`);
    scrubOn();
    return;
  }
  S.visible = [...new Set(list.filter((it) => it.model).map((it) => it.model.id))];
  g.classList.toggle('selecting', S.selected.size > 0);
  g.innerHTML = tlBanner() + tlGroupHTML(list.map((it) => ({ t: (kind === 'ok' ? it.lastOk : it.lastFail).t, html: itemCardHTML(it, kind) })));
  for (const el of $$('[data-cover]', g)) coverURL(el.dataset.cover).then((u) => { if (u) el.innerHTML = `<img src="${u}" alt="" loading="lazy">`; });
  for (const it of list) if (it.model && !it.cover) { const p = M.cur(it.model).path; if (M.rec(p).thumb) refreshThumb(p); }
  scrubOn();
}

/* ---------- date timeline for ok / fail / history: day / month / year headers, a date filter, a side scrubber ---------- */
// local-time keys: '2026', '2026-12', '2026-12-04'
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const tlKey = (t, by) => { const k = dayKey(t); return by === 'year' ? k.slice(0, 4) : by === 'month' ? k.slice(0, 7) : k; };
const dateOK = (t) => !S.dateF || tlKey(t, S.dateF.kind) === S.dateF.val;
const tlBy = () => S.groupBy || lib.data.prefs?.groupBy || 'day';
const histLayout = () => S.histLayout || lib.data.prefs?.histLayout || 'list';
function tlLabel(key, short) {
  const [y, m, d] = key.split('-').map(Number);
  try {
    if (!m) return String(y);
    if (!d) return new Date(y, m - 1, 1).toLocaleDateString(loc(), { month: short ? 'short' : 'long', year: 'numeric' });
    const now = new Date(), yd = new Date(); yd.setDate(yd.getDate() - 1);
    if (key === dayKey(now)) return _t('היום');
    if (key === dayKey(yd)) return _t('אתמול');
    return new Date(y, m - 1, d).toLocaleDateString(loc(), { weekday: 'short', day: 'numeric', month: 'short', ...(y !== now.getFullYear() ? { year: 'numeric' } : {}) });
  } catch { return key; }
}
const tlFilterLabel = (f) => (f.kind === 'day' ? fmtDate(new Date(f.val + 'T12:00').toISOString()) : tlLabel(f.val));
// rows newest first ({ t, html }) with a header before each day / month / year; in days, a month header between months
function tlGroupHTML(rows) {
  const by = tlBy(), cnt = new Map();
  for (const r of rows) { const k = tlKey(r.t, by); cnt.set(k, (cnt.get(k) || 0) + 1); }
  let out = '', month = '', leaf = '';
  for (const r of rows) {
    const k = tlKey(r.t, by);
    if (by === 'day' && k.slice(0, 7) !== month) { month = k.slice(0, 7); out += `<div class="tlh tlm"><button data-tlset="month:${month}">${esc(tlLabel(month))}</button></div>`; }
    if (k !== leaf) { leaf = k; out += `<div class="tlh tl-${by}${cnt.get(k) === 1 ? ' one' : ''}" data-tlkey="${k}"><button data-tlset="${by}:${k}">${esc(tlLabel(k))}</button><span class="tln">${cnt.get(k)}</span></div>`; }
    out += r.html;
  }
  return out;
}
const tlEmpty = () => _t`<div class="empty" style="grid-column:1/-1"><b>אין הדפסות בתאריך הזה</b>${esc(tlFilterLabel(S.dateF))}<div style="margin-top:12px"><button class="btn" data-dateclr>הצג את כל התאריכים</button></div></div>`;
// toolbar part: date button / active filter chip, grouping level, and (history) list / pictures
function tlToolbar(hist) {
  const by = tlBy(), seg = (attr, cur, opts) => `<span class="tseg" role="group">${opts.map(([v, l]) => `<button data-${attr}="${v}" class="${cur === v ? 'on' : ''}" aria-pressed="${cur === v}">${l}</button>`).join('')}</span>`;
  return (S.dateF ? `<span class="dchip"><bdi>${esc(tlFilterLabel(S.dateF))}</bdi><button data-dateclr title="${esc(_t('נקה תאריך'))}" aria-label="${esc(_t('נקה תאריך'))}">×</button></span>` : '')
    + `<button class="btn small" data-datef aria-haspopup="dialog">${I.calendar}${_t('תאריך')}</button>`
    + seg('groupby', by, [['day', _t('ימים')], ['month', _t('חודשים')], ['year', _t('שנים')]])
    + (hist ? seg('hlayout', histLayout(), [['list', _t('רשימה')], ['grid', _t('תמונות')]]) : '');
}
function setDateF(f) {
  S.dateF = f;
  dpopClose();
  renderToolbar(); renderGrid();
  $('#main').scrollTop = 0;
}
function setTlPref(k, v) {
  S[k] = v;
  lib.data.prefs = { ...(lib.data.prefs || {}), [k]: v }; lib.save();
  renderToolbar(); renderGrid();
  $('#main').scrollTop = 0;
}
const dpopClose = () => { const d = $('#dpop'); if (d) d.remove(); return !!d; };
// the small date picker under the "Date" button: a day, a month or a year that has prints
function datePicker(btn) {
  if (dpopClose()) return;
  const ts = []; for (const it of printItems()) for (const r of it.runs) if (r.t) ts.push(r.t);
  const years = [...new Set(ts.map((t) => new Date(t).getFullYear()))].sort((a, b) => b - a);
  const min = ts.length ? dayKey(Math.min(...ts)) : '', max = ts.length ? dayKey(Math.max(...ts)) : '';
  const f = S.dateF || {};
  const d = document.createElement('div');
  d.className = 'dpop'; d.id = 'dpop'; d.setAttribute('role', 'dialog');
  d.innerHTML = `<label>${_t('יום')}<input type="date" class="inp" id="dpday" min="${min}" max="${max}" value="${f.kind === 'day' ? f.val : ''}"></label>
    <label>${_t('חודש')}<input type="month" class="inp" id="dpmon" min="${min.slice(0, 7)}" max="${max.slice(0, 7)}" value="${f.kind === 'month' ? f.val : ''}"></label>
    <label>${_t('שנה')}<select class="inp" id="dpyear"><option value="">—</option>${years.map((y) => `<option ${f.kind === 'year' && f.val == y ? 'selected' : ''}>${y}</option>`).join('')}</select></label>`;
  document.body.appendChild(d);
  const r = btn.getBoundingClientRect(), w = d.offsetWidth, vw = document.documentElement.clientWidth;
  const rtl = document.documentElement.dir === 'rtl';
  d.style.top = r.bottom + 6 + 'px';
  d.style.left = Math.max(8, Math.min(vw - w - 8, rtl ? r.right - w : r.left)) + 'px';
  d.addEventListener('change', (e) => {
    const v = e.target.value;
    if (!v) return;
    setDateF({ kind: e.target.id === 'dpday' ? 'day' : e.target.id === 'dpmon' ? 'month' : 'year', val: v });
  });
  const off = (e) => { if (!d.isConnected) { document.removeEventListener('pointerdown', off, true); return; } if (!d.contains(e.target) && !e.target.closest('[data-datef]')) { d.remove(); document.removeEventListener('pointerdown', off, true); } };
  document.addEventListener('pointerdown', off, true);
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') d.remove(); });
}

// back to top: shows once the list is scrolled down, at the bottom of #main on its inline-start side
// (the scrubber is on the inline-end side, the date chip at the top, the selection bar in the middle)
function toTop() {
  const m = $('#main'); if (!m) return;
  const on = m.scrollTop > m.clientHeight * 0.6;
  let b = $('#totop');
  if (!b) {
    if (!on) return;
    b = Object.assign(document.createElement('button'), { id: 'totop', className: 'totop', type: 'button', innerHTML: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>' });
    b.addEventListener('click', () => m.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
    document.body.appendChild(b);
  }
  b.classList.toggle('on', on);
  if (!on) return;
  const r = m.getBoundingClientRect(), rtl = document.documentElement.dir === 'rtl', W = 44;
  b.style.left = (rtl ? r.right - 16 - W : r.left + 16) + 'px';
  b.style.top = r.bottom - 16 - W + 'px';
  const t = _t('חזרה לראש הרשימה'); // set here: the language can change while the app runs
  if (b.getAttribute('aria-label') !== t) { b.setAttribute('aria-label', t); b.title = t; }
}
// Google Photos-like scrubber on the inline-end side of #main: year labels, a thumb that follows the scroll,
// a "month year" bubble while scrolling / dragging; drag or tap to jump. Lives only while a timeline view is shown.
const SC = { el: null, chip: null, secs: [], raf: 0, hide: 0, drag: false, ro: null, dirty: true, max: 0 };
function scrubOff() {
  if (!SC.el) return;
  SC.el.remove(); SC.el = null; SC.secs = [];
  if (SC.chip) SC.chip.remove(); SC.chip = null;
  clearTimeout(SC.hide); cancelAnimationFrame(SC.raf); SC.raf = 0;
  if (SC.ro) SC.ro.disconnect(); SC.ro = null;
}
function scrubOn() {
  if (!SC.el) {
    const el = SC.el = document.createElement('div');
    el.className = 'scrub'; el.hidden = true;
    el.innerHTML = '<div class="sc-years"></div><div class="sc-thumb"></div><div class="sc-bubble"></div>';
    document.body.appendChild(el);
    // Google Photos-like date chip at the top of the list while scrolling
    SC.chip = Object.assign(document.createElement('div'), { className: 'tlchip' });
    SC.chip.setAttribute('aria-hidden', 'true');
    document.body.appendChild(SC.chip);
    const go = (e) => {
      const r = el.getBoundingClientRect(), th = 40;
      const f = Math.max(0, Math.min(1, (e.clientY - r.top - th / 2) / (r.height - th)));
      $('#main').scrollTop = f * SC.max;
    };
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); SC.drag = true; el.setPointerCapture(e.pointerId); scrubMeasure(); el.classList.add('on', 'drag'); go(e); });
    el.addEventListener('pointermove', (e) => { if (SC.drag) go(e); });
    const up = () => { SC.drag = false; el.classList.remove('drag'); scrubPing(); };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    SC.ro = new ResizeObserver(() => { SC.dirty = true; scrubFrame(); });
    SC.ro.observe($('#grid'));
  }
  SC.dirty = true; scrubFrame();
}
function scrubFrame() { if (SC.el && !SC.raf) SC.raf = requestAnimationFrame(() => { SC.raf = 0; scrubUpdate(); }); }
// scrolling: show the bubble and years, hide them a moment after it stops
function scrubPing() {
  if (!SC.el) return;
  SC.el.classList.add('on');
  if (SC.chip) SC.chip.classList.add('on');
  clearTimeout(SC.hide);
  SC.hide = setTimeout(() => { if (SC.el && !SC.drag) { SC.el.classList.remove('on'); if (SC.chip) SC.chip.classList.remove('on'); } }, 1200);
  scrubFrame();
}
function scrubMeasure() {
  const el = SC.el, main = $('#main'), mr = main.getBoundingClientRect();
  SC.dirty = false;
  SC.max = main.scrollHeight - main.clientHeight;
  // a header's own place (it may be stuck at the top): the first card / row under it, less the header's height
  SC.secs = [...$$('#grid [data-tlkey]')].map((h) => {
    const n = h.nextElementSibling;
    const top = (n ? n.getBoundingClientRect().top - h.offsetHeight : h.getBoundingClientRect().top) - mr.top + main.scrollTop;
    return { top, key: h.dataset.tlkey };
  });
  el.hidden = !(SC.secs.length && SC.max > main.clientHeight * 0.5);
  if (el.hidden) return;
  const sbw = main.offsetWidth - main.clientWidth, rtl = document.documentElement.dir === 'rtl', W = 28;
  el.style.left = (rtl ? mr.left + sbw + 2 : mr.left + main.clientWidth - W - 2) + 'px';
  const H = mr.height - 16 - 40;
  let last = -99, yrs = '';
  for (const s of SC.secs) {
    const y = s.key.slice(0, 4);
    if (yrs.includes(`>${y}<`)) continue;
    const f = Math.min(1, s.top / SC.max);
    if ((f - last) * H < 18) continue;
    last = f;
    yrs += `<span style="top:calc(${f} * (100% - 40px) + 20px)">${y}</span>`; // follows the track as its top moves
  }
  el.firstElementChild.innerHTML = yrs;
}
function scrubUpdate() {
  if (!SC.el) return;
  if (SC.dirty) scrubMeasure();
  if (SC.el.hidden) return;
  const main = $('#main'), st = main.scrollTop, mr = main.getBoundingClientRect();
  // the track starts under the toolbar while it is on screen, so it never covers the date button or the count
  const top = Math.max(mr.top, $('#toolbar').getBoundingClientRect().bottom) + 8;
  SC.el.style.top = top + 'px';
  SC.el.style.height = Math.max(60, mr.bottom - 8 - top) + 'px';
  const H = SC.el.offsetHeight - 40;
  const f = SC.max ? Math.min(1, st / SC.max) : 0, y = f * H;
  SC.el.children[1].style.transform = `translateY(${y}px)`;
  // the section under a reading line that moves from the top of the view to its bottom with the scroll,
  // so the first and the last sections both get their turn
  const line = st + 8 + f * (main.clientHeight - 16);
  let k = SC.secs[0].key;
  for (const s of SC.secs) { if (s.top <= line) k = s.key; else break; }
  const b = SC.el.children[2];
  b.textContent = tlBy() === 'year' ? k.slice(0, 4) : tlLabel(k.slice(0, 7));
  b.style.transform = `translateY(${y + 4}px)`;
  // the chip: the day (or month / year) at the top of the view, under the toolbar and the stuck header
  const c = SC.chip; if (!c) return;
  const hh = ($('#grid .tlh[data-tlkey]') || {}).offsetHeight || 0;
  let ck = SC.secs[0].key;
  for (const s of SC.secs) { if (s.top <= st + hh + 4) ck = s.key; else break; }
  const [cy, cm, cd] = ck.split('-').map(Number);
  c.textContent = cd ? new Date(cy, cm - 1, cd).toLocaleDateString(loc(), { day: 'numeric', month: 'long', ...(cy !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) : tlLabel(ck);
  c.style.top = top + hh + 'px';
  c.style.left = mr.left + main.clientWidth / 2 + 'px';
}

// MakerWorld design of a cloud print: the newest run that carries one (designId is '0' / 0 when none)
function mwDesignId(entries) {
  for (const e of entries) { const id = e ? String(e.designId || '').trim() : ''; if (/^\d+$/.test(id) && id !== '0') return id; }
  return '';
}
const mwBtn = (id, style = '', cls = 'btn small') => (id && native && native.openUrl ? `<button class="${cls}" data-mwurl="https://makerworld.com/en/models/${id}"${style ? ` style="${style}"` : ''}>${I.ext}${_t('פתח ב-MakerWorld')}</button>` : '');
// cloud entries attached to a model, newest first
function modelEntries(m) {
  const keys = new Set(m.prints.map((p) => p.key).filter(Boolean));
  const imp = lib.data.imported || {};
  return ((S.sync && S.sync.prints) || []).filter((e) => e && e.key && (imp[e.key] === m.id || keys.has(e.key) || (e.aliasKeys || []).some((k) => keys.has(k))))
    .sort((a, b) => (Date.parse(b.start || '') || 0) - (Date.parse(a.start || '') || 0));
}

function openItem(key) {
  const it = S.items && S.items.get(key);
  if (!it) return;
  if (it.model) { S.openPlate = it.plate || 0; S.tab = 'prints'; openModal(it.model.id); return; }
  itemDialog(it);
}

async function itemDialog(it) {
  const d = document.createElement('div');
  d.className = 'dialog';
  const u = await coverURL(it.cover);
  const r0 = it.last;
  // a cloud print can bring its own 3MF: download it and open the full 3D view
  const dk = native && native.sync.fetchModel && S.sync ? dlKey(it) : '';
  const cloudEnt = dk ? it.runs.map((r) => r.entry).find((e) => e && e.key === dk) || null : null;
  const fil = (r) => (r.filaments || []).map((f) => `<span class="fil">${f.color ? `<span class="swatch" style="background:${esc(f.color)}"></span>` : ''}<span>${esc(f.type || '')}</span>${f.grams ? `<span class="ltr" style="color:var(--ink3)">${f.grams}g</span>` : ''}</span>`).join('');
  const when = (t) => { try { return new Date(t).toLocaleString(loc(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
  const mw = mwBtn(mwDesignId(it.runs.map((r) => r.entry)));
  d.innerHTML = _t`<div class="box wide item-box">
    <div class="dhead"><h3 style="margin:0;flex:1">${brk(it.name)}${it.plate && it.multiPlate ? _t` <span class="badge accent">פלטה ${it.plate}</span>` : ''}</h3><button class="btn icon-btn ghost" data-close>${I.close}</button></div>
    ${it.design ? `<div class="hint" style="margin:2px 0 8px">${esc(it.design)}</div>` : ''}
    <div class="item-top">
      <div class="item-cover">${u ? `<img src="${u}" alt="">` : `<div class="ph">${I.cube}</div>`}${cloudEnt ? _t`<div class="item-fetch"><div class="spin"></div><span>מוריד את המודל לתצוגה בתלת-ממד…</span></div>` : ''}</div>
      <dl class="kv">
        <dt>הדפסות</dt><dd>${it.runs.length} · ${it.n.ok} הצליחו${it.n.fail ? _t` · ${it.n.fail} נכשלו` : ''}${it.n.cancel ? _t` · ${it.n.cancel} בוטלו` : ''}</dd>
        ${r0.printer ? _t`<dt>מדפסת</dt><dd>${esc(r0.printer)}</dd>` : ''}
        ${r0.filaments && r0.filaments.length ? _t`<dt>פילמנט</dt><dd>${fil(r0)}</dd>` : ''}
        ${r0.minutes ? _t`<dt>זמן</dt><dd>${fmtDur(r0.minutes * 60)}</dd>` : ''}
        ${r0.grams ? _t`<dt>משקל</dt><dd><span class="ltr">${r0.grams} g</span></dd>` : ''}
        ${costRow(r0)}
        <dt>קובץ</dt><dd><span data-fstat>${cloudEnt ? _t('מוריד…') : _t('אין קובץ מתאים בתיקייה')}</span> <button class="btn small" data-link>שייך לקובץ…</button></dd>
      </dl>
    </div>
    ${mw || studioBtn() ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">${mw}${studioBtn('btn small', '', studioFiles(it.model, it.runs.map((r) => r.entry).filter(Boolean)))}</div>` : ''}
    <div data-cmp>${compareHTML(it.runs, null)}</div>
    <div class="section-title">כל ההדפסות</div>
    <div data-runs>${itemRunsHTML(it)}</div>
  </div>`;
  d.addEventListener('click', async (e) => {
    if (e.target === d || e.target.closest('[data-close]')) { d.remove(); return; }
    const mwu = e.target.closest('[data-mwurl]');
    if (mwu) { native.openUrl(mwu.dataset.mwurl); return; }
    const tlb = e.target.closest('[data-tl]');
    if (tlb) { playTimelapse(tlb.dataset.tl); return; }
    if (e.target.closest('[data-studio]')) { openInStudio(it.model, it.runs.map((r) => r.entry)); return; }
    if (e.target.closest('[data-link]')) {
      const m = await pickModel(it.runs[0].entry || { title: it.name, design: it.design });
      if (!m) return;
      lib.data.imported = lib.data.imported || {};
      for (const r of it.runs) if (r.entry && !lib.data.imported[r.entry.key]) attach(lib, m, r.entry);
      const alias = it.runs[0].entry && (isGeneric(it.runs[0].entry.title) ? it.runs[0].entry.design : it.runs[0].entry.title);
      if (alias) { m.aliases = m.aliases || []; if (!m.aliases.some((a) => norm(a) === norm(alias))) m.aliases.push(alias); }
      const r = importPrints(lib, S.sync);
      S.unmatched = r.unmatched;
      lib.save();
      d.remove();
      toast(_t`שויך ל„${m.name}”`);
      renderAll();
    }
  });
  document.body.appendChild(d);
  ensureSlices(it.runs.map((r) => slicedPath(r.entry)), () => {
    if (!d.isConnected) return;
    const c = $('[data-cmp]', d), rr = $('[data-runs]', d);
    if (c) c.innerHTML = compareHTML(it.runs, null);
    if (rr) rr.innerHTML = itemRunsHTML(it);
  });
  if (cloudEnt) fetchCloudModel(it, cloudEnt, d);
}
function itemRunsHTML(it) {
  const when = (t) => { try { return new Date(t).toLocaleString(loc(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
  return it.runs.map((r) => `<div class="print-item"><div class="ph"><span class="pill ${r.result}">${RESULT[r.result] || r.result}</span><span class="when">${when(r.t)}</span>${r.minutes ? `<span style="color:var(--ink3);font-size:12.5px">${fmtDur(r.minutes * 60)}</span>` : ''}${tlRowBtn(r.entry && r.entry.timelapse)}</div>${r.title && r.title !== it.name ? `<div class="meta">${esc(r.title)}</div>` : ''}${sliceDetails(r.entry, null)}</div>`).join('');
}

async function fetchCloudModel(it, ent, d) {
  const fail = (msg) => {
    const f = $('.item-fetch', d); if (f) f.remove();
    // the reason when there is one (Bambu has no file / download failed / not a 3MF), not just "not found"
    const s = $('[data-fstat]', d); if (s) s.textContent = msg && msg !== 'scan' ? msg : _t('אין קובץ בתיקייה, והמודל לא נמצא ב-Bambu ולא בזיכרון המדפסת');
    if (msg) console.warn('fetchModel', msg);
  };
  const r = await native.sync.fetchModel(ent.key);
  if (!d.isConnected) return;
  if (!r.ok) { fail(r.error); return; }
  await rescan(false);
  const m = M.list().find((x) => x.versions.some((v) => v.path === r.path));
  if (!m) { fail('scan'); return; }
  lib.data.imported = lib.data.imported || {};
  for (const run of it.runs) if (run.entry && !lib.data.imported[run.entry.key]) attach(lib, m, run.entry);
  const res = importPrints(lib, S.sync);
  S.unmatched = res.unmatched;
  lib.save();
  d.remove();
  renderAll();
  S.openPlate = it.plate || 0; S.tab = 'prints';
  openModal(m.id);
}


/* ================= toolbar + grid ================= */
function filtered() {
  const q = S.q.trim().toLowerCase();
  const terms = q ? q.split(/\s+/) : [];
  let list = M.list().filter((m) => {
    if (S.view === 'fav' && !m.favorite) return false;
    if (S.view === 'never' && M.status(m) !== 'never') return false;
    if (S.view === 'versions' && m.versions.length < 2) return false;
    if (S.tag && !m.tags.includes(S.tag)) return false;
    if (S.folder != null && dirName(M.cur(m).path) !== S.folder) return false;
    if (S.src && srcOf(m) !== S.src) return false;
    if (terms.length) {
      const r = M.rec(M.cur(m).path);
      const hay = [m.name, m.notes, ...m.tags, ...m.versions.map((v) => v.path + ' ' + (v.note || '')), r.meta?.designer, r.meta?.title, ...m.prints.map((p) => `${p.notes || ''} ${p.material || ''}`)].join(' ').toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
  const by = {
    // last activity: the file changed or the model was printed, whichever is newer
    recent: (a, b) => M.activity(b) - M.activity(a),
    name: (a, b) => a.name.localeCompare(b.name, loc()),
    printed: (a, b) => (M.lastPrint(b) || '').localeCompare(M.lastPrint(a) || '') || M.mtime(b) - M.mtime(a),
    size: (a, b) => (M.rec(M.cur(b).path).size || 0) - (M.rec(M.cur(a).path).size || 0),
  }[S.sort];
  return list.sort(by);
}

function renderToolbar() {
  const inbox = S.view === 'inbox' && !S.tag && S.folder == null;
  const hist = S.view === 'history' && !S.tag && S.folder == null;
  const itemsView = (S.view === 'ok' || S.view === 'fail') && !S.tag && S.folder == null;
  if (isMineView()) { renderMineToolbar(); return; }
  if (isDupsView()) { renderDupsToolbar(); return; }
  if (isStatsView()) { $('#toolbar').innerHTML = `<span class="title">${esc(_t('סטטיסטיקות ועלות'))}</span><span id="prog" class="progress"></span>`; if (S.progress) setProgress(S.progress.label, S.progress.frac); return; }
  const n = inbox ? (S.unmatched || []).length : hist ? historyRows().length : itemsView ? itemsList(S.view).length : filtered().length;
  const title = (S.tag ? `#${S.tag}` : S.folder != null ? (S.folder || _t('תיקייה ראשית')) : { all: _t('כל הקבצים'), fav: _t('מועדפים'), ok: _t('הדפסות שהצליחו'), fail: _t('הדפסות שנכשלו'), never: _t('עוד לא הודפסו'), versions: _t('עם כמה גרסאות'), inbox: _t('הדפסות לא משויכות'), history: _t('כל ההדפסות'), mine: _t('המודלים שלי ב-MakerWorld') }[S.view]) + (S.src && !inbox && !hist && !itemsView ? ' · ' + SRC[S.src][0] : '');
  $('#toolbar').innerHTML = `
    <span class="title">${esc(title)}</span><span>${n} ${inbox || hist ? _t('הדפסות') : itemsView ? _t('פריטים') : _t('קבצים')}</span>
    ${S.tag || S.folder != null || S.src || S.q ? _t('<button class="btn small ghost" data-clear>נקה סינון</button>') : ''}
    ${hist || itemsView ? tlToolbar(hist) : ''}
    <span id="prog" class="progress"></span>
    ${native && archiveOn() && S.view === 'ok' && itemsView ? (toArchive().length ? _t`<button class="btn small" data-archiveall title="מעלה ל-Drive את הקבצים של כל מה שהצליח ומוחק אותם מהמחשב">☁ העלה ל-Drive (${toArchive().length})</button>` : _t`<span class="btn small ghost" style="cursor:default" title="כל הקבצים של הדפסות שהצליחו כבר בארכיון">☁ הכול בארכיון</span>`) : ''}
    <span class="spacer" style="flex:1"></span>
    ${M.list().some((m) => platesOf(m).length > 1) && !inbox && !hist && !itemsView ? _t`<label class="chk" style="margin:0;font-size:13px" title="בפרויקט עם כמה פלטות, כל פלטה היא הדפסה נפרדת"><input type="checkbox" id="splitp" ${lib.data.prefs?.splitPlates !== false ? 'checked' : ''}> כל פלטה בנפרד</label>` : ''}
    ${hist || itemsView ? '' : _t`<select class="sel" id="sort">
      <option value="recent" ${S.sort === 'recent' ? 'selected' : ''}>עודכן לאחרונה</option>
      <option value="printed" ${S.sort === 'printed' ? 'selected' : ''}>הדפסה אחרונה ביומן</option>
      <option value="name" ${S.sort === 'name' ? 'selected' : ''}>שם</option>
      <option value="size" ${S.sort === 'size' ? 'selected' : ''}>גודל קובץ</option>
    </select>`}`;
  if (S.progress) setProgress(S.progress.label, S.progress.frac);
}

function cardHTML({ m, plate }) {
  if (plate) return plateCardHTML(m, plate);
  const v = M.cur(m);
  const rec = M.rec(v.path);
  const kind = fileKind(v.path);
  const st = M.status(m);
  const url = lib.thumbURLs.get(v.path);
  const plates = platesOf(m);
  const pst = plates.length > 1 ? plateStatus(m) : null;
  const okPlates = pst ? plates.filter((p) => pst[p.id] === 'ok').length : 0;
  const stLabel = st === 'never' ? (plates.length > 1 ? _t`${plates.length} פלטות · אין הדפסה רשומה` : _t('אין הדפסה רשומה'))
    : pst && Object.keys(pst).length ? _t`${okPlates}/${plates.length} פלטות הודפסו · ${fmtDate(M.lastPrint(m))}`
    : `${RESULT[st]} · ${fmtDate(M.lastPrint(m))}${m.prints.length > 1 ? _t` · ${m.prints.length} הדפסות` : ''}`;
  return `<div class="card ${S.selected.has(m.id) ? 'selected' : ''}" data-id="${m.id}">
    <div class="thumbwrap">${cloudBtn(m)}<div class="thumb" data-thumb="${esc(v.path)}">${url ? `<img src="${url}" alt="" loading="lazy">` : placeholder(v.path)}</div></div>
    <div class="badges"><span class="badge">${kind === 'stl' ? 'STL' : '3MF'}</span>${kind === 'gcode3mf' ? _t('<span class="badge accent">פרוס</span>') : ''}${m.versions.length > 1 ? _t`<span class="badge accent">${m.versions.length} גרסאות</span>` : ''}</div>
    <div class="check" data-check>${I.check}</div>
    ${m.favorite ? `<span class="fav">${I.star}</span>` : ''}
    <div class="body">
      <div class="name" title="${esc(m.name)}">${esc(m.name)}</div>
      <div class="sub"><span class="st"><span class="sdot ${st}"></span>${stLabel}</span>${rec.missing ? _t(' · <span style="color:var(--fail)">חסר</span>') : ''}</div>
      ${m.tags.length ? `<div class="tags">${m.tags.slice(0, 4).map((t) => tagHTML(t)).join('')}${m.tags.length > 4 ? `<span class="tag" style="--h:0;filter:grayscale(1)">+${m.tags.length - 4}</span>` : ''}</div>` : ''}
    </div>
  </div>`;
}

// one card per build plate (each plate is a separate print, as in Bambu Studio)
function plateCardHTML(m, plate) {
  const v = M.cur(m);
  const rec = M.rec(v.path);
  const plates = platesOf(m);
  const prints = m.prints.filter((p) => +p.plateNo === plate.id).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.at || '').localeCompare(a.at || ''));
  const st = plateStatus(m)[plate.id] || 'never';
  const stLabel = st === 'never' ? _t('אין הדפסה רשומה') : `${RESULT[st]} · ${fmtDate(prints[0].date)}${prints.length > 1 ? _t` · ${prints.length} הדפסות` : ''}`;
  const key = v.path + '#' + plate.id;
  const url = lib.thumbURLs.get(key);
  return _t`<div class="card ${S.selected.has(m.id) ? 'selected' : ''}" data-id="${m.id}" data-plate="${plate.id}">
    <div class="thumbwrap">${cloudBtn(m)}<div class="thumb" data-pthumb="${esc(key)}">${url ? `<img src="${url}" alt="" loading="lazy">` : placeholder(v.path)}</div></div>
    <div class="badges"><span class="badge accent">פלטה ${plate.id}/${plates.length}</span>${fileKind(v.path) === 'gcode3mf' ? _t('<span class="badge accent">פרוס</span>') : ''}</div>
    <div class="check" data-check>${I.check}</div>
    ${m.favorite ? `<span class="fav">${I.star}</span>` : ''}
    <div class="body">
      <div class="name" title="${esc(m.name)}">${esc(m.name)}${plate.name ? ` <span style="color:var(--ink3);font-weight:500">· ${esc(plate.name)}</span>` : ''}</div>
      <div class="sub"><span class="st"><span class="sdot ${st}"></span>${stLabel}</span>${rec.missing ? _t(' · <span style="color:var(--fail)">חסר</span>') : ''}</div>
      ${m.tags.length ? `<div class="tags">${m.tags.slice(0, 3).map((t) => tagHTML(t)).join('')}</div>` : ''}
    </div>
  </div>`;
}
function gridEntries(list) {
  const split = lib.data.prefs?.splitPlates !== false;
  const out = [];
  for (const m of list) {
    const plates = split ? platesOf(m) : [];
    if (plates.length > 1) {
      const pst = plateStatus(m);
      for (const p of plates) {
        const st = pst[p.id] || 'never';
        const pp = m.prints.filter((x) => +x.plateNo === p.id);
        if (S.view === 'ok' && !pp.some((x) => x.result === 'ok')) continue;
        if (S.view === 'fail' && !pp.some((x) => x.result === 'fail' || x.result === 'partial')) continue;
        if (S.view === 'never' && st !== 'never') continue;
        out.push({ m, plate: p });
      }
    } else out.push({ m, plate: null });
  }
  return out;
}

/* ---------- print history (newest first, like Bambu Studio's Print History) ---------- */
function historyRows() {
  const q = S.q.trim().toLowerCase();
  const rows = [];
  for (const it of printItems()) for (const r of it.runs) rows.push({ it, r, t: r.t });
  return rows.filter(({ it, t }) => (!q || (it.name + ' ' + it.design).toLowerCase().includes(q)) && dateOK(t)).sort((a, b) => b.t - a.t);
}
function renderHistory() {
  const rows = historyRows();
  S.items = new Map(rows.map(({ it }) => [it.key, it]));
  const g = $('#grid'), grid = histLayout() === 'grid';
  g.classList.toggle('tl-month', grid && tlBy() === 'month');
  g.classList.toggle('tl-year', grid && tlBy() === 'year');
  const when = (t) => { try { return new Date(t).toLocaleString(loc(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
  const empty = S.dateF ? tlEmpty() : _t('<div class="empty"><b>עוד אין הדפסות</b>התחבר ל-Bambu ב„חיבור למדפסת”, או רשום הדפסה מתוך קובץ.</div>');
  // pictures: one card per run, with its own cover, result and date
  const card = ({ it, r }) => itemCardHTML({ ...it, last: r, cover: r.coverFile || it.cover }, 'run');
  const row = ({ it, r }) => {
      const path = it.model ? M.cur(it.model).path : '';
      const cached = coverCache.get(r.coverFile || it.cover);
      const local = path && ((it.plate && lib.thumbURLs.get(path + '#' + it.plate)) || lib.thumbURLs.get(path));
      const u = cached || local;
      return `<div class="irow" data-item="${esc(it.key)}" style="cursor:pointer">
        ${u ? `<img class="icover" src="${u}" alt="" style="object-fit:contain">` : `<div class="icover" ${r.coverFile || it.cover ? `data-cover="${esc(r.coverFile || it.cover)}"` : path ? (it.plate ? `data-pthumb="${esc(path + '#' + it.plate)}"` : `data-thumb="${esc(path)}"`) : ''}></div>`}
        <div class="ii"><div class="it">${brk(it.name)}${it.plate && it.multiPlate ? _t` <span class="badge accent">פלטה ${it.plate}</span>` : ''} ${itemFileBadge(it)}</div>
          <div class="isub">${[when(r.t), r.printer, r.minutes ? fmtDur(r.minutes * 60) : '', r.grams ? r.grams + ' g' : '', (r.filaments || []).map((f) => f.type).filter(Boolean).join(' + '), printCostText(r, S.costOpts), r.source === 'manual' ? _t('ידני') : ''].filter(Boolean).map((x) => `<bdi>${esc(x)}</bdi>`).join(' · ')}</div></div>
        <span class="pill ${r.result}">${RESULT[r.result] || r.result}</span>
      </div>`;
  };
  const shown = rows.slice(0, 600);
  const body = tlGroupHTML(shown.map((x) => ({ t: x.t, html: grid ? card(x) : row(x) })));
  g.innerHTML = tlBanner() + (!rows.length ? (grid ? empty.replace('class="empty"', 'class="empty" style="grid-column:1/-1"') : `<div class="inbox hist" style="grid-column:1/-1">${empty}</div>`)
    : grid ? body : `<div class="inbox hist" style="grid-column:1/-1">${body}</div>`);
  for (const el of $$('[data-cover]', g)) coverURL(el.dataset.cover).then((u) => { if (u) el.innerHTML = grid ? `<img src="${u}" alt="" loading="lazy">` : `<img src="${u}" alt="" style="width:100%;height:100%;object-fit:contain">`; });
  const seen = new Set();
  for (const { it } of rows.slice(0, 120)) if (it.model) { const p = M.cur(it.model).path; if (!seen.has(p)) { seen.add(p); refreshThumb(p); } }
  scrubOn();
}

/* ================= statistics + cost (src/stats.js) ================= */
// Bambu's records with the user's own corrections on top (result / time / weight edited in a
// print's details), plus prints logged by hand, so stats agree with the rest of the app
function statsPrints() {
  const byKey = new Map(), manual = [];
  for (const m of Object.values(lib.data.models || {})) for (const p of m.prints || []) {
    if (p.key) byKey.set(p.key, p);
    else manual.push({ key: 'manual-' + p.id, result: p.result, minutes: +p.minutes || 0, grams: +p.grams || 0, start: p.at || p.date || '', printer: p.printer || '', title: m.name, filaments: p.material && p.grams ? [{ type: p.material, color: p.color || '', grams: +p.grams }] : [] });
  }
  const out = [];
  for (const e of (S.sync && S.sync.prints) || []) {
    if (!e || !e.key || e.result === 'running') continue;
    const mp = byKey.get(e.key) || (e.aliasKeys || []).map((k) => byKey.get(k)).find(Boolean);
    const r = entryResult(e);
    out.push({ ...e, result: mp && mp.result ? mp.result : r === 'unknown' ? 'partial' : r, ...(mp && +mp.minutes ? { minutes: +mp.minutes } : {}), ...(mp && +mp.grams ? { grams: +mp.grams } : {}) });
  }
  return out.concat(manual);
}
const isStatsView = () => S.view === 'stats' && !S.tag && S.folder == null;
function renderStatsView() {
  renderStats($('#grid'), {
    prints: statsPrints(),
    printers: (S.sync && S.sync.printers) || {},
    options: S.costOpts || {},
    save: async (patch) => {
      try {
        if (native) await native.sync.setConfig({ options: patch });
        else { lib.data.prefs = { ...(lib.data.prefs || {}), cost: { ...(lib.data.prefs?.cost || {}), ...patch } }; lib.save(); }
        S.costOpts = { ...(S.costOpts || {}), ...patch };
        toast(_t('המחירים נשמרו'));
      } catch (e) { toast(_t('השמירה נכשלה: ') + (e && e.message), true); throw e; }
    },
  });
}
// cost of one print run, for the print details (only once prices are set)
function costRow(r) {
  const st = costSettings(S.costOpts);
  if (!r || !hasPrices(st)) return '';
  const c = costOfPrint(r, st);
  const fmt = (v) => money(v, 2, st.currency);
  if (c.noData) return _t`<dt>עלות</dt><dd>${c.total ? fmt(c.total) + ' ' : ''}<span style="color:var(--ink3)">(${c.total ? _t('ללא נתוני משקל — רק חשמל') : _t('ללא נתוני משקל')})</span></dd>`;
  if (!c.total) return '';
  return _t`<dt>עלות</dt><dd>${fmt(c.total)} <span style="color:var(--ink3)">(${fmt(c.filamentCost)} פילמנט · ${fmt(c.powerCost)} חשמל)</span>${c.unpriced.length ? ' <span class="badge" title="' + esc(_t('לחלק מהפילמנט אין מחיר')) + '">' + _t('חלקי') + '</span>' : c.estimated ? ' <span class="badge" title="' + esc(_t('חלק מהפילמנט תומחר לפי מחיר כללי לסוג, לא לפי הצבע שלו')) + '">' + _t('משוער') + '</span>' : ''}</dd>`;
}

/* ---------- slice data of a print (src/slice.js) ----------
   Best source first: the .gcode.3mf the printer was sent (when downloaded), then Bambu's cloud record.
   The model's project / MakerWorld file is shown apart, as "profile", never as what was printed. */
const syncEntry = (key) => (key ? ((S.sync && S.sync.prints) || []).find((e) => e && (e.key === key || (e.aliasKeys || []).includes(key))) || null : null);
const fileSlice = (path) => (path && lib.data.files[path] && lib.data.files[path].meta && lib.data.files[path].meta.slice) || null;
const slicedPath = (e) => (e && e.modelFile && /\.gcode\.3mf$/i.test(e.modelFile) ? e.modelFile : '');
function runSlice(e, m) {
  const sp = slicedPath(e);
  const prof = m ? M.cur(m).path : '';
  return printSlice(e || {}, { sliced: fileSlice(sp), profile: prof && prof !== sp && fileKind(prof) !== 'stl' ? fileSlice(prof) : null });
}
// files read before the app kept slice data: read once when their print is opened (never in the background)
const sliceTried = new Set();
async function ensureSlices(paths, redraw) {
  let changed = false;
  for (const p of new Set(paths.filter(Boolean))) {
    const rec = lib.data.files[p];
    if (!rec || !rec.meta || 'slice' in rec.meta || fileKind(p) === 'stl' || isArchived(p) || sliceTried.has(p)) continue;
    sliceTried.add(p);
    try {
      const meta = read3MFMeta(await (await lib.getFile(p)).arrayBuffer());
      if (meta && !meta.error) { rec.meta = { ...rec.meta, slice: meta.slice || null }; changed = true; }
    } catch (err) { console.warn('slice data', p, err); }
  }
  if (changed) { lib.save(); redraw(); }
}
const sliceLabels = () => ({ printer: _t('מדפסת'), nozzles: _t('קוטר נחיר'), layer: _t('גובה שכבה'), infill: _t('מילוי'), infillPattern: _t('דפוס מילוי'), walls: _t('קירות'), supports: _t('תמיכות'), supportType: _t('סוג תמיכות'), bed: _t('פלטה'), nozzleTemp: _t('טמפרטורת נחיר'), bedTemp: _t('טמפרטורת מגש'), filaments: _t('פילמנט'), estMin: _t('זמן משוער'), grams: _t('משקל') });
const sliceSource = (src) => ({ sliced: _t('מהקובץ הפרוס שנשלח למדפסת'), cloud: _t('מרשומת ההדפסה ב-Bambu') }[src] || '');
function sliceVal(k, v, d) {
  if (k === 'filaments') return v.map((f) => `<span class="fil">${f.color ? `<span class="swatch" style="background:${esc(f.color)}"></span>` : ''}<span>${esc(f.type || '?')}</span>${f.grams ? `<span class="ltr" style="color:var(--ink3)">${+(+f.grams).toFixed(1)}g</span>` : ''}${f.purgeGrams != null ? _t`<span class="ltr" style="color:var(--ink3)">(ניקוי ${+(+f.purgeGrams).toFixed(1)}g)</span>` : ''}${f.nozzle ? _t`<span class="badge">נחיר ${f.nozzle}</span>` : ''}</span>`).join('');
  if (k === 'nozzles') return `<span class="ltr">${v.map((n) => esc(n) + ' mm').join(' · ')}</span>`;
  if (k === 'layer') return `<span class="ltr">${esc(v)} mm</span>`;
  if (k === 'supports') return v ? _t('כן') + (d && d.supportType ? ` <span class="ltr" style="color:var(--ink3)">${esc(d.supportType)}</span>` : '') : _t('לא');
  if (k === 'bed') return esc(bedName(v));
  if (k === 'nozzleTemp' || k === 'bedTemp') return `<span class="ltr">${esc(v)}°</span>`;
  if (k === 'estMin') return fmtDur(v * 60);
  if (k === 'grams') return `<span class="ltr">${+(+v).toFixed(1)} g</span>`;
  return `<span class="ltr">${esc(v)}</span>`;
}
const SLICE_ROWS = ['printer', 'nozzles', 'layer', 'infill', 'infillPattern', 'walls', 'supports', 'bed', 'nozzleTemp', 'bedTemp', 'filaments', 'grams'];
function sliceRows(vals) {
  const L = sliceLabels();
  return SLICE_ROWS.filter((k) => vals[k] != null && vals[k] !== '' && !(Array.isArray(vals[k]) && !vals[k].length)).map((k) => `<dt>${L[k]}</dt><dd>${sliceVal(k, vals[k], vals)}</dd>`).join('');
}
// estimated vs actual time of one print
function estVsActual(ps) {
  if (!ps.estMin) return '';
  if (!ps.actualMin) return _t`<dt>זמן משוער</dt><dd>${fmtDur(ps.estMin * 60)}</dd>`;
  const pct = Math.round(((ps.actualMin - ps.estMin) / ps.estMin) * 100);
  return _t`<dt>זמן</dt><dd>משוער ${fmtDur(ps.estMin * 60)} · בפועל ${fmtDur(ps.actualMin * 60)} <span class="ltr" style="color:var(--ink3)">(${pct > 0 ? '+' : ''}${pct}%)</span></dd>`;
}
// the slice data of one print run, folded (print details)
function sliceDetails(e, m) {
  if (!e) return '';
  const ps = runSlice(e, m);
  const thumb = ps.values.thumb && lib.thumbURLs.get(slicedPath(e) + (ps.plate ? '#' + ps.plate : '')) || (ps.source === 'sliced' && lib.thumbURLs.get(slicedPath(e)));
  const body = ps.source === 'none' ? _t('<div class="hint">אין נתוני פריסה להדפסה הזו</div>')
    : `${thumb ? `<img class="slice-thumb" src="${thumb}" alt="">` : ''}<dl class="kv">${sliceRows(ps.values)}${estVsActual(ps)}</dl>
      <div class="hint">${esc(sliceSource(ps.source))}${ps.source === 'cloud' ? _t(' · בלי הקובץ הפרוס: גובה שכבה, מילוי ותמיכות לא ידועים') : ''}</div>`;
  const prof = ps.profile && ps.source !== 'sliced' ? sliceRows(ps.profile) : '';
  return _t`<details class="slice-d"><summary>נתוני פריסה${ps.source !== 'none' ? ` · ${esc(sliceSource(ps.source))}` : ''}</summary>${body}
    ${prof ? _t`<details class="slice-d slice-prof"><summary>הגדרות הפרופיל בקובץ המודל (לא בהכרח מה שהודפס)</summary><dl class="kv">${prof}</dl></details>` : ''}</details>`;
}
// failed vs successful print of the same design: the settings that differ (shown as they are, no advice)
function compareHTML(runs, m) {
  const groups = new Map();
  for (const r of runs) {
    if (!r.entry) continue;
    const pl = +r.plate || +r.entry.plate || 0;
    if (!groups.has(pl)) groups.set(pl, []);
    groups.get(pl).push({ result: r.result, t: r.t, plate: pl, slice: runSlice(r.entry, m) });
  }
  let c = null;
  for (const list of groups.values()) { const x = failVsSuccess(list); if (x && (!c || x.fail.t > c.fail.t)) c = x; }
  if (!c) return '';
  const L = sliceLabels();
  const day = (t) => { try { return new Date(t).toLocaleDateString(loc(), { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; } };
  const cloudOnly = c.fail.slice.source === 'cloud' || c.ok.slice.source === 'cloud';
  const head = `<div class="hint" style="margin:0 0 6px">${groups.size > 1 && c.fail.plate ? _t`פלטה ${c.fail.plate} · ` : ''}${RESULT[c.fail.result]} <bdi>${day(c.fail.t)}</bdi> ↔ ${RESULT.ok} <bdi>${day(c.ok.t)}</bdi></div>`;
  const body = !c.compared ? _t('<div class="hint">אין מספיק נתוני פריסה כדי להשוות בין ההדפסות</div>')
    : !c.rows.length ? _t('<div class="hint">כל ההגדרות הידועות זהות בשתי ההדפסות</div>')
    : _t`<table class="slice-cmp"><thead><tr><th></th><th>${RESULT[c.fail.result]}</th><th>הצליחה</th></tr></thead><tbody>${c.rows.map((r) => `<tr><th>${L[r.field]}</th><td>${sliceVal(r.field, r.a, c.fail.slice.values)}</td><td>${sliceVal(r.field, r.b, c.ok.slice.values)}</td></tr>`).join('')}</tbody></table>`;
  return _t`<div class="section-title">מה שונה בין הדפסה שנכשלה להדפסה שהצליחה</div>${head}${body}${cloudOnly && c.compared ? _t('<div class="hint">חלק מהנתונים מרשומת Bambu בלבד (בלי הקובץ הפרוס), אז לא כל ההגדרות ידועות</div>') : ''}`;
}

function renderGrid() {
  if (!((S.view === 'ok' || S.view === 'fail' || S.view === 'history') && !S.tag && S.folder == null)) { scrubOff(); $('#grid').classList.remove('tl-month', 'tl-year'); dpopClose(); }
  if (S.view === 'inbox' && !S.tag && S.folder == null) { $('#grid').classList.remove('selecting'); S.visible = []; renderInbox(); return; }
  if (S.view === 'history' && !S.tag && S.folder == null) { $('#grid').classList.remove('selecting'); S.visible = []; renderHistory(); return; }
  if ((S.view === 'ok' || S.view === 'fail') && !S.tag && S.folder == null) { renderItems(S.view); return; }
  if (isStatsView()) { $('#grid').classList.remove('selecting'); S.visible = []; renderStatsView(); return; }
  if (isDupsView()) { $('#grid').classList.remove('selecting'); S.visible = []; renderDups(); return; }
  if (isMineView()) { renderMine(); return; }
  const list = filtered();
  const entries = gridEntries(list);
  S.visible = list.map((m) => m.id);
  const g = $('#grid');
  g.classList.toggle('selecting', S.selected.size > 0);
  if (!list.length) {
    g.innerHTML = M.list().length
      ? _t`<div class="empty" style="grid-column:1/-1"><b>אין תוצאות</b>נסה חיפוש אחר או נקה את הסינון.</div>`
      : MOBILE && native.deviceFiles
      ? _t`<div class="empty" style="grid-column:1/-1"><b>אין עדיין קבצים</b>אפשר להוסיף קבצי STL או 3MF מהמכשיר.<div style="margin-top:12px"><button class="btn primary" data-devfiles>${I.plus}הוסף קבצים מהמכשיר</button></div></div>`
      : _t`<div class="empty" style="grid-column:1/-1"><b>התיקייה ריקה</b>גרור לכאן קבצי STL או 3MF, או שמור אותם לתיקייה ולחץ „רענן”.</div>`;
    return;
  }
  g.innerHTML = entries.map(cardHTML).join('');
  for (const { m, plate } of entries) {
    const p = M.cur(m).path;
    if (M.rec(p).thumb && !lib.thumbURLs.has(plate ? p + '#' + plate.id : p)) refreshThumb(p);
  }
}

/* ================= duplicate files (src/dups.js) ================= */
// same bytes under another name or folder, found by content hash (never by name). Files are read only while
// this view is open, only when their size matches another file's, and only once per version (the hash is
// kept in library.json). Nothing is deleted or moved by itself: "Move to trash" asks first, naming the file.
const isDupsView = () => S.view === 'dups' && !S.tag && S.folder == null;
const canReveal = () => !!(native && native.fs && native.fs.reveal);
const canTrash = () => !!(native && native.fs && native.fs.trash);
// the sidebar count: known only once every candidate has a hash (nothing is read for it)
function dupCount() {
  if (!lib || !lib.data) return '';
  if (lib.dupPending().length) return S.dupRun ? '…' : '';
  return lib.dupGroups().length || '';
}
function dupGroupsShown() {
  const terms = S.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const gs = lib.dupGroups();
  return terms.length ? gs.filter((g) => g.files.some((f) => terms.every((t) => f.path.toLowerCase().includes(t)))) : gs;
}
async function runDups() {
  if (S.dupRun || !lib.dupPending().length) return;
  const gen = (S.dupGen = (S.dupGen || 0) + 1);
  S.dupRun = true;
  setProgress(_t('מחפש כפילויות…'), 0);
  let r = null;
  try {
    r = await lib.hashDuplicates({
      cancelled: () => !isDupsView() || gen !== S.dupGen,
      progress: (i, n) => { if (isDupsView()) setProgress(_t`מחפש כפילויות… ${i}/${n}`, i / n); },
    });
  } catch (e) { toast(_t('בדיקת הכפילויות נכשלה: ') + cleanErr(e), true); }
  S.dupRun = false;
  setProgress(null);
  if (r && r.failed) toast(_t`${r.failed} קבצים לא נקראו`, true);
  renderSidebar();
  if (isDupsView()) { renderToolbar(); renderGrid(); }
}
function renderDupsToolbar() {
  const n = lib.dupPending().length ? null : dupGroupsShown().length;
  $('#toolbar').innerHTML = `<span class="title">${esc(_t('כפילויות'))}</span>${n != null ? `<span>${esc(n === 1 ? _t('קבוצה אחת') : _t`${n} קבוצות`)}</span>` : ''}
    ${S.q ? _t('<button class="btn small ghost" data-clear>נקה סינון</button>') : ''}
    <span id="prog" class="progress"></span>`;
  if (S.progress) setProgress(S.progress.label, S.progress.frac);
}
function modelOfPath(path) { return M.list().find((m) => m.versions.some((v) => v.path === path)) || null; }
function renderDups() {
  const g = $('#grid');
  const waiting = lib.dupPending().length;
  const gs = waiting ? [] : dupGroupsShown();
  const head = `<div class="dups-head">${esc(_t('קבצים עם תוכן זהה בשמות או בתיקיות שונים. הזיהוי לפי התוכן בלבד, לא לפי השם. שום קובץ לא נמחק או מוזז בלי שתבקש.'))}</div>`;
  let body;
  if (waiting) body = `<div class="empty"><b>${esc(_t('מחפש כפילויות…'))}</b>${esc(_t`בודק ${waiting} קבצים באותו גודל`)}</div>`;
  else if (!gs.length) body = `<div class="empty"><b>${esc(S.q ? _t('אין תוצאות') : _t('לא נמצאו כפילויות'))}</b>${esc(S.q ? _t('נסה חיפוש אחר או נקה את הסינון.') : _t('אין בספרייה שני קבצים עם תוכן זהה.'))}</div>`;
  else body = gs.map((grp) => `<div class="dgroup" data-hash="${esc(grp.hash)}">
      <div class="dg-head"><b>${esc(_t`${grp.files.length} עותקים`)}</b><span><bdi>${fmtBytes(grp.size)}</bdi> ${esc(_t('כל אחד'))}</span></div>
      ${grp.files.map((f) => { const m = modelOfPath(f.path); return `<div class="irow drow" data-dpath="${esc(f.path)}">
        <div class="ii"><div class="it">${brk(baseName(f.path))}</div>
          <div class="isub"><bdi>${esc(dispPath(dirName(f.path) || _t('תיקייה ראשית')))}</bdi> · <bdi>${fmtBytes(f.size)}</bdi> · <bdi>${esc(fmtDate(new Date(f.mtime).toISOString()))}</bdi></div></div>
        <div class="dacts">
          ${m ? `<button class="btn small ghost" data-dupopen="${esc(m.id)}">${esc(_t('פתח'))}</button>` : ''}
          ${canReveal() ? `<button class="btn small ghost" data-dupreveal>${I.folder}${esc(_t('הצג בתיקייה'))}</button>` : ''}
          ${canTrash() ? `<button class="btn small ghost danger" data-duptrash>${esc(_t('העבר לאשפה'))}</button>` : ''}
        </div></div>`; }).join('')}
    </div>`).join('');
  g.innerHTML = `<div class="dups" style="grid-column:1/-1">${head}${body}</div>`;
  if (waiting) runDups();
}
function onDupsClick(e) {
  const op = e.target.closest('[data-dupopen]');
  if (op) { S.openPlate = 0; openModal(op.dataset.dupopen); return true; }
  const row = e.target.closest('[data-dpath]');
  if (!row) return false;
  const path = row.dataset.dpath;
  if (e.target.closest('[data-dupreveal]')) { native.fs.reveal(path).catch((er) => toast(cleanErr(er), true)); return true; }
  if (e.target.closest('[data-duptrash]')) { trashDup(path); return true; }
  return true;
}
async function trashDup(path) {
  const ok = await dialog(_t('להעביר לאשפה?'), `${esc(_t('הקובץ יועבר לאשפה של המערכת (אפשר לשחזר אותו משם):'))}<br><bdi class="mono">${esc(dispPath(path))}</bdi>`, [
    { label: _t('העבר לאשפה'), value: true, danger: true },
    { label: _t('ביטול'), value: false },
  ]);
  if (!ok) return;
  try { await native.fs.trash(path); } catch (e) { toast(cleanErr(e), true); return; }
  toast(_t('הקובץ הועבר לאשפה'));
  await rescan(false, true);
}

/* ================= my MakerWorld models (designs the user published) ================= */
const isMineView = () => S.view === 'mine' && !S.tag && S.folder == null && !!(native && native.makerworld);
const mwOk = () => !!(S.mw && S.mw.res && S.mw.res.ok);
// the view reloads the next time it is shown (or now, when it is open)
// S.mwGen goes up on every reset, so an answer that was already on its way for the old user is dropped
function mwReset() { S.mw = null; S.mwGen = (S.mwGen || 0) + 1; if (!lib || !$('#side')) return; renderSidebar(); if (isMineView()) { renderToolbar(); renderGrid(); } }
async function loadMine(refresh) {
  if (!native || !native.makerworld || (S.mw && S.mw.loading)) return;
  const gen = S.mwGen || 0;
  S.mw = { loading: true, res: S.mw && S.mw.res };
  if (isMineView()) { renderToolbar(); renderGrid(); }
  let res;
  try { res = await native.makerworld.mine({ refresh: !!refresh }); } catch { res = null; }
  if (gen !== (S.mwGen || 0)) return;
  S.mw = { loading: false, res: res || { ok: false, code: 'network' } };
  renderSidebar();
  if (isMineView()) { renderToolbar(); renderGrid(); }
}
function mineNav(nav) {
  if (!native || !native.makerworld) return '';
  return `<h4>MakerWorld</h4>${nav(['mine', _t('המודלים שלי'), I.cube, mwOk() ? S.mw.res.designs.length : ''])}`;
}
function mineList() {
  if (!mwOk()) return [];
  const terms = S.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const t = (d) => Date.parse(d.published || '') || 0;
  return (S.mw.res.designs || [])
    .filter((d) => { const hay = [d.title, ...(d.tags || [])].join(' ').toLowerCase(); return terms.every((x) => hay.includes(x)); })
    .sort((a, b) => t(b) - t(a));
}
// how many times the user printed each design (cloud prints carry designId; instances match by profileId)
function myPrintCounts() {
  const byDesign = new Map(), byProfile = new Map();
  for (const e of (S.sync && S.sync.prints) || []) {
    if (e.designId && String(e.designId) !== '0') byDesign.set(String(e.designId), (byDesign.get(String(e.designId)) || 0) + 1);
    else if (e.profileId && String(e.profileId) !== '0') byProfile.set(String(e.profileId), (byProfile.get(String(e.profileId)) || 0) + 1);
  }
  return (d) => (byDesign.get(String(d.id)) || 0) + (d.instances || []).reduce((a, i) => a + (byProfile.get(String(i.profileId)) || 0), 0);
}
function renderMineToolbar() {
  const ok = mwOk(), loading = S.mw && S.mw.loading;
  const r = ok ? S.mw.res : null;
  $('#toolbar').innerHTML = `
    <span class="title">${_t('המודלים שלי ב-MakerWorld')}</span>${ok ? `<span>${mineList().length} ${_t('מודלים')}</span>` : ''}
    ${S.q ? _t('<button class="btn small ghost" data-clear>נקה סינון</button>') : ''}
    <span id="prog" class="progress"></span>
    <span class="spacer" style="flex:1"></span>
    ${r && r.profileUrl ? `<button class="btn small ghost" data-mwurl="${esc(r.profileUrl)}">${I.ext}${_t('פתח את הפרופיל')}</button>` : ''}
    <button class="btn small" data-mwrefresh ${loading ? 'disabled' : ''}>${loading ? '<span class="spin" style="width:12px;height:12px"></span>' : I.refresh}${_t('רענן')}</button>`;
  if (S.progress) setProgress(S.progress.label, S.progress.frac);
}
const fmtCount = (n) => { try { return new Intl.NumberFormat(loc(), { notation: 'compact', maximumFractionDigits: 1 }).format(+n || 0); } catch { return String(+n || 0); } };
function mineCardHTML(d, printed) {
  const stat = (ic, n, title) => `<span class="mwstat" title="${esc(title)}">${ic}${fmtCount(n)}</span>`;
  return `<div class="card mw" data-mwurl="${esc(d.url || '')}" title="${esc(d.title || '')}">
    <div class="thumbwrap"><div class="thumb">${d.cover ? `<img src="${esc(d.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : `<div class="ph">${I.cube}</div>`}</div></div>
    <div class="badges">${printed ? `<span class="badge accent">${_t`הדפסת ×${printed}`}</span>` : ''}${d.makerLab ? '<span class="badge">MakerLab</span>' : ''}</div>
    <div class="body">
      <div class="name">${esc(d.title || _t('ללא שם'))}</div>
      <div class="sub mwstats">${stat(I.download, d.downloads, _t('הורדות'))}${stat(I.printer, d.prints, _t('הדפסות'))}${stat(I.heart, d.likes, _t('לייקים'))}${stat(I.bookmark, d.collections, _t('שמירות לאוסף'))}</div>
    </div>
  </div>`;
}
function renderMine() {
  const g = $('#grid');
  g.classList.remove('selecting');
  S.visible = [];
  if (!S.mw) { loadMine(false); return; }
  // background syncs re-render the grid: don't wipe a profile link the user is typing
  if (S.mwShown === S.mw && document.activeElement && document.activeElement.id === 'mwprof') return;
  S.mwShown = S.mw;
  const r = S.mw.res;
  const box = (inner) => `<div class="empty mwstate" style="grid-column:1/-1">${inner}</div>`;
  if (!r) { g.innerHTML = box(`<div class="spin" style="margin:0 auto 12px"></div>${_t('טוען את המודלים שלך מ-MakerWorld…')}`); return; }
  const who = (title, text) => box(`<b>${title}</b><div>${text}</div>
    <div class="mwform"><input class="inp ltr" id="mwprof" value="${esc(S.mwProfile || '')}" placeholder="https://makerworld.com/en/@user_…"><button class="btn primary" data-mwsave>${_t('שמור')}</button></div>
    <div style="margin-top:10px"><button class="btn" data-mwlogin>${_t('התחבר ל-Bambu בהגדרות')}</button></div>`);
  if (!r.ok) {
    if (r.code === 'no-user') g.innerHTML = who(_t('צריך לדעת מי אתה ב-MakerWorld'), _t('התחבר לחשבון Bambu בהגדרות, או הדבק כאן את הקישור לפרופיל שלך ב-MakerWorld:'));
    else if (r.code === 'custom-handle') {
      g.innerHTML = who(_t('עוד אי אפשר לזהות שם פרופיל מותאם אישית'), _t('התחבר לחשבון Bambu בהגדרות, או הדבק את הקישור לפרופיל שמסתיים ב-@user_ ומספר:'));
      if (r.profileUrl) $('.mwstate', g).insertAdjacentHTML('beforeend', `<div style="margin-top:10px"><button class="btn" data-mwurl="${esc(r.profileUrl)}">${I.ext}${_t('פתח את הפרופיל שלי ב-MakerWorld')}</button></div>`);
    }
    else {
      // the server answered but refused (4xx, e.g. Cloudflare's 403): not the user's internet. The profile page
      // still opens in the browser, so offer that instead of a dead end.
      const refused = r.code === 'http' && r.status >= 400 && r.status < 500;
      const open = r.profileUrl ? `<button class="btn primary" data-mwurl="${esc(r.profileUrl)}">${I.ext}${_t('פתח את הפרופיל שלי ב-MakerWorld')}</button> ` : '';
      g.innerHTML = box(`<b>${refused ? _t('MakerWorld לא מאפשר כרגע לטעון את המודלים לתוך האפליקציה') : _t('לא הצלחנו להגיע ל-MakerWorld')}</b>
        <div>${refused ? (r.profileUrl ? _t('אפשר לראות אותם בדף הפרופיל שלך בדפדפן.') : _t('נסה שוב מאוחר יותר.')) : _t('בדוק את החיבור לאינטרנט ונסה שוב.')}${r.status ? ` (${esc(r.status)})` : ''}</div>
        <div style="margin-top:12px">${open}<button class="btn" data-mwrefresh>${I.refresh}${_t('נסה שוב')}</button></div>
        ${r.profileUrl ? `<div style="margin-top:16px">${_t('הכפתור לא פותח את הפרופיל שלך? הדבק כאן את הקישור לפרופיל (למשל makerworld.com/en/@השם):')}</div>
        <div class="mwform"><input class="inp ltr" id="mwprof" value="${esc(S.mwProfile || '')}" placeholder="https://makerworld.com/en/@…"><button class="btn" data-mwsave>${_t('שמור')}</button></div>` : ''}`);
    }
    const inp = $('#mwprof', g);
    if (inp) inp.onkeydown = (e) => { if (e.key === 'Enter') saveMwProfile(inp.value); };
    return;
  }
  if (!(r.designs || []).length) {
    g.innerHTML = box(`<b>${_t('עוד לא פרסמת מודלים ב-MakerWorld')}</b>${r.profileUrl ? `<div style="margin-top:12px"><button class="btn" data-mwurl="${esc(r.profileUrl)}">${I.ext}${_t('פתח את הפרופיל')}</button></div>` : ''}`);
    return;
  }
  const list = mineList();
  if (!list.length) { g.innerHTML = _t`<div class="empty" style="grid-column:1/-1"><b>אין תוצאות</b>נסה חיפוש אחר או נקה את הסינון.</div>`; return; }
  const printed = myPrintCounts();
  g.innerHTML = list.map((d) => mineCardHTML(d, printed(d))).join('');
}
async function saveMwProfile(v) {
  v = String(v || '').trim();
  try { await native.sync.setConfig({ options: { mwProfile: v } }); } catch (e) { toast(_t('השמירה נכשלה: ') + (e && e.message), true); return; }
  S.mwProfile = v;
  S.mw = null; S.mwGen = (S.mwGen || 0) + 1;
  loadMine(true);
}
// true when the click was handled here
function onMineClick(e) {
  const t = e.target;
  if (t.closest('[data-mwsave]')) { saveMwProfile(($('#mwprof') || {}).value); return true; }
  if (t.closest('[data-mwlogin]')) { printerDialog(); return true; }
  if (t.closest('[data-mwrefresh]')) { loadMine(true); return true; }
  const u = t.closest('[data-mwurl]');
  if (u) { if (u.dataset.mwurl) native.openUrl(u.dataset.mwurl); return true; }
  return !!t.closest('.mwstate');
}

function quickLog(m, result, forPlate) {
  const vp = M.cur(m).path;
  const plates = platesOf(m);
  const pst = plateStatus(m);
  const plateNo = forPlate || (plates.length > 1 ? (plates.find((x) => pst[x.id] !== 'ok') || plates[0]).id : '');
  const p = { id: uid(), at: new Date().toISOString(), date: todayISO(), result, versionPath: vp, plateNo, ...defaultsFor(m, vp, plateNo) };
  m.prints.push(p);
  M.touch(m);
  renderAll();
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = _t`${result === 'ok' ? _t('נרשמה הדפסה מוצלחת') : _t('נרשמה הדפסה שנכשלה')}: ${esc(m.name)}${plateNo ? _t` · פלטה ${plateNo}` : ''} <button class="btn small" style="margin-inline-start:8px;background:transparent;color:inherit">ביטול</button>`;
  $('button', t).onclick = () => { m.prints = m.prints.filter((x) => x.id !== p.id); M.touch(m); renderAll(); t.remove(); };
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), 6000);
}

function onGridClick(e) {
  const ts = e.target.closest('[data-tlset]');
  if (ts) { const [kind, val] = ts.dataset.tlset.split(':'); setDateF({ kind, val }); return; }
  if (e.target.closest('[data-dateclr]')) { setDateF(null); return; }
  if (e.target.closest('[data-devfiles]')) { pickDeviceFiles(); return; }
  if (e.target.closest('[data-tlunmatched]')) { tlDialog(); return; }
  if (e.target.closest('.inbox')) { onInboxClick(e); return; }
  if (isMineView() && onMineClick(e)) return;
  if (isDupsView() && onDupsClick(e)) return;
  const cb = e.target.closest('[data-cloud]');
  if (cb) { e.stopPropagation(); onCloudBtn(cb.dataset.cloud); return; }
  const tl = e.target.closest('[data-tl]');
  if (tl) { e.stopPropagation(); playTimelapse(tl.dataset.tl); return; }
  const itc = e.target.closest('[data-item]');
  const card = e.target.closest('.card');
  if (!card) return;
  const id = card.dataset.id;
  const selecting = id && (e.target.closest('[data-check]') || e.metaKey || e.ctrlKey || e.shiftKey || S.selected.size);
  if (itc && !selecting) { openItem(itc.dataset.item); return; }
  if (!id) return;
  if (selecting) {
    if (e.shiftKey && S.lastSel && S.visible) {
      const a = S.visible.indexOf(S.lastSel), b = S.visible.indexOf(id);
      if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) S.selected.add(S.visible[i]);
    } else if (S.selected.has(id)) S.selected.delete(id);
    else S.selected.add(id);
    S.lastSel = id;
    renderGrid();
    renderBulk();
    return;
  }
  S.openPlate = card.dataset.plate ? +card.dataset.plate : 0;
  openModal(id);
}

/* ================= bulk ================= */
function renderBulk() {
  const n = S.selected.size;
  if (!n) { $('#bulk').innerHTML = ''; return; }
  $('#bulk').innerHTML = _t`<div class="bulkbar"><span class="n">${n} נבחרו</span>
    <button class="btn small" data-b="tag">${I.tag}הוסף תגית</button>
    ${n > 1 ? _t`<button class="btn small" data-b="merge">${I.merge}אחד לגרסאות של מודל אחד</button>` : ''}
    <button class="btn small" data-b="fav">${I.starO}מועדף</button>
    ${native && archiveOn() ? (() => { const ms = [...S.selected].map((i) => lib.data.models[i]).filter(Boolean); const up = ms.filter(hasLocal).length, down = ms.filter((m) => m.versions.some((v) => v.path.startsWith('@gdrive/'))).length;
      return `${up ? _t`<button class="btn small primary" data-b="archive">☁ העלה ל-Drive (${up})</button>` : ''}${down ? _t`<button class="btn small" data-b="restore">החזר מ-Drive (${down})</button>` : ''}`; })() : ''}
    <button class="btn small ghost" data-b="clear">${I.close}</button></div>`;
  $('#bulk').onclick = async (e) => {
    const b = e.target.closest('[data-b]');
    if (!b) return;
    const ids = [...S.selected];
    const models = ids.map((i) => lib.data.models[i]).filter(Boolean);
    if (b.dataset.b === 'clear') S.selected.clear();
    if (b.dataset.b === 'archive') { S.selected.clear(); renderBulk(); await archiveModels(models.filter(hasLocal)); }
    if (b.dataset.b === 'restore') { S.selected.clear(); renderBulk(); for (const m of models) if (m.versions.some((v) => v.path.startsWith('@gdrive/'))) await restoreModel(m); }
    if (b.dataset.b === 'fav') { const on = !models.every((m) => m.favorite); models.forEach((m) => { m.favorite = on; M.touch(m); }); }
    if (b.dataset.b === 'tag') {
      const t = await promptTag();
      if (t) models.forEach((m) => { if (!m.tags.includes(t)) m.tags.push(t); M.touch(m); });
    }
    if (b.dataset.b === 'merge') {
      const ok = await dialog(_t('לאחד למודל אחד?'), _t`${models.length} המודלים יהפכו לגרסאות של „${esc(models[0].name)}”. הקבצים עצמם לא זזים, ואפשר להפריד אותם שוב בכל רגע.`, [{ label: _t('אחד'), value: true, primary: true }, { label: _t('ביטול'), value: false }]);
      if (ok) { mergeModels(models); S.selected.clear(); toast(_t('אוחדו לגרסאות של מודל אחד')); }
    }
    renderAll();
  };
}
function askText(title, placeholder) {
  return new Promise((resolve) => {
    const d = document.createElement('div');
    d.className = 'dialog';
    d.innerHTML = _t`<div class="box"><h3>${esc(title)}</h3><input class="inp ltr" placeholder="${esc(placeholder)}"><div class="actions" style="margin-top:14px"><button class="btn primary" data-ok>אישור</button><button class="btn" data-no>ביטול</button></div></div>`;
    const inp = $('input', d);
    const done = (v) => { d.remove(); resolve(v ? v.trim() : null); };
    $('[data-ok]', d).onclick = () => done(inp.value);
    $('[data-no]', d).onclick = () => done(null);
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(inp.value); if (e.key === 'Escape') done(null); };
    document.body.appendChild(d);
    inp.focus();
  });
}
function promptTag() {
  return new Promise((resolve) => {
    const d = document.createElement('div');
    d.className = 'dialog';
    const all = [...new Set(M.list().flatMap((m) => m.tags))];
    d.innerHTML = _t`<div class="box"><h3>הוסף תגית</h3><input class="inp" list="taglist" placeholder="למשל: מתנות, כלים, PETG" autofocus><datalist id="taglist">${all.map((t) => `<option value="${esc(t)}">`).join('')}</datalist><div class="actions" style="margin-top:14px"><button class="btn primary" data-ok>הוסף</button><button class="btn" data-no>ביטול</button></div></div>`;
    const inp = $('input', d);
    const done = (v) => { d.remove(); resolve(v ? v.trim() : null); };
    $('[data-ok]', d).onclick = () => done(inp.value);
    $('[data-no]', d).onclick = () => done(null);
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(inp.value); if (e.key === 'Escape') done(null); };
    document.body.appendChild(d);
    inp.focus();
  });
}
function mergeModels(models) {
  models = [...models].sort((a, b) => Math.min(...a.versions.map((v) => M.rec(v.path).mtime || 0)) - Math.min(...b.versions.map((v) => M.rec(v.path).mtime || 0)));
  const [target, ...rest] = models;
  if (target.nameAuto) target.name = target.name.replace(/[\s_-]*v\d+$/i, '').trim() || target.name;
  for (const m of rest) {
    target.versions.push(...m.versions);
    target.prints.push(...m.prints);
    for (const t of m.tags) if (!target.tags.includes(t)) target.tags.push(t);
    if (m.notes) target.notes = [target.notes, m.notes].filter(Boolean).join('\n');
    target.favorite = target.favorite || m.favorite;
    delete lib.data.models[m.id];
  }
  target.versions.sort((a, b) => (M.rec(a.path).mtime || 0) - (M.rec(b.path).mtime || 0));
  target.current = target.versions[target.versions.length - 1].path;
  M.touch(target);
}

/* ================= model modal ================= */
// Assembly on a phone: its controls go under the 3D view (a strip of their own) instead of over the model.
// Tablet and desktop keep them in the view, like the plate buttons.
const phoneWidth = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 760px)') : { matches: false };
function placePlates(asm) {
  const pe = $('#plates'), stage = $('#stage');
  if (!pe || !stage) return;
  const below = !!asm && phoneWidth.matches;
  stage.parentElement.classList.toggle('asm-phone', below);
  if (below && pe.parentElement === stage) stage.after(pe);
  else if (!below && pe.parentElement !== stage) stage.insertBefore(pe, stage.querySelector('.tools'));
}
if (phoneWidth.addEventListener) phoneWidth.addEventListener('change', () => { const pe = $('#plates'); if (pe) placePlates(pe.classList.contains('asm')); });
// A row of buttons that scrolls sideways (plates on a phone): fade the side that has more buttons
// out of sight (classes fl / fr, by screen side so it works in RTL and LTR), and bring the chosen one into view.
function scrollHints(pe) {
  if (!pe) return;
  const mark = (row) => {
    const kids = row.children, r = row.getBoundingClientRect();
    if (!kids.length || row.scrollWidth <= row.clientWidth + 1) { row.classList.remove('fl', 'fr'); return; }
    let lo = Infinity, hi = -Infinity;
    for (const k of kids) { const b = k.getBoundingClientRect(); if (b.width) { lo = Math.min(lo, b.left); hi = Math.max(hi, b.right); } }
    row.classList.toggle('fl', lo < r.left - 1);
    row.classList.toggle('fr', hi > r.right + 1);
  };
  const all = () => { mark(pe); pe.querySelectorAll('.prow').forEach(mark); };
  if (!pe._hints) {
    pe._hints = true;
    pe.addEventListener('scroll', (e) => mark(e.target), { capture: true, passive: true });
    window.addEventListener('resize', () => scrollHints($('#plates')), { passive: true });
  }
  const on = pe.querySelector(':scope > .btn.on');
  if (on && pe.scrollWidth > pe.clientWidth + 1) on.scrollIntoView({ block: 'nearest', inline: 'center' });
  requestAnimationFrame(all);
}
let viewer = null;
function openModal(id) {
  S.open = id;
  S.tab = S.tab || 'details';
  S.printForm = null;
  const m = lib.data.models[id];
  S.viewPath = M.cur(m).path;
  const wrap = $('#modal');
  wrap.innerHTML = _t`<div class="modal-wrap" id="mw"><div class="modal">
    <div class="stage" id="stage">
      <div class="overlay" id="ov"><div class="spin"></div></div>
      <div class="dims hidden" id="dims"></div>
      <div class="nav"><button class="btn icon-btn" data-step="-1" title="הקודם">${I.prev}</button><button class="btn icon-btn" data-step="1" title="הבא">${I.next}</button></div>
      <div class="plates hidden" id="plates"></div>
      <div class="tools"><button class="btn small" id="wire" title="רשת">${I.wire}רשת</button><button class="btn small" id="reset" title="מרכז">${I.target}מרכז</button></div>
    </div>
    <div class="info" id="info"></div>
    <button class="btn icon-btn mclose" id="close" title="סגור (Esc)">${I.close}</button>
  </div></div>`;
  $('#mw').addEventListener('mousedown', (e) => { if (e.target.id === 'mw') closeModal(); });
  $('#close').onclick = closeModal;
  $$('[data-step]').forEach((b) => (b.onclick = () => stepModel(+b.dataset.step)));
  try {
    viewer = new Viewer($('#stage'));
    $('#stage').prepend(viewer.renderer.domElement);
  } catch (e) {
    viewer = null;
    $('#ov').innerHTML = _t('אין תמיכה בתלת-ממד (WebGL) בדפדפן הזה');
  }
  $('#wire').onclick = () => viewer && viewer.setWire(!viewer.wire);
  $('#reset').onclick = () => viewer && viewer.resetView();
  // drop a file onto the open model = new version
  const st = $('#stage');
  st.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  $('#mw').addEventListener('drop', (e) => {
    e.preventDefault();
    const f = [...e.dataTransfer.files].find((x) => fileKind(x.name));
    if (f) addVersion(m, f);
  });
  renderInfo();
  loadView(S.viewPath);
}
function closeModal() {
  loadToken++;
  cancelParses('view');
  if (viewer) { viewer.destroy(); viewer = null; }
  S.open = null;
  $('#modal').innerHTML = '';
  renderAll();
}
// Android Back: undo the last thing that is open (a dialog, the 3D view, the menu, the search, a filter,
// a selection), the same as its close button. Returns false when nothing is open, and then the app exits.
// the screens the user went through (list, filter, tag, folder): Back returns to the one before
const screens = [];
const screenNow = () => ({ view: S.view, tag: S.tag, folder: S.folder, src: S.src });
const sameScreen = (a, b) => a.view === b.view && a.tag === b.tag && a.folder === b.folder && a.src === b.src;
function rememberScreen() {
  const cur = screenNow();
  if (!screens.length || !sameScreen(screens[screens.length - 1], cur)) screens.push(cur);
  if (screens.length > 30) screens.shift();
}
function goBack() {
  if (dpopClose()) return true;
  const ds = [...document.querySelectorAll('.dialog')];
  const d = ds[ds.length - 1];
  if (d) {
    const b = d.querySelector('[data-close]') || d.querySelector('[data-no]');
    if (b) b.click();
    else d.dispatchEvent(new MouseEvent('click', { bubbles: true })); // a plain dialog closes on its backdrop
    if (d.isConnected) d.remove();
    return true;
  }
  if (S.open) {
    const asm = document.querySelector('#asm-on[aria-pressed="true"]'); // Assemble on: back to the plates first
    if (asm) { asm.click(); return true; }
    closeModal();
    return true;
  }
  const wb = document.querySelector('#welcome [data-wback]'); // the sign-in code step: back to e-mail + password
  if (wb) { wb.click(); return true; }
  const app = $('#app');
  if (app && app.classList.contains('side-open')) { app.classList.remove('side-open'); return true; }
  const q = $('#q');
  if (q && (S.q || document.activeElement === q)) {
    q.blur();
    if (S.q) { S.q = ''; q.value = ''; renderGrid(); renderToolbar(); }
    return true;
  }
  if (S.selected && S.selected.size) { S.selected.clear(); renderGrid(); renderBulk(); return true; }
  while (screens.length && sameScreen(screens[screens.length - 1], screenNow())) screens.pop();
  if (screens.length) {
    const p = screens.pop();
    S.view = p.view; S.tag = p.tag; S.folder = p.folder; S.src = p.src;
    if (lib && lib.data) { lib.data.prefs = { ...(lib.data.prefs || {}), view: p.view }; lib.save(); }
    renderAll();
    return true;
  }
  if (S.tag || S.folder != null || S.src) { S.view = 'all'; S.tag = null; S.folder = null; S.src = null; renderAll(); return true; }
  return false;
}
function stepModel(d) {
  if (!S.open || !S.visible) return;
  const i = S.visible.indexOf(S.open);
  const nid = S.visible[(i + d + S.visible.length) % S.visible.length];
  if (!nid || nid === S.open) return;
  if (viewer) { viewer.destroy(); viewer = null; }
  openModal(nid);
}

let loadToken = 0;
async function loadView(path) {
  const tok = ++loadToken;
  S.viewPath = path;
  const ov = $('#ov');
  if (!ov) return;
  ov.classList.remove('hidden');
  ov.innerHTML = '<div class="spin"></div>';
  $('#dims').classList.add('hidden');
  try {
    const rec = M.rec(path);
    if (rec.missing) throw new Error(_t('הקובץ לא נמצא בתיקייה. אולי נמחק או הוזז מחוץ לתיקייה.'));
    const file = await lib.getFile(path);
    if (file.size > 30e6) ov.innerHTML = _t`<div class="spin"></div><div class="ov-msg">מעבד מודל גדול (${fmtBytes(file.size)})…</div>`;
    const buf = await file.arrayBuffer();
    if (tok !== loadToken || !viewer) return;
    cancelParses('view');
    const parsed = await parseAsync(path, buf, { budget: 3e6 }, 'view');
    if (tok !== loadToken || !viewer) return;
    const plates = parsed.meta.plates || [];
    const bed = parsed.meta.bed || { w: 256, d: 256 };
    const layout = fileKind(path) !== 'stl' && (parsed.meta.plateCount || plates.length || parsed.meta.bed) ? bedLayout(parsed.parts, Math.max(parsed.meta.plateCount || 0, plates.length), bed.w, bed.d) : { ok: false };
    const showPlate = (id) => {
      const parts = id ? parsed.parts.filter((p) => p.plate === id) : parsed.parts;
      const beds = layout.ok ? (id ? [layout.beds.get(id)] : [...layout.beds.values()]) : null;
      const dims = beds ? viewer.showOnBeds(parts, beds) : viewer.show(parts);
      const tri = parts.reduce((a, p) => a + p.positions.length / 9, 0);
      $('#dims').classList.remove('hidden');
      $('#dims').innerHTML = _t`<span class="ltr">${dims.x.toFixed(1)} × ${dims.y.toFixed(1)} × ${dims.z.toFixed(1)} mm</span> · <bdi>${Math.round(parsed.meta.simplified ? (parsed.meta.triangles * tri) / parsed.meta.simplified : tri).toLocaleString(loc())} משולשים</bdi>${parsed.meta.simplified ? _t(' · מוצג מפושט') : ''}`;
      const pe = $('#plates');
      pe.classList.toggle('hidden', plates.length < 2);
      S.viewPlate = id || null;
      const om = lib.data.models[S.open];
      const ps = om ? plateStatus(om) : {};
      pe.classList.remove('asm');
      placePlates(false);
      pe.innerHTML = plates.map((p) => _t`<button class="btn small ${p.id === id ? 'on' : ''}" data-plate="${p.id}" title="${esc(p.name || '')}">פלטה ${p.id}${p.name ? ` · ${esc(p.name)}` : ''}${ps[p.id] === 'ok' ? ' ✓' : ps[p.id] === 'fail' ? ' ✗' : ''}</button>`).join('') + _t`<button class="btn small ${!id ? 'on' : ''}" data-plate="0">הכל</button>`
        + (asmData || bases().length ? _t`<button class="btn small" id="asm-on" aria-pressed="false" title="איך החלקים מהפלטות מתחברים">הרכבה</button>` : '');
      pe.onclick = (e) => {
        const b = e.target.closest('[data-plate]');
        if (b) showPlate(+b.dataset.plate);
        else if (e.target.closest('#asm-on')) { A().on = true; lib.save(); showAsm(reduceMotion ? 1 : 0, !reduceMotion); }
      };
      pe.oninput = pe.onchange = null;
      scrollHints(pe);
      return dims;
    };

    /* ---- assembly: the base plate, and the plates whose parts go into it, animated into place ---- */
    const cutters = parsed.meta.cutters || [];
    const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const partsOf = (pid) => parsed.parts.filter((p) => p.plate === pid);
    // The file's own assembly (Bambu's Assembly view, kept by a cut, a split or a STEP import, checked in
    // parse.js): every object goes to where the file puts it, from any number of plates.
    const asmData = parsed.meta.assembly && parsed.meta.assembly.objects.length > 1 ? parsed.meta.assembly : null;
    // every plate that can go into the base's slots: one object (it moves as one piece) with an edge that
    // fits a slot. All of them can be chosen; fitsInto picks the first ones, one per slot, to start with.
    const fitsAll = (base) => {
      const slots = findSlots(cutters, base);
      if (!slots.length) return [];
      return plates.filter((q) => q.id !== base && (q.objects || 1) === 1 && slots.some((sl) => { const qp = partsOf(q.id); return fitEdge(qp, boxOf(qp), sl); })).map((q) => q.id);
    };
    const fitsInto = (base) => fitsAll(base).slice(0, findSlots(cutters, base).length);
    // Assemble is offered only where the file shows how the parts go together: a plate with slots and
    // plates that fit them. Parts that are glued, stacked or wrapped (no slot) can't be placed from the
    // file, so there is no guessing: no Assemble button at all.
    let asmBases = null;
    const bases = () => (asmBases ??= plates.filter((p) => fitsInto(p.id).length).map((p) => p.id));
    // first time: the plate with slots that other plates fit, with those plates
    const suggest = () => {
      let best = null;
      for (const id of bases()) { const f = fitsInto(id); if (!best || f.length > best.plates.length) best = { base: id, plates: f }; }
      return best || { base: plates.length ? plates[0].id : 0, plates: [] };
    };
    let asmLocal = null;
    const A = () => {
      const r = lib.data.files[path];
      let a = r ? r.assembly : asmLocal;
      if (!a || (!asmData && !bases().includes(a.base))) {
        a = { on: !!(a && a.on), swap: 0, flip: false, z: 0, rot: 0, ...suggest() };
        if (r) r.assembly = a; else asmLocal = a;
      }
      return a;
    };
    const plateName = (pid) => { const p = plates.find((x) => x.id === pid); return _t`פלטה ${pid}` + (p && p.name ? ` · ${p.name}` : ''); };
    // the assembly as a video file (MP4 where the engine records it, else WebM), to send to customers
    const canRecord = typeof MediaRecorder !== 'undefined' && !!pickVideoMime();
    const exportVideo = async (b) => {
      if (!viewer || b.disabled) return;
      const v = viewer, gone = () => viewer !== v || !b.isConnected; // the dialog closed, another model, or Assemble was left
      const pe = $('#plates'), label = b.querySelector('span'), was = label.textContent;
      b.disabled = true;
      pe.classList.add('busy');
      viewer.stopAssembly();
      try {
        const { blob, ext } = await v.recordAssembly({ ...(window.__asmVideoTest || {}), onProgress: (p) => { label.textContent = _t`מקליט ${Math.round(p * 100)}%`; } });
        const name = `${String(path).split('/').pop().replace(/\.(gcode\.)?3mf$/i, '')} - ${_t('הרכבה')}`;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (gone()) return; // checked after the last await: nothing is saved for a view that was closed
        let r;
        if (native && native.saveVideo) r = await native.saveVideo(name, bytes, ext);
        else { // a plain browser: download it
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob); a.download = `${name}.${ext}`;
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 30000);
          r = { ok: true };
        }
        if (r && r.ok) toast(r.gallery ? _t('הסרטון נשמר בגלריה (Movies/PrintLog)') : r.path ? _t`הסרטון נשמר: ${r.path}` : _t('הסרטון מוכן'));
      } catch (e) {
        if (!gone()) toast(_t('לא הצלחנו לייצא את הסרטון'), true);
      } finally {
        if (!gone()) {
          b.disabled = false;
          label.textContent = was;
          pe.classList.remove('busy');
          v.setAssemblyT(1);
          const tr = $('#asm-t'); if (tr) tr.value = 1000;
        }
      }
    };
    // the file's own assembly: the biggest part stays on its plate, every other part flies in from its
    // plate (the plates in a row behind), through a spread-out view, to where the file puts it
    const asmFromData = () => {
      const { anchor, movers } = dataPlan(asmData.objects);
      const partsOfObj = (id) => parsed.parts.filter((p) => p.object === id);
      const rectOf = (pid, box) => (layout.ok ? layout.beds.get(pid) : { x: box.min[0] - 10, y: box.min[1] - 10, w: box.max[0] - box.min[0] + 20, d: box.max[1] - box.min[1] + 20 });
      const baseRect = rectOf(anchor.plate, anchor.box);
      // the other plates in a row behind the anchor's plate; parts on the anchor's plate start where they are
      const others = [...new Set(movers.map((m) => m.plate))].filter((pid) => pid !== anchor.plate);
      const plateBox = (pid) => { const bs = movers.filter((m) => m.plate === pid).map((m) => m.box); return { min: [0, 1, 2].map((k) => Math.min(...bs.map((b) => b.min[k]))), max: [0, 1, 2].map((k) => Math.max(...bs.map((b) => b.max[k]))) }; };
      const sh = startShifts(baseRect, others.map((pid) => rectOf(pid, plateBox(pid))));
      const shifts = new Map(others.map((pid, i) => [pid, sh[i]]));
      const bedShown = new Set();
      const list = movers.map((m) => {
        const own = m.plate === anchor.plate;
        const bed = layout.ok && !own && !bedShown.has(m.plate) ? (bedShown.add(m.plate), layout.beds.get(m.plate)) : null;
        return { parts: partsOfObj(m.id), box: m.box, end: m.end, hover: m.hover, shift: own ? [0, 0] : shifts.get(m.plate), bed };
      });
      return { base: { parts: partsOfObj(anchor.id), bed: layout.ok ? baseRect : null }, movers: list, anchor, plates: others.length + 1 };
    };
    const showAsm = (t = 1, play = false, bar = true) => {
      if (asmData) return showAsmData(t, play, bar);
      const a = A();
      const fit = fitsAll(a.base);
      const ids = a.plates.filter((pid) => fit.includes(pid));
      const plan = planAssembly({ plate: a.base, parts: partsOf(a.base), cutters }, ids.map((pid) => ({ id: pid, parts: partsOf(pid) })), a);
      plan.items = plan.items.filter((it) => it.slot >= 0); // more plates than free slots: the extra ones wait, never stacked
      const rectOf = (pid, box) => (layout.ok ? layout.beds.get(pid) : { x: box.min[0] - 10, y: box.min[1] - 10, w: box.max[0] - box.min[0] + 20, d: box.max[1] - box.min[1] + 20 });
      const baseRect = rectOf(a.base, plan.baseBox);
      const rects = plan.items.map((it) => rectOf(it.id, it.box));
      const shifts = startShifts(baseRect, rects);
      const dims = viewer.showAssembly({ parts: partsOf(a.base), bed: layout.ok ? baseRect : null },
        plan.items.map((it, k) => ({ ...it, parts: partsOf(it.id), bed: layout.ok ? rects[k] : null, shift: shifts[k] })), t);
      S.viewPlate = a.base;
      const slotted = plan.items;
      const status = plan.items.length
        ? plan.items.map((it) => _t`פלטה ${it.id} בחריץ ${it.slot + 1}`).join(' · ')
        : _t('בחרו את הפלטות שנכנסות לבסיס');
      $('#dims').classList.remove('hidden');
      $("#dims").innerHTML = `<span class="ltr">${dims.x.toFixed(1)} × ${dims.y.toFixed(1)} × ${dims.z.toFixed(1)} mm</span> · <span role="status">${esc(status)}</span>`;
      if (!bar) return dims; // a slider is being dragged: keep the controls as they are
      const pe = $('#plates');
      pe.classList.remove('hidden');
      pe.classList.add('asm');
      placePlates(true);
      const tv = Math.round(t * 1000);
      pe.innerHTML = `<div class="prow asm-ctl">`
        + (plan.items.length ? _t`<button class="btn small primary" id="asm-play">${I.play}<span>הרכב</span></button><input type="range" id="asm-t" min="0" max="1000" value="${tv}" aria-label="שלב ההרכבה">` : '')
        + (plan.items.length && canRecord ? `<button class="btn small" id="asm-export" title="${esc(_t('סרטון של ההרכבה, לשליחה ללקוחות'))}">${I.download}<span>${esc(_t('ייצוא סרטון'))}</span></button>` : '')
        + (slotted.length && plan.slots.length > 1 ? _t`<button class="btn small" id="asm-swap" title="כל חלק עובר לחריץ הבא">החלף שיוך</button>` : '')
        + (slotted.length ? _t`<button class="btn small" id="asm-flip" title="הפנים של החלק פונות לצד השני">הפוך צד</button>` : '')
        + `</div><div class="prow asm-pick">`
        + _t`<button class="btn small on" id="asm-on" aria-pressed="true" title="חזרה לתצוגת הפלטות">הרכבה</button>`
        + _t`<label class="asm-base">בסיס<select id="asm-base" aria-label="פלטת הבסיס">${bases().map((id) => `<option value="${id}"${id === a.base ? ' selected' : ''}>${esc(plateName(id))}</option>`).join('')}</select></label>`
        + plates.filter((p) => fit.includes(p.id)).map((p) => { const on = ids.includes(p.id); return `<button class="btn small ${on ? 'on' : ''}" data-asm="${p.id}" aria-pressed="${on}" title="${esc(p.name || '')}">${esc(plateName(p.id))}</button>`; }).join('')
        + `</div>`;
      scrollHints(pe);
      const setPlay = (st) => { const b = $('#asm-play span'); if (b) b.textContent = st === 'run' ? _t('עצור') : st === 'end' ? _t('מההתחלה') : _t('הרכב'); };
      const tick = (tt, finished) => { const r = $('#asm-t'); if (r) r.value = Math.round(tt * 1000); if (finished) setPlay('end'); };
      const redo = () => { lib.save(); showAsm(1); };
      if (t >= 1 && plan.items.length) setPlay('end');
      if (play && plan.items.length) { viewer.playAssembly(tick); setPlay('run'); }
      pe.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.id === 'asm-on') { a.on = false; lib.save(); viewer.stopAssembly(); viewer.recAbort = true; showPlate(a.base); }
        else if (b.id === 'asm-play') {
          if (viewer.asmPlay) { viewer.stopAssembly(); setPlay('stop'); }
          else if (reduceMotion) { const nt = viewer.asmT >= 1 ? 0 : 1; viewer.setAssemblyT(nt); tick(nt, nt >= 1); if (nt < 1) setPlay('stop'); }
          else { viewer.playAssembly(tick); setPlay('run'); }
        } else if (b.id === 'asm-export') exportVideo(b);
        else if (b.id === 'asm-swap') { a.swap = (a.swap + 1) % Math.max(1, plan.slots.length); redo(); }
        else if (b.id === 'asm-flip') { a.flip = !a.flip; redo(); }
        else if (b.dataset.asm) {
          const pid = +b.dataset.asm;
          // one plate per slot: picking one when all slots are taken lets the earliest picked one out
          a.plates = a.plates.includes(pid) ? a.plates.filter((x) => x !== pid) : [...ids, pid].slice(-Math.max(1, plan.slots.length));
          redo();
        }
      };
      pe.oninput = (e) => {
        if (e.target.id === 'asm-t') { viewer.stopAssembly(); const nt = +e.target.value / 1000; viewer.setAssemblyT(nt); setPlay(nt >= 1 ? 'end' : 'stop'); }
      };
      pe.onchange = (e) => {
        if (e.target.id === 'asm-base') {
          a.base = +e.target.value;
          a.plates = fitsInto(a.base);
          a.swap = 0;
          redo();
        }
      };
      return dims;
    };

    const showAsmData = (t = 1, play = false, bar = true) => {
      const a = A();
      const d = asmFromData();
      const dims = viewer.showAssembly(d.base, d.movers, t);
      S.viewPlate = d.anchor.plate;
      $('#dims').classList.remove('hidden');
      $('#dims').innerHTML = `<span class="ltr">${dims.x.toFixed(1)} × ${dims.y.toFixed(1)} × ${dims.z.toFixed(1)} mm</span> · <span role="status">${esc(_t`${d.movers.length + 1} חלקים מ-${d.plates} פלטות`)}</span>`;
      if (!bar) return dims;
      const pe = $('#plates');
      pe.classList.remove('hidden');
      pe.classList.add('asm');
      placePlates(true);
      pe.innerHTML = `<div class="prow asm-ctl">`
        + _t`<button class="btn small primary" id="asm-play">${I.play}<span>הרכב</span></button><input type="range" id="asm-t" min="0" max="1000" value="${Math.round(t * 1000)}" aria-label="שלב ההרכבה">`
        + (canRecord ? `<button class="btn small" id="asm-export" title="${esc(_t('סרטון של ההרכבה, לשליחה ללקוחות'))}">${I.download}<span>${esc(_t('ייצוא סרטון'))}</span></button>` : '')
        + `</div><div class="prow asm-pick">`
        + _t`<button class="btn small on" id="asm-on" aria-pressed="true" title="חזרה לתצוגת הפלטות">הרכבה</button>`
        + `</div>`;
      scrollHints(pe);
      const setPlay = (st) => { const b = $('#asm-play span'); if (b) b.textContent = st === 'run' ? _t('עצור') : st === 'end' ? _t('מההתחלה') : _t('הרכב'); };
      const tick = (tt, finished) => { const r = $('#asm-t'); if (r) r.value = Math.round(tt * 1000); if (finished) setPlay('end'); };
      if (t >= 1) setPlay('end');
      if (play) { viewer.playAssembly(tick); setPlay('run'); }
      pe.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.id === 'asm-on') { a.on = false; lib.save(); viewer.stopAssembly(); viewer.recAbort = true; showPlate(d.anchor.plate); }
        else if (b.id === 'asm-play') {
          if (viewer.asmPlay) { viewer.stopAssembly(); setPlay('stop'); }
          else if (reduceMotion) { const nt = viewer.asmT >= 1 ? 0 : 1; viewer.setAssemblyT(nt); tick(nt, nt >= 1); if (nt < 1) setPlay('stop'); }
          else { viewer.playAssembly(tick); setPlay('run'); }
        } else if (b.id === 'asm-export') exportVideo(b);
      };
      pe.oninput = (e) => {
        if (e.target.id === 'asm-t') { viewer.stopAssembly(); const nt = +e.target.value / 1000; viewer.setAssemblyT(nt); setPlay(nt >= 1 ? 'end' : 'stop'); }
      };
      pe.onchange = null;
      return dims;
    };

    const want = S.openPlate && plates.some((p) => p.id === S.openPlate) ? S.openPlate : plates.length > 1 ? plates[0].id : 0;
    // a file saved in assembly mode reopens assembled, also from a print of one of the assembled plates
    const saved = lib.data.files[path]?.assembly;
    const asmOpen = plates.length > 1 && !!saved?.on && (asmData ? !S.openPlate || asmData.objects.some((o) => o.plate === S.openPlate) : bases().length > 0 && (!S.openPlate || S.openPlate === saved.base || (saved.plates || []).includes(S.openPlate)));
    S.openPlate = 0;
    const dims = asmOpen ? showAsm(1) : showPlate(want);
    ov.classList.add('hidden');
    if (!asmOpen) rec.dims = dims;
    rec.triangles = parsed.meta.triangles || parsed.parts.reduce((a, p) => a + p.positions.length / 9, 0);
    lib.save();
    if (S.tab === 'details') renderInfo();
  } catch (e) {
    if (tok !== loadToken) return;
    ov.innerHTML = _t`<div>${I.cube}<div style="margin-top:8px">לא ניתן להציג את המודל</div><div class="hint">${esc(tx(e.message || String(e)))}</div></div>`;
  }
}

function renderInfo() {
  const m = lib.data.models[S.open];
  if (!m) return;
  const v = M.cur(m);
  const info = $('#info');
  const scrollTop = S.scrollReset ? 0 : $('.info-body', info)?.scrollTop || 0;
  S.scrollReset = false;
  info.innerHTML = _t`
    <div class="info-head">
      <div class="row">
        <input class="name-input" id="mname" value="${esc(m.name)}" aria-label="שם המודל">
        <button class="btn icon-btn ghost" id="mfav" title="מועדף" style="color:var(--accent)">${m.favorite ? I.star : I.starO}</button>
      </div>
      <div class="path mono" title="${esc(S.viewPath)}"><span>${esc(dispPath(S.viewPath))}</span><button class="btn small ghost icon-btn" id="copypath" title="העתק נתיב" style="width:26px;height:26px">${I.copy}</button></div>
    </div>
    <div class="tabs">
      <button class="tab ${S.tab === 'details' ? 'active' : ''}" data-tab="details">פרטים</button>
      <button class="tab ${S.tab === 'prints' ? 'active' : ''}" data-tab="prints">הדפסות<span class="c">${m.prints.length}</span></button>
      <button class="tab ${S.tab === 'versions' ? 'active' : ''}" data-tab="versions">גרסאות<span class="c">${m.versions.length}</span></button>
    </div>
    <div class="info-body">${S.tab === 'details' ? detailsTab(m) : S.tab === 'prints' ? printsTab(m) : versionsTab(m)}</div>`;
  $('.info-body', info).scrollTop = scrollTop;
  bindInfo(m);
}

function settingsKV(p) {
  if (!p) return '';
  const rows = [];
  if (p.printer) rows.push([_t('מדפסת'), esc(p.printer)]);
  if (p.filaments && p.filaments.length) rows.push([_t('פילמנט'), p.filaments.map((f) => `<span class="fil">${f.color ? `<span class="swatch" style="background:${esc(f.color)}"></span>` : ''}<span>${esc(f.type)}</span>${f.grams ? `<span class="ltr" style="color:var(--ink3)">${f.grams.toFixed(1)}g</span>` : ''}</span>`).join('')]);
  if (p.layer) rows.push([_t('גובה שכבה'), `<span class="ltr">${esc(p.layer)} mm</span>`]);
  if (p.infill) rows.push([_t('מילוי'), `<span class="ltr">${esc(p.infill)}</span>`]);
  if (p.walls) rows.push([_t('קירות'), esc(p.walls)]);
  if (p.nozzle || p.bed) rows.push([_t('טמפרטורות'), `<span class="ltr">${p.nozzle ? esc(p.nozzle) + '° nozzle' : ''}${p.nozzle && p.bed ? ' · ' : ''}${p.bed ? esc(p.bed) + '° bed' : ''}</span>`]);
  if (p.plateType) rows.push([_t('פלטה'), esc(p.plateType)]);
  rows.push([_t('תמיכות'), p.supports ? _t('כן') : _t('לא')]);
  if (p.timeSec) rows.push([_t('זמן משוער'), fmtDur(p.timeSec)]);
  if (p.grams) rows.push([_t('משקל'), `<span class="ltr">${p.grams.toFixed(1)} g</span>`]);
  return `<dl class="kv">${rows.map(([k, val]) => `<dt>${k}</dt><dd>${val}</dd>`).join('')}</dl>`;
}

function detailsTab(m) {
  const rec = M.rec(S.viewPath);
  const meta = rec.meta || {};
  const all = [...new Set(M.list().flatMap((x) => x.tags))].filter((t) => !m.tags.includes(t));
  return _t`
    <div class="field"><label>תגיות</label>
      <div class="tag-editor" id="tagbox">${m.tags.map((t) => tagHTML(t, true)).join('')}<input id="tagin" list="alltags" placeholder="${m.tags.length ? '' : _t('הקלד תגית ולחץ Enter')}"><datalist id="alltags">${all.map((t) => `<option value="${esc(t)}">`).join('')}</datalist></div>
    </div>
    <div class="field"><label>הערות</label><textarea class="notes" id="mnotes" rows="4" placeholder="מאיפה הורדתי, למי הדפסתי, מה לשים לב…">${esc(m.notes)}</textarea></div>
    <div class="section-title">קובץ</div>
    <dl class="kv">
      <dt>סוג</dt><dd>${fileKind(S.viewPath) === 'stl' ? 'STL' : fileKind(S.viewPath) === 'gcode3mf' ? _t('3MF פרוס (מוכן להדפסה)') : '3MF'}</dd>
      <dt>גודל</dt><dd>${rec.size ? fmtBytes(rec.size) : '–'}</dd>
      ${rec.dims ? _t`<dt>מידות</dt><dd class="ltr" style="text-align:right">${rec.dims.x.toFixed(1)} × ${rec.dims.y.toFixed(1)} × ${rec.dims.z.toFixed(1)} mm</dd>` : ''}
      <dt>שונה</dt><dd>${rec.mtime ? fmtDate(rec.mtime) : '–'}</dd>
      ${meta.designer ? _t`<dt>מעצב</dt><dd>${esc(meta.designer)}</dd>` : ''}
      ${meta.license ? _t`<dt>רישיון</dt><dd>${esc(meta.license)}</dd>` : ''}
    </dl>
    ${meta.description ? _t`<div class="section-title">תיאור מהקובץ</div><div style="color:var(--ink2);font-size:13px">${esc(meta.description)}</div>` : ''}
    ${meta.print ? _t`<div class="section-title">הגדרות הדפסה מהקובץ</div>${settingsKV(meta.print)}` : ''}
    <div class="section-title">פעולות</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn small" id="dl">${I.download}הורד עותק</button>
      <button class="btn small" id="logprint">${I.plus}רשום הדפסה</button>
      ${native && archiveOn() && !isArchived(M.cur(m).path) ? _t`<button class="btn small" id="toarchive">☁ העבר לארכיון</button>` : ''}
      ${native && m.versions.some((v) => v.path.startsWith('@gdrive/')) ? _t`<button class="btn small" id="restore">החזר לתיקייה</button>` : ''}
    </div>`;
}

function printsTab(m) {
  const list = [...m.prints].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.at || '').localeCompare(a.at || ''));
  const verName = (p) => { const i = m.versions.findIndex((v) => v.path === p); return i >= 0 ? `v${i + 1}` : ''; };
  const plates = platesOf(m);
  const pst = plateStatus(m);
  const sym = { ok: '✓', partial: '◐', fail: '✗' };
  const ents = modelEntries(m);
  const tlOf = (p) => { if (!p.key) return ''; const e = ents.find((x) => x.key === p.key || (x.aliasKeys || []).includes(p.key)); return (e && e.timelapse) || ''; };
  // runs from Bambu with the user's own result on top, for the slice data and the fail/success comparison
  const runs = list.filter((p) => p.key).map((p) => ({ result: p.result, t: Date.parse(p.at || p.date || '') || 0, plate: +p.plateNo || 0, entry: syncEntry(p.key) })).filter((r) => r.entry);
  const paths = runs.map((r) => slicedPath(r.entry)).concat(M.cur(m).path);
  queueMicrotask(() => ensureSlices(paths, () => { if (S.open === m.id && S.tab === 'prints' && !S.printForm) renderInfo(); }));
  return `
    ${plates.length > 1 ? `<div class="plate-sum">${plates.map((p) => _t`<span class="pchip ${pst[p.id] || 'none'}" title="${esc(p.name || '')}">פלטה ${p.id}${p.name ? ` · ${esc(p.name)}` : ''} <b>${sym[pst[p.id]] || '–'}</b></span>`).join('')}</div>` : ''}
    ${S.printForm ? printFormHTML(m) : _t`<button class="btn primary" id="newprint" style="margin-bottom:14px">${I.plus}רשום הדפסה</button>` + mwBtn(mwDesignId(modelEntries(m)), 'margin-bottom:14px;margin-inline-start:8px', 'btn') + studioBtn('btn', 'margin-bottom:14px;margin-inline-start:8px')}
    ${S.printForm ? '' : compareHTML(runs, m)}
    ${list.length ? list.map((p) => _t`
      <div class="print-item">
        <div class="ph"><span class="pill ${p.result}">${RESULT[p.result]}</span><span class="when">${fmtDate(p.date)}</span>${p.plateNo ? _t`<span class="badge accent">פלטה ${esc(p.plateNo)}</span>` : ''}${m.versions.length > 1 && p.versionPath ? `<span class="badge">${verName(p.versionPath)}</span>` : ''}${(p.source ? `<span class="badge" title="${esc(p.printer || '')}">${p.source === 'cloud' ? _t('מהענן') : _t('מהמדפסת')}</span>` : '') + tlRowBtn(tlOf(p))}
          <span class="x"><button class="btn small ghost" data-editprint="${p.id}">ערוך</button><button class="btn small ghost danger" data-delprint="${p.id}">מחק</button></span></div>
        <div class="meta">
          ${p.material ? `<span>${p.color ? `<span class="swatch" style="background:${esc(p.color)}"></span> ` : ''}${esc(p.material)}</span>` : ''}
          ${p.layer ? `<span class="ltr">${esc(p.layer)} mm</span>` : ''}${p.infill ? `<span class="ltr">${esc(p.infill)} infill</span>` : ''}
          ${p.nozzle ? `<span class="ltr">${esc(p.nozzle)}°/${esc(p.bed || '–')}°</span>` : ''}${p.plate ? `<span>${esc(p.plate)}</span>` : ''}
          ${p.minutes ? `<span>${fmtDur(p.minutes * 60)}</span>` : ''}${p.grams ? `<span class="ltr">${esc(p.grams)} g</span>` : ''}
        </div>
        ${p.notes ? `<div class="pn">${esc(p.notes)}</div>` : ''}
        ${p.key ? sliceDetails(syncEntry(p.key), m) : ''}
      </div>`).join('') : (S.printForm ? '' : _t('<div class="hint">עוד לא נרשמו הדפסות. אחרי כל הדפסה רושמים אם הצליחה, ובפעם הבאה יודעים בדיוק עם אילו הגדרות זה עבד.</div>'))}`;
}

function defaultsFor(m, path, plateNo) {
  const p = M.rec(path).meta?.print;
  if (!p) return {};
  const f = (p.filaments && p.filaments[0]) || {};
  const bp = plateNo && p.byPlate && p.byPlate[plateNo];
  if (bp) return { ...defaultsFor(m, path), minutes: bp.timeSec ? Math.round(bp.timeSec / 60) : '', grams: bp.grams ? +bp.grams.toFixed(1) : '' };
  return {
    material: [...new Set((p.filaments || []).map((x) => x.type).filter(Boolean))].join(' + '),
    color: f.color || '',
    layer: p.layer || '', infill: p.infill || '', nozzle: p.nozzle || '', bed: p.bed || '', plate: p.plateType || '',
    minutes: p.timeSec ? Math.round(p.timeSec / 60) : '', grams: p.grams ? +p.grams.toFixed(1) : '',
  };
}

function printFormHTML(m) {
  const f = S.printForm;
  const verOpts = m.versions.map((v, i) => `<option value="${esc(v.path)}" ${v.path === f.versionPath ? 'selected' : ''}>v${i + 1} · ${esc(baseName(v.path))}</option>`).join('');
  const lastOk = [...m.prints].filter((p) => p.result === 'ok').sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
  return _t`<div class="print-form" id="pform">
    <div class="field"><label>תוצאה</label><div class="seg" id="pres">${['ok', 'partial', 'fail', 'cancel'].map((r) => `<button data-v="${r}" class="${f.result === r ? 'on' : ''}">${RESULT[r]}</button>`).join('')}</div></div>
    <div class="form-grid">
      <div><label>תאריך</label><input class="inp" type="date" name="date" value="${esc(f.date)}"></div>
      ${m.versions.length > 1 ? _t`<div><label>גרסה</label><select class="inp" name="versionPath">${verOpts}</select></div>` : platesOf(m).length > 1 ? '' : '<div></div>'}
      ${platesOf(m).length > 1 ? _t`<div><label>פלטה</label><select class="inp" name="plateNo">${platesOf(m).map((p) => _t`<option value="${p.id}" ${+f.plateNo === p.id ? 'selected' : ''}>פלטה ${p.id}${p.name ? ` · ${esc(p.name)}` : ''}</option>`).join('')}</select></div>${m.versions.length > 1 ? '<div></div>' : ''}` : ''}
      <div><label>חומר</label><input class="inp" name="material" value="${esc(f.material || '')}" placeholder="PLA, PETG…"></div>
      <div><label>צבע</label><div style="display:flex;gap:6px"><input type="color" name="color" value="${esc(f.color || '#888888')}" style="width:42px;height:36px;border:1px solid var(--line2);border-radius:8px;background:var(--panel2);padding:2px"><input class="inp" name="colorName" value="${esc(f.colorName || '')}" placeholder="שם הצבע"></div></div>
      <div><label>גובה שכבה (mm)</label><input class="inp ltr" name="layer" value="${esc(f.layer || '')}"></div>
      <div><label>מילוי</label><input class="inp ltr" name="infill" value="${esc(f.infill || '')}" placeholder="15%"></div>
      <div><label>נחיר °C</label><input class="inp ltr" name="nozzle" value="${esc(f.nozzle || '')}"></div>
      <div><label>מגש °C</label><input class="inp ltr" name="bed" value="${esc(f.bed || '')}"></div>
      <div><label>פלטה</label><input class="inp" name="plate" value="${esc(f.plate || '')}" placeholder="Textured PEI…"></div>
      <div><label>זמן (דקות)</label><input class="inp ltr" name="minutes" type="number" min="0" value="${esc(f.minutes || '')}"></div>
      <div><label>משקל (g)</label><input class="inp ltr" name="grams" type="number" min="0" step="0.1" value="${esc(f.grams || '')}"></div>
      <div></div>
      <div class="full"><label>הערות</label><textarea class="notes" name="notes" rows="3" placeholder="מה עבד, מה לא, מה לשנות בפעם הבאה">${esc(f.notes || '')}</textarea></div>
    </div>
    <div class="autofill">${M.rec(f.versionPath).meta?.print ? _t`<button class="btn small" id="fillfile">מלא מהקובץ</button>` : ''}${lastOk ? _t`<button class="btn small" id="filllast">העתק מההדפסה המוצלחת האחרונה</button>` : ''}</div>
    <div class="actions"><button class="btn primary" id="psave">${f.id ? _t('שמור שינויים') : _t('שמור הדפסה')}</button><button class="btn" id="pcancel">ביטול</button></div>
  </div>`;
}

function versionsTab(m) {
  return _t`
    <div class="hint">גרסאות הן קבצים שונים של אותו מודל (למשל אחרי תיקון). לחיצה על גרסה מציגה אותה. אפשר גם לגרור קובץ לחלון כדי להוסיף גרסה.</div>
    <label class="btn small" style="margin-bottom:12px">${I.plus}הוסף גרסה חדשה מקובץ<input type="file" id="addver" accept=".stl,.3mf" hidden></label>
    ${[...m.versions].map((v, i) => ({ v, i })).reverse().map(({ v, i }) => {
      const url = lib.thumbURLs.get(v.path);
      const rec = M.rec(v.path);
      const prints = m.prints.filter((p) => p.versionPath === v.path);
      const ok = prints.filter((p) => p.result === 'ok').length;
      return _t`<div class="ver ${v.path === S.viewPath ? 'viewing' : ''}" data-view="${esc(v.path)}">
        ${url ? `<img src="${url}" alt="">` : `<div class="vt" data-thumb="${esc(v.path)}"></div>`}
        <div class="vi">
          <div class="vn">v${i + 1}${v.path === M.cur(m).path ? _t('<span class="badge accent">נוכחית</span>') : ''}${rec.missing ? _t('<span class="badge" style="color:var(--fail)">חסר</span>') : ''}${prints.length ? _t`<span class="badge">${ok}/${prints.length} הצליחו</span>` : ''}</div>
          <div class="vp mono" title="${esc(v.path)}">${esc(dispPath(v.path))} · ${rec.size ? fmtBytes(rec.size) : ''} · ${rec.mtime ? fmtDate(rec.mtime) : ''}</div>
          <input data-vnote="${esc(v.path)}" value="${esc(v.note || '')}" placeholder="מה השתנה בגרסה הזו?">
        </div>
        <div class="va">
          ${v.path !== M.cur(m).path ? _t`<button class="btn small" data-setcur="${esc(v.path)}">קבע כנוכחית</button>` : ''}
          ${m.versions.length > 1 ? _t`<button class="btn small ghost" data-split="${esc(v.path)}">הפרד</button>` : ''}
        </div>
      </div>`;
    }).join('')}`;
}

function bindInfo(m) {
  const info = $('#info');
  info.onclick = async (e) => {
    const t = e.target;
    const tab = t.closest('[data-tab]');
    if (tab) { S.tab = tab.dataset.tab; S.scrollReset = true; renderInfo(); return; }
    if (t.closest('#mfav')) { m.favorite = !m.favorite; M.touch(m); renderInfo(); return; }
    const mwu = t.closest('[data-mwurl]');
    if (mwu) { native.openUrl(mwu.dataset.mwurl); return; }
    const tlb = t.closest('[data-tl]');
    if (tlb) { playTimelapse(tlb.dataset.tl); return; }
    if (t.closest('[data-studio]')) { openInStudio(m, modelEntries(m)); return; }
    if (t.closest('#copypath')) { navigator.clipboard?.writeText(lib.root.name + '/' + S.viewPath).then(() => toast(_t('הנתיב הועתק'))); return; }
    const rm = t.closest('[data-rmtag]');
    if (rm) { m.tags = m.tags.filter((x) => x !== rm.dataset.rmtag); M.touch(m); renderInfo(); return; }
    if (t.closest('#dl')) { downloadFile(S.viewPath); return; }
    if (t.closest('#toarchive')) { archiveModels([m]); return; }
    if (t.closest('#restore')) { restoreModel(m); return; }
    if (t.closest('#logprint') || t.closest('#newprint')) { startPrintForm(m); return; }
    const ep = t.closest('[data-editprint]');
    if (ep) { const p = m.prints.find((x) => x.id === ep.dataset.editprint); S.printForm = { ...p }; S.tab = 'prints'; S.scrollReset = true; renderInfo(); return; }
    const dp = t.closest('[data-delprint]');
    if (dp) {
      const ok = await dialog(_t('למחוק את רישום ההדפסה?'), '', [{ label: _t('מחק'), value: true, danger: true }, { label: _t('ביטול'), value: false }]);
      if (ok) { m.prints = m.prints.filter((x) => x.id !== dp.dataset.delprint); M.touch(m); renderInfo(); }
      return;
    }
    const seg = t.closest('#pres button');
    if (seg) { collectForm(); S.printForm.result = seg.dataset.v; renderInfo(); return; }
    if (t.closest('#fillfile')) { collectForm(); Object.assign(S.printForm, defaultsFor(m, S.printForm.versionPath)); renderInfo(); return; }
    if (t.closest('#filllast')) {
      collectForm();
      const last = [...m.prints].filter((p) => p.result === 'ok').sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
      const { id, date, result, at, notes, ...rest } = last;
      Object.assign(S.printForm, rest);
      renderInfo();
      return;
    }
    if (t.closest('#pcancel')) { S.printForm = null; renderInfo(); return; }
    if (t.closest('#psave')) { savePrint(m); return; }
    const sc = t.closest('[data-setcur]');
    if (sc) { e.stopPropagation(); m.current = sc.dataset.setcur; M.touch(m); renderInfo(); toast(_t('הגרסה הנוכחית עודכנה')); return; }
    const sp = t.closest('[data-split]');
    if (sp) {
      e.stopPropagation();
      splitVersion(m, sp.dataset.split);
      return;
    }
    const vw = t.closest('[data-view]');
    if (vw && !t.closest('input')) { loadView(vw.dataset.view); renderInfo(); }
  };
  const name = $('#mname');
  name.onchange = () => { const v = name.value.trim(); if (v) { m.name = v; m.nameAuto = false; M.touch(m); } };
  name.onkeydown = (e) => { if (e.key === 'Enter') name.blur(); };
  const notes = $('#mnotes');
  if (notes) notes.oninput = () => { m.notes = notes.value; M.touch(m); };
  const tagin = $('#tagin');
  if (tagin) {
    tagin.onkeydown = (e) => {
      if ((e.key === 'Enter' || e.key === ',') && tagin.value.trim()) {
        e.preventDefault();
        const tg = tagin.value.trim().replace(/^#/, '');
        if (!m.tags.includes(tg)) m.tags.push(tg);
        M.touch(m);
        renderInfo();
        $('#tagin').focus();
      } else if (e.key === 'Backspace' && !tagin.value && m.tags.length) { m.tags.pop(); M.touch(m); renderInfo(); $('#tagin').focus(); }
    };
    tagin.onchange = () => { // datalist pick
      const tg = tagin.value.trim();
      if (tg && [...$('#alltags').options].some((o) => o.value === tg)) { if (!m.tags.includes(tg)) m.tags.push(tg); M.touch(m); renderInfo(); $('#tagin').focus(); }
    };
  }
  for (const inp of $$('[data-vnote]', info)) inp.oninput = () => { const v = m.versions.find((x) => x.path === inp.dataset.vnote); v.note = inp.value; M.touch(m); };
  const addver = $('#addver');
  if (addver) addver.onchange = () => { const f = addver.files[0]; if (f) addVersion(m, f); };
  const psel = $('#pform [name=plateNo]');
  if (psel) psel.onchange = () => { collectForm(); const d = defaultsFor(m, S.printForm.versionPath, +psel.value); S.printForm.minutes = d.minutes ?? S.printForm.minutes; S.printForm.grams = d.grams ?? S.printForm.grams; renderInfo(); };
  const vsel = $('#pform [name=versionPath]');
  if (vsel) vsel.onchange = () => { collectForm(); renderInfo(); };
  for (const p of $$('[data-thumb]', info)) refreshThumb(p.dataset.thumb);
}

function startPrintForm(m) {
  const vp = S.viewPath || M.cur(m).path;
  const plates = platesOf(m);
  const pst = plateStatus(m);
  const plateNo = plates.length > 1 ? (S.viewPlate && plates.some((p) => p.id === S.viewPlate) ? S.viewPlate : (plates.find((p) => pst[p.id] !== 'ok') || plates[0]).id) : '';
  S.printForm = { id: null, date: todayISO(), result: 'ok', versionPath: vp, plateNo, ...defaultsFor(m, vp, plateNo) };
  S.tab = 'prints';
  S.scrollReset = true;
  renderInfo();
}
function collectForm() {
  const f = $('#pform');
  if (!f || !S.printForm) return;
  for (const el of $$('[name]', f)) S.printForm[el.name] = el.value;
  if (S.printForm.color === '#888888' && !S.printForm.colorName) S.printForm.color = S.printForm.color;
}
function savePrint(m) {
  collectForm();
  const f = S.printForm;
  const rec = { ...f, minutes: f.minutes ? +f.minutes : '', grams: f.grams ? +f.grams : '', plateNo: f.plateNo ? +f.plateNo : '' };
  if (!rec.versionPath) rec.versionPath = M.cur(m).path;
  if (f.id) {
    const i = m.prints.findIndex((p) => p.id === f.id);
    m.prints[i] = rec;
  } else {
    rec.id = uid();
    rec.at = new Date().toISOString();
    m.prints.push(rec);
  }
  S.printForm = null;
  M.touch(m);
  renderInfo();
  toast(rec.result === 'ok' ? _t('נרשמה הדפסה מוצלחת') : _t('ההדפסה נרשמה'));
}

async function addVersion(m, file) {
  if (!fileKind(file.name)) { toast(_t('אפשר להוסיף רק STL או 3MF'), true); return; }
  const cur = M.cur(m).path;
  const dir = dirName(cur);
  const kindExt = /\.gcode\.3mf$/i.test(file.name) ? '.gcode.3mf' : file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
  const stem = stripExt(baseName(cur)).replace(/[_ -]v\d+$/i, '');
  const name = `${stem}_v${m.versions.length + 1}${kindExt}`;
  try {
    const r = await lib.importFile(file, dir, name);
    lib.data.files[r.path] = { size: r.size, mtime: r.mtime };
    m.versions.push({ path: r.path, added: new Date().toISOString(), note: '' });
    m.current = r.path;
    M.touch(m);
    toast(_t`נוספה גרסה v${m.versions.length}: ${baseName(r.path)}`);
    S.tab = 'versions';
    await rescan(false);
    if (S.open === m.id) { S.viewPath = r.path; renderInfo(); loadView(r.path); }
  } catch (e) { toast(_t('הוספת הגרסה נכשלה: ') + e.message, true); }
}

function splitVersion(m, path) {
  const v = m.versions.find((x) => x.path === path);
  m.versions = m.versions.filter((x) => x.path !== path);
  if (m.current === path) m.current = m.versions[m.versions.length - 1].path;
  const id = uid();
  const now = new Date().toISOString();
  const moved = m.prints.filter((p) => p.versionPath === path);
  m.prints = m.prints.filter((p) => p.versionPath !== path);
  lib.data.models[id] = { id, name: prettyName(baseName(path)), nameAuto: true, tags: [...m.tags], notes: '', favorite: false, current: path, versions: [v], prints: moved, created: now, updated: now };
  M.touch(m);
  toast(_t('הגרסה הופרדה למודל נפרד'));
  if (S.viewPath === path) loadView(M.cur(m).path);
  renderInfo();
}

async function downloadFile(path) {
  try {
    const f = await lib.getFile(path);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await toBlob(f));
    a.download = baseName(path);
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  } catch (e) { toast(_t('ההורדה נכשלה: ') + e.message, true); }
}

/* ================= go ================= */
try { const t = localStorage.getItem('shelf-theme'); if (t) document.documentElement.dataset.theme = t; } catch { }
window.addEventListener('error', (e) => console.error(e.error || e.message));
boot();
window.__shelf = { S, get lib() { return lib; } };
