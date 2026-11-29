// Slice data of a print: what the slicer was set to (layer, infill, supports, nozzles, plate, filament per
// colour) and its estimates, read from a 3MF or from Bambu's cloud record. Pure (no DOM, no three.js): used by
// src/parse.js when it reads a file, by the print details view and by the unit tests.
//
// Sources, best first (printSlice):
//   1. 'sliced'  the .gcode.3mf the printer was sent (engine.js downloads it): what was really printed
//   2. 'cloud'   Bambu's task record: estimated time (costTime), weight, filament per AMS slot, plate type
//   3. 'profile' the MakerWorld / project 3MF: kept apart, never presented as "what was printed"
// The file's `filament_cost` is never read: a profile's price per kg (often junk), not the user's.

const num = (v) => { const n = parseFloat(Array.isArray(v) ? v[0] : v); return Number.isFinite(n) ? n : null; };
const arr = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
const r2 = (n) => Math.round(n * 100) / 100;
export const hex = (c) => { const h = String(c || '').replace('#', '').toUpperCase(); return /^[0-9A-F]{6}/.test(h) ? '#' + h.slice(0, 6) : ''; };

// plate types: Bambu Studio names (curr_bed_type), cloud / plate_N.json codes (bedType, bed_type)
const BED_NAMES = { textured_plate: 'Textured PEI Plate', cool_plate: 'Cool Plate', supertack_plate: 'Cool Plate (SuperTack)', eng_plate: 'Engineering Plate', hot_plate: 'High Temp Plate', pei_plate: 'PEI Plate' };
const BED_ALIAS = { 'smooth pei plate': 'hot_plate', 'high temp plate': 'hot_plate', 'supertack plate': 'supertack_plate', 'textured cool plate': 'cool_plate' };
export function bedCode(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return '';
  if (BED_NAMES[s]) return s;
  if (BED_ALIAS[s]) return BED_ALIAS[s];
  const hit = Object.entries(BED_NAMES).find(([, n]) => n.toLowerCase() === s);
  return hit ? hit[0] : s.replace(/[^a-z0-9]+/g, '_');
}
export const bedName = (code) => BED_NAMES[code] || code || '';

// <plate> blocks of Metadata/slice_info.config. Studio 1.x project files and every sliced file carry
// prediction / weight / filament used_g; Studio 2.x project files have the header only (no plates).
export function parseSliceInfo(xml) {
  if (!xml) return null;
  const attrs = (s) => { const o = {}; const re = /([\w:]+)\s*=\s*"([^"]*)"/g; let m; while ((m = re.exec(s))) o[m[1]] = m[2]; return o; };
  const ver = /key="X-BBL-Client-Version"\s+value="([^"]*)"/.exec(xml);
  const plates = [];
  const reP = /<plate>([\s\S]*?)<\/plate>/g;
  let m;
  while ((m = reP.exec(xml))) {
    const b = m[1];
    const get = (k) => { const r = new RegExp('<metadata\\s+key="' + k + '"\\s+value="([^"]*)"').exec(b); return r ? r[1] : null; };
    const filaments = [];
    const reF = /<filament\b([^>]*)\/?>/g;
    let f;
    while ((f = reF.exec(b))) filaments.push(attrs(f[1]));
    const sup = get('support_used');
    plates.push({
      index: get('index'), prediction: +get('prediction') || 0, weight: +get('weight') || 0,
      supportUsed: sup == null ? null : sup === 'true',
      nozzles: arr(get('nozzle_diameters') && get('nozzle_diameters').split(/[\s,;]+/)).map(num).filter((n) => n > 0),
      filamentMaps: (get('filament_maps') || '').split(/[\s,;]+/).filter(Boolean).map(Number),
      filaments,
    });
  }
  return { client: ver ? ver[1] : '', plates };
}

