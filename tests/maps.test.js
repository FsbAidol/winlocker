import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Scene, Vector3 } from 'three';

// Map textures are procedural canvases. Node has no DOM, so provide the small
// canvas surface needed while building the real map geometry.
const gradient = { addColorStop() {} };
const context = new Proxy({
  getImageData: (x, y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4).fill(255) }),
  createLinearGradient: () => gradient,
  createRadialGradient: () => gradient,
  measureText: () => ({ width: 10 }),
}, {
  get: (target, property) => property in target ? target[property] : () => {},
  set: (target, property, value) => { target[property] = value; return true; },
});
globalThis.document = {
  createElement: (tag) => tag === 'canvas'
    ? { width: 0, height: 0, getContext: () => context }
    : {},
};

const { buildMap } = await import('../js/maps.js');
const { hasLineOfSight, moveActor } = await import('../js/game/physics.js');
const { findPath, nearestNav } = await import('../js/game/navigation.js');

test('Dust2 door leaves are solid without sealing the central route', () => {
  const map = buildMap('de_dust2', new Scene());
  const doors = map.solidMeshes.filter((mesh) => mesh.name.startsWith('mid-double-door-'));
  assert.equal(doors.length, 2);
  for (const door of doors) {
    door.updateMatrixWorld(true);
    const bounds = new Box3().setFromObject(door);
    assert.ok(map.colliders.some((collider) => (
      collider.min.distanceTo(bounds.min) < 0.000001
      && collider.max.distanceTo(bounds.max) < 0.000001
    )), `${door.name} needs a matching movement collider`);
  }

  for (const door of doors) {
    const from = new Vector3(door.position.x, 1.55, door.position.z + 3);
    const to = new Vector3(door.position.x, 1.55, door.position.z - 3);
    assert.equal(hasLineOfSight(map.colliders, from, to), false, `${door.name} must block shots`);
  }
  assert.equal(hasLineOfSight(
    map.colliders,
    new Vector3(0, 1.55, 3),
    new Vector3(0, 1.55, -3),
  ), true, 'the central doorway must stay open');

  const actor = {
    pos: new Vector3(0, 0, 3),
    velocity: new Vector3(0, 0, -5.4),
    grounded: true,
  };
  for (let step = 0; step < 20; step += 1) moveActor(actor, 0.05, 0.35, 1.8, map.colliders);
  assert.ok(actor.pos.z < -2, 'player must be able to walk through the central doorway');
  assert.ok(Math.abs(actor.pos.x) < 0.001);

  const unseen = new Set(map.navPoints);
  let components = 0;
  while (unseen.size) {
    components += 1;
    const first = unseen.values().next().value;
    const stack = [first];
    unseen.delete(first);
    while (stack.length) {
      const point = stack.pop();
      for (const link of point.links) if (unseen.delete(link)) stack.push(link);
    }
  }
  assert.equal(components, 1, 'the complete nav graph must remain connected');
  assert.ok(nearestNav(map.navPoints, map.spawnT));
  assert.ok(nearestNav(map.navPoints, map.spawnCT));
  assert.ok(findPath(map.navPoints, map.spawnT, map.spawnCT).length > 0, 'spawn route must remain walkable');
});
