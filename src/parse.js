// Parsing of STL and 3MF files (geometry + Bambu/Orca/Prusa metadata)
import { unzipSync, strFromU8 } from 'fflate';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { Matrix4, Vector3 } from 'three';
import { parseSliceInfo, buildSlice } from './slice.js';

const DEFAULT_COLOR = '#c9ced6';

export function fileKind(name) {
  const n = name.toLowerCase();
  if (n.endsWith('.gcode.3mf')) return 'gcode3mf';
  if (n.endsWith('.3mf')) return '3mf';
  if (n.endsWith('.stl')) return 'stl';
  return null;
}

/* ---------------- STL ---------------- */
export function parseSTL(buffer) {
  const geom = new STLLoader().parse(buffer);
  const pos = geom.getAttribute('position').array;
  return { parts: [{ positions: pos instanceof Float32Array ? pos : new Float32Array(pos), color: DEFAULT_COLOR }], meta: {} };
}

/* ---------------- big-model helpers ---------------- */
// growable typed arrays: huge meshes (millions of triangles) never go through plain JS number arrays
class Grow {
  constructor(T, n = 4096) { this.T = T; this.a = new T(n); this.n = 0; }
  need(k) { if (this.n + k > this.a.length) { const b = new this.T(Math.max(this.a.length * 2, this.n + k)); b.set(this.a.subarray(0, this.n)); this.a = b; } }
  push3(x, y, z) { this.need(3); const a = this.a; a[this.n++] = x; a[this.n++] = y; a[this.n++] = z; }
  push(x) { this.need(1); this.a[this.n++] = x; }
  out() { return this.a.slice(0, this.n); }
}

// vertex-clustering decimation: keeps the shape, drops detail, so very heavy models still open smoothly
function decimate(mesh, target) {
  const { verts, tris, paints } = mesh;
  const nt = tris.length / 3;
  if (nt <= target || nt < 5000) return mesh;
  let area = 0, mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < verts.length; i += 3) {
    const x = verts[i], y = verts[i + 1], z = verts[i + 2];
    if (x < mnx) mnx = x; if (y < mny) mny = y; if (z < mnz) mnz = z; if (x > mxx) mxx = x; if (y > mxy) mxy = y; if (z > mxz) mxz = z;
  }
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const ux = verts[b] - verts[a], uy = verts[b + 1] - verts[a + 1], uz = verts[b + 2] - verts[a + 2];
    const vx = verts[c] - verts[a], vy = verts[c + 1] - verts[a + 1], vz = verts[c + 2] - verts[a + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    area += Math.sqrt(cx * cx + cy * cy + cz * cz) / 2;
  }
  let cell = Math.sqrt(area / (target / 2)) || 1;
  const ext = Math.max(mxx - mnx, mxy - mny, mxz - mnz) || 1;
  cell = Math.max(cell, ext / 100000);
  for (let attempt = 0; attempt < 4; attempt++) {
    const K = Math.ceil(ext / cell) + 2;
    const map = new Map();
    const remap = new Uint32Array(verts.length / 3);
    const sum = new Grow(Float64Array, 1 << 16), cnt = new Grow(Uint32Array, 1 << 14);
    for (let i = 0, v = 0; i < verts.length; i += 3, v++) {
      const key = Math.floor((verts[i] - mnx) / cell) + Math.floor((verts[i + 1] - mny) / cell) * K + Math.floor((verts[i + 2] - mnz) / cell) * K * K;
      let id = map.get(key);
      if (id === undefined) { id = cnt.n; map.set(key, id); sum.push3(0, 0, 0); cnt.push(0); }
      sum.a[id * 3] += verts[i]; sum.a[id * 3 + 1] += verts[i + 1]; sum.a[id * 3 + 2] += verts[i + 2]; cnt.a[id]++;
      remap[v] = id;
    }
    const nt2 = new Grow(Uint32Array, Math.min(tris.length, target * 4)), np = paints ? new Grow(Uint8Array, target * 2) : null;
    for (let t = 0; t < tris.length; t += 3) {
      const a = remap[tris[t]], b = remap[tris[t + 1]], c = remap[tris[t + 2]];
      if (a === b || b === c || a === c) continue;
      nt2.push3(a, b, c);
      if (np) np.push(paints[t / 3]);
    }
    if (nt2.n / 3 > target * 1.4 && attempt < 3) { cell *= 1.3; continue; }
    const nv = new Float32Array(cnt.n * 3);
    for (let i = 0; i < cnt.n; i++) { const k = cnt.a[i]; nv[i * 3] = sum.a[i * 3] / k; nv[i * 3 + 1] = sum.a[i * 3 + 1] / k; nv[i * 3 + 2] = sum.a[i * 3 + 2] / k; }
    return { verts: nv, tris: nt2.out(), paints: np ? np.out() : null, decimatedFrom: nt };
  }
  return mesh;
}

