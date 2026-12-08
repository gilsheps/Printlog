// A tiny Bambu-style 3MF for tests: plates, objects made of parts, part subtypes in model_settings.config.
const { zipSync, strToU8 } = require('fflate');

// an axis-aligned box mesh as 3MF XML
function boxMesh(w, d, h, ox = 0, oy = 0, oz = 0) {
  const x = [ox, ox + w], y = [oy, oy + d], z = [oz, oz + h];
  const v = [];
  for (let k = 0; k < 8; k++) v.push([x[k & 1], y[(k >> 1) & 1], z[(k >> 2) & 1]]);
  const f = [[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]];
  return '<mesh><vertices>' + v.map((p) => `<vertex x="${p[0]}" y="${p[1]}" z="${p[2]}"/>`).join('') + '</vertices><triangles>'
    + f.map((t) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join('') + '</triangles></mesh>';
}
// a non-box mesh (a tetrahedron), like an embossed-text cutter
function tetraMesh(s = 5) {
  return `<mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="${s}" y="0" z="0"/><vertex x="0" y="${s}" z="0"/><vertex x="0" y="0" z="${s}"/></vertices>`
    + '<triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="1" v2="2" v3="3"/><triangle v1="0" v2="3" v3="2"/></triangles></mesh>';
}
const T = (m) => m.join(' ');
// objects: [{ id, plate, at: [x,y,z], asm: [x,y,z], parts: [{ id, mesh, subtype, transform: [12 numbers], name }] }]
// asm: where the object sits in Bambu's Assembly view (<assemble_item>), when given
function make3MF(objects) {
  let pid = 1000;
  const res = [], items = [], cfg = [];
  for (const o of objects) {
    const comps = [];
    for (const p of o.parts) {
      const id = p.id || ++pid;
      res.push(`<object id="${id}" type="model">${p.mesh}</object>`);
      comps.push(`<component objectid="${id}" transform="${T(p.transform || [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])}"/>`);
      p._id = id;
    }
    res.push(`<object id="${o.id}" type="model"><components>${comps.join('')}</components></object>`);
    items.push(`<item objectid="${o.id}" transform="1 0 0 0 1 0 0 0 1 ${o.at.join(' ')}" printable="1"/>`);
    cfg.push(`<object id="${o.id}"><metadata key="name" value="obj${o.id}"/><metadata key="extruder" value="1"/>`
      + o.parts.map((p) => `<part id="${p._id}"${p.subtype ? ` subtype="${p.subtype}"` : ''}><metadata key="name" value="${p.name || 'part'}"/></part>`).join('') + '</object>');
  }
  const plates = [...new Set(objects.map((o) => o.plate))].sort((a, b) => a - b);
  for (const pl of plates) {
    cfg.push(`<plate><metadata key="plater_id" value="${pl}"/><metadata key="plater_name" value=""/>`
      + objects.filter((o) => o.plate === pl).map((o) => `<model_instance><metadata key="object_id" value="${o.id}"/></model_instance>`).join('') + '</plate>');
  }
  const asm = objects.filter((o) => o.asm);
  if (asm.length) cfg.push('<assemble>' + asm.map((o) => `<assemble_item object_id="${o.id}" instance_id="0" transform="1 0 0 0 1 0 0 0 1 ${o.asm.join(' ')}" offset="0 0 0"/>`).join('') + '</assemble>');
  const model = `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${res.join('')}</resources><build>${items.join('')}</build></model>`;
  const zip = zipSync({
    '3D/3dmodel.model': strToU8(model),
    'Metadata/model_settings.config': strToU8(`<?xml version="1.0" encoding="UTF-8"?><config>${cfg.join('')}</config>`),
  });
  return zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength);
}
module.exports = { make3MF, boxMesh, tetraMesh };
