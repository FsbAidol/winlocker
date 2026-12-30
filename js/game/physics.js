import THREE from '../three.js';

export function horizontalOverlap(position, box, radius) {
  return position.x + radius > box.min.x && position.x - radius < box.max.x
    && position.z + radius > box.min.z && position.z - radius < box.max.z;
}

export function verticalOverlap(position, box, height) {
  return position.y + height > box.min.y + 0.001 && position.y < box.max.y - 0.001;
}

export function resolveHorizontal(actor, axis, radius, height, colliders) {
  const epsilon = 0.000001;
  const overlaps = (position, box) => horizontalOverlap(position, box, radius) && verticalOverlap(position, box, height);

  // Resolve the complete corner, not just the axis that happened to move last.
  // A single axis pass can push an actor back into the adjacent wall.
  for (let pass = 0; pass < 10; pass += 1) {
    let resolved = false;
    for (const box of colliders) {
      if (!overlaps(actor.pos, box)) continue;
      const lowStep = box.max.y <= actor.pos.y + 0.45 && box.min.y <= actor.pos.y + 0.001;
      // Only a grounded actor may step up. An airborne actor that is below the
      // top of a low platform must be pushed out horizontally, not snapped on top.
      const step = box.max.y - actor.pos.y;
      if (lowStep && step > 0 && actor.grounded) {
        actor.pos.y = box.max.y;
        resolved = true;
        break;
      }

      const chosen = [
        { x: box.min.x - radius - epsilon, z: actor.pos.z, axis: 'x' },
        { x: box.max.x + radius + epsilon, z: actor.pos.z, axis: 'x' },
        { x: actor.pos.x, z: box.min.z - radius - epsilon, axis: 'z' },
        { x: actor.pos.x, z: box.max.z + radius + epsilon, axis: 'z' },
      ].map((candidate) => {
        const position = { x: candidate.x, y: actor.pos.y, z: candidate.z };
        const otherOverlaps = colliders.reduce((count, other) => (
          count + (other !== box && overlaps(position, other) ? 1 : 0)
        ), 0);
        return {
          ...candidate,
          distance: Math.hypot(candidate.x - actor.pos.x, candidate.z - actor.pos.z),
          otherOverlaps,
          preferredAxis: candidate.axis === axis ? 0 : 1,
        };
      }).sort((a, b) => {
        // Prefer the nearest exit, but avoid choosing an exit that immediately
        // puts the actor into another wall at a corner.
        const scoreA = a.distance + a.otherOverlaps * 0.2;
        const scoreB = b.distance + b.otherOverlaps * 0.2;
        if (Math.abs(scoreA - scoreB) > 0.0000001) return scoreA - scoreB;
        if (a.otherOverlaps !== b.otherOverlaps) return a.otherOverlaps - b.otherOverlaps;
        if (a.preferredAxis !== b.preferredAxis) return a.preferredAxis - b.preferredAxis;
        return a.distance - b.distance;
      })[0];
      actor.pos.x = chosen.x;
      actor.pos.z = chosen.z;
      if (chosen.axis === 'x') actor.velocity.x = 0;
      else actor.velocity.z = 0;
      resolved = true;
      break;
    }
    if (!resolved) break;
  }
}

export function resolveActorOverlap(actor, other, actorRadius = 0.35, otherRadius = 0.35) {
  if (!actor?.pos || !other?.pos || actor === other) return false;
  const actorHeight = actor.height || 1.8;
  const otherHeight = other.height || 1.8;
  if (actor.pos.y >= other.pos.y + otherHeight || actor.pos.y + actorHeight <= other.pos.y) return false;

  let dx = actor.pos.x - other.pos.x;
  let dz = actor.pos.z - other.pos.z;
  const originalDistance = Math.hypot(dx, dz);
  const minimumDistance = actorRadius + otherRadius;
  if (originalDistance >= minimumDistance) return false;
  if (originalDistance < 0.000001) { dx = 1; dz = 0; }
  const distance = originalDistance < 0.000001 ? 1 : originalDistance;
  const normalX = dx / distance;
  const normalZ = dz / distance;
  const push = minimumDistance - (originalDistance < 0.000001 ? 0 : originalDistance) + 0.001;
  actor.pos.x += normalX * push;
  actor.pos.z += normalZ * push;

  const relativeVelocity = (actor.velocity.x - (other.velocity?.x || 0)) * normalX
    + (actor.velocity.z - (other.velocity?.z || 0)) * normalZ;
  if (relativeVelocity < 0) {
    actor.velocity.x -= relativeVelocity * normalX;
    actor.velocity.z -= relativeVelocity * normalZ;
  }
  return true;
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
