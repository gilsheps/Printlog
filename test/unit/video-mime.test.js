// Assembly video export: which recording format we ask MediaRecorder for. MP4 (H.264) first, because
// phones, WhatsApp and e-mail play it everywhere; WebM only where MP4 can't be recorded; none -> no button.
const assert = require('assert');
const loadSrc = require('./esm.js');
const { pickVideoMime, VIDEO_TYPES } = loadSrc('src/render.js');

assert.strictEqual(pickVideoMime(() => true), 'video/mp4;codecs=avc1.42E01E', 'MP4 first when everything works');
assert.strictEqual(pickVideoMime((t) => t === 'video/mp4'), 'video/mp4', 'plain MP4 when no codec string is accepted');
assert.strictEqual(pickVideoMime((t) => t.startsWith('video/webm')), 'video/webm;codecs=vp9', 'WebM VP9 when MP4 is missing (older Chromium)');
assert.strictEqual(pickVideoMime((t) => t === 'video/webm'), 'video/webm', 'any WebM');
assert.strictEqual(pickVideoMime(() => false), '', 'nothing -> empty: the Export button stays hidden');
assert.ok(VIDEO_TYPES.indexOf('video/mp4') < VIDEO_TYPES.indexOf('video/webm'), 'MP4 is preferred over WebM');
console.log('ok   video-mime.test.js  MP4 first, WebM fallback, none -> no export');
