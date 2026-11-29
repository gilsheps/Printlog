// Slice data of a print (src/slice.js + src/parse.js read3MFMeta): fields from real 3MF config files of several
// Bambu models (Studio 1.x and 2.x), the source priority (sliced file → cloud record, the project file only
// as "profile"), the failed-vs-successful comparison, and that a file's filament_cost is never read.
// Fixtures: test/unit/fixtures/slice/<model>-<studio>/Metadata/* — the config parts of real files (no meshes,
// object names and custom preset names removed). The ".gcode.3mf" cases below are built from those with
// slice_info written the way Bambu Studio writes it into a sliced file (no real sliced file was available).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const { zipSync, strToU8 } = require('fflate');

// src/ is ES modules: bundle the two parts under test for Node
const out = esbuild.buildSync({
  stdin: { contents: "export * from './src/slice.js'; export { read3MFMeta } from './src/parse.js';", resolveDir: path.join(__dirname, '..', '..') },
  bundle: true, format: 'cjs', platform: 'node', write: false, logLevel: 'silent',
});
const mod = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(mod, mod.exports, require);
const { read3MFMeta, buildSlice, parseSliceInfo, slicePlate, printSlice, compareSlices, failVsSuccess, bedCode, bedName } = mod.exports;

const FIX = path.join(__dirname, 'fixtures', 'slice');
const load = (name) => {
  const dir = path.join(FIX, name, 'Metadata');
  const files = {};
  for (const f of fs.readdirSync(dir)) files['Metadata/' + f] = fs.readFileSync(path.join(dir, f));
  return files;
};
const zip = (files) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : new Uint8Array(v)])));
const meta = (files) => read3MFMeta(zip(files).buffer);
const PNG = new Uint8Array(400).fill(7); // stands in for a plate thumbnail (only its size is checked)

