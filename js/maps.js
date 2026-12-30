import THREE from './three.js';
import { getMaterial, makeLabelTexture } from './textures.js';

const UP = new THREE.Vector3(0, 1, 0);

class MapBuilder {
  constructor(scene, theme) {
    this.scene = scene;
    this.theme = theme;
    this.group = new THREE.Group();
    this.group.name = `map-${theme}`;
    scene.add(this.group);
    this.colliders = [];
    this.solidMeshes = [];
  }

  box(x, y, z, width, height, depth, type = 'concrete', options = {}) {
    const repeatX = options.repeatX ?? Math.max(1, width / 4);
    const repeatY = options.repeatY ?? Math.max(1, height / 4);
    const material = getMaterial(type, repeatX, repeatY, options.material || {});
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(x, y, z);
    mesh.rotation.y = options.rotationY || 0;
    mesh.name = options.name || `${type}-block`;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.group.add(mesh);
    if (options.solid !== false) this.solidMeshes.push(mesh);
    if (options.collide !== false) {
      mesh.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(mesh);
      this.colliders.push(bounds);
    }
    return mesh;
  }

  wall(x, z, width, depth, height = 5, type = 'concrete', options = {}) {
    return this.box(x, height / 2, z, width, height, depth, type, options);
  }

  floor(width, depth, type, repeat = 4) {
    return this.box(0, -0.25, 0, width, 0.5, depth, type, {
      repeatX: width / repeat,
      repeatY: depth / repeat,
      name: 'floor',
    });
  }