/* ---------------- 3MF ---------------- */
function attrs(s) {
  const out = {};
  const re = /([\w:]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(s))) out[m[1]] = m[2];
  return out;
}

function parseTransform(t) {
  const m = new Matrix4();
  if (!t) return m;
  const v = t.trim().split(/\s+/).map(Number);
  if (v.length !== 12 || v.some(isNaN)) return m;
  // 3MF uses row vectors: x' = x*m00 + y*m10 + z*m20 + m30
  m.set(v[0], v[3], v[6], v[9], v[1], v[4], v[7], v[10], v[2], v[5], v[8], v[11], 0, 0, 0, 1);
  return m;
}

function normPath(p) {
  if (!p) return null;
  return p.replace(/^\//, '');
}

// Bambu/Orca "paint_color" (and Prusa "slic3rpe:mmu_segmentation") per-triangle encoding.
// Returns the extruder state of a whole (unsplit) triangle, or the first leaf state for split ones; 0 = default.
function decodePaint(str) {
  if (!str) return 0;
  const nibbles = [];
  for (let i = str.length - 1; i >= 0; i--) {
    const n = parseInt(str[i], 16);
    if (isNaN(n)) return 0;
    nibbles.push(n);
  }
  let idx = 0;
  const readNode = () => {
    if (idx >= nibbles.length) return 0;
    const n = nibbles[idx++];
    const split = n & 3;
    if (split === 0) {
      let state = n >> 2;
      if (state === 3) state = 3 + (idx < nibbles.length ? nibbles[idx++] : 0);
      return state;
    }
    // split triangle: take the most common state among its children (first-level approximation)
    const counts = {};
    for (let c = 0; c <= split; c++) {
      const s = readNode();
      counts[s] = (counts[s] || 0) + 1;
    }
    let best = 0, bestN = -1;
    for (const k in counts) if (counts[k] > bestN) { bestN = counts[k]; best = +k; }
    return best;
  };
  try { return readNode(); } catch { return 0; }
}

function parseModelXml(xml) {
  const objects = new Map();
  const reObj = /<object\b([^>]*)>([\s\S]*?)<\/object>/g;
  let m;
  while ((m = reObj.exec(xml))) {
    const a = attrs(m[1]);
    const body = m[2];
    const obj = { id: a.id, type: a.type || 'model', mesh: null, components: [] };
    const meshStart = body.indexOf('<mesh');
    if (meshStart >= 0) {
      const verts = new Grow(Float32Array, 1 << 15);
      // fast path for the usual attribute order (x y z / v1 v2 v3), generic fallback otherwise
      const reVf = /<vertex x="([^"]*)" y="([^"]*)" z="([^"]*)"/g;
      let v;
      while ((v = reVf.exec(body))) verts.push3(+v[1] || 0, +v[2] || 0, +v[3] || 0);
      if (!verts.n) {
        const reV = /<vertex\b([^>]*)\/?>/g;
        while ((v = reV.exec(body))) {
          const s = v[1];
          const x = /\bx="([^"]+)"/.exec(s), y = /\by="([^"]+)"/.exec(s), z = /\bz="([^"]+)"/.exec(s);
          verts.push3(+(x && x[1]) || 0, +(y && y[1]) || 0, +(z && z[1]) || 0);
        }
      }
      const tris = new Grow(Uint32Array, 1 << 15);
      const paints = new Grow(Uint8Array, 1 << 14);
      let anyPaint = false;
      const reTf = /<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"([^>]*)>/g;
      let t;
      const paintOf = (s) => { if (!s || s.indexOf('="') < 0) return 0; const p = /(?:paint_color|mmu_segmentation)="([0-9A-Fa-f]+)"/.exec(s); return p ? decodePaint(p[1]) : 0; };
      while ((t = reTf.exec(body))) {
        tris.push3(+t[1], +t[2], +t[3]);
        const st = paintOf(t[4]);
        if (st) anyPaint = true;
        paints.push(st);
      }
      if (!tris.n) {
        const reT = /<triangle\b([^>]*)\/?>/g;
        while ((t = reT.exec(body))) {
          const s = t[1];
          const v1 = /\bv1="(\d+)"/.exec(s), v2 = /\bv2="(\d+)"/.exec(s), v3 = /\bv3="(\d+)"/.exec(s);
          if (!v1 || !v2 || !v3) continue;
          tris.push3(+v1[1], +v2[1], +v3[1]);
          const st = paintOf(s);
          if (st) anyPaint = true;
          paints.push(st);
        }
      }
      obj.mesh = { verts: verts.out(), tris: tris.out(), paints: anyPaint ? paints.out() : null };
    }
    const reC = /<component\b([^>]*)\/?>/g;
    let c;
    while ((c = reC.exec(body))) {
      const ca = attrs(c[1]);
      obj.components.push({ objectid: ca.objectid, path: normPath(ca['p:path']), transform: parseTransform(ca.transform) });
    }
    objects.set(obj.id, obj);
  }
  const items = [];
  const buildM = /<build\b[^>]*>([\s\S]*?)<\/build>/.exec(xml);
  if (buildM) {
    const reI = /<item\b([^>]*)\/?>/g;
    let i;
    while ((i = reI.exec(buildM[1]))) {
      const ia = attrs(i[1]);
      items.push({ objectid: ia.objectid, path: normPath(ia['p:path']), transform: parseTransform(ia.transform), printable: ia.printable !== '0' });
    }
  }
  const metadata = {};
  const reMeta = /<metadata\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/metadata>/g;
  const head = xml.length > 200000 ? xml.slice(0, 200000) : xml;
  while ((m = reMeta.exec(head))) metadata[m[1]] = decodeEntities(m[2].trim());
  return { objects, items, metadata };
}

