// Assembly view math: slot cutters -> slots, which edge of a flat part fits, and where it ends up.
const assert = require('assert');
const loadSrc = require('./esm.js');
const { make3MF, boxMesh } = require('./synth3mf.js');
const { parse3MF } = loadSrc('src/parse.js');
const { findSlots, planAssembly, boxOf, edgeBand, animPose, centredPose } = loadSrc('src/assemble.js');
const near = (a, b, msg, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${msg}: ${a} != ${b}`);

// A stand like the QR-code base: a 100x20x20 bar with a slot cutter 4 mm wide, tilted 16° back,
// longer than the bar and sticking out of its top (as a Generic-Cube scaled in Bambu Studio is).
const a = (16 * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
const stand = (id, y) => ({ id, plate: 3, at: [128, y, 0], parts: [
  { mesh: boxMesh(100, 20, 20, -50, -10, 0), subtype: 'normal_part', name: 'bar' },
  // unit cube -> x: 120 long, y: 4 wide (tilted), z: 20 deep (tilted); centre at (0, 0, 15) of the bar
  { mesh: boxMesh(1, 1, 1, -0.5, -0.5, -0.5), subtype: 'negative_part', name: 'Generic-Cube', transform: [120, 0, 0, 0, 4 * c, -4 * s, 0, 20 * s, 20 * c, 0, 0, 15] },
] });
// plaque: 80 x 60 x 3 with a 5 mm logo block near its top (+y) edge; a thick plate that fits no slot
const plaque = (id, plate, x) => ({ id, plate, at: [x, 100, 0], parts: [
  { mesh: boxMesh(80, 60, 3, -40, -30, 0), name: 'backing' },
  { mesh: boxMesh(10, 10, 2, 20, 15, 3), name: 'logo' },
] });
const block = { id: 30, plate: 4, at: [128, 600, 0], parts: [{ mesh: boxMesh(30, 30, 30, -15, -15, 0) }] };
const { parts, meta } = parse3MF(make3MF([stand(1, 60), stand(2, 160), plaque(10, 1, 128), plaque(11, 2, 400), block]));
const of = (id) => parts.filter((p) => p.plate === id);

// 1. the two cutters become two slots, front one first, clipped to the bar
const slots = findSlots(meta.cutters, 3);
assert.strictEqual(slots.length, 2);
assert.ok(slots[0].S[1] < slots[1].S[1], 'front slot first');
const sl = slots[0];
near(sl.width, 4, 'width');
near(sl.length, 100, 'length clipped to the bar (cutter is 120)');
near(sl.S[0], 128, 'centred on the bar');
near(sl.S[2], 15 - 10 * c, 'floor of the slot');
near(sl.depth, (20 - sl.S[2]) / c, 'depth up to the top of the bar, along the tilt');
near(sl.u[1], s, 'u leans back'); near(sl.u[2], c, 'u up');
near(sl.n[1], -c, 'face looks to the front'); near(sl.n[2], s, 'and up');
assert.deepStrictEqual(findSlots(meta.cutters, 1), [], 'no slots on a plate without cutters');

// 2. edge bands: the logo makes the top edge too thick, the front edge is the 3 mm backing
const box10 = boxOf(of(1));
near(edgeBand(of(1), box10, '-y', 15).thick, 3, 'front edge band');
near(edgeBand(of(1), box10, '+y', 15).thick, 5, 'top edge band has the logo');

// 3. both plaques go into the slots, in order, standing on their front edge
const plan = planAssembly({ plate: 3, parts: of(3), cutters: meta.cutters }, [{ id: 1, parts: of(1) }, { id: 2, parts: of(2) }]);
assert.deepStrictEqual(plan.items.map((i) => [i.id, i.slot, i.edge]), [[1, 0, '-y'], [2, 1, '-y']]);
// every point of the part's band ends up inside the slot: across the slot within the width, along it within the length, above the floor
const { Vector3 } = loadSrc('node_modules/three/build/three.module.js');
for (const it of plan.items) {
  const slot = plan.slots[it.slot];
  const S = new Vector3(...slot.S), u = new Vector3(...slot.u), l = new Vector3(...slot.l), n = new Vector3(...slot.n);
  let minU = Infinity;
  for (const p of of(it.id)) for (let i = 0; i < p.positions.length; i += 3) {
    const q = new Vector3(p.positions[i], p.positions[i + 1], p.positions[i + 2]).applyMatrix4(it.end).sub(S);
    const du = q.dot(u);
    minU = Math.min(minU, du);
    if (du > slot.depth) continue;
    assert.ok(Math.abs(q.dot(n)) <= slot.width / 2 + 1e-6, 'inside the slot width');
    assert.ok(Math.abs(q.dot(l)) <= slot.length / 2 + 1e-6, 'inside the slot length');
  }
  near(minU, 0, 'rests on the slot floor');
  // the hover pose is the same, HOVER mm up the slot
  const h = new Vector3(0, 0, 0).applyMatrix4(it.hover).sub(new Vector3(0, 0, 0).applyMatrix4(it.end));
  near(h.length(), 60, 'hover height'); near(h.normalize().dot(u), 1, 'hover along the slot');
}

// 4. swap: each part takes the other slot
const swapped = planAssembly({ plate: 3, parts: of(3), cutters: meta.cutters }, [{ id: 1, parts: of(1) }, { id: 2, parts: of(2) }], { swap: 1 });
assert.deepStrictEqual(swapped.items.map((i) => i.slot), [1, 0]);

// 5. no slot: stacked, centred on the base, one on top of the other, with extra height and a 90° turn
const st = planAssembly({ plate: 4, parts: of(4), cutters: meta.cutters }, [{ id: 1, parts: of(1) }, { id: 2, parts: of(2) }], { z: 2, rot: 1 });
assert.deepStrictEqual(st.items.map((i) => i.slot), [-1, -1]);
const lowCentre = (it) => {
  const out = [];
  for (const p of of(it.id)) for (let i = 0; i < p.positions.length; i += 3) out.push(...new Vector3(p.positions[i], p.positions[i + 1], p.positions[i + 2]).applyMatrix4(it.end).toArray());
  return boxOf([{ positions: out }]);
};
const b1 = lowCentre(st.items[0]), b2 = lowCentre(st.items[1]);
near(b1.min[2], 32, 'first part on top of the 30 mm block + 2 mm');
near(b2.min[2], 32 + 5, 'second part on top of the first');
near((b1.min[0] + b1.max[0]) / 2, 128, 'centred x'); near((b1.min[1] + b1.max[1]) / 2, 600, 'centred y');
near(b1.max[0] - b1.min[0], 60, 'turned 90°: the 60 mm side now runs along x');

// 6. a plate too thick for the slot is stacked even when slots exist
const thick = planAssembly({ plate: 3, parts: of(3), cutters: meta.cutters }, [{ id: 4, parts: of(4) }]);
assert.strictEqual(thick.items[0].slot, -1);

// 7. animation: starts at the start pose, ends at the end pose
const it = plan.items[0];
const end = centredPose(it.end, it.box), hover = centredPose(it.hover, it.box);
const start = centredPose(new (loadSrc('node_modules/three/build/three.module.js').Matrix4)(), it.box);
const a0 = animPose(start, hover, end, 0), a1 = animPose(start, hover, end, 1);
near(a0.p.distanceTo(start.p), 0, 'at the start'); near(a1.p.distanceTo(end.p), 0, 'at the end');
near(Math.abs(a1.q.dot(end.q)), 1, 'turned to the end rotation');
console.log('assembly slots, fit, poses, stacking ok');

// 8. start positions: the parts' plates in a row behind the base, centred on it
{
  const { startShifts } = loadSrc('src/assemble.js');
  const sh = startShifts({ x: 0, y: 0, w: 100, d: 100 }, [{ x: 500, y: -300, w: 100, d: 100 }, { x: 900, y: 0, w: 100, d: 100 }]);
  assert.deepStrictEqual(sh.map((v) => v.map((x) => Math.round(x))), [[-557, 415], [-842, 115]]);
  console.log('start shifts ok');
}

// Assemble moves a plate as one piece: the parser says how many objects each plate holds, so a plate of
// several separate objects (a base with belt pieces, two patches) is never pushed into a slot as a block
{
  const m = parse3MF(make3MF([plaque(10, 1, 100), plaque(12, 1, 160), plaque(11, 2, 400), stand(1, 60)])).meta;
  assert.deepStrictEqual(m.plates.map((p) => [p.id, p.objects]), [[1, 2], [2, 1], [3, 1]]);
  console.log('objects per plate ok');
}