  crate(x, z, size = 1.6, height = size, type = 'wood') {
    const mesh = this.box(x, height / 2, z, size, height, size, type, {
      repeatX: Math.max(1, size / 2), repeatY: Math.max(1, height / 2), name: 'crate',
    });
    // Dark metal corner strips make the low-poly crates readable at distance.
    const stripMaterial = getMaterial('metal', 1, 1, { color: 0x777b70, metalness: 0.25 });
    for (const side of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(size + 0.03, 0.09, 0.09), stripMaterial);
      strip.position.set(x, height * 0.72, z + side * (size / 2 + 0.02));
      this.group.add(strip);
      this.solidMeshes.push(strip);
    }
    return mesh;
  }

  barrel(x, z, type = 'wood') {
    const material = getMaterial(type, 2, 1);
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 1.25, 8), material);
    mesh.position.set(x, 0.625, z);
    mesh.name = 'barrel';
    this.group.add(mesh);
    this.solidMeshes.push(mesh);
    this.colliders.push(new THREE.Box3(
      new THREE.Vector3(x - 0.48, 0, z - 0.48),
      new THREE.Vector3(x + 0.48, 1.25, z + 0.48),
    ));
    for (const y of [0.18, 1.05]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.49, 0.035, 4, 8), getMaterial('metal', 1, 1, { metalness: 0.35 }));
      ring.rotation.x = Math.PI / 2;
      ring.position.set(x, y, z);
      this.group.add(ring);
    }
    return mesh;
  }

  label(text, x, y, z, width = 3, height = 1.5, rotationY = 0, options = {}) {
    const material = new THREE.MeshBasicMaterial({
      map: makeLabelTexture(text, options),
      side: THREE.DoubleSide,
      transparent: true,
    });
    // Label textures are unique to this map instance, unlike cached PBR maps.
    material.userData.disposeMapTexture = true;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotationY;
    this.group.add(mesh);
    return mesh;
  }

  perimeter(bounds, type) {
    const { minX, maxX, minZ, maxZ } = bounds;
    const height = 6;
    this.wall((minX + maxX) / 2, minZ, maxX - minX + 1, 1, height, type);
    this.wall((minX + maxX) / 2, maxZ, maxX - minX + 1, 1, height, type);
    this.wall(minX, (minZ + maxZ) / 2, 1, maxZ - minZ + 1, height, type);
    this.wall(maxX, (minZ + maxZ) / 2, 1, maxZ - minZ + 1, height, type);
  }

  pointBlocked(x, z, padding = 0.42) {
    return this.colliders.some((box) => (
      box.max.y > 0.45 && box.min.y < 1.8 &&
      x > box.min.x - padding && x < box.max.x + padding &&
      z > box.min.z - padding && z < box.max.z + padding
    ));
  }

  segmentClear(a, b, padding = 0.35) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    for (const box of this.colliders) {
      if (box.max.y <= 0.45 || box.min.y >= 1.8) continue;
      const minX = box.min.x - padding;
      const maxX = box.max.x + padding;
      const minZ = box.min.z - padding;
      const maxZ = box.max.z + padding;
      let tMin = 0;
      let tMax = 1;
      for (const [origin, delta, min, max] of [[a.x, dx, minX, maxX], [a.z, dz, minZ, maxZ]]) {
        if (Math.abs(delta) < 0.00001) {
          if (origin < min || origin > max) { tMin = 2; break; }
        } else {
          let t1 = (min - origin) / delta;
          let t2 = (max - origin) / delta;
          if (t1 > t2) [t1, t2] = [t2, t1];
          tMin = Math.max(tMin, t1);
          tMax = Math.min(tMax, t2);
          if (tMin > tMax) break;
        }
      }
      if (tMin <= tMax && tMax >= 0 && tMin <= 1) return false;
    }
    return true;
  }

  makeNav(bounds, spacing = 3, extras = []) {
    const points = [];
    const grid = new Map();
    const key = (ix, iz) => `${ix},${iz}`;
    const addPoint = (x, z, ix = null, iz = null) => {
      if (x < bounds.minX + 1 || x > bounds.maxX - 1 || z < bounds.minZ + 1 || z > bounds.maxZ - 1) return null;
      if (this.pointBlocked(x, z)) return null;
      const point = { x, z, links: [], ix, iz };
      points.push(point);
      if (ix !== null) grid.set(key(ix, iz), point);
      return point;
    };
    const minIX = Math.ceil(bounds.minX / spacing);
    const maxIX = Math.floor(bounds.maxX / spacing);
    const minIZ = Math.ceil(bounds.minZ / spacing);
    const maxIZ = Math.floor(bounds.maxZ / spacing);
    for (let iz = minIZ; iz <= maxIZ; iz += 1) {
      for (let ix = minIX; ix <= maxIX; ix += 1) addPoint(ix * spacing, iz * spacing, ix, iz);
    }
    const extraPoints = [];
    for (const point of extras) {
      const existing = points.find((p) => Math.hypot(p.x - point.x, p.z - point.z) < 1.1);
      if (!existing) {
        const added = addPoint(point.x, point.z);
        if (added) extraPoints.push(added);
      }
    }
    const connect = (a, b) => {
      if (a === b || a.links.includes(b)) return;
      if (!this.segmentClear(a, b)) return;
      a.links.push(b);
      b.links.push(a);
    };
    for (const point of points) {
      if (point.ix === null) continue;
      for (const [dx, dz] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) {
        const other = grid.get(key(point.ix + dx, point.iz + dz));
        if (other) connect(point, other);
      }
    }
    // Spawn and objective points are connected to the regular grid as well.
    for (const extra of extraPoints) {
      for (const point of points) {
        if (point === extra) continue;
        const distance = Math.hypot(point.x - extra.x, point.z - extra.z);
        if (distance <= spacing * 1.65) connect(extra, point);
      }
    }
    for (const point of points) point.pos = new THREE.Vector3(point.x, 0, point.z);
    // Links intentionally reference these same point objects so A* can walk the
    // graph without an additional index lookup.
    return points;
  }

  finish(bounds, spawns, extras = []) {
    const navPoints = this.makeNav(bounds, 3, [
      ...extras,
      { x: spawns.t.x, z: spawns.t.z },
      { x: spawns.ct.x, z: spawns.ct.z },
    ]);
    return {
      bounds,
      colliders: this.colliders,
      solidMeshes: this.solidMeshes,
      group: this.group,
      navPoints,
      spawnT: new THREE.Vector3(spawns.t.x, 0, spawns.t.z),
      spawnCT: new THREE.Vector3(spawns.ct.x, 0, spawns.ct.z),
    };
  }
}

function addOuterDetails(builder, bounds, type) {
  // Low decorative curbs give the block-out a little vertical silhouettes.
  const { minX, maxX, minZ, maxZ } = bounds;
  builder.box(minX + 2, 0.18, minZ + 5, 3, 0.36, 5, type, { collide: true, name: 'curb' });
  builder.box(maxX - 2, 0.18, maxZ - 5, 3, 0.36, 5, type, { collide: true, name: 'curb' });
}

