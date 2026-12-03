// Version compare for the update check. Handles pre-release builds (1.1.44-beta.1):
// a pre-release is older than its release (1.1.44-beta.1 < 1.1.44) but newer than any earlier release.
function parse(v) {
  const [core, pre = ''] = String(v || '').replace(/^v/, '').split('-', 2);
  const nums = core.split('.').map((n) => parseInt(n, 10) || 0);
  return { nums, pre };
}
function cmpPre(a, b) {
  if (a === b) return 0;
  if (!a) return 1; // release > pre-release
  if (!b) return -1;
  const x = a.split('.'), y = b.split('.');
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1;
    if (y[i] === undefined) return 1;
    const nx = /^\d+$/.test(x[i]), ny = /^\d+$/.test(y[i]);
    if (nx && ny) { if (+x[i] !== +y[i]) return +x[i] > +y[i] ? 1 : -1; }
    else if (x[i] !== y[i]) return nx ? -1 : ny ? 1 : x[i] > y[i] ? 1 : -1;
  }
  return 0;
}
function compare(a, b) {
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) { if ((x.nums[i] || 0) !== (y.nums[i] || 0)) return (x.nums[i] || 0) > (y.nums[i] || 0) ? 1 : -1; }
  return cmpPre(x.pre, y.pre);
}
// is version a newer than version b?
const newer = (a, b) => compare(a, b) > 0;

module.exports = { compare, newer };