// purge (flush) grams of one filament, only when the file itself states them; never estimated
function purgeOf(f) {
  for (const k of Object.keys(f)) if (/(flush|purge|wipe)/i.test(k) && /_g$/i.test(k)) { const n = num(f[k]); if (n != null) return r2(n); }
  return null;
}

// one normalized object for a 3MF: project-level settings + what each sliced plate says
// settings: parsed project_settings.config; info: parseSliceInfo(); plateJsons: { [plateId]: plate_N.json };
// thumbs: ids of the plates that have a Metadata/plate_N.png
export function buildSlice(settings, info, plateJsons, thumbs) {
  const s = settings || {};
  const pj = plateJsons || {};
  const infoPlates = (info && info.plates) || [];
  if (!settings && !infoPlates.length && !Object.keys(pj).length) return null;
  const types = arr(s.filament_type), colors = arr(s.filament_colour);
  const nozzles = arr(s.nozzle_diameter).map(num).filter((n) => n > 0);
  const fmap = arr(s.filament_map).map(Number);
  const two = nozzles.length > 1;
  const filaments = types.map((t, i) => {
    const f = { slot: i + 1, type: String(t || ''), color: hex(colors[i]) };
    if (two && fmap[i] > 0) f.nozzle = fmap[i];
    return f;
  });
  // temperatures: per filament in Studio 1.x; Studio 2.x has one entry per nozzle variant, so only
  // trusted when the list lines up with the filaments
  const perFil = (v) => { const a = arr(v); return a.length === types.length || types.length <= 1 ? a : []; };
  const bedKey = { textured_plate: 'textured_plate_temp', cool_plate: 'cool_plate_temp', eng_plate: 'eng_plate_temp', hot_plate: 'hot_plate_temp', supertack_plate: 'supertack_plate_temp' }[bedCode(s.curr_bed_type)];
  const out = {
    v: 1,
    studio: String(s.version || (info && info.client) || ''),
    printer: String(s.printer_model || (arr(s.printer_settings_id)[0] || '')),
    layer: num(s.layer_height),
    infill: String(arr(s.sparse_infill_density || s.fill_density)[0] || ''),
    infillPattern: String(s.sparse_infill_pattern || s.fill_pattern || ''),
    walls: num(s.wall_loops != null ? s.wall_loops : s.perimeters),
    supports: s.enable_support != null || s.support_material != null ? s.enable_support === '1' || s.support_material === '1' : null,
    supportType: s.enable_support === '1' || s.support_material === '1' ? String(s.support_type || '') : '',
    nozzles,
    bed: bedCode(s.curr_bed_type),
    nozzleTemps: perFil(s.nozzle_temperature).map(num),
    bedTemps: bedKey ? perFil(s[bedKey]).map(num) : [],
    filaments,
    sliced: false,
    plates: {},
  };
  const thumbSet = new Set((thumbs || []).map(Number));
  for (const p of infoPlates) {
    const id = +p.index || 1;
    const fil = p.filaments.map((f) => {
      const slot = +f.id || 0;
      const o = { slot, type: String(f.type || types[slot - 1] || ''), color: hex(f.color || colors[slot - 1]), grams: r2(num(f.used_g) || 0), meters: r2(num(f.used_m) || 0) };
      const pg = purgeOf(f);
      if (pg != null) o.purgeGrams = pg;
      const nz = p.filamentMaps.length ? p.filamentMaps[slot - 1] : fmap[slot - 1];
      if ((p.nozzles.length > 1 || two) && nz > 0) o.nozzle = nz;
      return o;
    });
    const plate = { estSec: p.prediction || 0, grams: r2(p.weight || 0), filaments: fil };
    if (p.supportUsed != null) plate.supportUsed = p.supportUsed;
    if (p.nozzles.length) plate.nozzles = p.nozzles;
    if (plate.estSec || plate.grams || fil.some((f) => f.grams)) out.sliced = true;
    out.plates[id] = plate;
  }
  // plate_N.json (Studio 2.x writes one per plate): its plate type and nozzle win over the project's
  for (const [k, j] of Object.entries(pj)) {
    if (!j || typeof j !== 'object') continue;
    const id = +k;
    const plate = out.plates[id] || (out.plates[id] = {});
    if (j.bed_type) plate.bed = bedCode(j.bed_type);
    const nz = num(j.nozzle_diameter);
    if (nz > 0 && !plate.nozzles) plate.nozzles = nozzles.length > 1 ? nozzles : [r2(nz)];
    // a sliced plate's json lists the filaments it uses (0-based, as Bambu Studio writes them)
    const ids = arr(j.filament_ids).map(Number).filter((n) => n >= 0);
    if (ids.length && !(plate.filaments && plate.filaments.length)) {
      const cols = arr(j.filament_colors);
      plate.filaments = ids.map((i, n) => ({ slot: i + 1, type: String(types[i] || ''), color: hex(cols[n] || colors[i]), grams: 0, meters: 0 }));
    }
  }
  for (const id of thumbSet) (out.plates[id] || (out.plates[id] = {})).thumb = true;
  return out;
}

