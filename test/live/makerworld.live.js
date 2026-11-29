// Live check against the real MakerWorld API (`npm run test:live`), part of the release gate.
// The other tests fake the network, so a change on Bambu's side (like Cloudflare starting to answer 403 to
// the app's own request) only shows up here. Public endpoint, no sign-in and no token: it sends exactly
// what app/makerworld.js sends. Whose designs: PRINTLOG_LIVE_MW_UID, else the user id saved in the local
// desktop config (never the token).
const fs = require('fs');
const os = require('os');
const path = require('path');
const mw = require('../../app/makerworld');

function uid() {
  if (process.env.PRINTLOG_LIVE_MW_UID) return process.env.PRINTLOG_LIVE_MW_UID;
  const dirs = ['Model Shelf', 'PrintLog'].map((d) => path.join(os.homedir(), 'Library/Application Support', d, 'config.json'))
    .concat(['Model Shelf', 'PrintLog'].map((d) => path.join(process.env.APPDATA || '', d, 'config.json')));
  for (const f of dirs) {
    try { const m = /(\d+)/.exec(String(JSON.parse(fs.readFileSync(f, 'utf8')).cloud.user || '')); if (m) return m[1]; } catch { }
  }
  return null;
}

(async () => {
  const id = uid();
  if (!id) { console.log('skipped: set PRINTLOG_LIVE_MW_UID (a MakerWorld user id) or sign in to Bambu in the desktop app'); return; }
  try {
    const { total, hits } = await mw.fetchPublished(id, 'global');
    if (!Array.isArray(hits)) throw new Error('no hits array');
    console.log(`ok   MakerWorld published designs: ${hits.length} of ${total}`);
  } catch (e) {
    console.log(`FAIL MakerWorld published designs: ${e.code || ''} ${e.status || e.message}` +
      (e.status === 403 ? ' (refused by the server, e.g. Cloudflare: the "My MakerWorld models" view will show the profile button)' : ''));
    process.exit(1);
  }
})();
