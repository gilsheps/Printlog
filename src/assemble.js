// Assembly view: how parts printed on separate plates fit together.
// Pure geometry (no DOM, no rendering), so it is unit-tested in Node.
//
// A plate's part goes into a slot when the base plate's object has a box-shaped negative part
// (a slot cutter, see parse.js meta.cutters) that the part fits: the part's edge is no longer than
// the slot, and the band of the part that goes into the slot is no thicker than the slot is wide.
// Without a slot, parts are stacked centred on top of the base.
import { Matrix4, Vector3, Quaternion, Box3 } from 'three';

const V = (a) => new Vector3(a[0], a[1], a[2]);
export const HOVER = 60; // mm above the slot (or the stack) before the part goes down
const FIT_WIDTH = 0.35; // mm of slack allowed between the part's thickness and the slot's width
const FIT_LENGTH = 0.5;

// slot cutters of one plate -> slots, front of the bed first (smaller y), then left to right
export function findSlots(cutters, plate) {
  const out = [];
  for (const c of cutters || []) {
    if (c.plate !== plate || !c.box || !c.corners || c.corners.length !== 24) continue;
    const s = slotOf(c);
    if (s) out.push(s);
  }
  out.sort((a, b) => (Math.abs(a.S[1] - b.S[1]) > 1 ? a.S[1] - b.S[1] : a.S[0] - b.S[0]));
  return out;
}

// one box cutter -> a slot: bottom-centre S, axis u (into the part's object, upwards), long axis l,
// face normal n = l x u, its width (the thin side), length and depth inside the object it cuts
export function slotOf(c) {
  const P = [];
  for (let k = 0; k < 8; k++) P.push(new Vector3(c.corners[k * 3], c.corners[k * 3 + 1], c.corners[k * 3 + 2]));
  const C = P.reduce((a, p) => a.add(p), new Vector3()).multiplyScalar(1 / 8);
  const axes = [P[1].clone().sub(P[0]), P[2].clone().sub(P[0]), P[4].clone().sub(P[0])].map((v) => ({ d: v.clone().normalize(), len: v.length() }));
  if (axes.some((a) => !(a.len > 1e-6))) return null;
  axes.sort((a, b) => a.len - b.len);
  const w = axes[0];
  const [ua, la] = Math.abs(axes[1].d.z) >= Math.abs(axes[2].d.z) ? [axes[1], axes[2]] : [axes[2], axes[1]];
  if (w.len > 0.5 * la.len) return null; // not a slot: too wide for its length
  const u = ua.d.clone();
  if (u.z < 0) u.negate();
  if (u.z < 0.5) return null; // must open upwards (at most 60° from vertical)
  let l = la.d.clone();
  let n = l.clone().cross(u).normalize();
  // the face looks up-front: up for a slot that leans back, towards the front of the bed (-y) when upright
  if (n.z < -0.02 || (Math.abs(n.z) <= 0.02 && n.y > 0)) { l.negate(); n.negate(); }
  // clip to the object it cuts: a cutter often sticks out past the object's ends and top
  let lo = -la.len / 2, hi = la.len / 2;
  if (c.objBox) {
    const b = c.objBox;
    let omin = Infinity, omax = -Infinity;
    for (let k = 0; k < 8; k++) {
      const pl = new Vector3(k & 1 ? b[3] : b[0], k & 2 ? b[4] : b[1], k & 4 ? b[5] : b[2]).sub(C).dot(l);
      omin = Math.min(omin, pl); omax = Math.max(omax, pl);
    }
    lo = Math.max(lo, omin); hi = Math.min(hi, omax);
  }
  const length = hi - lo;
  if (!(length > 0)) return null;
  const S = C.clone().addScaledVector(u, -ua.len / 2).addScaledVector(l, (lo + hi) / 2);
  // depth: from the slot's floor up its axis to where it leaves the object
  let depth = ua.len;
  if (c.objBox) {
    const b = c.objBox;
    let tExit = Infinity;
    for (let k = 0; k < 3; k++) {
      const d = u.getComponent(k), s0 = S.getComponent(k);
      if (Math.abs(d) < 1e-9) continue;
      tExit = Math.min(tExit, ((d > 0 ? b[k + 3] : b[k]) - s0) / d);
    }
    if (tExit > ua.len + 0.01) return null; // a pocket inside the object, not a slot open at the top
    depth = Math.min(depth, tExit);
  }
  if (!(depth > 0)) return null;
  return { S: S.toArray(), u: u.toArray(), l: l.toArray(), n: n.toArray(), width: w.len, length, depth, object: c.object };
}

