// Negative parts and modifiers in a Bambu/Orca 3MF are not printed: they must not be drawn as solid
// geometry. Negative parts are kept as meta.cutters (oriented boxes) for the assembly view.
const assert = require('assert');
const loadSrc = require('./esm.js');
const { make3MF, boxMesh, tetraMesh } = require('./synth3mf.js');
const { parse3MF } = loadSrc('src/parse.js');

const zTop = (parts) => Math.max(...parts.map((p) => { let m = -Infinity; for (let i = 2; i < p.positions.length; i += 3) m = Math.max(m, p.positions[i]); return m; }));
const tris = (parts) => parts.reduce((a, p) => a + p.positions.length / 9, 0);

// plate 1: a 100x20x10 bar with a box slot cutter that sticks out above it, a modifier and a text-like cutter
// plate 2: a flat 80x80x3 plaque
const buf = make3MF([
  { id: 1, plate: 1, at: [50, 50, 0], parts: [
    { mesh: boxMesh(100, 20, 10, -50, -10, 0), subtype: 'normal_part', name: 'bar' },
    { mesh: boxMesh(1, 1, 1, -0.5, -0.5, -0.5), subtype: 'negative_part', name: 'Generic-Cube', transform: [120, 0, 0, 0, 4, 0, 0, 0, 20, 0, 0, 10] },
    { mesh: boxMesh(10, 10, 40, -5, -5, 0), subtype: 'modifier_part', name: 'mod' },
    { mesh: tetraMesh(3), subtype: 'negative_part', name: 'logo' },
  ] },
  { id: 2, plate: 2, at: [400, 50, 0], parts: [{ mesh: boxMesh(80, 80, 3, -40, -40, 0), name: 'plaque' }] },
]);
const { parts, meta } = parse3MF(buf);

// 1. only the printed parts are drawn
const p1 = parts.filter((p) => p.plate === 1);
assert.strictEqual(tris(p1), 12, 'plate 1 draws only the bar');
assert.strictEqual(zTop(p1), 10, 'nothing above the bar (cutter reaches z 20, modifier z 40)');
assert.strictEqual(tris(parts.filter((p) => p.plate === 2)), 12);

// 2. the negative parts are kept as cutters, with the plate and the object they belong to
assert.strictEqual(meta.cutters.length, 2);
const slot = meta.cutters.find((c) => c.name === 'Generic-Cube');
assert.strictEqual(slot.plate, 1);
assert.strictEqual(slot.object, '1');
assert.strictEqual(slot.box, true, 'a cube is a box');
assert.strictEqual(slot.corners.length, 24);
const xs = slot.corners.filter((_, i) => i % 3 === 0), zs = slot.corners.filter((_, i) => i % 3 === 2);
assert.deepStrictEqual([Math.min(...xs), Math.max(...xs)], [-10, 110], 'cutter corners in bed space');
assert.deepStrictEqual([Math.min(...zs), Math.max(...zs)], [0, 20]);
assert.deepStrictEqual(slot.objBox, [0, 40, 0, 100, 60, 10], 'box of the printed object it cuts');
assert.strictEqual(meta.cutters.find((c) => c.name === 'logo').box, false, 'a tetrahedron is not a box');

// 3. a file without model_settings parts still draws everything (no subtypes = all printed)
const plain = parse3MF(make3MF([{ id: 3, plate: 1, at: [0, 0, 0], parts: [{ mesh: boxMesh(10, 10, 10) }, { mesh: boxMesh(5, 5, 5, 20, 0, 0) }] }]));
assert.strictEqual(tris(plain.parts), 24);
assert.deepStrictEqual(plain.meta.cutters, []);
console.log('negative parts and modifiers left out, cutters kept');