function decodeEntities(s) {
  let prev;
  do { prev = s; s = decodeOnce(s); } while (s !== prev && /&(amp|lt|gt|quot|apos|#\d+);/.test(s));
  return s;
}
function decodeOnce(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d)).replace(/&amp;/g, '&');
}

// Bambu/Orca: which build-plate each object sits on
function parsePlates(xml) {
  const plates = [];
  if (!xml) return plates;
  const reP = /<plate>([\s\S]*?)<\/plate>/g;
  let m;
  while ((m = reP.exec(xml))) {
    const b = m[1];
    const id = /key="plater_id"\s+value="(\d+)"/.exec(b);
    const name = /key="plater_name"\s+value="([^"]*)"/.exec(b);
    const objs = new Set();
    const reI = /<model_instance>([\s\S]*?)<\/model_instance>/g;
    let i;
    while ((i = reI.exec(b))) { const o = /key="object_id"\s+value="(\d+)"/.exec(i[1]); if (o) objs.add(o[1]); }
    if (id) plates.push({ id: +id[1], name: name ? decodeEntities(name[1]) : '', objects: objs });
  }
  return plates.sort((a, b) => a.id - b.id);
}

// Bambu Studio's Assembly view: <assemble><assemble_item object_id instance_id transform offset/>. Where
// each object sits in the assembled model (3MF row-vector transform), by object id; first instance only.
function parseAssembleItems(xml) {
  const res = new Map();
  if (!xml) return res;
  const re = /<assemble_item\s+([^>]*?)\/?>/g;
  let m;
  while ((m = re.exec(xml))) {
    const a = m[1];
    if (/\bvolume_id=/.test(a)) continue; // per-part poses (rare): the object's pose is enough
    const id = /\bobject_id="(\d+)"/.exec(a), inst = /\binstance_id="(\d+)"/.exec(a), tr = /\btransform="([^"]+)"/.exec(a);
    if (id && tr && (!inst || inst[1] === '0') && !res.has(id[1])) res.set(id[1], parseTransform(tr[1]));
  }
  return res;
}

// Is the Assembly-view data a real assembly, or only where the parts were laid out? Bambu writes the bed
// position there for parts that were added one by one (a row on the ground, ~10 mm apart); a cut, a split
// or a STEP import keeps the true assembled pose. Bambu's own test (its "assembly rate"): grow each part's
// box by 3 mm, the largest group of touching parts must hold 80 % of them. And something must stand on
// something else: a row of parts all on the ground is a layout, not an assembly.
export function isRealAssembly(boxes, { grow = 3, rate = 0.8, lift = 1 } = {}) {
  const n = boxes.length;
  if (n < 2) return false;
  const parent = boxes.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const near = (a, b) => [0, 1, 2].every((k) => a[k] - grow <= b[k + 3] + grow && b[k] - grow <= a[k + 3] + grow);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (near(boxes[i], boxes[j])) parent[find(i)] = find(j);
  const size = new Map();
  for (let i = 0; i < n; i++) size.set(find(i), (size.get(find(i)) || 0) + 1);
  if (Math.max(...size.values()) / n < rate) return false;
  const floor = Math.min(...boxes.map((b) => b[2]));
  return boxes.some((b) => b[2] - floor > lift);
}

