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

// videoTiming: the video's length follows how many parts move (Gil: "why a fixed length?")
{
  const { videoTiming } = loadSrc('src/render.js');
  const t1 = videoTiming(1), t2 = videoTiming(2), t5 = videoTiming(5), t40 = videoTiming(40);
  assert.strictEqual(t1.total, 6000, 'one part: the 6 s minimum');
  assert.strictEqual(t1.hold, 1000, 'a 1 s look at the layout first');
  assert.strictEqual(t1.end, 2000, 'a 2 s turn around the result');
  assert.strictEqual(t2.dur, 4000, 'two parts: 2 s each');
  assert.strictEqual(t5.dur, 10000, 'five parts: 10 s of assembly');
  assert.strictEqual(t5.total, 13000, 'five parts: 13 s in all');
  assert.strictEqual(t40.total, 30000, 'many parts: capped at 30 s');
  assert.ok(t2.total > t1.total && t5.total > t2.total, 'more parts, a longer video');
  assert.strictEqual(videoTiming(0).total, 6000, 'no part: still the minimum, never zero');
  console.log('ok   video-mime.test.js  video length: 2 s a part, 6-30 s');
}
