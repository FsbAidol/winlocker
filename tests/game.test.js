import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Game } from '../js/game.js';

function bareGame(values = {}) {
  return Object.assign(Object.create(Game.prototype), values);
}

test('spawn yaw faces the map center for both teams', () => {
  const game = bareGame({ mapData: { bounds: { minX: -32, maxX: 32, minZ: -36, maxZ: 36 } } });
  const ctYaw = game.getSpawnYaw(new Vector3(0, 0, -29));
  const tYaw = game.getSpawnYaw(new Vector3(0, 0, 29));
  assert.ok(Math.abs(ctYaw - Math.PI) < 0.001);
  assert.ok(Math.abs(tYaw) < 0.001);
  const diagonal = new Vector3(2, 0, -29);
  const yaw = game.getSpawnYaw(diagonal);
  const forward = new Vector3(0, 0, -1).applyAxisAngle(new Vector3(0, 1, 0), yaw);
  const expected = new Vector3(-2, 0, 29).normalize();
  assert.ok(forward.dot(expected) > 0.999);
});

test('bot aim uses the player current crouch height', () => {
  const game = bareGame({ player: { pos: new Vector3(0, 0, 0), height: 1.2 } });
  const target = { kind: 'player', ref: game.player };
  assert.equal(game.botTargetPosition(target, true).y, 1.05);
  assert.ok(Math.abs(game.botTargetPosition(target, false).y - 0.696) < 0.0001);
});

test('resumeClock offsets reload, bot and respawn timers once', () => {
  const now = performance.now() / 1000;
  const game = bareGame({
    pauseStartedAt: now - 10,
    weaponStates: { ak47: { reloading: true, reloadEnd: 100 } },
    bots: [{ nextShot: 100, nextThink: 100, pathTime: 100, strafeTime: 100, pauseUntil: 100, respawnAt: 100 }],
    player: { alive: false, respawnAt: 100 },
  });
  game.resumeClock();
  assert.equal(game.pauseStartedAt, null);
  assert.ok(Math.abs(game.weaponStates.ak47.reloadEnd - 110) < 0.1);
  assert.ok(Math.abs(game.bots[0].nextShot - 110) < 0.1);
  assert.ok(Math.abs(game.player.respawnAt - 110) < 0.1);
  const reloadEnd = game.weaponStates.ak47.reloadEnd;
  game.resumeClock();
  assert.equal(game.weaponStates.ak47.reloadEnd, reloadEnd);
});

test('friendly fire and post-match damage are ignored', () => {
  const game = bareGame({ matchEnded: false });
  const bot = { alive: true, team: 'CT', health: 100 };
  game.damageBot(bot, 10, { team: 'CT' }, 'AK-47');
  assert.equal(bot.health, 100);
  game.damageBot(bot, 10, { team: 'T' }, 'AK-47');
  assert.equal(bot.health, 90);
  game.matchEnded = true;
  game.damageBot(bot, 100, { team: 'T' }, 'AK-47');
  assert.equal(bot.health, 90);
  game.killBot(bot, { team: 'T' }, 'AK-47');
  assert.equal(bot.alive, true);
});

test('switching slots cancels the old reload', () => {
  const game = bareGame({
    player: { alive: true }, currentSlot: 'primary', currentWeapon: 'ak47', scoped: false,
    recoilRecovery: { pitch: 0, yaw: 0 }, recoil: 0, sprayIndex: 0, lastShotTime: -Infinity,
    loadout: { primary: 'ak47', secondary: 'usp' },
    weaponStates: {
      ak47: { id: 'ak47', ammo: 1, reserve: 10, reloading: true, reloadEnd: 100 },
      usp: { id: 'usp', ammo: 12, reserve: 48, reloading: false, reloadEnd: 0 },
    },
    catalog: { weapons: { ak47: { mag: 30 }, usp: { mag: 12 } } },
    buildViewmodel() {}, updateHUD() {}, sound: { switch() {} },
  });
  game.switchWeapon('secondary');
  assert.equal(game.weaponStates.ak47.reloading, false);
  assert.equal(game.weaponStates.ak47.reloadEnd, 0);
  assert.equal(game.weaponStates.usp.reloading, false);
});

test('reload cannot start while dead and finishes only once', () => {
  const game = bareGame({
    player: { alive: false }, paused: false, buyOpen: false, matchEnded: false, destroyed: false,
    currentWeapon: 'ak47', weaponStates: { ak47: { reloading: false, ammo: 1, reserve: 10 } },
    catalog: { weapons: { ak47: { mag: 30, reload: 2 } } },
  });
  game.startReload();
  assert.equal(game.weaponStates.ak47.reloading, false);
  game.player.alive = true;
  game.sound = { reload() {} };
  game.updateHUD = () => {};
  game.startReload();
  assert.equal(game.weaponStates.ak47.reloading, true);
  game.finishReload();
  assert.equal(game.weaponStates.ak47.ammo, 11);
  assert.equal(game.weaponStates.ak47.reserve, 0);
  assert.equal(game.weaponStates.ak47.reloading, false);
  game.finishReload();
  assert.equal(game.weaponStates.ak47.ammo, 11);
});