// Bambu's box test passes for parts that only stand side by side (separate products in a row, as laid out
// in CAD) and for copies piled on one spot. A real assembly's parts touch: their surfaces meet. Each object's
// vertices (assembled) go into a grid of `cell` mm; two objects touch when one has a vertex in or next to a
// cell of the other. Copies on one spot (same box, same size) count once. 80 % of the parts must touch
// one another (one connected group).
export function partsTouch(objs, { cell = 2, rate = 0.8 } = {}) {
  const k = (x, y, z) => ((x + 65536) * 131072 + (y + 65536)) * 131072 + (z + 65536); // exact: cells within +-130 m
  const list = [];
  for (const o of objs) {
    if (list.some((q) => q.n === o.pts.length && q.box.every((v, i) => Math.abs(v - o.box[i]) < 0.5))) continue; // a copy on the same spot
    // the surface, not only the corners: big flat faces (CAD parts) have few vertices, so each triangle is
    // sampled every `cell` mm
    const grid = new Set(), t = o.pts;
    const cells = [];
    const add = (x, y, z) => {
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell), h = k(cx, cy, cz);
      if (!grid.has(h)) { grid.add(h); cells.push([cx, cy, cz]); }
    };
    for (let i = 0; i + 8 < t.length; i += 9) {
      const e = Math.max(Math.hypot(t[i + 3] - t[i], t[i + 4] - t[i + 1], t[i + 5] - t[i + 2]), Math.hypot(t[i + 6] - t[i], t[i + 7] - t[i + 1], t[i + 8] - t[i + 2]));
      const m = Math.min(64, Math.ceil(e / cell));
      if (m <= 1) { add(t[i], t[i + 1], t[i + 2]); add(t[i + 3], t[i + 4], t[i + 5]); add(t[i + 6], t[i + 7], t[i + 8]); continue; }
      for (let u = 0; u <= m; u++) for (let v = 0; u + v <= m; v++) {
        const a = u / m, b = v / m, c = 1 - a - b;
        add(c * t[i] + a * t[i + 3] + b * t[i + 6], c * t[i + 1] + a * t[i + 4] + b * t[i + 7], c * t[i + 2] + a * t[i + 5] + b * t[i + 8]);
      }
    }
    const lo = [0, 1, 2].map((d) => Math.floor(o.box[d] / cell) - 2), hi = [0, 1, 2].map((d) => Math.floor(o.box[d + 3] / cell) + 2);
    list.push({ box: o.box, n: o.pts.length, grid, cells, lo, hi });
  }
  const n = list.length;
  if (n < 2) return false;
  const parent = list.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const g = 2 * cell;
  const near = (a, b) => [0, 1, 2].every((d) => a[d] - g <= b[d + 3] && b[d] - g <= a[d + 3]);
  // touching: a surface cell of one part is in, or next to, a surface cell of the other (within ~2 cells)
  // a budget of cell lookups: parts whose boxes overlap but don't touch (a lid over a box, shells) are
  // looked at cell by cell; past the budget the answer is no (no Assemble button), never a long wait
  let budget = 2e7;
  const touch = (a, b) => {
    const p = a.cells.length <= b.cells.length ? a : b, q = p === a ? b : a;
    for (const [x, y, z] of p.cells) {
      if ((budget -= 27) < 0) return false;
      if (x < q.lo[0] || x > q.hi[0] || y < q.lo[1] || y > q.hi[1] || z < q.lo[2] || z > q.hi[2]) continue;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) if (q.grid.has(k(x + dx, y + dy, z + dz))) return true;
    }
    return false;
  };
  const need = Math.ceil(rate * n), size = new Map(list.map((_, i) => [i, 1]));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (budget < 0) return false;
    const a = find(i), b = find(j);
    if (a !== b && near(list[i].box, list[j].box) && touch(list[i], list[j])) {
      parent[a] = b; size.set(b, size.get(b) + size.get(a));
      if (size.get(b) >= need) return true; // enough parts in one group already
    }
  }
  if (budget < 0) return false;
  size.clear();
  for (let i = 0; i < n; i++) size.set(find(i), (size.get(find(i)) || 0) + 1);
  return Math.max(...size.values()) / n >= rate;
}

function parseModelSettings(xml) {
  // object id -> { extruder, parts: {partId: extruder}, name }
  const res = new Map();
  if (!xml) return res;
  const reObj = /<object\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/object>/g;
  let m;
  while ((m = reObj.exec(xml))) {
    const body = m[2];
    const entry = { extruder: 0, parts: {}, subtypes: {}, partNames: {}, name: '' };
    const partsRe = /<part\s+id="([^"]+)"([^>]*)>([\s\S]*?)<\/part>/g;
    let p;
    while ((p = partsRe.exec(body))) {
      const e = /key="extruder"\s+value="(\d+)"/.exec(p[3]);
      if (e) entry.parts[p[1]] = +e[1];
      // normal_part is printed; negative_part cuts the object, modifier_part / support_* only change settings
      const st = /\bsubtype="([^"]+)"/.exec(p[2]);
      if (st) entry.subtypes[p[1]] = st[1];
      const nm = /key="name"\s+value="([^"]*)"/.exec(p[3]);
      if (nm) entry.partNames[p[1]] = decodeEntities(nm[1]);
    }
    const stripped = body.replace(/<part[\s\S]*?<\/part>/g, '');
    const e = /key="extruder"\s+value="(\d+)"/.exec(stripped);
    if (e) entry.extruder = +e[1];
    const n = /key="name"\s+value="([^"]*)"/.exec(stripped);
    if (n) entry.name = decodeEntities(n[1]);
    res.set(m[1], entry);
  }
  return res;
}

