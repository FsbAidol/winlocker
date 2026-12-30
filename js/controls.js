import { threeSource, importWithTimeout } from './three.js';

const CDN_CONTROLS = 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/PointerLockControls.js';
let module;
if (threeSource === 'node') {
  module = await import('three/addons/controls/PointerLockControls.js');
} else if (threeSource === 'cdn') {
  try {
    module = await importWithTimeout(CDN_CONTROLS);
  } catch {
    module = await import('../vendor/three/addons/controls/PointerLockControls.js');
  }
} else {
  module = await import('../vendor/three/addons/controls/PointerLockControls.js');
}

export const PointerLockControls = module.PointerLockControls;
