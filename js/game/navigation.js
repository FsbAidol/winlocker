export function nearestNav(navPoints, position) {
  let best = null;
  let bestDistance = Infinity;
  for (const point of navPoints) {
    const distance = point.pos.distanceToSquared(position);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = point;
    }
  }
  return best;
}

/** A* over the map's precomputed navigation graph. */
export function findPath(navPoints, start, end) {
  if (!navPoints.length) return [];
  const startNode = nearestNav(navPoints, start);
  const endNode = nearestNav(navPoints, end);
  if (!startNode || !endNode) return [];
  if (startNode === endNode) return [endNode.pos.clone()];

  const open = [startNode];
  const cameFrom = new Map();
  const gScore = new Map([[startNode, 0]]);
  const fScore = new Map([[startNode, startNode.pos.distanceTo(endNode.pos)]]);
  const closed = new Set();
  let iterations = 0;
  while (open.length && iterations < 1200) {
    iterations += 1;
    let bestIndex = 0;
    for (let i = 1; i < open.length; i += 1) {
      if ((fScore.get(open[i]) ?? Infinity) < (fScore.get(open[bestIndex]) ?? Infinity)) bestIndex = i;
    }
    const current = open.splice(bestIndex, 1)[0];
    if (current === endNode) {
      const path = [endNode.pos.clone()];
      let cursor = current;
      while (cameFrom.has(cursor)) {
        cursor = cameFrom.get(cursor);
        path.unshift(cursor.pos.clone());
      }
      path.shift();
      return path;
    }
    closed.add(current);
    for (const neighbor of current.links) {
      if (closed.has(neighbor)) continue;
      const tentative = (gScore.get(current) ?? Infinity) + current.pos.distanceTo(neighbor.pos);
      if (tentative < (gScore.get(neighbor) ?? Infinity)) {
        cameFrom.set(neighbor, current);
        gScore.set(neighbor, tentative);
        fScore.set(neighbor, tentative + neighbor.pos.distanceTo(endNode.pos));
        if (!open.includes(neighbor)) open.push(neighbor);
      }
    }
  }
  return [];
}