// the view of one plate (0 / unknown: the first plate that has data): project settings with that plate's own
// values on top. → flat object with the fields compared and shown for a print
export function slicePlate(slice, plateNo) {
  if (!slice) return null;
  const ids = Object.keys(slice.plates || {}).map(Number).sort((a, b) => a - b);
  const pick = plateNo && slice.plates[plateNo] ? plateNo : ids.find((i) => slice.plates[i].estSec || (slice.plates[i].filaments || []).length) || ids[0];
  const p = (pick && slice.plates[pick]) || {};
  const used = p.filaments && p.filaments.length ? p.filaments : null;
  const firstSlot = used ? used[0].slot : 1;
  return {
    plate: pick || 0,
    printer: slice.printer || '',
    layer: slice.layer,
    infill: slice.infill || '',
    infillPattern: slice.infillPattern || '',
    walls: slice.walls,
    supports: slice.supports != null ? slice.supports : p.supportUsed != null ? p.supportUsed : null,
    supportType: slice.supportType || '',
    nozzles: p.nozzles || slice.nozzles || [],
    bed: p.bed || slice.bed || '',
    nozzleTemp: (slice.nozzleTemps || [])[firstSlot - 1] ?? null,
    bedTemp: (slice.bedTemps || [])[firstSlot - 1] ?? null,
    filaments: used || slice.filaments || [],
    estMin: p.estSec ? Math.round(p.estSec / 60) : null,
    grams: p.grams || null,
    thumb: !!p.thumb,
  };
}

// what Bambu's cloud task record says about the print (bambu-cloud.js taskToEntry)
export function cloudSlice(e) {
  if (!e || e.source !== 'cloud') return null;
  return {
    printer: e.printerModel || '',
    bed: bedCode(e.bed),
    filaments: (e.filaments || []).map((f, i) => ({ slot: i + 1, type: String(f.type || ''), color: hex(f.color), grams: +f.grams || 0 })).filter((f) => f.type || f.color || f.grams),
    estMin: +e.estMinutes || null,
    grams: +e.grams || null,
  };
}

const FIELDS = ['printer', 'nozzles', 'layer', 'infill', 'infillPattern', 'walls', 'supports', 'supportType', 'bed', 'nozzleTemp', 'bedTemp', 'filaments', 'estMin', 'grams'];
const known = (v) => v != null && v !== '' && !(Array.isArray(v) && !v.length) && !(typeof v === 'number' && !Number.isFinite(v));

