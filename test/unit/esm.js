// Loads an ES module from src/ (which imports three / fflate) in plain Node, by bundling it with esbuild first.
const { buildSync } = require('esbuild');
const fs = require('fs');
const os = require('os');
const path = require('path');
module.exports = function loadSrc(rel) {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'printlog-esm-')), path.basename(rel, '.js') + '.cjs');
  buildSync({ entryPoints: [path.join(__dirname, '..', '..', rel)], bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'error' });
  return require(out);
};