function buildDust2(scene) {
  const builder = new MapBuilder(scene, 'dust2');
  const bounds = { minX: -32, maxX: 32, minZ: -36, maxZ: 36 };
  const spawns = { t: { x: 0, z: 29 }, ct: { x: 0, z: -29 } };
  builder.floor(64, 72, 'sand', 4);
  builder.perimeter(bounds, 'sandstone');
  addOuterDetails(builder, bounds, 'sandstone');

  // Mid: two long walls with a central opening and swung-open double doors.
  builder.wall(-5, -9, 0.7, 14, 5, 'sandstone');
  builder.wall(-5, 9, 0.7, 14, 5, 'sandstone');
  builder.wall(5, -9, 0.7, 14, 5, 'sandstone');
  builder.wall(5, 9, 0.7, 14, 5, 'sandstone');
  builder.box(0, 3.6, 0, 10.7, 0.45, 0.7, 'wood', { collide: false, name: 'mid-frame' });
  builder.box(-3.25, 1.55, 0, 2.8, 3.1, 0.22, 'wood', { rotationY: -0.72, collide: false, name: 'mid-double-door-left' });
  builder.box(3.25, 1.55, 0, 2.8, 3.1, 0.22, 'wood', { rotationY: 0.72, collide: false, name: 'mid-double-door-right' });
  builder.label('MID', 0, 4.25, 0.38, 2.8, 1.1, 0, { fontSize: 54 });
  builder.crate(-1.8, -6, 1.5, 1.5);
  builder.crate(1.8, 6, 1.5, 1.5);

  // Long A: a long eastern lane with cover and a raised site platform.
  builder.wall(12, -18, 0.8, 20, 5, 'sandstone');
  builder.wall(12, 18, 0.8, 16, 5, 'sandstone');
  builder.wall(27, -9, 0.8, 18, 4, 'sandstone');
  builder.crate(19, 7, 1.8, 1.8);
  builder.crate(21.2, 7, 1.8, 1.8);
  builder.crate(19, 9.2, 1.8, 1.8);
  builder.crate(23, -18, 2.2, 2.2);
  builder.crate(25.5, -18, 2.2, 2.2);
  builder.crate(23, -15.8, 2.2, 1.4);
  builder.box(22, 0.18, -23, 10, 0.36, 8, 'sandstone', { name: 'a-platform' });
  builder.label('A', 22, 3.4, -27, 3.2, 2.2, 0, { fontSize: 100, color: '#ffb000' });
  builder.label('LONG A', 20, 2.8, 15, 4.5, 1.3, Math.PI / 2, { fontSize: 42 });

  // B tunnel: a covered western lane with crates at its mouth.
  builder.wall(-12, -18, 0.8, 20, 5, 'sandstone');
  builder.wall(-12, 18, 0.8, 16, 5, 'sandstone');
  builder.wall(-27, 9, 0.8, 18, 4, 'sandstone');
  builder.box(-22, 3.25, 0, 12, 0.35, 12, 'concrete', { name: 'b-tunnel-roof' });
  builder.wall(-28, 0, 0.7, 12, 3.2, 'sandstone');
  builder.crate(-21, 5, 1.8, 1.8);
  builder.crate(-19, 5, 1.8, 1.8);
  builder.crate(-22, -20, 2, 2);
  builder.crate(-19.5, -20, 2, 2);
  builder.label('B', -22, 2.5, 27, 3.2, 2.2, Math.PI, { fontSize: 100, color: '#ffb000' });
  builder.label('TUNNEL', -22, 2.5, -5.8, 4.2, 1.2, 0, { fontSize: 42 });

  // Spawn cover and a few connectors keep all three lanes playable.
  builder.crate(-3, 25, 1.5, 1.5);
  builder.crate(3, -25, 1.5, 1.5);
  builder.wall(0, -17, 8, 0.7, 3, 'sandstone');
  builder.wall(0, 17, 8, 0.7, 3, 'sandstone');
  return {
    ...builder.finish(bounds, spawns, [
      { x: 0, z: 0 }, { x: 20, z: 0 }, { x: -20, z: 0 },
      { x: 22, z: -22 }, { x: -22, z: 22 }, { x: 0, z: 20 }, { x: 0, z: -20 },
    ]),
    background: 0xb9a47c,
    fog: 0xb9a47c,
    fogNear: 38,
    fogFar: 115,
    name: 'de_dust2',
  };
}