// a print's slice data from the best source. e: print record (S.sync.prints entry);
// sliced: buildSlice() of its .gcode.3mf (null when not downloaded); profile: buildSlice() of the model's
// project / MakerWorld file. → { source, values, from: {field: 'sliced'|'cloud'}, profile, estMin, actualMin }
// `values` never holds profile data.
export function printSlice(e, { sliced = null, profile = null } = {}) {
  const plateNo = +(e && e.plate) || 0;
  const file = sliced ? slicePlate(sliced, plateNo) : null;
  const cloud = cloudSlice(e);
  const values = {}, from = {};
  for (const k of FIELDS) {
    if (file && known(file[k])) { values[k] = file[k]; from[k] = 'sliced'; } else if (cloud && known(cloud[k])) { values[k] = cloud[k]; from[k] = 'cloud'; }
  }
  if (file && file.thumb) values.thumb = true;
  const ts = Date.parse((e && e.start) || ''), te = Date.parse((e && e.end) || '');
  // a real duration only from start/end times (without them Bambu's minutes is the estimate itself)
  const actualMin = te > ts ? Math.round((te - ts) / 60000) : null;
  const source = file ? 'sliced' : Object.keys(values).length ? 'cloud' : 'none';
  return { source, plate: (file && file.plate) || plateNo, values, from, profile: profile ? slicePlate(profile, plateNo) : null, estMin: values.estMin ?? null, actualMin };
}

// comparable form of a field (so "Textured PEI Plate" and "textured_plate" are the same)
function key(k, v) {
  if (!known(v)) return null;
  if (k === 'filaments') return v.map((f) => `${String(f.type || '').trim().toUpperCase()} ${hex(f.color)}`).sort().join(' | ');
  if (k === 'nozzles') return v.map((n) => r2(+n)).join('/');
  if (k === 'bed') return bedCode(v);
  if (k === 'infill') return String(v).replace(/\s+/g, '');
  if (typeof v === 'string') return v.trim().toLowerCase();
  if (typeof v === 'number') return r2(v);
  return v;
}

// the settings that differ between two prints of the same design (estimates are not settings: left out).
// A field counts only when both prints know it from the same kind of source (sliced file vs sliced file,
// cloud vs cloud), so a cloud model code ("X1C") is never "different" from the sliced file's printer name
// ("Bambu Lab X1 Carbon"), and a cloud value is never set against a sliced-file value of any other setting.
export const COMPARE_FIELDS = ['printer', 'nozzles', 'layer', 'infill', 'infillPattern', 'walls', 'supports', 'supportType', 'bed', 'nozzleTemp', 'bedTemp', 'filaments'];
// → [{ field, a, b }]; rows.compared = how many settings both prints know
export function compareSlices(a, b) {
  const rows = [];
  rows.compared = 0;
  if (!a || !b) return rows;
  for (const k of COMPARE_FIELDS) {
    const ka = key(k, a.values[k]), kb = key(k, b.values[k]);
    if (ka == null || kb == null) continue;
    if (!a.from || !b.from || a.from[k] !== b.from[k]) continue;
    rows.compared++;
    if (ka !== kb) rows.push({ field: k, a: a.values[k], b: b.values[k] });
  }
  return rows;
}

// the pair to compare among the runs of one design: the newest failed run that has slice data, and the
// newest successful one (preferring one whose data came from the same kind of source).
// runs: [{ result, t, slice: printSlice() }] → { fail, ok, rows, compared } | null
const FAILED = new Set(['fail', 'cancel', 'partial']);
export function failVsSuccess(runs) {
  const list = (runs || []).filter((r) => r && r.slice && r.slice.source !== 'none').sort((x, y) => (y.t || 0) - (x.t || 0));
  const fail = list.find((r) => FAILED.has(r.result));
  if (!fail) return null;
  const oks = list.filter((r) => r.result === 'ok');
  const ok = oks.find((r) => r.slice.source === fail.slice.source) || oks[0];
  if (!ok) return null;
  const rows = compareSlices(fail.slice, ok.slice);
  // compared 0: nothing both know (e.g. cloud records without filament data)
  return { fail, ok, rows, compared: rows.compared };
}