const first = (v) => (Array.isArray(v) ? v[0] : v);

export function summarizeSettings(settings, slice) {
  if (!settings && !slice) return null;
  const s = settings || {};
  const plate = slice && slice[0];
  const usedIds = plate && plate.filaments.length ? plate.filaments.map((f) => +f.id) : [1];
  const types = Array.isArray(s.filament_type) ? s.filament_type : s.filament_type ? [s.filament_type] : [];
  const colors = Array.isArray(s.filament_colour) ? s.filament_colour : [];
  const filaments = plate && plate.filaments.length
    ? plate.filaments.map((f) => ({ type: f.type || types[+f.id - 1] || '', color: f.color || colors[+f.id - 1] || '', grams: +f.used_g || 0 }))
    : usedIds.map((id) => ({ type: types[id - 1] || '', color: colors[id - 1] || '', grams: 0 })).filter((f) => f.type);
  const nozzle = Array.isArray(s.nozzle_temperature) ? s.nozzle_temperature[(usedIds[0] || 1) - 1] : s.nozzle_temperature;
  const bedKeyMap = { 'Textured PEI Plate': 'textured_plate_temp', 'Cool Plate': 'cool_plate_temp', 'Engineering Plate': 'eng_plate_temp', 'High Temp Plate': 'hot_plate_temp' };
  const bedKey = bedKeyMap[s.curr_bed_type] || 'hot_plate_temp';
  const bedArr = s[bedKey] || s.hot_plate_temp || s.bed_temperature;
  const bed = Array.isArray(bedArr) ? bedArr[(usedIds[0] || 1) - 1] : bedArr;
  return {
    printer: s.printer_model || first(s.printer_settings_id) || '',
    layer: s.layer_height || '',
    infill: s.sparse_infill_density || s.fill_density || '',
    walls: s.wall_loops || s.perimeters || '',
    supports: s.enable_support === '1' || s.support_material === '1',
    plateType: s.curr_bed_type || '',
    nozzle: nozzle || '',
    bed: bed || '',
    filaments,
    timeSec: plate ? plate.prediction : 0,
    byPlate: slice ? Object.fromEntries(slice.filter((p) => p.index).map((p) => [p.index, { timeSec: p.prediction, grams: p.weight }])) : {},
    grams: plate ? plate.weight : filaments.reduce((a, f) => a + f.grams, 0),
  };
}

// Light-weight: only metadata + embedded thumbnail (no mesh decoding of sub-models)
export function read3MFMeta(buffer) {
  const u8 = new Uint8Array(buffer);
  let files;
  try {
    files = unzipSync(u8, {
      filter: (f) => /^Metadata\/(plate_\d+\.png|plate_\d+\.json|thumbnail\.png|project_settings\.config|slice_info\.config|model_settings\.config|Slic3r_PE\.config)$/i.test(f.name)
        || /^Auxiliaries\/\.thumbnails\/thumbnail_(3mf|middle)\.png$/i.test(f.name)
        || (f.name === '3D/3dmodel.model' && f.originalSize < 4e6),
    });
  } catch (e) { return { error: String(e) }; }
  return extractMeta(files);
}