function buildMirage(scene) {
  const builder = new MapBuilder(scene, 'mirage');
  const bounds = { minX: -32, maxX: 32, minZ: -36, maxZ: 36 };
  const spawns = { t: { x: -2, z: 29 }, ct: { x: 2, z: -29 } };
  builder.floor(64, 72, 'sandstone', 4);
  builder.perimeter(bounds, 'plaster');
  addOuterDetails(builder, bounds, 'plaster');

  // Mid window: a wall with a real opening, plus a side doorway for movement.
  builder.wall(-8, 0, 8, 0.8, 5, 'plaster');
  builder.wall(8, 0, 8, 0.8, 5, 'plaster');
  builder.box(0, 0.55, 0, 8, 1.1, 0.8, 'sandstone', { name: 'window-sill' });
  builder.box(0, 4.25, 0, 8, 1.5, 0.8, 'plaster', { name: 'window-header' });
  builder.box(-4.1, 2.65, 0, 0.35, 3.1, 0.9, 'wood', { name: 'window-frame-left' });
  builder.box(4.1, 2.65, 0, 0.35, 3.1, 0.9, 'wood', { name: 'window-frame-right' });
  builder.label('WINDOW', 0, 3.25, 0.46, 4.5, 1.1, 0, { fontSize: 42 });
  builder.wall(-5, -10, 0.7, 16, 5, 'plaster');
  builder.wall(5, 10, 0.7, 16, 5, 'plaster');

  // Connector on the east and the A-site tetris stacks.
  builder.wall(13, -17, 0.8, 22, 5, 'sandstone');
  builder.wall(13, 19, 0.8, 14, 5, 'sandstone');
  builder.wall(25, -4, 0.8, 16, 4, 'plaster');
  builder.crate(18, 5, 1.8, 1.8);
  builder.crate(20.2, 5, 1.8, 1.8);
  builder.crate(18, 7.2, 1.8, 1.8);
  builder.crate(19.1, 6.1, 1.8, 3.6);
  builder.crate(23, -19, 2, 2);
  builder.crate(25.2, -19, 2, 2);
  builder.crate(24.1, -16.8, 2, 3.8);
  builder.label('A', 22, 3.5, -27, 3.2, 2.2, 0, { fontSize: 100, color: '#ffb000' });
  builder.label('CONNECTOR', 19, 2.7, 14, 5, 1.2, Math.PI / 2, { fontSize: 42 });

  // B apartments: rooms, door gaps and a small interior courtyard.
  builder.wall(-13, -17, 0.8, 22, 5, 'plaster');
  builder.wall(-13, 19, 0.8, 14, 5, 'plaster');
  builder.wall(-25, 4, 0.8, 16, 4, 'sandstone');
  builder.wall(-21, 12, 8, 0.7, 4, 'plaster');
  builder.wall(-21, -12, 8, 0.7, 4, 'plaster');
  builder.wall(-25, 0, 0.7, 8, 4, 'plaster');
  builder.crate(-21, 20, 1.8, 1.8);
  builder.crate(-18.8, 20, 1.8, 1.8);
  builder.crate(-21, -20, 2, 2);
  builder.crate(-18.8, -20, 2, 2);
  builder.label('B', -22, 3.5, 27, 3.2, 2.2, Math.PI, { fontSize: 100, color: '#ffb000' });
  builder.label('APARTMENTS', -21, 2.8, 8, 5, 1.2, Math.PI / 2, { fontSize: 42 });

  builder.crate(-3, 25, 1.5, 1.5);
  builder.crate(3, -25, 1.5, 1.5);
  builder.wall(0, -17, 8, 0.7, 3, 'sandstone');
  builder.wall(0, 17, 8, 0.7, 3, 'sandstone');
  return {
    ...builder.finish(bounds, spawns, [
      { x: 0, z: -5 }, { x: 0, z: 5 }, { x: 20, z: 0 }, { x: -20, z: 0 },
      { x: 22, z: -22 }, { x: -22, z: 22 }, { x: 0, z: 20 }, { x: 0, z: -20 },
    ]),
    background: 0xc7b58f,
    fog: 0xc7b58f,
    fogNear: 40,
    fogFar: 120,
    name: 'de_mirage',
  };
}