// --- every fixture: the fields come out, generic for every model -------------------------------------------
const CASES = {
  'a1mini-studio1': { printer: 'Bambu Lab A1 mini', studio1: true, nozzles: 1, plates: 1 },
  'x1c-studio1-4plates': { printer: 'Bambu Lab X1 Carbon', studio1: true, nozzles: 1, plates: 4 },
  'p1s-studio1-2plates': { printer: 'Bambu Lab P1S', studio1: true, nozzles: 1, plates: 2 },
  'p1p-studio1-4plates': { printer: 'Bambu Lab P1P', studio1: true, nozzles: 1, plates: 4 },
  'a1-studio2': { printer: 'Bambu Lab A1', nozzles: 1 },
  'p2s-studio2': { printer: 'Bambu Lab P2S', nozzles: 1 },
  'h2s-studio2-3plates': { printer: 'Bambu Lab H2S', nozzles: 1 },
  'x2d-studio2': { printer: 'Bambu Lab X2D', nozzles: 2 },
  'h2c-studio2': { printer: 'Bambu Lab H2C', nozzles: 2 },
};
for (const [name, c] of Object.entries(CASES)) {
  const files = load(name);
  const m = meta(files);
  assert.ok(!m.error, name + ': ' + m.error);
  const s = m.slice;
  assert.ok(s, name + ': slice data');
  const ps = JSON.parse(files['Metadata/project_settings.config'].toString());
  assert.strictEqual(s.printer, c.printer, name + ' printer');
  assert.strictEqual(s.layer, +ps.layer_height, name + ' layer');
  assert.strictEqual(s.infill, ps.sparse_infill_density, name + ' infill');
  assert.strictEqual(s.infillPattern, ps.sparse_infill_pattern, name + ' infill pattern');
  assert.strictEqual(s.supports, ps.enable_support === '1', name + ' supports');
  assert.strictEqual(s.nozzles.length, c.nozzles, name + ' nozzle count');
  assert.ok(s.nozzles.every((n) => n > 0), name + ' nozzle diameters');
  assert.strictEqual(s.bed, bedCode(ps.curr_bed_type), name + ' plate type');
  assert.ok(bedName(s.bed), name + ' plate type name');
  assert.strictEqual(s.filaments.length, ps.filament_type.length, name + ' filaments');
  assert.ok(s.filaments.every((f) => f.type && /^#[0-9A-F]{6}$/.test(f.color)), name + ' filament type + colour');
  assert.ok(s.studio, name + ' Studio version');
  // never the file's price: filament_cost is a profile price per kg, not the user's
  assert.ok(!/cost/i.test(JSON.stringify(s)), name + ': no cost field');
  if (c.studio1) {
    // Studio 1.x project files carry time and weight per plate
    assert.strictEqual(s.sliced, true, name + ' has slicer estimates');
    assert.strictEqual(Object.values(s.plates).filter((p) => p.estSec > 0).length, c.plates, name + ' plates with a time');
    for (const p of Object.values(s.plates)) {
      assert.ok(p.grams > 0, name + ' plate grams');
      assert.ok(p.filaments.length && p.filaments.every((f) => f.grams > 0 && f.type && f.color), name + ' grams per colour');
      assert.ok(Math.abs(p.filaments.reduce((a, f) => a + f.grams, 0) - p.grams) < 0.05, name + ' colours add up to the plate');
      assert.ok(p.filaments.every((f) => !('purgeGrams' in f)), name + ': no purge grams unless the file states them');
    }
    assert.ok(m.print.timeSec > 0, name + ' summary time (unchanged behaviour)');
  } else {
    // Studio 2.x project files: header only in slice_info — no time, no weight, nothing made up
    assert.strictEqual(s.sliced, false, name + ' no estimates');
    assert.ok(Object.values(s.plates).every((p) => !p.estSec && !p.grams), name + ' no time/weight');
    assert.strictEqual(m.print.timeSec, 0, name + ' summary has no time');
    const v = slicePlate(s, 1);
    assert.strictEqual(v.estMin, null);
    assert.strictEqual(v.grams, null);
  }
  if (c.nozzles === 2) {
    // two-nozzle printers (H2C, X2D): which nozzle each filament goes to, from filament_map
    assert.ok(s.filaments.every((f) => f.nozzle === 1 || f.nozzle === 2), name + ' nozzle per filament');
    assert.deepStrictEqual(slicePlate(s, 1).nozzles, s.nozzles, name + ' plate keeps both nozzles');
  } else assert.ok(s.filaments.every((f) => !('nozzle' in f)), name + ' single nozzle: no nozzle per filament');
}

// plate_N.json (Studio 2.x): its plate type wins over the project setting; thumbnails are noted per plate
{
  const files = load('h2s-studio2-3plates');
  const pj = JSON.parse(files['Metadata/plate_1.json'].toString());
  files['Metadata/plate_1.json'] = JSON.stringify({ ...pj, bed_type: 'supertack_plate' });
  files['Metadata/plate_2.png'] = PNG;
  const s = meta(files).slice;
  assert.strictEqual(s.plates[1].bed, 'supertack_plate');
  assert.strictEqual(slicePlate(s, 1).bed, 'supertack_plate', 'plate_1.json bed type');
  assert.strictEqual(slicePlate(s, 3).bed, 'textured_plate', 'other plates: the project setting');
  assert.strictEqual(s.plates[2].thumb, true, 'plate thumbnail');
  assert.ok(!s.plates[1].thumb);
}

// Studio 1.x multi-plate: each plate its own time / weight / colours
{
  const s = meta(load('x1c-studio1-4plates')).slice;
  const p1 = slicePlate(s, 1), p2 = slicePlate(s, 2);
  assert.strictEqual(p1.estMin, Math.round(22495 / 60));
  assert.strictEqual(p1.grams, 150.52);
  assert.strictEqual(p1.filaments.length, 2);
  assert.strictEqual(p2.filaments.length, 1);
  assert.strictEqual(p2.supports, false, 'project setting wins over the plate support_used');
  assert.strictEqual(slicePlate(s, 0).plate, 1, 'unknown plate → the first one with data');
  assert.strictEqual(slicePlate(s, 9).plate, 1, 'missing plate → the first one with data');
}

// --- a sliced .gcode.3mf from a two-nozzle printer (Studio 2.x writes time/weight into it) -----------------
const SLICED_H2C = `<?xml version="1.0" encoding="UTF-8"?>
<config>
  <header>
    <header_item key="X-BBL-Client-Type" value="slicer"/>
    <header_item key="X-BBL-Client-Version" value="02.08.04.57"/>
  </header>
  <plate>
    <metadata key="index" value="2"/>
    <metadata key="printer_model_id" value="O1C2"/>
    <metadata key="nozzle_diameters" value="0.4,0.4"/>
    <metadata key="prediction" value="7260"/>
    <metadata key="weight" value="41.37"/>
    <metadata key="outside" value="false"/>
    <metadata key="support_used" value="false"/>
    <metadata key="label_object_enabled" value="true"/>
    <metadata key="filament_maps" value="1 2"/>
    <object identify_id="88" name="part" skipped="false" />
    <filament id="1" tray_info_idx="GFL99" type="PLA" color="#0085D5" used_m="9.10" used_g="27.15" used_for_object="true" used_for_support="false" group_id="0" nozzle_diameter="0.40" volume_type="Standard"/>
    <filament id="2" tray_info_idx="GFA00" type="PLA" color="#FF6910" used_m="4.71" used_g="14.22" used_for_object="true" used_for_support="false" group_id="1" nozzle_diameter="0.40" volume_type="Standard"/>
  </plate>
</config>
`;
const slicedFiles = () => {
  const f = load('h2c-studio2');
  f['Metadata/slice_info.config'] = SLICED_H2C;
  f['Metadata/plate_2.json'] = JSON.stringify({ bed_type: 'textured_plate', filament_colors: ['#0085D5', '#FF6910'], filament_ids: [0, 1], first_extruder: 0, is_seq_print: false, nozzle_diameter: 0.4, version: 2 });
  f['Metadata/plate_2.png'] = PNG;
  return f;
};
{
  const s = meta(slicedFiles()).slice;
  assert.strictEqual(s.sliced, true);
  const v = slicePlate(s, 2);
  assert.strictEqual(v.plate, 2);
  assert.strictEqual(v.estMin, 121);
  assert.strictEqual(v.grams, 41.37);
  assert.deepStrictEqual(v.nozzles, [0.4, 0.4]);
  assert.deepStrictEqual(v.filaments.map((f) => [f.slot, f.color, f.grams, f.nozzle]), [[1, '#0085D5', 27.15, 1], [2, '#FF6910', 14.22, 2]]);
  assert.ok(v.filaments.every((f) => !('purgeGrams' in f)), 'no purge grams: this file does not state them');
  assert.strictEqual(v.thumb, true);
  // purge grams only when the file itself carries them (attribute name not confirmed on a real file)
  const withPurge = parseSliceInfo(SLICED_H2C.replace('used_g="14.22"', 'used_g="14.22" flush_used_g="3.5"'));
  const s2 = buildSlice(null, withPurge, {}, []);
  assert.strictEqual(s2.plates[2].filaments[1].purgeGrams, 3.5);
  assert.ok(!('purgeGrams' in s2.plates[2].filaments[0]));
}
// plate_N.json of a sliced plate lists its filaments when slice_info has none (0-based ids)
{
  const s = buildSlice({ filament_type: ['PLA', 'PETG', 'PLA'], filament_colour: ['#111111', '#222222', '#333333'], nozzle_diameter: ['0.4'] }, null, { 1: { filament_ids: [0, 2], filament_colors: ['#111111', '#333333'], bed_type: 'cool_plate', nozzle_diameter: 0.4 } }, []);
  assert.deepStrictEqual(slicePlate(s, 1).filaments.map((f) => [f.slot, f.type, f.color]), [[1, 'PLA', '#111111'], [3, 'PLA', '#333333']]);
  assert.strictEqual(slicePlate(s, 1).bed, 'cool_plate');
}
assert.strictEqual(buildSlice(null, null, {}, []), null, 'no data → null');
assert.strictEqual(bedCode('Textured PEI Plate'), 'textured_plate');
assert.strictEqual(bedCode('textured_plate'), 'textured_plate');
assert.strictEqual(bedCode('Smooth PEI Plate'), 'hot_plate');
assert.strictEqual(bedCode(''), '');

// --- source priority ---------------------------------------------------------------------------------------
const cloudEntry = (over) => ({
  key: 'cloud-1', source: 'cloud', serial: 'S1', printer: 'Shop P2S', printerModel: 'H2C', plate: 2, result: 'ok',
  start: '2026-11-01T10:00:00Z', end: '2026-11-01T12:10:00Z', minutes: 130, estMinutes: 118, grams: 40.9, bed: 'textured_plate',
  filaments: [{ type: 'PLA', color: '#0085D5', grams: 26.8 }, { type: 'PLA', color: '#FF6910', grams: 14.1 }], ...over,
});
const sliced = meta(slicedFiles()).slice;
const profile = meta(load('h2c-studio2')).slice;
{
  // 1. the printer's sliced file wins, field by field
  const ps = printSlice(cloudEntry(), { sliced, profile });
  assert.strictEqual(ps.source, 'sliced');
  assert.strictEqual(ps.values.layer, 0.2);
  assert.strictEqual(ps.values.estMin, 121, 'estimate from the sliced file');
  assert.strictEqual(ps.values.grams, 41.37);
  assert.strictEqual(ps.from.layer, 'sliced');
  assert.strictEqual(ps.actualMin, 130, 'actual time from start/end');
  assert.strictEqual(ps.estMin, 121);
  assert.strictEqual(ps.values.thumb, true);
  // 2. no sliced file: the cloud task fields (costTime, weight, amsDetailMapping)
  const pc = printSlice(cloudEntry(), { sliced: null, profile });
  assert.strictEqual(pc.source, 'cloud');
  assert.strictEqual(pc.values.estMin, 118);
  assert.strictEqual(pc.values.grams, 40.9);
  assert.strictEqual(pc.values.bed, 'textured_plate');
  assert.deepStrictEqual(pc.values.filaments.map((f) => [f.color, f.grams]), [['#0085D5', 26.8], ['#FF6910', 14.1]]);
  // 3. the project / MakerWorld file is only "profile": never merged into what was printed
  assert.strictEqual(pc.values.layer, undefined, 'profile layer height is not the print\'s');
  assert.strictEqual(pc.values.infill, undefined);
  assert.strictEqual(pc.profile.layer, 0.2, 'profile kept apart');
  assert.strictEqual(pc.from.estMin, 'cloud');
  // nothing at all (a live LAN record without a file)
  const pn = printSlice({ key: 'live-1', source: 'lan-live', start: '2026-11-01T10:00:00Z' }, { profile });
  assert.strictEqual(pn.source, 'none');
  assert.deepStrictEqual(pn.values, {});
  assert.strictEqual(pn.actualMin, null, 'no end time → no actual duration');
  assert.ok(pn.profile, 'the profile is still there to show, labelled');
  // a live record with its sliced file (LAN-only printer)
  const pl = printSlice({ key: 'live-2', source: 'lan-live', plate: 2 }, { sliced });
  assert.strictEqual(pl.source, 'sliced');
  assert.strictEqual(pl.values.grams, 41.37);
}

// --- failed vs successful print of the same design ----------------------------------------------------------
{
  const mk = (over) => buildSlice({ printer_model: 'Bambu Lab P1S', layer_height: '0.2', sparse_infill_density: '15%', sparse_infill_pattern: 'grid', wall_loops: '2', enable_support: '0', support_type: 'normal(auto)', nozzle_diameter: ['0.4'], curr_bed_type: 'Textured PEI Plate', filament_type: ['PLA'], filament_colour: ['#FFFFFF'], ...over }, null, {}, []);
  const okS = printSlice(cloudEntry({ result: 'ok', plate: 1 }), { sliced: mk({}) });
  const failS = printSlice(cloudEntry({ result: 'fail', plate: 1 }), { sliced: mk({ layer_height: '0.28', enable_support: '1', support_type: 'tree(auto)', curr_bed_type: 'Cool Plate' }) });
  const rows = compareSlices(failS, okS);
  assert.deepStrictEqual(rows.map((r) => r.field), ['layer', 'supports', 'bed']);
  assert.deepStrictEqual(rows.find((r) => r.field === 'layer'), { field: 'layer', a: 0.28, b: 0.2 });
  assert.ok(rows.compared >= 8);
  // same settings written differently are not a difference
  const bedName2 = printSlice(cloudEntry({ plate: 1, bed: 'textured_plate' }), {});
  const bedCode2 = printSlice(cloudEntry({ plate: 1 }), { sliced: mk({}) });
  assert.ok(!compareSlices(bedName2, bedCode2).some((r) => r.field === 'bed'));
  // the printer is compared only when both sides name it the same way (cloud "H2C" vs file "Bambu Lab P1S")
  assert.ok(!compareSlices(bedName2, bedCode2).some((r) => r.field === 'printer'));
  // no setting is compared across kinds of source: cloud filaments vs the sliced file's filaments
  const cloudFil = printSlice(cloudEntry({ plate: 1, filaments: [{ type: 'PETG', color: '#000000', grams: 30 }] }), {});
  const fileFil = printSlice(cloudEntry({ plate: 1 }), { sliced: mk({}) });
  assert.strictEqual(cloudFil.from.filaments, 'cloud');
  assert.strictEqual(fileFil.from.filaments, 'sliced');
  const cross = compareSlices(cloudFil, fileFil);
  assert.ok(!cross.some((r) => r.field === 'filaments'), 'a cloud value compared with a sliced-file value');
  // estimates are not settings
  assert.ok(!compareSlices(printSlice(cloudEntry({ estMinutes: 10, grams: 1 }), {}), printSlice(cloudEntry(), {})).length);
  // cloud-only records: filament colours still compare
  const cf = printSlice(cloudEntry({ filaments: [{ type: 'PETG', color: '#000000', grams: 30 }] }), {});
  assert.deepStrictEqual(compareSlices(cf, printSlice(cloudEntry(), {})).map((r) => r.field), ['filaments']);

  // the pair: newest failed run with data vs newest ok, same kind of source preferred
  const runs = [
    { result: 'ok', t: 5, slice: printSlice(cloudEntry(), {}) },
    { result: 'ok', t: 3, slice: okS },
    { result: 'fail', t: 4, slice: failS },
    { result: 'fail', t: 6, slice: printSlice({ source: 'lan-live' }, {}) }, // no data: skipped
  ];
  const c = failVsSuccess(runs);
  assert.strictEqual(c.fail.t, 4);
  assert.strictEqual(c.ok.t, 3, 'the successful run with a sliced file, like the failed one');
  assert.deepStrictEqual(c.rows.map((r) => r.field), ['layer', 'supports', 'bed']);
  assert.strictEqual(failVsSuccess(runs.filter((r) => r.result === 'ok')), null, 'no failed run');
  assert.strictEqual(failVsSuccess(runs.filter((r) => r.result !== 'ok')), null, 'no successful run');
  const cancel = failVsSuccess([{ result: 'cancel', t: 2, slice: cf }, { result: 'ok', t: 1, slice: printSlice(cloudEntry(), {}) }]);
  assert.strictEqual(cancel.fail.result, 'cancel', 'a cancelled run counts as not successful');
  const nothing = failVsSuccess([{ result: 'fail', t: 2, slice: printSlice(cloudEntry({ filaments: [], bed: '', printerModel: '', estMinutes: 5 }), {}) }, { result: 'ok', t: 1, slice: printSlice(cloudEntry({ filaments: [], bed: '', printerModel: '' }), {}) }]);
  assert.strictEqual(nothing.compared, 0, 'nothing both know → nothing to compare');
}

console.log(`${Object.keys(CASES).length} models (A1, A1 mini, P1P, P1S, P2S, X1C, X2D, H2S, H2C), Studio 1.x + 2.x`);
