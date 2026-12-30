// Load the requested CDN release first, but keep the game usable offline.
// Node tests can inject their renderer through the existing `three` loader.
const isNode = typeof process !== 'undefined' && Boolean(process.versions?.node);
const CDN_THREE = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

export async function importWithTimeout(url, milliseconds = 2500) {
  let timer;
  try {
    return await Promise.race([
      import(url),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Three.js load timed out: ${url}`)), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

let THREE;
let threeSource;
if (isNode) {
  THREE = await import('three');
  threeSource = 'node';
} else {
  try {
    THREE = await importWithTimeout(CDN_THREE);
    threeSource = 'cdn';
  } catch {
    THREE = await import('../vendor/three/three.module.js');
    threeSource = 'local';
  }
}

export { threeSource };
export default THREE;