function extractMeta(files) {
  const meta = {};
  const thumbName = Object.keys(files).filter((n) => /plate_\d+\.png$/i.test(n)).sort()[0]
    || Object.keys(files).find((n) => /thumbnail_3mf\.png$/i.test(n))
    || Object.keys(files).find((n) => /thumbnail(_middle)?\.png$/i.test(n));
  if (thumbName) meta.thumbPng = files[thumbName];
  // build plates (each plate is its own print)
  let plates = files['Metadata/model_settings.config'] ? parsePlates(strFromU8(files['Metadata/model_settings.config'])).filter((p) => p.objects.size).map((p) => ({ id: p.id, name: p.name })) : [];
  if (plates.length < 2) {
    const ids = Object.keys(files).map((n) => /^Metadata\/plate_(\d+)\.png$/i.exec(n)).filter(Boolean).map((x) => +x[1]).sort((a, b) => a - b);
    plates = ids.length > 1 ? ids.map((id) => ({ id, name: '' })) : [];
  }
  meta.plates = plates.length > 1 ? plates : [];
  meta.plateThumbs = {};
  for (const n of Object.keys(files)) { const mm = /^Metadata\/plate_(\d+)\.png$/i.exec(n); if (mm && files[n].length > 200) meta.plateThumbs[+mm[1]] = files[n]; }
  let settings = null;
  if (files['Metadata/project_settings.config']) {
    try { settings = JSON.parse(strFromU8(files['Metadata/project_settings.config'])); } catch { }
  } else if (files['Metadata/Slic3r_PE.config']) {
    settings = {};
    for (const line of strFromU8(files['Metadata/Slic3r_PE.config']).split('\n')) {
      const mm = /^;\s*(\w+)\s*=\s*(.*)$/.exec(line);
      if (mm) settings[mm[1]] = mm[2].includes(';') ? mm[2].split(';') : mm[2];
    }
  }
  const info = files['Metadata/slice_info.config'] ? parseSliceInfo(strFromU8(files['Metadata/slice_info.config'])) : null;
  meta.print = summarizeSettings(settings, info && info.plates.length ? info.plates : null);
  // the full slice data (per plate, two-nozzle printers, plate_N.json): src/slice.js
  const plateJsons = {};
  for (const n of Object.keys(files)) {
    const mm = /^Metadata\/plate_(\d+)\.json$/i.exec(n);
    if (mm) try { plateJsons[+mm[1]] = JSON.parse(strFromU8(files[n])); } catch { }
  }
  const thumbIds = Object.keys(files).map((n) => /^Metadata\/plate_(\d+)\.png$/i.exec(n)).filter((x) => x && files[x.input].length > 200).map((x) => +x[1]);
  meta.slice = buildSlice(settings, info, plateJsons, thumbIds);
  const area = settings && settings.printable_area;
  if (Array.isArray(area) && area.length >= 3) {
    const pts = area.map((s) => String(s).split('x').map(Number));
    meta.bed = { w: Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0])), d: Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1])) };
  }
  meta.filamentColors = settings && Array.isArray(settings.filament_colour) ? settings.filament_colour : null;
  if (files['3D/3dmodel.model']) {
    const head = strFromU8(files['3D/3dmodel.model'].subarray(0, 300000));
    const md = {};
    const re = /<metadata\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/metadata>/g;
    let m;
    while ((m = re.exec(head))) md[m[1]] = decodeEntities(m[2].trim());
    meta.title = md.Title || '';
    meta.designer = md.Designer || md.Author || '';
    meta.description = (md.Description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600);
    meta.license = md.License || '';
  }
  return meta;
}

// A negative part as an oriented box: its local bounding box carried into bed space (8 corners),
// and whether the mesh really is a box (every face parallel to a side), which is what a slot cutter is.
function cutterBox(mesh, matrix) {
  const { verts, tris } = mesh;
  if (!verts.length || !tris.length) return null;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < verts.length; i += 3) for (let a = 0; a < 3; a++) { const x = verts[i + a]; if (x < mn[a]) mn[a] = x; if (x > mx[a]) mx[a] = x; }
  let box = tris.length / 3 <= 2000;
  for (let t = 0; t < tris.length && box; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const ux = verts[b] - verts[a], uy = verts[b + 1] - verts[a + 1], uz = verts[b + 2] - verts[a + 2];
    const vx = verts[c] - verts[a], vy = verts[c + 1] - verts[a + 1], vz = verts[c + 2] - verts[a + 2];
    const nx = Math.abs(uy * vz - uz * vy), ny = Math.abs(uz * vx - ux * vz), nz = Math.abs(ux * vy - uy * vx);
    const L = nx + ny + nz;
    if (L > 1e-12 && Math.max(nx, ny, nz) < L * 0.999) box = false;
  }
  const corners = [];
  const p = new Vector3();
  for (let k = 0; k < 8; k++) {
    p.set(k & 1 ? mx[0] : mn[0], k & 2 ? mx[1] : mn[1], k & 4 ? mx[2] : mn[2]).applyMatrix4(matrix);
    corners.push(+p.x.toFixed(4), +p.y.toFixed(4), +p.z.toFixed(4));
  }
  return { corners, box };
}

