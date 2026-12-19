// A file sliced in Bambu Studio and sent over the cloud has no project id on its task: the 3MF comes from
// /user/profile/<profileId>?model_id=<modelId>. MakerWorld and project prints keep their own paths.
const assert = require('assert');
const { BambuCloud } = require('../../app/bambu-cloud');

const run = async (e, routes) => {
  const c = new BambuCloud('global', 'tok');
  const asked = [];
  c.req = async (m, u) => {
    asked.push(u.replace('https://api.bambulab.com', ''));
    for (const [re, json] of routes) if (re.test(u)) { if (json instanceof Error) throw json; return { json }; }
    throw new Error('HTTP 404');
  };
  let r, err;
  try { r = await c.modelUrl(e, () => {}); } catch (x) { err = x; }
  return { r, err, asked };
};

(async () => {
  // locally sliced (the real failing print: projects list 405, instance 404)
  {
    const { r, asked } = await run({ modelId: 'USe2cbd64ba93a2a', profileId: '1231673897', instanceId: '', projectId: '' }, [
      [/\/user\/project\?/, new Error('HTTP 405')],
      [/\/user\/profile\/1231673897\?model_id=USe2cbd64ba93a2a$/, { profile_id: '1231673897', filename: 'Cupid_Heart.3mf', url: 'https://s3.example/private/US/1231673897/3mf/Cupid_Heart.3mf?sig=1', context: { configs: [{ name: 'slice_info.config', url: 'https://s3.example/slice_info.config' }] } }],
    ]);
    assert.strictEqual(r.via, 'profile');
    assert.strictEqual(r.url, 'https://s3.example/private/US/1231673897/3mf/Cupid_Heart.3mf?sig=1');
    assert.strictEqual(r.name, 'Cupid_Heart.3mf');
    assert.ok(!asked.some((u) => /design-service\/instance/.test(u)), 'no MakerWorld call once the profile answered');
  }
  // profile without a top-level url: a Metadata config url inside context is not taken as the model
  {
    const { r, err } = await run({ modelId: 'US1', profileId: '55', instanceId: '' }, [
      [/\/user\/profile\/55\?/, { profile_id: '55', context: { configs: [{ url: 'https://s3.example/project_settings.config' }] } }],
    ]);
    assert.ok(!r && err, 'no file rather than a config file');
    assert.match(err.message, /profile/);
  }
  // MakerWorld print (no model id): still the instance download
  {
    const { r, asked } = await run({ modelId: '', profileId: '0', instanceId: '777' }, [
      [/design-service\/instance\/777\/f3mf/, { url: 'https://mw.example/a.3mf', name: 'A' }],
    ]);
    assert.strictEqual(r.via, 'makerworld');
    assert.ok(!asked.some((u) => /user\/profile/.test(u)));
  }
  console.log('model-url: ok');
})().catch((e) => { console.error(e); process.exit(1); });
