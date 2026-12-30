import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Vector3, Box3 } from 'three';
import { ProfileStore, normalizeProfile } from '../js/profile-store.js';
import { validateCatalog } from '../js/catalog.js';
import { moveActor, resolveHorizontal, resolveActorOverlap, horizontalOverlap, verticalOverlap } from '../js/game/physics.js';
import { findPath } from '../js/game/navigation.js';

const catalog = validateCatalog(JSON.parse(fs.readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8')));

class MemoryStorage {
  constructor() { this.values = new Map(); }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
}

const offline = async () => { throw new Error('offline test'); };

function actor(position, velocity = new Vector3()) {
  return { pos: position, velocity, grounded: false };
}

function box(min, max) {
  return new Box3(new Vector3(...min), new Vector3(...max));
}

test('catalog validates weapon references and case probabilities', () => {
  assert.equal(catalog.cases.length, 3);
  const broken = structuredClone(catalog);
  broken.cases[0].items[0].chance = 99;
  assert.throws(() => validateCatalog(broken), /сумма шансов/i);
});

test('profile normalization repairs malformed saved data', () => {
  const id = 'profile_test_123456';
  const profile = normalizeProfile({
    id: 'different_profile_123456', balance: -20,
    inventory: [
      { uid: 'item_1', weapon: 'ak47', name: 'One' },
      { uid: 'item_1', weapon: 'ak47', name: 'Duplicate' },
      { uid: 'item_2', weapon: 'm4a1', name: 'Two' },
    ],
    equipped: { ak47: 'item_1', m4a1: 'missing', knife: 'item_2' },
    stats: { kills: -4, deaths: '2', wins: 'bad', matches: 3 },
  }, id);
  assert.equal(profile.id, id);
  assert.equal(profile.balance, 0);
  assert.equal(profile.inventory.length, 2);
  assert.deepEqual(profile.equipped, { ak47: 'item_1' });
  assert.deepEqual(profile.stats, { kills: 0, deaths: 2, wins: 0, matches: 3 });
});

test('local profile persists cases, equip, rewards and serialized mutations', async () => {
  const storage = new MemoryStorage();
  const store = new ProfileStore(catalog, { storage, fetchImpl: offline, random: () => 0 });
  await store.init();
  const opened = await store.openCase('classic');
  assert.equal(store.profile.balance, 900);
  assert.equal(store.profile.inventory.length, 1);
  await store.equip(opened.drop.uid);
  assert.equal(store.profile.equipped[opened.drop.weapon], opened.drop.uid);
  await store.reward('kill');
  await store.reward('death');
  await store.reward('match_end', { won: true });
  assert.equal(store.profile.balance, 1060);
  assert.deepEqual(store.profile.stats, { kills: 1, deaths: 1, wins: 1, matches: 1 });

  const restored = new ProfileStore(catalog, { storage, fetchImpl: offline });
  await restored.init();
  assert.equal(restored.profile.balance, 1060);
  assert.equal(restored.profile.inventory.length, 1);
  assert.equal(restored.profile.equipped[opened.drop.weapon], opened.drop.uid);

  const concurrent = new ProfileStore(catalog, { storage: new MemoryStorage(), fetchImpl: offline });
  await concurrent.init();
  await Promise.all([concurrent.openCase('classic'), concurrent.openCase('classic')]);
  assert.equal(concurrent.profile.inventory.length, 2);
  assert.equal(concurrent.profile.balance, 800);
});

test('physics sweeps fast falls and resolves walls and ceilings', () => {
  const floor = box([-2, -0.5, -2], [2, 0, 2]);
  const falling = actor(new Vector3(0, 1, 0), new Vector3(0, -30, 0));
  moveActor(falling, 0.05, 0.35, 1.8, [floor]);
  assert.equal(falling.pos.y, 0);
  assert.equal(falling.grounded, true);

  const wall = box([1, 0, -2], [2, 5, 2]);
  const walking = actor(new Vector3(0, 0, 0), new Vector3(5, 0, 0));
  walking.grounded = true;
  moveActor(walking, 0.2, 0.35, 1.8, [wall]);
  assert.ok(walking.pos.x <= 0.650001);

  const embedded = actor(new Vector3(1.2, 0, 0));
  resolveHorizontal(embedded, 'x', 0.35, 1.8, [wall]);
  assert.ok(Math.abs(embedded.pos.x - 0.65) < 0.001);

  const lowPlatform = box([-2, 0, -2], [2, 0.36, 2]);
  const landing = actor(new Vector3(0, 0.6, 0), new Vector3(0, -2, 0));
  moveActor(landing, 0.1, 0.35, 1.8, [lowPlatform]);
  assert.equal(landing.pos.y, 0.36);
  assert.equal(landing.grounded, true);

  const sideCollision = actor(new Vector3(0, 0.3, 0), new Vector3(1, 0, 0));
  resolveHorizontal(sideCollision, 'x', 0.35, 1.8, [lowPlatform]);
  assert.ok(sideCollision.pos.x < 0);
  assert.notEqual(sideCollision.pos.y, 0.36);

  const jumping = actor(new Vector3(0, 0, 0), new Vector3(0, 10, 0));
  moveActor(jumping, 0.2, 0.35, 1.8, [box([-2, 2, -2], [2, 3, 2])]);
  assert.ok(Math.abs(jumping.pos.y - 0.2) < 0.001);
  assert.equal(jumping.velocity.y, 0);
});

test('corner collisions do not leave actors inside adjacent walls', () => {
  const vertical = box([-5.35, 0, 2], [-4.65, 5, 16]);
  const horizontal = box([-4, 0, 16.65], [4, 3, 17.35]);
  const corner = actor(new Vector3(-4.3663405, 0, 16.35), new Vector3(4.4455316, 0, 0));
  corner.grounded = true;
  moveActor(corner, 0.05, 0.35, 1.8, [vertical, horizontal]);
  for (const wall of [vertical, horizontal]) {
    assert.equal(horizontalOverlap(corner.pos, wall, 0.35) && verticalOverlap(corner.pos, wall, 1.8), false);
  }
});

test('actors cannot overlap each other', () => {
  const player = actor(new Vector3(0, 0, 0), new Vector3(2, 0, 0));
  const bot = actor(new Vector3(0.4, 0, 0), new Vector3(-2, 0, 0));
  assert.equal(resolveActorOverlap(player, bot), true);
  assert.ok(Math.hypot(player.pos.x - bot.pos.x, player.pos.z - bot.pos.z) >= 0.7);
  assert.equal(resolveActorOverlap(player, bot), false);
});

test('A* returns a connected path and fails safely without one', () => {
  const a = { pos: new Vector3(0, 0, 0), links: [] };
  const b = { pos: new Vector3(1, 0, 0), links: [] };
  const c = { pos: new Vector3(2, 0, 0), links: [] };
  a.links.push(b); b.links.push(a, c); c.links.push(b);
  const path = findPath([a, b, c], a.pos, c.pos);
  assert.equal(path.length, 2);
  assert.deepEqual(path.at(-1).toArray(), c.pos.toArray());

  const isolated = { pos: new Vector3(5, 0, 0), links: [] };
  assert.deepEqual(findPath([a, isolated], a.pos, isolated.pos), []);
  assert.deepEqual(findPath([], a.pos, c.pos), []);
});