export function parse3MF(buffer, opts = {}) {
  const u8 = new Uint8Array(buffer);
  // unpack the small files now; the (possibly huge) .model files one at a time, only when needed
  const sizes = {};
  const files = unzipSync(u8, { filter: (f) => { sizes[f.name] = f.originalSize; return !/\.model$/i.test(f.name) || (f.name === '3D/3dmodel.model' && f.originalSize < 4e6); } });
  const names = Object.keys(sizes);
  const meta = extractMeta(files);
  // ~80 bytes of XML per triangle: estimate the total and thin out meshes beyond the budget
  const modelBytes = names.filter((n) => /\.model$/i.test(n)).reduce((a, n) => a + sizes[n], 0);
  const budget = opts.budget || 3e6;
  const ratio = Math.min(1, budget / Math.max(1, modelBytes / 80));
  const models = new Map();
  let decimated = 0;
  const getModel = (path) => {
    if (models.has(path)) return models.get(path);
    let parsed = { objects: new Map(), items: [], metadata: {} };
    if (path && names.includes(path)) {
      const f = files[path] || unzipSync(u8, { filter: (x) => x.name === path })[path];
      parsed = parseModelXml(strFromU8(f));
      if (ratio < 1) for (const o of parsed.objects.values()) if (o.mesh && o.mesh.tris.length) {
        const n0 = o.mesh.tris.length / 3;
        o.mesh = decimate(o.mesh, Math.max(3000, Math.floor(n0 * ratio)));
        if (o.mesh.decimatedFrom) decimated += n0 - o.mesh.tris.length / 3;
      }
    }
    models.set(path, parsed);
    return parsed;
  };
  const rootPath = names.find((n) => n.toLowerCase() === '3d/3dmodel.model')
    || names.find((n) => n.toLowerCase().endsWith('.model'));
  if (!rootPath) throw new Error('לא נמצא מודל בקובץ ה-3MF');
  const root = getModel(rootPath);
  const settingsXml = files['Metadata/model_settings.config'] ? strFromU8(files['Metadata/model_settings.config']) : null;
  const objSettings = parseModelSettings(settingsXml);
  const fcolors = meta.filamentColors || [];
  const colorFor = (ext) => (ext > 0 && fcolors[ext - 1] ? fcolors[ext - 1] : null);

  const plates = parsePlates(settingsXml);
  const plateOf = new Map();
  for (const pl of plates) for (const o of pl.objects) plateOf.set(o, pl.id);
  let curPlate = 0, curObj = '';
  // Assembly-view poses on several plates: keep each object's geometry apart, so each can move on its own
  const asmPoses = parseAssembleItems(settingsXml);
  // (an object printed more than once would move as one piece: no assembly then)
  const perObject = plates.length > 1 && asmPoses.size > 1 && asmPoses.size <= 150 && new Set(root.items.map((i) => i.objectid)).size === root.items.length;
  const itemInfo = new Map(); // object id -> { plate, transform, box } as printed
  const buckets = new Map(); // plate|color (or plate|object|color) -> Grow(Float32Array)
  const bucket = (color) => {
    const k = perObject ? curPlate + '|' + curObj + '|' + color : curPlate + '|' + color;
    let b = buckets.get(k);
    if (!b) { b = new Grow(Float32Array, 1 << 15); buckets.set(k, b); }
    return b;
  };
  const v = new Vector3();
  let triCount = 0;
  let itemBox = { min: new Vector3(Infinity, Infinity, Infinity), max: new Vector3(-Infinity, -Infinity, -Infinity) };

  const emitMesh = (mesh, matrix, baseExt) => {
    const { verts, tris, paints } = mesh;
    const baseColor = colorFor(baseExt) || (fcolors.length ? fcolors[0] : DEFAULT_COLOR);
    const base = bucket(baseColor);
    for (let t = 0; t < tris.length; t += 3) {
      const st = paints ? paints[t / 3] : 0;
      const g = st ? bucket(colorFor(st) || baseColor) : base;
      g.need(9);
      for (let k = 0; k < 3; k++) {
        const i = tris[t + k] * 3;
        v.set(verts[i], verts[i + 1], verts[i + 2]).applyMatrix4(matrix);
        g.a[g.n++] = v.x; g.a[g.n++] = v.y; g.a[g.n++] = v.z;
        itemBox.min.min(v); itemBox.max.max(v);
      }
    }
    triCount += tris.length / 3;
  };

  const cutters = [];
  const visit = (objectid, path, matrix, depth, ext, topSettings, itemId) => {
    if (depth > 12) return;
    const model = getModel(path);
    const obj = model.objects.get(objectid);
    if (!obj) return;
    if (obj.mesh && obj.mesh.tris.length) emitMesh(obj.mesh, matrix, ext);
    for (const c of obj.components) {
      const childPath = c.path || path;
      const m = matrix.clone().multiply(c.transform);
      const sub = topSettings && topSettings.subtypes[c.objectid];
      if (sub && sub !== 'normal_part') {
        // not printed: keep a negative part's shape (slots, holes) for the assembly view, draw nothing
        if (sub === 'negative_part') {
          const cm = getModel(childPath).objects.get(c.objectid);
          const box = cm && cm.mesh ? cutterBox(cm.mesh, m) : null;
          if (box) cutters.push({ plate: curPlate, object: itemId, name: topSettings.partNames[c.objectid] || '', ...box, objBox: itemBox });
        }
        continue;
      }
      let childExt = ext;
      if (topSettings && topSettings.parts[c.objectid]) childExt = topSettings.parts[c.objectid];
      visit(c.objectid, childPath, m, depth + 1, childExt, null, itemId);
    }
  };

  const items = root.items.length ? root.items : [...root.objects.values()].filter((o) => o.type !== 'support').map((o) => ({ objectid: o.id, path: null, transform: new Matrix4() }));
  for (const it of items) {
    const s = objSettings.get(it.objectid);
    curPlate = plateOf.get(it.objectid) || 0;
    curObj = it.objectid;
    itemBox = { min: new Vector3(Infinity, Infinity, Infinity), max: new Vector3(-Infinity, -Infinity, -Infinity) };
    visit(it.objectid, it.path || rootPath, it.transform.clone(), 0, s ? s.extruder : 0, s, it.objectid);
    if (perObject && itemBox.min.x <= itemBox.max.x && !itemInfo.has(it.objectid)) itemInfo.set(it.objectid, { plate: curPlate, transform: it.transform, box: itemBox });
  }
  let parts = [...buckets.entries()].filter(([, g]) => g.n).map(([k, g]) => {
    const f = k.split('|');
    return perObject ? { plate: +f[0], object: f[1], color: f.slice(2).join('|'), positions: g.out() } : { plate: +f[0], color: f.slice(1).join('|'), positions: g.out() };
  });
  if (perObject) {
    // where each printed object goes in the assembly: delta = assembled pose x inverse(print pose), applied
    // to the printed geometry. Kept only when the poses form a real assembly (isRealAssembly).
    const objs = [];
    for (const [id, inf] of itemInfo) {
      const a = asmPoses.get(id);
      if (!a || !inf.plate) continue;
      const delta = a.clone().multiply(inf.transform.clone().invert());
      const ab = new Vector3(Infinity, Infinity, Infinity), bb = new Vector3(-Infinity, -Infinity, -Infinity), c = new Vector3();
      for (let k = 0; k < 8; k++) {
        c.set(k & 1 ? inf.box.max.x : inf.box.min.x, k & 2 ? inf.box.max.y : inf.box.min.y, k & 4 ? inf.box.max.z : inf.box.min.z).applyMatrix4(delta);
        ab.min(c); bb.max(c);
      }
      objs.push({ id, plate: inf.plate, delta: delta.elements.map((x) => +x.toFixed(6)), box: [...inf.box.min.toArray(), ...inf.box.max.toArray()].map((x) => +x.toFixed(4)), asmBox: [...ab.toArray(), ...bb.toArray()] });
    }
    const platesUsed = new Set(objs.map((o) => o.plate));
    // the assembled vertices of each object, for the contact test
    const assembled = (o) => {
      const e = new Matrix4().fromArray(o.delta).elements, mine = parts.filter((p) => p.object === o.id);
      const out = new Float32Array(mine.reduce((n, p) => n + p.positions.length, 0));
      let j = 0;
      for (const p of mine) { const a = p.positions; for (let i = 0; i < a.length; i += 3) { const x = a[i], y = a[i + 1], z = a[i + 2]; out[j++] = e[0] * x + e[4] * y + e[8] * z + e[12]; out[j++] = e[1] * x + e[5] * y + e[9] * z + e[13]; out[j++] = e[2] * x + e[6] * y + e[10] * z + e[14]; } }
      return out;
    };
    if (objs.length > 1 && platesUsed.size > 1 && isRealAssembly(objs.map((o) => o.asmBox)) && partsTouch(objs.map((o) => ({ box: o.asmBox, pts: assembled(o) })))) {
      meta.assembly = { objects: objs.map(({ asmBox, ...o }) => o) };
    } else {
      // no real assembly: one mesh per plate and colour again, as for any other file
      const merged = new Map();
      for (const p of parts) { const k = p.plate + '|' + p.color; (merged.get(k) || merged.set(k, []).get(k)).push(p.positions); }
      parts = [...merged.entries()].map(([k, list]) => {
        const i = k.indexOf('|');
        const out = new Float32Array(list.reduce((n, a) => n + a.length, 0));
        let o = 0; for (const a of list) { out.set(a, o); o += a.length; }
        return { plate: +k.slice(0, i), color: k.slice(i + 1), positions: out };
      });
    }
  }
  const used = [...new Set(parts.map((p) => p.plate))].filter(Boolean).sort((a, b) => a - b);
  meta.plateCount = plates.length;
  // the printed object each cutter belongs to, as [min x, y, z, max x, y, z] (plain numbers: the result crosses a worker)
  meta.cutters = cutters.map((c) => ({ ...c, objBox: c.objBox.min.x <= c.objBox.max.x ? [...c.objBox.min.toArray(), ...c.objBox.max.toArray()].map((x) => +x.toFixed(4)) : null }));
  // objects: how many separate objects sit on the plate (Assemble moves a plate as one piece, so only
  // a one-object plate can go into a slot)
  meta.plates = used.length > 1 ? used.map((id) => { const p = plates.find((q) => q.id === id) || {}; return { id, name: p.name || '', objects: p.objects ? p.objects.size : 0 }; }) : [];
  if (!parts.length) throw new Error('הקובץ לא מכיל גיאומטריה');
  if (!meta.title && root.metadata.Title) meta.title = root.metadata.Title;
  meta.triangles = triCount + decimated;
  if (decimated) meta.simplified = triCount;
  return { parts, meta };
}

export function parseModel(name, buffer, opts) {
  const k = fileKind(name);
  if (k === 'stl') return parseSTL(buffer);
  return parse3MF(buffer, opts);
}
