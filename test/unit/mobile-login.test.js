// Android sign-in with e-mail + password: when Bambu answers "verifyCode" it has already e-mailed the code.
// The app must not ask for another one (that sends a second e-mail and may void the first code).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '../../mobile/src/native-mobile.js'), 'utf8');
const login = src.slice(src.indexOf('async function login('), src.indexOf('async function verify('));

test('mobile login: the verifyCode answer does not request a second code e-mail', () => {
  const line = login.split('\n').find((l) => l.includes("j.loginType === 'verifyCode'"));
  assert.ok(line, 'verifyCode branch is there');
  assert.ok(!line.includes('sendEmailCode'), 'no sendEmailCode after a password login that needs a code');
  assert.match(line, /need: 'code'/);
});

test('mobile login: code-only sign-in (Google / Apple accounts) still requests the code', () => {
  const codeOnly = login.slice(login.indexOf('if (codeOnly)'), login.indexOf('loginPassword'));
  assert.match(codeOnly, /sendEmailCode\(email\)/);
});