function buildInferno(scene) {
  const builder = new MapBuilder(scene, 'inferno');
  const bounds = { minX: -30, maxX: 30, minZ: -36, maxZ: 36 };
  const spawns = { t: { x: 0, z: 29 }, ct: { x: 0, z: -29 } };
  builder.floor(60, 72, 'dirt', 4);
  builder.perimeter(bounds, 'brick');
  addOuterDetails(builder, bounds, 'plaster');

  // Banana: a narrow western street with wooden barrels as cover.
  builder.wall(-9, -17, 0.8, 22, 5, 'brick');
  builder.wall(-9, 19, 0.8, 14, 5, 'plaster');
  builder.wall(-25, -4, 0.8, 16, 4, 'brick');
  for (const [x, z] of [[-17, 7], [-20, 7], [-17, -7], [-21, -8], [-14, 15], [-23, 16]]) builder.barrel(x, z);
  builder.label('BANANA', -17, 3.1, 20, 5, 1.2, Math.PI, { fontSize: 42 });

  // Mid arch and the central street.
  builder.wall(-5, -10, 0.7, 16, 5, 'plaster');
  builder.wall(5, 10, 0.7, 16, 5, 'brick');
  builder.box(-4.2, 2.2, 0, 1.1, 4.4, 1.1, 'brick', { name: 'arch-left' });
  builder.box(4.2, 2.2, 0, 1.1, 4.4, 1.1, 'brick', { name: 'arch-right' });
  builder.box(0, 4.35, 0, 9.5, 0.8, 1.1, 'plaster', { name: 'arch-top' });
  builder.label('MID', 0, 3.5, 0.58, 2.8, 1.1, 0, { fontSize: 54 });
  builder.crate(-1.8, -6, 1.5, 1.5);
  builder.crate(1.8, 6, 1.5, 1.5);

  // A site: plaster walls, narrow alley and stacked crates.
  builder.wall(12, -17, 0.8, 22, 5, 'brick');
  builder.wall(12, 19, 0.8, 14, 5, 'plaster');
  builder.wall(25, -4, 0.8, 16, 4, 'brick');
  builder.wall(20, 12, 10, 0.7, 4, 'plaster');
  builder.crate(18, 5, 1.8, 1.8);
  builder.crate(20.2, 5, 1.8, 1.8);
  builder.crate(19.1, 6.1, 1.8, 3.6);
  builder.crate(22, -20, 2, 2);
  builder.crate(24.2, -20, 2, 2);
  builder.label('A', 21, 3.5, -27, 3.2, 2.2, 0, { fontSize: 100, color: '#ffb000' });
  builder.label('A ALLEY', 20, 2.8, 16, 4.5, 1.2, Math.PI / 2, { fontSize: 42 });

  // B site: brick apartment block and a covered passage.
  builder.wall(-12, -17, 0.8, 22, 5, 'plaster');
  builder.wall(-12, 19, 0.8, 14, 5, 'brick');
  builder.wall(-25, 4, 0.8, 16, 4, 'plaster');
  builder.wall(-21, -12, 8, 0.7, 4, 'brick');
  builder.wall(-21, 12, 8, 0.7, 4, 'plaster');
  builder.box(-22, 3.2, 0, 10, 0.35, 10, 'wood', { name: 'b-passage-roof' });
  builder.crate(-21, 20, 1.8, 1.8);
  builder.crate(-18.8, 20, 1.8, 1.8);
  builder.crate(-21, -20, 2, 2);
  builder.crate(-18.8, -20, 2, 2);
  builder.label('B', -21, 3.5, 27, 3.2, 2.2, Math.PI, { fontSize: 100, color: '#ffb000' });
  builder.label('B PASSAGE', -21, 2.7, -5.8, 5, 1.2, 0, { fontSize: 42 });

  builder.crate(-3, 25, 1.5, 1.5);
  builder.crate(3, -25, 1.5, 1.5);
  builder.wall(0, -17, 8, 0.7, 3, 'brick');
  builder.wall(0, 17, 8, 0.7, 3, 'plaster');
  return {
    ...builder.finish(bounds, spawns, [
      { x: 0, z: 0 }, { x: 20, z: 0 }, { x: -17, z: 0 },
      { x: 21, z: -22 }, { x: -21, z: 22 }, { x: 0, z: 20 }, { x: 0, z: -20 },
    ]),
    background: 0x9b8066,
    fog: 0x9b8066,
    fogNear: 32,
    fogFar: 105,
    name: 'de_inferno',
  };
}

export function buildMap(id, scene) {
  if (id === 'de_mirage') return buildMirage(scene);
  if (id === 'de_inferno') return buildInferno(scene);
  return buildDust2(scene);
}

export function disposeMap(mapData) {
  if (!mapData?.group) return;
  mapData.group.traverse((object) => {
    if (object.geometry) object.geometry.dispose();
    if (object.material) {
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        // Cached PBR materials stay alive for the next match. Label materials
        // and their textures are unique and must be released with the map.
        if (material.userData?.disposeMapTexture) {
          material.map?.dispose?.();
          material.bumpMap?.dispose?.();
          material.dispose?.();
        }
      }
    }
  });
  mapData.group.removeFromParent();
}

// Kept exported for small tools that want to inspect map connectivity without
// starting a renderer.
export function mapBoundsForPreview(id) {
  if (id === 'de_inferno') return { minX: -30, maxX: 30, minZ: -36, maxZ: 36 };
  return { minX: -32, maxX: 32, minZ: -36, maxZ: 36 };
}

export { UP };