// bounding box of a plate's geometry (parts = [{ positions }])
export function boxOf(parts) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    const a = p.positions;
    for (let i = 0; i < a.length; i += 3) for (let k = 0; k < 3; k++) { const x = a[i + k]; if (x < min[k]) min[k] = x; if (x > max[k]) max[k] = x; }
  }
  return { min, max };
}

// the 4 edges a flat part could stand on, in the order we prefer them: its front edge first, so a
// plaque designed lying flat reads upright when it stands in the slot
export const EDGES = ['-y', '+x', '-x', '+y'];
const EDGE = {
  '-y': { axis: 1, side: -1, rot: 0 },
  '+x': { axis: 0, side: 1, rot: -Math.PI / 2 },
  '-x': { axis: 0, side: -1, rot: Math.PI / 2 },
  '+y': { axis: 1, side: 1, rot: Math.PI },
};

// the band of the part within `depth` of an edge: how long the edge is, and how thick that band is
export function edgeBand(parts, box, edge, depth) {
  const e = EDGE[edge];
  const lim = e.side < 0 ? box.min[e.axis] + depth : box.max[e.axis] - depth;
  let z0 = Infinity, z1 = -Infinity;
  for (const p of parts) {
    const a = p.positions;
    for (let i = 0; i < a.length; i += 3) {
      const x = a[i + e.axis];
      if (e.side < 0 ? x > lim : x < lim) continue;
      const z = a[i + 2];
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
  }
  const other = 1 - e.axis;
  return { edge, length: box.max[other] - box.min[other], thick: z1 - z0, z0, z1 };
}

// the first edge of the part that fits the slot, or null
export function fitEdge(parts, box, slot) {
  const size = [0, 1, 2].map((k) => box.max[k] - box.min[k]);
  if (!(size[2] > 0) || size[2] > 0.6 * Math.max(size[0], size[1])) return null; // only flat parts stand in a slot
  for (const edge of EDGES) {
    const b = edgeBand(parts, box, edge, slot.depth);
    if (b.length <= slot.length + FIT_LENGTH && b.thick <= slot.width + FIT_WIDTH && b.thick > 0) return b;
  }
  return null;
}

// plate coordinates -> bed coordinates of the base, for a part standing on `band`'s edge in the slot;
// flip turns it round (its face looks the other way)
export function slotPose(box, band, slot, { flip = false, lift = 0 } = {}) {
  const e = EDGE[band.edge];
  const origin = new Vector3((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (band.z0 + band.z1) / 2);
  origin.setComponent(e.axis, e.side < 0 ? box.min[e.axis] : box.max[e.axis]);
  const l = V(slot.l), u = V(slot.u), n = V(slot.n);
  if (flip) { l.negate(); n.negate(); }
  const at = V(slot.S).addScaledVector(u, lift);
  return new Matrix4().makeTranslation(at.x, at.y, at.z)
    .multiply(new Matrix4().makeBasis(l, u, n))
    .multiply(new Matrix4().makeRotationZ(e.rot))
    .multiply(new Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z));
}

// plate coordinates -> bed coordinates, centred on top of the base, `z` mm up, turned rot x 90°
export function stackPose(baseBox, box, { z = 0, rot = 0 } = {}) {
  const cx = (baseBox.min[0] + baseBox.max[0]) / 2, cy = (baseBox.min[1] + baseBox.max[1]) / 2;
  return new Matrix4().makeTranslation(cx, cy, baseBox.max[2] + z)
    .multiply(new Matrix4().makeRotationZ((rot * Math.PI) / 2))
    .multiply(new Matrix4().makeTranslation(-(box.min[0] + box.max[0]) / 2, -(box.min[1] + box.max[1]) / 2, -box.min[2]));
}

// Works out where every chosen plate goes.
//   base: { parts, cutters }   movers: [{ id, parts }] in the order the user picked them
//   opts: { swap: shifts which slot each part takes, flip, z: extra height for stacked parts, rot: 90° turns }
// Each result has end (assembled) and hover (just above) poses, both plate -> bed matrices.
export function planAssembly(base, movers, opts = {}) {
  const { swap = 0, flip = false, z = 0, rot = 0 } = opts;
  const baseBox = boxOf(base.parts);
  const slots = findSlots(base.cutters, base.plate);
  const free = new Set(slots.map((_, i) => i));
  const order = slots.map((_, i) => (i + swap) % Math.max(1, slots.length));
  let stackZ = z;
  const items = movers.map((m) => {
    const box = boxOf(m.parts);
    for (const si of order) {
      if (!free.has(si)) continue;
      const band = fitEdge(m.parts, box, slots[si]);
      if (!band) continue;
      free.delete(si);
      const slot = slots[si];
      return { id: m.id, box, slot: si, edge: band.edge, end: slotPose(box, band, slot, { flip }), hover: slotPose(box, band, slot, { flip, lift: HOVER }), up: slot.u };
    }
    const end = stackPose(baseBox, box, { z: stackZ, rot });
    const hover = stackPose(baseBox, box, { z: stackZ + HOVER, rot });
    stackZ += box.max[2] - box.min[2];
    return { id: m.id, box, slot: -1, end, hover, up: [0, 0, 1] };
  });
  return { baseBox, slots, items };
}

// pose of the plate's centre point (bottom centre of its box), as position + rotation, for animating
export function centredPose(matrix, box) {
  const c = new Vector3((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, box.min[2]);
  const m = matrix.clone().multiply(new Matrix4().makeTranslation(c.x, c.y, c.z));
  const p = new Vector3(), q = new Quaternion(), s = new Vector3();
  m.decompose(p, q, s);
  return { p, q, c };
}

export const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const clamp = (x) => Math.max(0, Math.min(1, x));
// t in 0..1 for the whole show; part k starts a little after part k-1. Lift and turn to the hover
// pose (with an arc), then go straight down into place.
export function animPose(start, hover, end, t, k = 0) {
  const d = k * 0.06;
  const t1 = ease(clamp((t - 0.1 - d) / 0.45)), t2 = ease(clamp((t - 0.58 - d) / 0.3));
  const p = start.p.clone().lerp(hover.p, t1);
  p.z += Math.sin(Math.PI * t1) * 70;
  p.lerp(end.p, t2);
  const q = start.q.clone().slerp(hover.q, t1);
  return { p, q };
}

// Where each part's plate is shown before it moves: in a row behind the base (larger y), side by side.
// Rects are { x, y, w, d } in bed space (a build plate, or a part's own footprint when the plates'
// layout is unknown). Returns [dx, dy] per part.
export function startShifts(baseRect, rects, gap = 0.15) {
  const w = Math.max(baseRect.w, ...rects.map((r) => r.w)) * (1 + gap);
  const y = baseRect.y + baseRect.d + baseRect.d * gap;
  const cx = baseRect.x + baseRect.w / 2;
  return rects.map((r, i) => [cx + (i - (rects.length - 1) / 2) * w - (r.x + r.w / 2), y - r.y]);
}

// The file's own assembly (parse.js meta.assembly: per object its plate, printed box and delta, the move
// from where it is printed to where it is in the assembly). The biggest part stays where it is printed;
// every other part's end pose is relative to it. hover: the same pose pushed away from the middle of the
// assembly (a spread-out view the part comes in from). Returns { anchor, movers: [{ id, plate, box, end, hover }] }.
export function dataPlan(objects, spread = 0.6) {
  const objs = objects.map((o) => ({ id: o.id, plate: o.plate, delta: new Matrix4().fromArray(o.delta), box: { min: o.box.slice(0, 3), max: o.box.slice(3) } }));
  const vol = (o) => (o.box.max[0] - o.box.min[0]) * (o.box.max[1] - o.box.min[1]) * (o.box.max[2] - o.box.min[2]);
  const anchor = objs.reduce((m, o) => (vol(o) > vol(m) ? o : m));
  const toAnchor = anchor.delta.clone().invert();
  const box3 = (b) => new Box3(new Vector3(...b.min), new Vector3(...b.max));
  const movers = objs.filter((o) => o !== anchor).map((o) => ({ id: o.id, plate: o.plate, box: o.box, end: toAnchor.clone().multiply(o.delta) }));
  const ends = movers.map((m) => box3(m.box).applyMatrix4(m.end));
  const whole = ends.reduce((u, b) => u.union(b), box3(anchor.box));
  const mid = whole.getCenter(new Vector3()), size = whole.getSize(new Vector3());
  const reach = Math.max(size.x, size.y, size.z) * spread;
  movers.forEach((m, k) => {
    const dir = ends[k].getCenter(new Vector3()).sub(mid);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize().multiplyScalar(reach);
    m.hover = new Matrix4().makeTranslation(dir.x, dir.y, Math.abs(dir.z)).multiply(m.end);
  });
  return { anchor: { id: anchor.id, plate: anchor.plate, box: anchor.box }, movers };
}
