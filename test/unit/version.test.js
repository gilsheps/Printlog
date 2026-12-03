// Update check: a beta build must not see an older stable release as an update (it would install it over the beta).
const assert = require('assert');
const { newer } = require('../../app/version');

assert.strictEqual(newer('1.1.42', '1.1.44-beta.1'), false, 'older release offered to a beta');
assert.strictEqual(newer('1.1.43', '1.1.44-beta.1'), false);
assert.strictEqual(newer('1.1.44', '1.1.44-beta.1'), true, 'the release of a beta is newer');
assert.strictEqual(newer('1.1.45', '1.1.44-beta.1'), true);
assert.strictEqual(newer('1.1.44-beta.2', '1.1.44-beta.1'), true);
assert.strictEqual(newer('1.1.44-beta.10', '1.1.44-beta.2'), true, 'numeric pre-release parts');
assert.strictEqual(newer('1.1.44-beta.1', '1.1.44'), false);
assert.strictEqual(newer('1.1.43', '1.1.42'), true);
assert.strictEqual(newer('1.1.42', '1.1.42'), false);
assert.strictEqual(newer('1.2.0', '1.1.99'), true);
assert.strictEqual(newer('v1.1.43', '1.1.42'), true);
assert.strictEqual(newer('', '1.1.42'), false);
console.log('version compare ok: pre-release builds');
