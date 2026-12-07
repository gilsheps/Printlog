// The assembly video's camera: fitBox puts a box in the middle of a 16:9 picture, filling the share asked
// for (the old framing left the model small and off-centre: Gil's 1.1.47 phone video).
const assert = require('assert');
const THREE = require('three');
const loadSrc = require('./esm.js');
const { fitBox } = loadSrc('src/render.js');

const check = (box, fill, msg) => {
  const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 1e6);
  const { target, dist } = fitBox(cam, box, new THREE.Vector3(1, 0.8, 1.15), fill);
  cam.position.copy(target).add(new THREE.Vector3(1, 0.8, 1.15).normalize().multiplyScalar(dist));
  cam.lookAt(target); cam.updateMatrixWorld(true); cam.updateProjectionMatrix();
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam);
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  const big = Math.max(x1 - x0, y1 - y0) / 2;
  assert.ok(Math.abs(big - fill) < 0.02, `${msg}: fills ${big.toFixed(3)} of the picture, not ${fill}`);
  assert.ok(Math.abs((x0 + x1) / 2) < 0.02 && Math.abs((y0 + y1) / 2) < 0.02, `${msg}: centred (${((x0 + x1) / 2).toFixed(3)}, ${((y0 + y1) / 2).toFixed(3)})`);
  assert.ok(x0 >= -1 && x1 <= 1 && y0 >= -1 && y1 <= 1, `${msg}: all in the picture`);
};
const B = (a, b) => new THREE.Box3(new THREE.Vector3(...a), new THREE.Vector3(...b));
check(B([-40, 0, -40], [40, 120, 40]), 0.72, 'a tall assembled stand');
check(B([500, 0, 300], [560, 4, 380]), 0.72, 'a flat plaque far from the origin');
check(B([-300, 0, -50], [300, 30, 50]), 0.82, 'wide parts spread over plates');
console.log('ok   fitbox.test.js  the video camera centres and fills the frame');
