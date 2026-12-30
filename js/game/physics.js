import THREE from '../three.js';

export function horizontalOverlap(position, box, radius) {
  return position.x + radius > box.min.x && position.x - radius < box.max.x
    && position.z + radius > box.min.z && position.z - radius < box.max.z;
}

export function verticalOverlap(position, box, height) {
  return position.y + height > box.min.y + 0.001 && position.y < box.max.y - 0.001;
}

export function resolveHorizontal(actor, axis, radius, height, colliders) {
  for (const box of colliders) {
    if (!horizontalOverlap(actor.pos, box, radius) || !verticalOverlap(actor.pos, box, height)) continue;
    const lowStep = box.max.y <= actor.pos.y + 0.45 && box.min.y <= actor.pos.y + 0.001;
    // Only a grounded actor may step up. An airborne actor that is below the
    // top of a low platform must be pushed out horizontally, not snapped on top.
    const step = box.max.y - actor.pos.y;
    if (lowStep && step > 0 && actor.grounded) {
      actor.pos.y = box.max.y;
      continue;
    }
    if (axis === 'x') {
      if (actor.velocity.x > 0) actor.pos.x = box.min.x - radius;
      else if (actor.velocity.x < 0) actor.pos.x = box.max.x + radius;
      else {
        // Zero velocity can happen after a teleport or a spawn correction.
        // Push out through the nearest side instead of leaving the actor stuck.
        const left = Math.abs(actor.pos.x - (box.min.x - radius));
        const right = Math.abs(actor.pos.x - (box.max.x + radius));
        actor.pos.x = left < right ? box.min.x - radius : box.max.x + radius;
      }
      actor.velocity.x = 0;
    } else {
      if (actor.velocity.z > 0) actor.pos.z = box.min.z - radius;
      else if (actor.velocity.z < 0) actor.pos.z = box.max.z + radius;
      else {
        const near = Math.abs(actor.pos.z - (box.min.z - radius));
        const far = Math.abs(actor.pos.z - (box.max.z + radius));
        actor.pos.z = near < far ? box.min.z - radius : box.max.z + radius;
      }
      actor.velocity.z = 0;
    }
  }
}

export function moveActor(actor, dt, radius, height, colliders, { onFall } = {}) {
  actor.pos.x += actor.velocity.x * dt;
  resolveHorizontal(actor, 'x', radius, height, colliders);
  actor.pos.z += actor.velocity.z * dt;
  resolveHorizontal(actor, 'z', radius, height, colliders);

  actor.velocity.y = Math.max(actor.velocity.y - 18 * dt, -30);
  const previousY = actor.pos.y;
  actor.pos.y += actor.velocity.y * dt;
  actor.grounded = false;
  for (const box of colliders) {
    if (!horizontalOverlap(actor.pos, box, radius)) continue;
    const previousHead = previousY + height;
    const currentHead = actor.pos.y + height;
    const crossedTop = actor.velocity.y <= 0 && previousY >= box.max.y - 0.001 && actor.pos.y <= box.max.y;
    const crossedBottom = actor.velocity.y > 0 && previousHead <= box.min.y + 0.001 && currentHead >= box.min.y;
    const overlaps = verticalOverlap(actor.pos, box, height);
    if (!crossedTop && !crossedBottom && !overlaps) continue;
    // A side overlap is handled by resolveHorizontal. Snapping to the top of
    // a tall wall here would teleport the actor through the wall.
    const landingTolerance = box.max.y <= 0.5 ? 0.22 : 0.001;
    if (!crossedTop && !crossedBottom && previousY < box.max.y - landingTolerance) continue;
    if (crossedTop || (overlaps && actor.velocity.y <= 0 && previousY >= box.max.y - landingTolerance)) {
      actor.pos.y = box.max.y;
      actor.velocity.y = 0;
      actor.grounded = true;
    } else if (crossedBottom || (overlaps && actor.velocity.y > 0 && previousHead <= box.min.y + 0.12)) {
      actor.pos.y = box.min.y - height;
      actor.velocity.y = 0;
    }
  }
  if (actor.pos.y < -5) onFall?.(actor);
}

export function hasLineOfSight(colliders, from, to) {
  const direction = to.clone().sub(from);
  const distance = direction.length();
  if (distance < 0.1) return true;
  direction.normalize();
  const ray = new THREE.Ray(from, direction);
  const hit = new THREE.Vector3();
  for (const box of colliders) {
    if (box.max.y < 0.1 || box.containsPoint(from)) continue;
    const intersection = ray.intersectBox(box, hit);
    if (intersection && intersection.distanceTo(from) < distance - 0.3) return false;
  }
  return true;
}

export function wallDistance(colliders, origin, direction, maxDistance) {
  const ray = new THREE.Ray(origin, direction);
  const hit = new THREE.Vector3();
  let nearest = maxDistance;
  for (const box of colliders) {
    if (box.max.y < 0.1 || box.containsPoint(origin)) continue;
    const intersection = ray.intersectBox(box, hit);
    if (intersection) {
      const distance = intersection.distanceTo(origin);
      if (distance < nearest) nearest = distance;
    }
  }
  return nearest;
}
