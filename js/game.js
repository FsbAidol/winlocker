import THREE from './three.js';
import { PointerLockControls } from './controls.js';
import { buildMap, disposeMap } from './maps.js';
import { makeBulletHoleTexture } from './textures.js';
import { SoundFX, createWeaponModel, createBotModel } from './weapons.js';
import { $, escapeHtml, formatTime } from './core/utils.js';
import { UP, disposeModel, weaponIconMarkup } from './game/utils.js';
import {
  horizontalOverlap as horizontalOverlapPhysics,
  verticalOverlap as verticalOverlapPhysics,
  resolveHorizontal as resolveHorizontalPhysics,
  resolveActorOverlap as resolveActorOverlapPhysics,
  moveActor as moveActorPhysics,
  hasLineOfSight as hasLineOfSightPhysics,
  wallDistance as wallDistancePhysics,
} from './game/physics.js';
import { findPath as findPathOnGraph, nearestNav as nearestNavOnGraph } from './game/navigation.js';

const clamp = THREE.MathUtils.clamp;

// Normalized vertical/horizontal kick patterns. Each weapon has its own spray
// rhythm instead of using the same random camera jitter for every shot.
const RECOIL_PATTERNS = {
  ak47: [[1, 0], [1.15, -.28], [.9, .34], [1.25, .12], [.82, -.38], [1.1, .42], [.96, -.16], [1.2, .3], [.86, -.32], [1, .05]],
  m4a1: [[.85, 0], [.95, .2], [.8, -.24], [1.05, .12], [.75, -.18], [.92, .26], [.82, -.12], [1, .18]],
  awp: [[1, 0], [.72, .16], [1.15, -.12], [.82, .08]],
  deagle: [[1, 0], [.82, -.22], [1.12, .18], [.75, .24]],
  usp: [[.65, 0], [.72, .16], [.58, -.14], [.8, .1]],
  glock: [[.55, 0], [.62, -.12], [.5, .16], [.68, .08]],
  knife: [[.4, 0]],
};

export class Game {
  constructor({ canvas, catalog, config, profile, callbacks }) {
    this.canvas = canvas;
    this.catalog = catalog;
    this.config = { botCount: 5, difficulty: 'normal', ...config };
    this.profile = profile;
    this.callbacks = callbacks || {};
    this.listeners = [];
    this.keys = Object.create(null);
    this.bots = [];
    this.hitMeshes = [];
    this.colliders = [];
    this.solidMeshes = [];
    this.navPoints = [];
    this.tracers = [];
    this.bulletHoles = [];
    this.weaponStates = {};
    this.owned = new Set();
    this.loadout = { primary: this.config.primary, secondary: this.config.secondary, knife: 'knife' };
    this.currentSlot = 'primary';
    this.currentWeapon = null;
    this.locked = false;
    this.fallbackLook = false;
    this.paused = false;
    this.pauseStartedAt = null;
    this.buyOpen = false;
    this.started = false;
    this.destroyed = false;
    this.matchEnded = false;
    this.mouseDown = false;
    this.scoped = false;
    this.recoil = 0;
    this.viewmodelTime = 0;
    this.switchElapsed = 1;
    this.switchDuration = 0.28;
    this.fireKick = 0;
    this.meleeKick = 0;
    this.shotSide = 1;
    this.inspecting = false;
    this.inspectElapsed = 0;
    this.inspectDuration = 2;
    this.inspectWeapon = null;
    this.recoilRecovery = { pitch: 0, yaw: 0 };
    this.sprayIndex = 0;
    this.lastShotTime = -Infinity;
    this.damageDirectionTime = 0;
    this.damageDirectionAttacker = null;
    this.stepTimer = 0;
    this.radarTimer = 0;
    this.noticeTimer = null;
    this.hitmarkerTimer = null;
    this.damageHitmarkerTimer = null;
    this.damageOverlayTimer = null;
    this.killfeedTimers = new Set();
    this.sound = new SoundFX();
    this.raycaster = new THREE.Raycaster();
    this.clock = new THREE.Clock();
    this.bulletHoleTexture = makeBulletHoleTexture();

    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1) * 0.85);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.autoClear = false;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(75, 1, 0.05, 160);
    this.camera.rotation.order = 'YXZ';
    this.controls = new PointerLockControls(this.camera, this.canvas);
    this.viewScene = new THREE.Scene();
    this.viewCamera = new THREE.PerspectiveCamera(60, 1, 0.01, 10);
    this.viewScene.add(new THREE.HemisphereLight(0xfff4dc, 0x35402e, 2.2));
    const viewLight = new THREE.DirectionalLight(0xffe0b0, 2.4);
    viewLight.position.set(-1, 2, 1);
    this.viewScene.add(viewLight);
    this.viewModel = null;
    this.muzzleFlash = null;
    this.muzzleLight = null;
    this.match = { time: 300, scorePlayer: 0, scoreEnemy: 0, target: this.config.mode === 'deathmatch' ? 20 : 25 };
    this.bindEvents();
  }

  listen(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    this.listeners.push(() => target.removeEventListener(type, handler, options));
  }

  emitReward(type, extra = {}) {
    try {
      const result = this.callbacks.onReward?.(type, extra);
      result?.catch?.(() => {});
    } catch (error) {
      console.error('Reward callback failed:', error);
    }
  }

  bindEvents() {
    this.onKeyDown = (event) => {
      if (this.destroyed) return;
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight'].includes(event.code)) event.preventDefault();
      if (event.code === 'KeyB' && !event.repeat) {
        if (this.buyOpen) this.closeBuy(); else if (!this.paused) this.openBuy();
        return;
      }
      if (event.code === 'Escape') {
        if (this.buyOpen) this.closeBuy();
        else if (!this.paused && !this.matchEnded) this.pause();
        return;
      }
      if (this.paused || this.buyOpen || this.matchEnded) return;
      this.keys[event.code] = true;
      if (event.code === 'KeyF' && !event.repeat) { this.toggleInspection(); return; }
      if (event.code === 'KeyR' && !event.repeat) this.startReload();
      if (event.code === 'Digit1' && !event.repeat) this.switchWeapon('primary');
      if (event.code === 'Digit2' && !event.repeat) this.switchWeapon('secondary');
      if (event.code === 'Digit3' && !event.repeat) this.switchWeapon('knife');
    };
    this.onKeyUp = (event) => { delete this.keys[event.code]; };
    this.onMouseDown = (event) => {
      if (this.destroyed || this.paused || this.buyOpen || this.matchEnded) return;
      if (event.button === 0) {
        if (!this.locked) { this.requestLock(); return; }
        this.mouseDown = true;
        this.tryFire();
      } else if (event.button === 2 && this.locked) {
        event.preventDefault();
        this.altAction();
      }
    };
    this.onMouseUp = (event) => { if (event.button === 0) this.mouseDown = false; };
    this.onContextMenu = (event) => event.preventDefault();
    this.onMouseMove = (event) => {
      if (!this.fallbackLook || !this.locked || this.paused || this.buyOpen || this.matchEnded) return;
      const sensitivity = 0.0022;
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.y -= (event.movementX || 0) * sensitivity;
      this.camera.rotation.x -= (event.movementY || 0) * sensitivity;
      this.camera.rotation.x = clamp(this.camera.rotation.x, -1.45, 1.45);
    };
    this.onResize = () => this.resize();
    this.onLock = () => {
      const wasPaused = this.paused;
      this.fallbackLook = false;
      this.locked = true;
      $('click-to-play').hidden = true;
      if (!this.buyOpen && !this.matchEnded) {
        if (wasPaused) this.resumeClock();
        this.paused = false;
        $('pause-menu').hidden = true;
      }
    };
    this.onUnlock = () => {
      if (this.fallbackLook) { this.locked = true; return; }
      this.locked = false;
      this.mouseDown = false;
      if (this.started && !this.destroyed && !this.buyOpen && !this.matchEnded) this.pause();
    };
    this.onPointerError = () => {
      // Some embedded previews disallow pointer lock. Keep the match playable
      // with movementX/Y deltas instead of leaving the user on a dead screen.
      // A late pointer error must not dismiss an already open pause/buy UI.
      if (this.destroyed || this.matchEnded || this.buyOpen || this.paused) return;
      this.resumeClock();
      this.fallbackLook = true;
      this.locked = true;
      if (!this.buyOpen) {
        this.paused = false;
        $('click-to-play').hidden = true;
        $('pause-menu').hidden = true;
      }
      this.showNotice('Pointer Lock заблокирован: свободный режим обзора мышью');
    };
    this.onBuyClick = (event) => {
      const button = event.target.closest('[data-buy]');
      if (button) this.buy(button.dataset.buy);
    };

    this.listen(window, 'keydown', this.onKeyDown);
    this.listen(window, 'keyup', this.onKeyUp);
    this.listen(window, 'mouseup', this.onMouseUp);
    this.listen(window, 'resize', this.onResize);
    this.listen(document, 'pointerlockerror', this.onPointerError);
    this.listen(this.canvas, 'mousedown', this.onMouseDown);
    this.listen(this.canvas, 'mousemove', this.onMouseMove);
    this.listen(this.canvas, 'contextmenu', this.onContextMenu);
    this.listen($('buy-categories'), 'click', this.onBuyClick);
    this.controls.addEventListener('lock', this.onLock);
    this.controls.addEventListener('unlock', this.onUnlock);
    this.listen($('lock-button'), 'click', () => this.requestLock());
    this.listen($('resume-button'), 'click', () => this.resume());
    this.listen($('pause-exit-button'), 'click', () => this.callbacks.onExit?.());
    this.listen($('buy-close'), 'click', () => this.closeBuy());
    this.listen($('restart-button'), 'click', () => this.callbacks.onRestart?.());
    this.listen($('match-exit-button'), 'click', () => this.callbacks.onExit?.());
  }

  async start() {
    if (this.destroyed) throw new Error('Игровой экземпляр уже уничтожен.');
    if (this.started) return;
    this.mapData = buildMap(this.config.map, this.scene);
    this.colliders = this.mapData.colliders;
    this.solidMeshes = this.mapData.solidMeshes;
    this.navPoints = this.mapData.navPoints;
    this.scene.background = new THREE.Color(this.mapData.background);
    this.scene.fog = new THREE.Fog(this.mapData.fog, this.mapData.fogNear, this.mapData.fogFar);
    this.scene.add(new THREE.HemisphereLight(0xfff0d0, 0x46513d, 2.1));
    const sun = new THREE.DirectionalLight(0xffdfad, 2.3);
    sun.position.set(-25, 45, 20);
    this.scene.add(sun);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.28));
    this.setupPlayer();
    this.spawnBots();
    this.owned = new Set([this.loadout.primary, this.loadout.secondary, 'knife']);
    for (const id of this.owned) this.ensureWeapon(id);
    this.switchWeapon('primary', true);
    this.started = true;
    this.resize();
    $('radar-map').textContent = this.mapData.name;
    $('click-to-play').hidden = false;
    this.updateHUD();
    this.drawRadar();
    this.clock.start();
    this.animate();
  }

  setupPlayer() {
    const spawn = this.getSpawn(this.config.team, false);
    this.player = {
      pos: spawn.clone(), velocity: new THREE.Vector3(), team: this.config.team,
      enemyTeam: this.config.team === 'CT' ? 'T' : 'CT', health: 100, armor: 0,
      alive: true, respawnAt: 0, height: 1.8, radius: 0.35, grounded: false,
      money: 800, kills: 0, deaths: 0,
    };
    this.camera.position.set(spawn.x, spawn.y + 1.65, spawn.z);
    this.camera.rotation.set(0, this.getSpawnYaw(spawn), 0);
  }

  isSpawnPositionBlocked(position, radius = 0.45) {
    const bounds = this.mapData?.bounds;
    if (bounds && (position.x < bounds.minX + radius || position.x > bounds.maxX - radius
      || position.z < bounds.minZ + radius || position.z > bounds.maxZ - radius)) return true;
    return (this.colliders || []).some((box) => (
      box.max.y > 0.2 && box.min.y < 1.8
      && position.x + radius > box.min.x && position.x - radius < box.max.x
      && position.z + radius > box.min.z && position.z - radius < box.max.z
    ));
  }

  isSpawnPositionClear(position, ignore = null, minPlayerDistance = 0) {
    if (this.isSpawnPositionBlocked(position)) return false;
    if (this.player && minPlayerDistance > 0 && position.distanceTo(this.player.pos) < minPlayerDistance) return false;
    return !this.bots.some((other) => other !== ignore && other.pos && other.alive !== false
      && position.distanceTo(other.pos) < 1.8);
  }

  getSpawn(team, randomOffset = true) {
    const base = (team === 'CT' ? this.mapData.spawnCT : this.mapData.spawnT).clone();
    const bounds = this.mapData.bounds || { minX: base.x - 32, maxX: base.x + 32, minZ: base.z - 36, maxZ: base.z + 36 };
    for (let attempt = 0; attempt < 32; attempt += 1) {
      const candidate = base.clone();
      if (attempt > 0) {
        const angle = attempt * 2.399;
        const radius = randomOffset ? 1 + (attempt % 6) * 0.65 : 2 + (attempt % 5) * 0.8;
        candidate.x += Math.cos(angle) * radius + (randomOffset ? (Math.random() - 0.5) : 0);
        candidate.z += Math.sin(angle) * radius + (randomOffset ? (Math.random() - 0.5) : 0);
        candidate.x = clamp(candidate.x, bounds.minX + 1.2, bounds.maxX - 1.2);
        candidate.z = clamp(candidate.z, bounds.minZ + 1.2, bounds.maxZ - 1.2);
      }
      if (this.isSpawnPositionClear(candidate)) return candidate;
    }
    const fallback = this.navPoints.find((point) => this.isSpawnPositionClear(point.pos));
    return fallback ? fallback.pos.clone() : base;
  }

  getSpawnYaw(position) {
    const bounds = this.mapData?.bounds;
    const center = bounds
      ? new THREE.Vector3((bounds.minX + bounds.maxX) / 2, position.y, (bounds.minZ + bounds.maxZ) / 2)
      : new THREE.Vector3(0, position.y, 0);
    const direction = center.sub(position);
    direction.y = 0;
    if (direction.lengthSq() < 0.0001) return 0;
    // Models and the camera look down local -Z. Keep the historical +π CT
    // representation instead of returning the equivalent -π from atan2.
    const yaw = Math.atan2(-direction.x, -direction.z);
    return yaw < 0 ? yaw + Math.PI * 2 : yaw;
  }

  getBotSpawn(team, index = 0, ignore = null) {
    const base = (team === 'CT' ? this.mapData.spawnCT : this.mapData.spawnT).clone();
    const bounds = this.mapData.bounds || { minX: base.x - 8, maxX: base.x + 8, minZ: base.z - 8, maxZ: base.z + 8 };
    for (let attempt = 0; attempt < 48; attempt += 1) {
      const angle = index * 2.399 + attempt * 2.399 + (team === 'T' ? Math.PI : 0);
      const radius = 4 + (attempt % 5) * 0.9;
      const candidate = base.clone();
      candidate.x = clamp(base.x + Math.cos(angle) * radius, bounds.minX + 1.2, bounds.maxX - 1.2);
      candidate.z = clamp(base.z + Math.sin(angle) * radius, bounds.minZ + 1.2, bounds.maxZ - 1.2);
      if (this.isSpawnPositionClear(candidate, ignore, 5)) return candidate;
    }
    // Use a safe graph node when the spawn area is crowded or enclosed.
    const fallback = this.navPoints.find((point) => this.isSpawnPositionClear(point.pos, ignore, 5));
    if (fallback) return fallback.pos.clone();
    return base;
  }

  spawnBots() {
    const count = clamp(Number(this.config.botCount) || 5, 1, 7);
    if (this.config.mode === 'bots') {
      for (let i = 0; i < count - 1; i += 1) this.createBot(this.player.team, i, true);
      for (let i = 0; i < count; i += 1) this.createBot(this.player.enemyTeam, i, false);
    } else {
      for (let i = 0; i < count; i += 1) this.createBot(this.player.enemyTeam, i, false);
    }
  }

  createBot(team, index, ally) {
    const group = createBotModel(team);
    const pos = this.getBotSpawn(team, index);
    group.position.copy(pos);
    group.rotation.y = this.getSpawnYaw(pos);
    this.scene.add(group);
    const difficulty = ally ? 'normal' : this.config.difficulty;
    const weaponChoices = difficulty === 'hard' ? ['ak47', 'm4a1', 'm4a1'] : difficulty === 'easy' ? ['usp', 'glock', 'ak47'] : ['ak47', 'm4a1', 'usp'];
    const weapon = weaponChoices[Math.floor(Math.random() * weaponChoices.length)];
    const bot = {
      id: `${team}-${ally ? 'ally' : 'enemy'}-${index}`, name: `${ally ? 'Союзник' : 'Враг'} ${index + 1}`,
      team, ally, group, pos, velocity: new THREE.Vector3(), health: 100, alive: true,
      weapon, difficulty, nextShot: 0, nextThink: 0, respawnAt: 0, target: null,
      hasLOS: false, path: [], pathTarget: null, pathTime: 0, strafe: Math.random() > .5 ? 1 : -1,
      patrolTarget: null, patrolTime: 0, strafeTime: 0, stuckTime: 0, kills: 0,
      walkPhase: Math.random() * Math.PI * 2, recoil: 0, deathTime: 0, deathDuration: 0.7,
      deathDirection: Math.random() > 0.5 ? 1 : -1, pauseUntil: 0,
    };
    for (const hitbox of group.userData.hitboxes) {
      hitbox.userData.bot = bot;
      hitbox.userData.part = hitbox === group.userData.head ? 'head' : 'body';
      this.hitMeshes.push(hitbox);
    }
    this.bots.push(bot);
    return bot;
  }

  ensureWeapon(id) {
    if (this.weaponStates[id]) return this.weaponStates[id];
    const definition = this.catalog.weapons[id];
    if (!definition) throw new Error(`Unknown weapon: ${id}`);
    this.weaponStates[id] = {
      id, ammo: definition.mag, reserve: definition.reserve, nextShot: 0,
      reloading: false, reloadEnd: 0, suppressed: false,
    };
    return this.weaponStates[id];
  }

  get currentState() { return this.weaponStates[this.currentWeapon]; }
  get currentDefinition() { return this.catalog.weapons[this.currentWeapon]; }

  resetRecoil() {
    this.recoil = 0;
    this.recoilRecovery.pitch = 0;
    this.recoilRecovery.yaw = 0;
    this.sprayIndex = 0;
    this.lastShotTime = -Infinity;
    this.fireKick = 0;
    this.meleeKick = 0;
  }

  setInspectionUI(visible) {
    if (typeof document === 'undefined') return;
    const label = document.getElementById('inspect-label');
    if (label) label.hidden = !visible;
    const crosshair = document.getElementById('crosshair');
    if (crosshair) crosshair.hidden = visible || this.scoped || !this.player?.alive || this.matchEnded;
  }

  stopInspection() {
    const wasInspecting = this.inspecting;
    this.inspecting = false;
    this.inspectElapsed = 0;
    this.inspectWeapon = null;
    if (wasInspecting) this.setInspectionUI(false);
  }

  startInspection() {
    if (!this.player?.alive || this.paused || this.buyOpen || this.matchEnded || this.destroyed
      || this.scoped || this.currentState?.reloading || !this.currentWeapon) return;
    this.inspecting = true;
    this.inspectElapsed = 0;
    this.inspectWeapon = this.currentWeapon;
    this.mouseDown = false;
    this.setInspectionUI(true);
    this.sound.inspect?.();
  }

  toggleInspection() {
    if (this.inspecting) this.stopInspection();
    else this.startInspection();
  }

  getInspectionWeight() {
    if (!this.inspecting) return 0;
    const progress = clamp(this.inspectElapsed / (this.inspectDuration || 2), 0, 1);
    const enter = clamp(progress / 0.22, 0, 1);
    const exit = clamp((1 - progress) / 0.22, 0, 1);
    const value = Math.min(enter, exit);
    return value * value * (3 - 2 * value);
  }

  switchWeapon(slot, force = false) {
    if (!this.player || (!force && this.currentSlot === slot)) return;
    this.stopInspection();
    // A reload belongs to the slot that started it. Cancel it before changing
    // slots so its absolute deadline cannot remain stale while hidden.
    if (this.currentState?.reloading) this.cancelReload();
    const id = this.loadout[slot];
    if (!id) return;
    if (this.scoped) this.toggleScope(false);
    this.currentSlot = slot;
    this.currentWeapon = id;
    this.resetRecoil();
    const state = this.ensureWeapon(id);
    state.reloading = false;
    this.buildViewmodel(id);
    this.switchElapsed = 0;
    this.fireKick = 0;
    this.meleeKick = 0;
    this.sound.switch();
    this.updateHUD();
  }

  getEquippedSkin(id) {
    const uid = this.profile?.equipped?.[id];
    return this.profile?.inventory?.find((item) => item.uid === uid) || null;
  }

  buildViewmodel(id) {
    if (this.viewModel) disposeModel(this.viewModel);
    const definition = this.catalog.weapons[id];
    const skin = this.getEquippedSkin(id);
    const model = createWeaponModel(id, skin?.colors || definition.colors, this.currentState?.suppressed || false);
    this.viewModel = new THREE.Group();
    this.viewModel.add(model);
    const rifle = ['ak47', 'm4a1', 'awp'].includes(id);
    const knife = id === 'knife';
    const awp = id === 'awp';
    const pose = knife
      ? { position: [0.28, -0.25, -1.08], scale: 0.54, yaw: 0.35, pitch: 0.08, roll: -0.08 }
      : awp
        ? { position: [0.35, -0.29, -1.58], scale: 0.46, yaw: 0.30, pitch: 0.14, roll: -0.03 }
        : rifle
          ? { position: [0.35, -0.29, -1.52], scale: 0.52, yaw: 0.28, pitch: 0.16, roll: -0.04 }
          : { position: [0.31, -0.26, -1.22], scale: 0.56, yaw: 0.42, pitch: 0.10, roll: 0.03 };
    this.viewModelBase = new THREE.Vector3(...pose.position);
    this.viewModel.position.copy(this.viewModelBase);
    this.viewModel.scale.setScalar(pose.scale);
    this.viewModel.rotation.order = 'YXZ';
    this.viewModelYaw = pose.yaw;
    this.viewModelPitch = pose.pitch;
    this.viewModelRoll = pose.roll;
    this.viewModel.rotation.set(this.viewModelPitch, this.viewModelYaw, this.viewModelRoll);
    this.muzzleFlash = new THREE.Mesh(
      new THREE.SphereGeometry(id === 'awp' ? 0.09 : 0.065, 5, 4),
      new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9 }),
    );
    this.muzzleFlash.position.copy(model.userData.muzzlePosition);
    this.muzzleFlash.visible = false;
    model.add(this.muzzleFlash);
    this.muzzleLight = new THREE.PointLight(0xffb35c, 0, 2.5, 2);
    this.muzzleLight.position.copy(model.userData.muzzlePosition);
    model.add(this.muzzleLight);
    this.viewScene.add(this.viewModel);
    this.muzzleFlashUntil = 0;
  }

  resize() {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.viewCamera.aspect = width / height;
    this.viewCamera.updateProjectionMatrix();
  }

  requestLock() {
    if (this.destroyed || this.matchEnded || this.buyOpen) return;
    this.sound.ensure();
    if (this.fallbackLook) {
      this.locked = true;
      $('click-to-play').hidden = true;
      return;
    }
    try {
      const result = this.controls.lock();
      if (result?.catch) result.catch(this.onPointerError);
    } catch {
      this.onPointerError();
    }
  }

  pauseClock() {
    if (this.pauseStartedAt === null) this.pauseStartedAt = performance.now() / 1000;
  }

  resumeClock() {
    if (this.pauseStartedAt === null) return;
    const now = performance.now() / 1000;
    const pausedFor = Math.max(0, now - this.pauseStartedAt);
    this.pauseStartedAt = null;
    if (pausedFor <= 0) return;
    for (const state of Object.values(this.weaponStates)) {
      if (state.reloading) state.reloadEnd += pausedFor;
    }
    for (const bot of this.bots) {
      for (const key of ['nextShot', 'nextThink', 'pathTime', 'patrolTime', 'strafeTime', 'pauseUntil', 'respawnAt']) {
        if (Number.isFinite(bot[key])) bot[key] += pausedFor;
      }
    }
    if (this.player && !this.player.alive) this.player.respawnAt += pausedFor;
  }

  pause() {
    if (this.destroyed || this.matchEnded || this.buyOpen || this.paused) return;
    this.stopInspection();
    this.pauseClock();
    this.paused = true;
    this.mouseDown = false;
    this.keys = Object.create(null);
    $('pause-menu').hidden = false;
    $('click-to-play').hidden = true;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  resume() {
    if (this.destroyed || this.matchEnded || this.buyOpen) return;
    this.resumeClock();
    this.paused = false;
    $('pause-menu').hidden = true;
    if (this.fallbackLook) {
      this.locked = true;
      $('click-to-play').hidden = true;
      return;
    }
    this.requestLock();
  }

  openBuy() {
    if (!this.player?.alive || this.matchEnded || this.destroyed || this.paused) return;
    this.stopInspection();
    this.pauseClock();
    this.buyOpen = true;
    this.paused = true;
    this.mouseDown = false;
    this.keys = Object.create(null);
    $('pause-menu').hidden = true;
    $('click-to-play').hidden = true;
    $('buy-menu').hidden = false;
    this.renderBuyMenu();
    if (document.pointerLockElement) document.exitPointerLock();
  }

  closeBuy() {
    if (!this.buyOpen) return;
    this.buyOpen = false;
    $('buy-menu').hidden = true;
    this.resumeClock();
    this.paused = false;
    this.requestLock();
  }

  renderBuyMenu() {
    const categories = [
      { title: 'Pistols', items: ['usp', 'glock', 'deagle'].map((id) => ({ id, kind: 'weapon' })) },
      { title: 'Rifles', items: ['ak47', 'm4a1', 'awp'].map((id) => ({ id, kind: 'weapon' })) },
      { title: 'Equipment', items: [{ id: 'armor', kind: 'armor' }, { id: 'ammo', kind: 'ammo' }] },
    ];
    $('buy-money').textContent = `$${this.player.money}`;
    $('buy-categories').innerHTML = categories.map((category) => `
      <section class="buy-category"><h3>${category.title}</h3>${category.items.map((item) => {
        if (item.kind === 'weapon') {
          const definition = this.catalog.weapons[item.id];
          const owned = this.owned.has(item.id);
          const price = owned ? 0 : definition.price;
          const disabled = !owned && this.player.money < price;
          return `<button class="buy-item" data-buy="${item.id}" ${disabled ? 'disabled' : ''}><span>${escapeHtml(definition.name)}${owned ? ' · OWNED' : ''}</span><span>${owned ? 'Экипировать' : `$${price}`}</span></button>`;
        }
        const price = item.kind === 'armor' ? 650 : 40;
        const disabled = this.player.money < price
          || (item.kind === 'armor' && this.player.armor >= 100)
          || (item.kind === 'ammo' && (this.currentState?.reserve ?? 0) >= 240);
        return `<button class="buy-item" data-buy="${item.id}" ${disabled ? 'disabled' : ''}><span>${item.kind === 'armor' ? 'Kevlar + Helmet' : 'Booster Ammo'}</span><span>$${price}</span></button>`;
      }).join('')}</section>`).join('');
  }

  buy(id) {
    if (!this.buyOpen || !this.player?.alive || this.matchEnded || this.destroyed) return;
    const definition = this.catalog.weapons[id];
    if (definition) {
      const owned = this.owned.has(id);
      if (!owned) {
        if (this.player.money < definition.price) return;
        this.player.money -= definition.price;
        this.owned.add(id);
        this.ensureWeapon(id);
      }
      const slot = definition.slot;
      this.loadout[slot] = id;
      this.switchWeapon(slot, true);
      this.sound.buy();
      this.closeBuy();
    } else if (id === 'armor') {
      if (this.player.money < 650 || this.player.armor >= 100) return;
      this.player.money -= 650;
      this.player.armor = 100;
      this.sound.buy();
      this.renderBuyMenu();
    } else if (id === 'ammo') {
      if (this.player.money < 40) return;
      const state = this.currentState;
      if (!state || this.currentWeapon === 'knife' || state.reserve >= 240) return;
      this.player.money -= 40;
      state.reserve = Math.min(240, state.reserve + this.currentDefinition.mag * 2);
      this.sound.buy();
      this.renderBuyMenu();
    }
    this.updateHUD();
  }

  altAction() {
    if (!this.player?.alive || this.paused || this.buyOpen || this.matchEnded || this.destroyed) return;
    if (this.currentWeapon === 'awp') this.toggleScope();
    else if (this.currentWeapon === 'm4a1') this.toggleSilencer();
  }

  toggleScope(force) {
    if (this.currentWeapon !== 'awp') return;
    this.stopInspection();
    if (force !== false && (!this.player?.alive || this.paused || this.buyOpen || this.matchEnded || this.destroyed)) return;
    this.scoped = typeof force === 'boolean' ? force : !this.scoped;
    this.camera.fov = this.scoped ? 35 : 75;
    this.camera.updateProjectionMatrix();
    $('scope-overlay').hidden = !this.scoped;
    $('crosshair').hidden = this.scoped;
    if (this.viewModel) this.viewModel.visible = !this.scoped;
  }

  toggleSilencer() {
    if (this.currentWeapon !== 'm4a1' || !this.player?.alive || this.paused || this.buyOpen || this.matchEnded || this.destroyed) return;
    this.stopInspection();
    const state = this.currentState;
    if (!state) return;
    state.suppressed = !state.suppressed;
    this.buildViewmodel(this.currentWeapon);
    this.showNotice(state.suppressed ? 'Глушитель M4A1: ВКЛ' : 'Глушитель M4A1: ВЫКЛ');
    this.sound.switch();
  }

  cancelReload() {
    const state = this.currentState;
    if (!state) return;
    state.reloading = false;
    state.reloadEnd = 0;
  }

  startReload() {
    const state = this.currentState;
    const definition = this.currentDefinition;
    if (!this.player?.alive || this.paused || this.buyOpen || this.matchEnded || this.destroyed) return;
    if (!state || !definition || this.currentWeapon === 'knife' || state.reloading || state.ammo >= definition.mag || state.reserve <= 0) return;
    this.stopInspection();
    state.reloading = true;
    this.sprayIndex = 0;
    state.reloadEnd = performance.now() / 1000 + definition.reload;
    this.sound.reload();
    this.updateHUD();
  }

  finishReload() {
    const state = this.currentState;
    const definition = this.currentDefinition;
    if (!state?.reloading || !definition) return;
    const needed = definition.mag - state.ammo;
    const loaded = Math.min(needed, state.reserve);
    state.ammo += loaded;
    state.reserve -= loaded;
    state.reloading = false;
    this.updateHUD();
  }

  applyRecoil(definition, now) {
    if (now - this.lastShotTime > 0.85) this.sprayIndex = 0;
    this.lastShotTime = now;
    const pattern = RECOIL_PATTERNS[this.currentWeapon] || RECOIL_PATTERNS.ak47;
    const step = pattern[this.sprayIndex % pattern.length];
    this.sprayIndex += 1;
    const pitch = step[0] * definition.recoil * 0.75;
    const yaw = step[1] * definition.recoil * 0.55;
    this.camera.rotateX(pitch);
    this.camera.rotateY(yaw);
    this.recoilRecovery.pitch += pitch;
    this.recoilRecovery.yaw += yaw;
  }

  recoverRecoil(dt, now) {
    if (now - this.lastShotTime < 0.12) return;
    const recovery = 1 - Math.exp(-dt * 7);
    const pitch = this.recoilRecovery.pitch * recovery;
    const yaw = this.recoilRecovery.yaw * recovery;
    if (Math.abs(pitch) > 0.000001 || Math.abs(yaw) > 0.000001) {
      // Reverse the local rotations so mouse look remains under player control.
      this.camera.rotateY(-yaw);
      this.camera.rotateX(-pitch);
      this.recoilRecovery.pitch -= pitch;
      this.recoilRecovery.yaw -= yaw;
    }
    if (Math.abs(this.recoilRecovery.pitch) < 0.00001) this.recoilRecovery.pitch = 0;
    if (Math.abs(this.recoilRecovery.yaw) < 0.00001) this.recoilRecovery.yaw = 0;
  }

  getDamageDirection(attacker = this.damageDirectionAttacker) {
    if (!attacker?.pos || !this.player || !this.camera) return null;
    const relative = attacker.pos.clone().sub(this.player.pos);
    relative.y = 0;
    const forward = this.camera.getWorldDirection(new THREE.Vector3());
    forward.y = 0;
    if (forward.lengthSq() < 0.001) forward.set(0, 0, -1);
    forward.normalize();
    if (relative.lengthSq() < 0.000001) return { angle: 0, sector: 'front', label: 'СПЕРЕДИ' };
    relative.normalize();
    const right = new THREE.Vector3().crossVectors(forward, UP).normalize();
    const angle = Math.atan2(relative.dot(right), relative.dot(forward));
    const absolute = Math.abs(angle);
    if (absolute <= Math.PI / 4) return { angle, sector: 'front', label: 'СПЕРЕДИ' };
    if (absolute >= Math.PI * 3 / 4) return { angle, sector: 'back', label: 'СЗАДИ' };
    return angle > 0
      ? { angle, sector: 'right', label: 'СПРАВА' }
      : { angle, sector: 'left', label: 'СЛЕВА' };
  }

  showDamageDirection(attacker) {
    if (!this.getDamageDirection(attacker)) return;
    this.damageDirectionAttacker = attacker;
    this.damageDirectionTime = 1.5;
    const marker = $('damage-direction');
    marker.hidden = false;
    marker.style.opacity = '1';
    const hitmarker = $('damage-hitmarker');
    hitmarker.classList.add('active');
    clearTimeout(this.damageHitmarkerTimer);
    this.damageHitmarkerTimer = setTimeout(() => hitmarker.classList.remove('active'), 180);
    this.updateDamageDirection(0);
  }

  updateDamageDirection(dt) {
    if (this.damageDirectionTime <= 0 || !this.damageDirectionAttacker) return;
    const marker = $('damage-direction');
    const direction = this.getDamageDirection();
    if (direction) {
      marker.style.setProperty('--damage-angle', `${direction.angle}rad`);
      marker.style.setProperty('--damage-counter-angle', `${-direction.angle}rad`);
      marker.dataset.direction = direction.sector;
      const label = marker.querySelector('.damage-direction-label');
      if (label) label.textContent = direction.label;
    }
    this.damageDirectionTime = Math.max(0, this.damageDirectionTime - dt);
    marker.style.opacity = String(clamp(this.damageDirectionTime / 0.55, 0, 1));
    if (this.damageDirectionTime <= 0) marker.hidden = true;
  }

  tryFire() {
    if (!this.locked || this.paused || this.buyOpen || this.matchEnded || !this.player?.alive) return;
    if (this.inspecting) this.stopInspection();
    const state = this.currentState;
    const definition = this.currentDefinition;
    if (!state || !definition) return;
    const now = performance.now() / 1000;
    if (state.reloading || now < state.nextShot) return;
    if (this.currentWeapon === 'knife') { this.melee(); return; }
    if (state.ammo <= 0) { this.sound.empty(); this.startReload(); return; }
    state.ammo -= 1;
    state.nextShot = now + 60 / definition.rpm;
    this.shotSide = this.sprayIndex % 2 === 0 ? -1 : 1;
    this.fireKick = 1;
    this.recoil = Math.min(0.2, this.recoil + definition.recoil);
    this.sound.shot(this.currentWeapon, state.suppressed);
    if (this.muzzleFlash) {
      this.muzzleFlash.visible = true;
      this.muzzleFlashUntil = now + 0.065;
    }
    if (this.muzzleLight) this.muzzleLight.intensity = state.suppressed ? 0.7 : 3.2;
    const direction = this.camera.getWorldDirection(new THREE.Vector3());
    const right = new THREE.Vector3().crossVectors(direction, UP);
    if (right.lengthSq() < 0.001) right.set(1, 0, 0); else right.normalize();
    const up = new THREE.Vector3().crossVectors(right, direction).normalize();
    const speed = Math.hypot(this.player.velocity.x, this.player.velocity.z);
    const spread = definition.spread + speed * 0.0025 + this.recoil * 0.025 + (this.player.grounded ? 0 : 0.035);
    direction.addScaledVector(right, (Math.random() - 0.5) * spread * 2);
    direction.addScaledVector(up, (Math.random() - 0.5) * spread * 2);
    direction.normalize();
    this.scene.updateMatrixWorld(true);
    this.raycaster.set(this.camera.position, direction);
    this.raycaster.far = definition.range;
    const hits = this.raycaster.intersectObjects([...this.solidMeshes, ...this.hitMeshes], false);
    let hit = null;
    for (const candidate of hits) {
      const bot = candidate.object.userData.bot;
      if (bot && !bot.alive) continue;
      hit = candidate;
      break;
    }
    const end = hit ? hit.point.clone() : this.camera.position.clone().addScaledVector(direction, definition.range);
    if (hit) {
      const bot = hit.object.userData.bot;
      if (bot) {
        if (bot.alive && bot.team !== this.player.team) {
          const headshot = hit.object.userData.part === 'head';
          const damage = definition.damage * (headshot ? 4 : 1) * (state.suppressed ? 0.9 : 1);
          this.damageBot(bot, damage, 'player', definition.name, headshot);
          this.showHitmarker();
          this.sound.hit();
        }
      } else this.addBulletHole(hit);
    }
    const start = this.camera.position.clone().addScaledVector(direction, 0.35).addScaledVector(right, 0.12).addScaledVector(up, -0.1);
    this.addTracer(start, end);
    this.applyRecoil(definition, now);
    this.updateHUD();
  }

  melee() {
    if (this.inspecting) this.stopInspection();
    const now = performance.now() / 1000;
    const state = this.currentState;
    if (!state || now < state.nextShot) return;
    state.nextShot = now + 60 / this.currentDefinition.rpm;
    this.meleeKick = 1;
    this.recoil = 0.08;
    this.sound.melee();
    const direction = this.camera.getWorldDirection(new THREE.Vector3());
    this.scene.updateMatrixWorld(true);
    this.raycaster.set(this.camera.position, direction);
    this.raycaster.far = this.currentDefinition.range;
    const hits = this.raycaster.intersectObjects([...this.solidMeshes, ...this.hitMeshes], false);
    let hit = null;
    for (const candidate of hits) {
      const bot = candidate.object.userData.bot;
      if (bot && !bot.alive) continue;
      hit = candidate;
      break;
    }
    const bot = hit?.object.userData.bot;
    if (bot && bot.alive && bot.team !== this.player.team) {
      const headshot = hit.object.userData.part === 'head';
      this.damageBot(bot, this.currentDefinition.damage * (headshot ? 2 : 1), 'player', 'Knife', headshot);
      this.showHitmarker();
      this.sound.hit();
    }
    this.updateHUD();
  }

  addBulletHole(hit) {
    if (!hit.face) return;
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
    const position = hit.point.clone().addScaledVector(normal, 0.008);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.13, 0.13),
      new THREE.MeshBasicMaterial({ map: this.bulletHoleTexture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    );
    mesh.position.copy(position);
    mesh.lookAt(position.clone().add(normal));
    this.scene.add(mesh);
    this.bulletHoles.push(mesh);
    if (this.bulletHoles.length > 80) {
      const old = this.bulletHoles.shift();
      old.geometry.dispose(); old.material.dispose(); old.removeFromParent();
    }
  }

  addTracer(start, end) {
    const geometry = new THREE.BufferGeometry().setFromPoints([start, end]);
    const material = new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.65 });
    const line = new THREE.Line(geometry, material);
    this.scene.add(line);
    this.tracers.push({ line, life: 0.065 });
  }

  updateEffects(dt) {
    for (let i = this.tracers.length - 1; i >= 0; i -= 1) {
      const tracer = this.tracers[i];
      tracer.life -= dt;
      tracer.line.material.opacity = Math.max(0, tracer.life / 0.065) * 0.65;
      if (tracer.life <= 0) {
        tracer.line.geometry.dispose(); tracer.line.material.dispose(); tracer.line.removeFromParent();
        this.tracers.splice(i, 1);
      }
    }
  }

  updatePlayer(dt, now) {
    const player = this.player;
    if (!player.alive) {
      if (now >= player.respawnAt && !this.matchEnded) this.respawnPlayer();
      return;
    }
    const crouching = this.keys.ControlLeft || this.keys.ControlRight;
    player.height = crouching ? 1.2 : 1.8;
    const forward = this.camera.getWorldDirection(new THREE.Vector3());
    forward.y = 0;
    if (forward.lengthSq() < 0.001) forward.set(0, 0, -1); else forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, UP).normalize();
    const move = new THREE.Vector3();
    if (this.keys.KeyW) move.add(forward);
    if (this.keys.KeyS) move.sub(forward);
    if (this.keys.KeyD) move.add(right);
    if (this.keys.KeyA) move.sub(right);
    if (move.lengthSq() > 0) move.normalize();
    const walking = this.keys.ShiftLeft || this.keys.ShiftRight;
    const speed = (crouching ? 2.2 : walking ? 2.6 : 5.4) * (this.inspecting ? 0.55 : 1);
    const acceleration = 1 - Math.exp(-dt * 12);
    player.velocity.x += (move.x * speed - player.velocity.x) * acceleration;
    player.velocity.z += (move.z * speed - player.velocity.z) * acceleration;
    if (this.keys.Space && player.grounded) {
      player.velocity.y = 7.2;
      player.grounded = false;
    }
    this.moveActor(player, dt, player.radius, player.height);
    const eyeHeight = crouching ? 1.0 : 1.65;
    this.camera.position.set(player.pos.x, player.pos.y + eyeHeight, player.pos.z);
    const horizontalSpeed = Math.hypot(player.velocity.x, player.velocity.z);
    if (player.grounded && horizontalSpeed > 0.6) {
      this.stepTimer -= dt;
      if (this.stepTimer <= 0) { this.sound.step(walking); this.stepTimer = walking ? 0.65 : 0.38; }
    } else this.stepTimer = 0;
    if (this.mouseDown && this.currentDefinition?.auto) this.tryFire();
  }

  horizontalOverlap(position, box, radius) {
    return horizontalOverlapPhysics(position, box, radius);
  }

  verticalOverlap(position, box, height) {
    return verticalOverlapPhysics(position, box, height);
  }

  resolveHorizontal(actor, axis, radius, height) {
    resolveHorizontalPhysics(actor, axis, radius, height, this.colliders);
  }

  moveActor(actor, dt, radius, height) {
    moveActorPhysics(actor, dt, radius, height, this.colliders, {
      onFall: (fallingActor) => {
        if (fallingActor === this.player) this.killPlayer(null, 'Fall');
        else this.respawnBot(fallingActor, performance.now() / 1000);
      },
    });
    this.resolveActorCollisions(actor, radius, height);
  }

  resolveActorCollisions(actor, radius, height) {
    if (!actor || !this.player) return;
    const others = actor === this.player
      ? (this.bots || [])
      : [this.player, ...(this.bots || []).filter((other) => other !== actor)];
    for (let pass = 0; pass < 2; pass += 1) {
      let collided = false;
      for (const other of others) {
        if (!other || other === actor || other.alive === false) continue;
        if (!resolveActorOverlapPhysics(actor, other, radius, other.radius || 0.35)) continue;
        collided = true;
        // Actor separation must not push anybody through a nearby wall.
        resolveHorizontalPhysics(actor, 'x', radius, height, this.colliders);
        resolveHorizontalPhysics(actor, 'z', radius, height, this.colliders);
      }
      if (!collided) break;
    }
  }

  hasLineOfSight(from, to) {
    return hasLineOfSightPhysics(this.colliders, from, to);
  }

  nearestNav(position) {
    return nearestNavOnGraph(this.navPoints, position);
  }

  findPath(start, end) {
    return findPathOnGraph(this.navPoints, start, end);
  }

  botTargetPosition(target, head = false) {
    if (target.kind === 'player') {
      const height = this.player.height || 1.8;
      const offset = head ? Math.max(0.4, height - 0.15) : height * 0.58;
      return this.player.pos.clone().add(new THREE.Vector3(0, offset, 0));
    }
    return target.ref.pos.clone().add(new THREE.Vector3(0, head ? 1.65 : 1.05, 0));
  }

  findBotTarget(bot) {
    const origin = bot.pos.clone().add(new THREE.Vector3(0, 1.55, 0));
    let visible = null;
    let visibleDistance = Infinity;
    const consider = (kind, ref, team) => {
      if (team === bot.team) return;
      const position = kind === 'player' ? this.player.pos : ref.pos;
      const distance = origin.distanceTo(position);
      if (distance >= 38 || distance >= visibleDistance) return;
      const candidate = { kind, ref };
      // Never acquire the current position of an opponent through a wall.
      // Without line of sight the bot keeps roaming instead of wall-hacking.
      if (this.hasLineOfSight(origin, this.botTargetPosition(candidate))) {
        visibleDistance = distance;
        visible = candidate;
      }
    };
    if (this.player.alive) consider('player', this.player, this.player.team);
    for (const other of this.bots) if (other !== bot && other.alive) consider('bot', other, other.team);
    return visible;
  }

  updateBots(dt, now) {
    for (const bot of this.bots) {
      if (this.matchEnded) break;
      if (!bot.alive) {
        this.updateBotDeath(bot, dt, now);
        continue;
      }
      this.updateBot(bot, dt, now);
    }
  }

  updateBotDeath(bot, dt, now) {
    if (bot.deathTime < bot.deathDuration) {
      bot.deathTime = Math.min(bot.deathDuration, bot.deathTime + dt);
      const progress = bot.deathTime / bot.deathDuration;
      const eased = progress * progress * (3 - 2 * progress);
      bot.group.rotation.y = bot.deathYaw;
      bot.group.rotation.z = bot.deathDirection * eased * Math.PI * 0.48;
      bot.group.rotation.x = eased * 0.22;
      bot.group.position.copy(bot.pos);
      bot.group.position.y = bot.pos.y - eased * 0.12;
      if (progress >= 1) bot.group.visible = false;
    }
    if (now >= bot.respawnAt && !this.matchEnded) this.respawnBot(bot, now);
  }

  faceBot(bot, direction, dt) {
    if (direction.lengthSq() < 0.0001) return;
    // Bot models point along local -Z, just like the camera.
    const targetYaw = Math.atan2(-direction.x, -direction.z);
    const currentYaw = bot.group.rotation.y;
    const delta = Math.atan2(Math.sin(targetYaw - currentYaw), Math.cos(targetYaw - currentYaw));
    const maxTurn = dt * 5;
    const yaw = currentYaw + clamp(delta, -maxTurn, maxTurn);
    // Keep yaw bounded without ever taking the long way around a circle.
    bot.group.rotation.y = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  }

  animateBotWalk(bot, dt, moving) {
    const speed = Math.hypot(bot.velocity.x, bot.velocity.z);
    bot.walkPhase += dt * (3 + speed * 2.4);
    const parts = bot.group.userData;
    const targetSwing = moving ? Math.min(0.65, speed * 0.18) : 0;
    const swing = Math.sin(bot.walkPhase) * targetSwing;
    const smoothing = 1 - Math.exp(-dt * 12);
    parts.leftLeg.rotation.x += (swing - parts.leftLeg.rotation.x) * smoothing;
    parts.rightLeg.rotation.x += (-swing - parts.rightLeg.rotation.x) * smoothing;
    parts.leftArm.rotation.x += (-swing * 0.65 - parts.leftArm.rotation.x) * smoothing;
    parts.rightArm.rotation.x += (swing * 0.65 - parts.rightArm.rotation.x) * smoothing;
  }

  updateBot(bot, dt, now) {
    bot.recoil = Math.max(0, (bot.recoil || 0) - dt * 8);
    const weapon = bot.group.userData.weapon;
    if (weapon) {
      weapon.position.z = -0.28 + bot.recoil * 0.06;
      weapon.rotation.x = bot.recoil * 0.08;
    }
    if (now < (bot.pauseUntil || 0)) {
      const damping = Math.exp(-dt * 10);
      bot.velocity.x *= damping;
      bot.velocity.z *= damping;
      this.moveActor(bot, dt, 0.35, 1.8);
      bot.group.position.copy(bot.pos);
      this.animateBotWalk(bot, dt, false);
      return;
    }
    if (now >= bot.nextThink) {
      bot.nextThink = now + 0.25 + Math.random() * 0.2;
      bot.target = this.findBotTarget(bot);
      if (bot.target) {
        const origin = bot.pos.clone().add(new THREE.Vector3(0, 1.55, 0));
        bot.hasLOS = this.hasLineOfSight(origin, this.botTargetPosition(bot.target));
      } else bot.hasLOS = false;
    }
    if (bot.target && (!bot.target.ref.alive || (bot.target.kind === 'player' && !this.player.alive))) bot.target = null;
    const targetPosition = bot.target ? this.botTargetPosition(bot.target) : null;
    let direction = new THREE.Vector3();
    let moving = false;
    if (bot.target && bot.hasLOS && targetPosition) {
      const toTarget = targetPosition.clone().sub(bot.pos); toTarget.y = 0;
      const distance = toTarget.length();
      if (distance > 0.01) toTarget.normalize();
      this.faceBot(bot, toTarget, dt);
      if (now >= bot.strafeTime) { bot.strafe *= -1; bot.strafeTime = now + 1.2 + Math.random(); }
      const side = new THREE.Vector3(-toTarget.z, 0, toTarget.x).multiplyScalar(bot.strafe * 0.55);
      direction.copy(side);
      if (distance > 14) direction.addScaledVector(toTarget, 0.65);
      if (distance < 4) direction.addScaledVector(toTarget, -0.7);
      moving = direction.lengthSq() > 0.01;
      const definition = this.catalog.weapons[bot.weapon];
      if (now >= bot.nextShot && distance < 38) this.shootBot(bot, now, definition);
    } else {
      const targetKey = bot.target?.ref || null;
      const targetChanged = bot.pathTarget !== targetKey;
      if (now >= bot.pathTime || targetChanged) {
        let destination;
        if (bot.target) destination = bot.target.ref.pos;
        else {
          const reachedPatrol = bot.patrolTarget && bot.path.length === 0
            && bot.patrolTarget.distanceTo(bot.pos) < 1.25;
          if (!bot.patrolTarget || reachedPatrol || now >= bot.patrolTime) {
            const enemyTeam = bot.team === 'CT' ? 'T' : 'CT';
            const patrolPoint = this.navPoints.length
              ? this.navPoints[Math.floor(Math.random() * this.navPoints.length)].pos
              : this.getSpawn(bot.team, true);
            // Mostly advance toward the opposing spawn so encounters happen;
            // occasional lateral patrols prevent perfectly predictable camping.
            bot.patrolTarget = (Math.random() < 0.75 ? this.getSpawn(enemyTeam, false) : patrolPoint).clone();
            bot.patrolTime = now + 25 + Math.random() * 10;
          }
          destination = bot.patrolTarget;
        }
        bot.path = this.findPath(bot.pos, destination);
        bot.pathTarget = targetKey;
        bot.pathTime = now + 1.1 + Math.random() * 0.8;
      }
      while (bot.path.length && bot.path[0].distanceTo(bot.pos) < 1.0) bot.path.shift();
      if (bot.path.length) {
        direction.copy(bot.path[0]).sub(bot.pos); direction.y = 0;
        if (direction.lengthSq() > 0.01) { direction.normalize(); moving = true; this.faceBot(bot, direction, dt); }
      }
    }
    const speed = bot.difficulty === 'easy' ? 2.1 : bot.difficulty === 'hard' ? 3.4 : 2.8;
    const acceleration = 1 - Math.exp(-dt * 8);
    const desiredX = moving ? direction.x * speed : 0;
    const desiredZ = moving ? direction.z * speed : 0;
    const oldX = bot.pos.x; const oldZ = bot.pos.z;
    bot.velocity.x += (desiredX - bot.velocity.x) * acceleration;
    bot.velocity.z += (desiredZ - bot.velocity.z) * acceleration;
    this.moveActor(bot, dt, 0.35, 1.8);
    bot.group.position.copy(bot.pos);
    if (moving && Math.hypot(bot.pos.x - oldX, bot.pos.z - oldZ) < 0.005) {
      bot.stuckTime += dt;
      if (bot.stuckTime > 0.7) { bot.path = []; bot.pathTarget = null; bot.pathTime = 0; bot.stuckTime = 0; }
    } else bot.stuckTime = 0;
    const actualSpeed = Math.hypot(bot.pos.x - oldX, bot.pos.z - oldZ) / Math.max(dt, 0.001);
    this.animateBotWalk(bot, dt, moving && actualSpeed > 0.15);
  }

  wallDistance(origin, direction, maxDistance) {
    return wallDistancePhysics(this.colliders, origin, direction, maxDistance);
  }

  shootBot(bot, now, definition) {
    if (!bot.alive || !bot.target?.ref?.alive || !definition) return;
    if (bot.target.ref.team === bot.team) return;
    const difficultyScale = bot.difficulty === 'easy' ? 1.8 : bot.difficulty === 'hard' ? 0.65 : 1;
    bot.nextShot = now + (60 / definition.rpm) * difficultyScale * (1.4 + Math.random());
    bot.recoil = 1;
    const origin = bot.pos.clone().add(new THREE.Vector3(0, 1.55, 0));
    const headAttempt = Math.random() < (bot.difficulty === 'hard' ? 0.16 : 0.06);
    const targetPosition = this.botTargetPosition(bot.target, headAttempt);
    const direction = targetPosition.clone().sub(origin).normalize();
    const spread = bot.difficulty === 'easy' ? 0.09 : bot.difficulty === 'hard' ? 0.018 : 0.045;
    direction.x += (Math.random() - 0.5) * spread;
    direction.y += (Math.random() - 0.5) * spread;
    direction.z += (Math.random() - 0.5) * spread;
    direction.normalize();
    const distance = origin.distanceTo(targetPosition);
    if (this.wallDistance(origin, direction, distance) < distance - 0.25) return;
    const ray = new THREE.Ray(origin, direction);
    const chest = this.botTargetPosition(bot.target, false);
    const head = this.botTargetPosition(bot.target, true);
    const headHit = ray.distanceToPoint(head) < 0.23;
    const bodyHit = ray.distanceToPoint(chest) < 0.43;
    const distanceToPlayer = origin.distanceTo(this.camera.position);
    const volume = clamp(1 - distanceToPlayer / 70, 0.08, 0.7);
    const toBot = bot.pos.clone().sub(this.camera.position); toBot.y = 0;
    const cameraForward = this.camera.getWorldDirection(new THREE.Vector3()); cameraForward.y = 0;
    if (toBot.lengthSq() > 0.001 && cameraForward.lengthSq() > 0.001) {
      toBot.normalize(); cameraForward.normalize();
      const right = new THREE.Vector3().crossVectors(cameraForward, UP).normalize();
      const pan = clamp(toBot.dot(right), -1, 1) * 0.75;
      this.sound.shot(bot.weapon, false, volume, pan);
    } else this.sound.shot(bot.weapon, false, volume);
    if (!headHit && !bodyHit) return;
    const damage = definition.damage * (bot.ally ? 0.28 : 0.52) * (headHit ? 2 : 1);
    if (bot.target.kind === 'player') this.damagePlayer(damage, bot, definition.name, headHit);
    else this.damageBot(bot.target.ref, damage, bot, definition.name, headHit);
  }

  damageBot(bot, amount, killer, weaponName, headshot = false) {
    if (this.matchEnded || !bot.alive || !Number.isFinite(amount) || amount <= 0) return;
    if (killer && typeof killer === 'object' && killer.team === bot.team) return;
    bot.health -= amount;
    if (bot.health <= 0) this.killBot(bot, killer, weaponName, headshot);
  }

  killBot(bot, killer, weaponName, headshot = false) {
    if (this.matchEnded || !bot.alive) return;
    if ((killer === 'player' && bot.team === this.player.team)
      || (killer && typeof killer === 'object' && killer.team === bot.team)) return;
    bot.alive = false;
    bot.deathTime = 0;
    bot.deathYaw = bot.group.rotation.y;
    bot.group.visible = true;
    bot.respawnAt = performance.now() / 1000 + 3;
    bot.target = null;
    if (killer === 'player') {
      this.player.kills += 1;
      this.match.scorePlayer += 1;
      this.player.money = Math.min(16000, this.player.money + 300);
      this.addKillfeed('Вы', bot.name, weaponName);
      this.emitReward('kill');
      this.sound.kill();
    } else if (killer?.team) {
      killer.kills = (killer.kills || 0) + 1;
      if (killer.team === this.player.team) this.match.scorePlayer += 1; else this.match.scoreEnemy += 1;
      this.addKillfeed(killer.name, bot.name, weaponName);
    }
    this.updateHUD();
    this.checkMatchEnd();
  }

  damagePlayer(amount, attacker, weaponName, headshot = false) {
    const player = this.player;
    if (!player.alive || this.matchEnded || !Number.isFinite(amount) || amount <= 0) return;
    if (attacker?.team && attacker.team === player.team) return;
    this.showDamageDirection(attacker);
    let remaining = amount;
    if (player.armor > 0) {
      const absorbed = Math.min(player.armor, remaining * 0.5);
      player.armor = Math.max(0, player.armor - absorbed);
      remaining -= absorbed;
    }
    player.health = Math.max(0, player.health - remaining);
    $('damage-overlay').style.opacity = '0.85';
    clearTimeout(this.damageOverlayTimer);
    this.damageOverlayTimer = setTimeout(() => {
      if (!this.destroyed) $('damage-overlay').style.opacity = '0';
    }, 120);
    this.updateHUD();
    if (player.health <= 0) this.killPlayer(attacker, weaponName, headshot);
  }

  killPlayer(attacker, weaponName = 'Unknown', headshot = false) {
    const player = this.player;
    if (!player.alive || this.matchEnded || attacker?.team === player.team) return;
    this.stopInspection();
    player.alive = false;
    const now = performance.now() / 1000;
    if (attacker?.pos && attacker !== player) {
      attacker.pauseUntil = now + 0.7;
      attacker.target = null;
      attacker.hasLOS = false;
      attacker.path = [];
      attacker.pathTarget = null;
      attacker.pathTime = 0;
      attacker.patrolTarget = null;
      attacker.patrolTime = 0;
    }
    player.deaths += 1;
    player.respawnAt = now + 4;
    player.velocity.set(0, 0, 0);
    this.keys = Object.create(null);
    this.mouseDown = false;
    this.resetRecoil();
    this.cancelReload();
    if (this.scoped) this.toggleScope(false);
    if (attacker?.team) this.match.scoreEnemy += 1;
    this.addKillfeed(attacker?.name || 'Окружение', 'Вы', weaponName);
    this.emitReward('death');
    $('death-screen').hidden = false;
    $('respawn-count').textContent = '4';
    this.updateHUD();
    this.checkMatchEnd();
  }

  respawnPlayer() {
    const player = this.player;
    this.stopInspection();
    this.damageDirectionTime = 0;
    this.damageDirectionAttacker = null;
    player.respawnAt = 0;
    $('damage-direction').hidden = true;
    $('damage-overlay').style.opacity = '0';
    clearTimeout(this.damageHitmarkerTimer);
    $('damage-hitmarker').classList.remove('active');
    player.pos.copy(this.getSpawn(player.team, false));
    player.velocity.set(0, 0, 0);
    player.health = 100;
    player.armor = 0;
    player.alive = true;
    player.height = 1.8;
    player.grounded = false;
    this.keys = Object.create(null);
    this.mouseDown = false;
    this.resetRecoil();
    this.cancelReload();
    this.switchElapsed = this.switchDuration;
    $('death-screen').hidden = true;
    this.camera.position.set(player.pos.x, player.pos.y + 1.65, player.pos.z);
    this.camera.rotation.set(0, this.getSpawnYaw(player.pos), 0);
    this.showNotice('Вы возродились');
    this.updateHUD();
  }

  respawnBot(bot, now) {
    bot.pos.copy(this.getBotSpawn(bot.team, this.bots.indexOf(bot), bot));
    bot.velocity.set(0, 0, 0);
    bot.health = 100;
    bot.alive = true;
    bot.deathTime = 0;
    bot.group.visible = true;
    bot.group.rotation.set(0, this.getSpawnYaw(bot.pos), 0);
    bot.group.userData.leftLeg.rotation.x = 0;
    bot.group.userData.rightLeg.rotation.x = 0;
    bot.group.userData.leftArm.rotation.x = 0;
    bot.group.userData.rightArm.rotation.x = 0;
    bot.group.position.copy(bot.pos);
    bot.target = null;
    bot.hasLOS = false;
    bot.pauseUntil = 0;
    bot.recoil = 0;
    bot.nextThink = now;
    bot.strafeTime = 0;
    bot.stuckTime = 0;
    bot.respawnAt = 0;
    bot.path = [];
    bot.pathTarget = null;
    bot.pathTime = 0;
    bot.patrolTarget = null;
    bot.patrolTime = 0;
    bot.nextShot = now + 1;
  }

  checkMatchEnd() {
    if (this.matchEnded) return;
    let winningTeam = null;
    if (this.match.scorePlayer >= this.match.target) winningTeam = this.player.team;
    else if (this.match.scoreEnemy >= this.match.target) winningTeam = this.player.enemyTeam;
    else if (this.match.time <= 0) winningTeam = this.match.scorePlayer === this.match.scoreEnemy ? null : this.match.scorePlayer > this.match.scoreEnemy ? this.player.team : this.player.enemyTeam;
    if (winningTeam || this.match.time <= 0) this.endMatch(winningTeam);
  }

  endMatch(winningTeam) {
    if (this.matchEnded) return;
    this.stopInspection();
    this.matchEnded = true;
    this.buyOpen = false;
    this.paused = false;
    this.pauseStartedAt = null;
    this.locked = false;
    this.damageDirectionTime = 0;
    this.damageDirectionAttacker = null;
    $('damage-direction').hidden = true;
    clearTimeout(this.damageHitmarkerTimer);
    $('damage-hitmarker').classList.remove('active');
    this.mouseDown = false;
    this.keys = Object.create(null);
    this.resetRecoil();
    this.cancelReload();
    if (this.scoped) this.toggleScope(false);
    const won = winningTeam === this.player.team;
    const draw = !winningTeam;
    if (won) this.player.money = Math.min(16000, this.player.money + 3250);
    $('buy-menu').hidden = true;
    $('pause-menu').hidden = true;
    $('death-screen').hidden = true;
    $('click-to-play').hidden = true;
    $('match-end').hidden = false;
    $('match-result').textContent = draw ? 'НИЧЬЯ' : won ? 'ПОБЕДА' : 'ПОРАЖЕНИЕ';
    $('match-end').querySelector('.match-end-card').classList.toggle('defeat', !won && !draw);
    $('match-result-stats').innerHTML = `<div><strong>${this.player.kills}</strong><span>FRAGS</span></div><div><strong>${this.player.deaths}</strong><span>DEATHS</span></div><div><strong>$${this.player.money}</strong><span>MATCH MONEY</span></div>`;
    $('match-reward').textContent = won ? `Награда профиля: +${this.config.mode === 'deathmatch' ? 100 : 150} CS Coins` : draw ? 'Награда за матч: 0 CS Coins' : 'Матч завершён. Возвращайтесь в лобби.';
    this.emitReward('match_end', { mode: this.config.mode, won });
    if (document.pointerLockElement) document.exitPointerLock();
    this.updateHUD();
  }

  addKillfeed(killer, victim, weapon) {
    const row = document.createElement('div');
    row.className = 'killfeed-row';
    const killerNode = document.createElement('span'); killerNode.className = 'killer'; killerNode.textContent = killer;
    const weaponNode = document.createElement('span'); weaponNode.className = 'weapon'; weaponNode.textContent = `[${weapon}]`;
    const victimNode = document.createElement('span'); victimNode.className = 'victim'; victimNode.textContent = victim;
    row.append(killerNode, weaponNode, victimNode);
    $('killfeed').prepend(row);
    while ($('killfeed').children.length > 5) $('killfeed').lastChild.remove();
    const timer = setTimeout(() => {
      row.remove();
      this.killfeedTimers.delete(timer);
    }, 5200);
    this.killfeedTimers.add(timer);
  }

  showHitmarker() {
    const marker = $('hitmarker');
    marker.classList.add('active');
    clearTimeout(this.hitmarkerTimer);
    this.hitmarkerTimer = setTimeout(() => marker.classList.remove('active'), 110);
  }

  showNotice(text) {
    const notice = $('game-notice');
    notice.textContent = text;
    notice.classList.add('show');
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => notice.classList.remove('show'), 1800);
  }

  updateHUD() {
    if (!this.player) return;
    $('crosshair').hidden = this.inspecting || this.scoped || !this.player.alive || this.matchEnded;
    const state = this.currentState;
    const definition = this.currentDefinition;
    $('player-health').textContent = Math.ceil(this.player.health);
    $('player-armor').textContent = Math.ceil(this.player.armor);
    $('weapon-icon').innerHTML = weaponIconMarkup(this.currentWeapon);
    $('weapon-name').textContent = definition?.name || '';
    const skinLabel = $('hud-skin-name');
    const equippedSkin = this.getEquippedSkin(this.currentWeapon);
    if (skinLabel) {
      skinLabel.textContent = equippedSkin?.name || '';
      skinLabel.hidden = !equippedSkin;
    }
    $('ammo-mag').textContent = this.currentWeapon === 'knife' ? '∞' : state?.ammo ?? 0;
    $('ammo-reserve').textContent = this.currentWeapon === 'knife' ? '—' : state?.reserve ?? 0;
    $('match-money').textContent = `$${this.player.money}`;
    $('reload-label').textContent = state?.reloading ? 'ПЕРЕЗАРЯДКА...' : '';
    $('score-team-a').textContent = this.player.team;
    $('score-team-b').textContent = this.player.enemyTeam;
    $('score-value').textContent = `${this.match.scorePlayer} : ${this.match.scoreEnemy}`;
    $('match-timer').textContent = formatTime(this.match.time);
    if (this.buyOpen) $('buy-money').textContent = `$${this.player.money}`;
    if (!this.player.alive) $('respawn-count').textContent = Math.max(0, Math.ceil(this.player.respawnAt - performance.now() / 1000));
  }

  updateCrosshair() {
    const speed = Math.hypot(this.player.velocity.x, this.player.velocity.z);
    const gap = Math.max(3, 5 + this.recoil * 150 + speed * 1.1);
    $('crosshair').style.setProperty('--gap', `${gap}px`);
  }

  drawRadar() {
    const canvas = $('radar');
    const ctx = canvas.getContext('2d');
    const width = canvas.width; const height = canvas.height;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#1c2618'; ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(105,120,93,.25)'; ctx.lineWidth = 1;
    for (let i = 0; i < width; i += 20) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, height); ctx.stroke(); }
    for (let i = 0; i < height; i += 20) { ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(width, i); ctx.stroke(); }
    const bounds = this.mapData.bounds;
    const project = (position) => [
      8 + ((position.x - bounds.minX) / (bounds.maxX - bounds.minX)) * (width - 16),
      8 + ((position.z - bounds.minZ) / (bounds.maxZ - bounds.minZ)) * (height - 16),
    ];
    ctx.fillStyle = 'rgba(105,120,93,.35)';
    for (const box of this.colliders) {
      if (box.max.y < 0.5) continue;
      const [x1, y1] = project(box.min); const [x2, y2] = project(box.max);
      ctx.fillRect(x1, y1, Math.max(1, x2 - x1), Math.max(1, y2 - y1));
    }
    for (const bot of this.bots) {
      if (!bot.alive) continue;
      const [x, y] = project(bot.pos);
      const ally = bot.team === this.player.team;
      const distance = bot.pos.distanceTo(this.player.pos);
      ctx.globalAlpha = !ally && distance > 28 ? 0.3 : 1;
      ctx.fillStyle = ally ? '#7ea6d8' : '#e46f5c';
      ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    const [px, py] = project(this.player.pos);
    ctx.fillStyle = '#ffb000'; ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff3d0'; ctx.beginPath(); ctx.arc(px, py, 7, 0, Math.PI * 2); ctx.stroke();
  }

  updateViewmodel(dt, now) {
    if (!this.viewModel) return;
    const active = !this.paused && !this.buyOpen && !this.matchEnded && !this.destroyed;
    if (active) {
      this.viewmodelTime = (this.viewmodelTime || 0) + dt;
      const switchDuration = this.switchDuration || 0.28;
      this.switchElapsed = Math.min(switchDuration, (this.switchElapsed ?? switchDuration) + dt);
      this.fireKick = Math.max(0, (this.fireKick || 0) - dt * 7);
      this.meleeKick = Math.max(0, (this.meleeKick || 0) - dt * 5);
      if (this.inspecting) {
        this.inspectElapsed += dt;
        if (this.inspectElapsed >= this.inspectDuration) this.stopInspection();
      }
    }
    if (this.muzzleLight) this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 55);
    if (this.muzzleFlash && now >= this.muzzleFlashUntil) this.muzzleFlash.visible = false;
    const state = this.currentState;
    const clockNow = this.pauseStartedAt ?? now;
    const canFinishReload = active && this.player?.alive;
    if (state?.reloading && canFinishReload && clockNow >= state.reloadEnd) this.finishReload();
    const speed = this.player?.velocity ? Math.hypot(this.player.velocity.x, this.player.velocity.z) : 0;
    const bob = active ? Math.sin((this.viewmodelTime || 0) * 11) * Math.min(0.018, speed * 0.003) : 0;
    const idle = active ? Math.sin((this.viewmodelTime || 0) * 1.8) * 0.004 : 0;
    let reloadOffset = 0;
    let reloadRotation = 0;
    let reloadProgress = 0;
    if (state?.reloading && this.currentDefinition) {
      reloadProgress = clamp(1 - (state.reloadEnd - clockNow) / this.currentDefinition.reload, 0, 1);
      const arc = Math.sin(reloadProgress * Math.PI);
      reloadOffset = -arc * 0.24;
      reloadRotation = arc * 0.65;
    }
    const switchDuration = this.switchDuration || 0.28;
    const switchRemaining = 1 - clamp((this.switchElapsed ?? switchDuration) / switchDuration, 0, 1);
    const switchOffset = switchRemaining * switchRemaining * 0.32;
    const switchTilt = switchRemaining * 0.45;
    const fireKick = this.fireKick || 0;
    const meleeKick = this.meleeKick || 0;
    const inspectWeight = this.getInspectionWeight();
    const motionScale = 1 - inspectWeight * 0.65;
    const baseX = THREE.MathUtils.lerp(this.viewModelBase.x, 0.02, inspectWeight);
    const baseY = THREE.MathUtils.lerp(this.viewModelBase.y, -0.10, inspectWeight);
    const baseZ = THREE.MathUtils.lerp(this.viewModelBase.z, this.viewModelBase.z + 0.24, inspectWeight);
    this.recoil = active ? Math.max(0, (this.recoil || 0) - dt * 0.16) : (this.recoil || 0);
    this.viewModel.position.set(
      baseX + (bob + idle) * motionScale + switchRemaining * 0.08,
      baseY + Math.abs(bob) * 0.7 * motionScale + reloadOffset - switchOffset + meleeKick * 0.03,
      baseZ + this.recoil * 0.8 + fireKick * 0.11 - meleeKick * 0.12,
    );
    this.viewModel.rotation.x = THREE.MathUtils.lerp(this.viewModelPitch || 0, -0.12, inspectWeight)
      + this.recoil * 1.8 + reloadRotation * 0.25 + fireKick * 0.22 + switchTilt * 0.3;
    this.viewModel.rotation.y = this.viewModelYaw + inspectWeight * 0.42 + idle * 2 * motionScale + switchRemaining * 0.18;
    this.viewModel.rotation.z = (this.viewModelRoll || 0) - inspectWeight * 0.16
      + reloadRotation + meleeKick * 0.65 + switchRemaining * 0.25 + fireKick * this.shotSide * 0.025;

    if (this.muzzleFlash?.visible) this.muzzleFlash.scale.setScalar(0.75 + fireKick * 0.65);
    const parts = this.viewModel.children[0]?.userData;
    if (parts?.slide?.userData.basePosition) {
      parts.slide.position.z = parts.slide.userData.basePosition.z + fireKick * 0.065;
    }
    if (parts?.bolt?.userData.basePosition) {
      parts.bolt.position.z = parts.bolt.userData.basePosition.z + fireKick * 0.085;
    }
    if (parts?.magazine?.userData.basePosition) {
      const base = parts.magazine.userData.basePosition;
      const arc = Math.sin(reloadProgress * Math.PI);
      parts.magazine.position.y = base.y - arc * 0.22;
      parts.magazine.rotation.z = (parts.magazine.userData.baseRotation?.z || 0) + arc * 0.25;
    }
    if (parts?.trigger?.userData.baseRotation) {
      parts.trigger.rotation.x = parts.trigger.userData.baseRotation.x + fireKick * 0.5;
    }
    if (parts?.hammer?.userData.baseRotation) {
      parts.hammer.rotation.x = parts.hammer.userData.baseRotation.x - fireKick * 0.65;
    }
  }

  update(dt, now) {
    this.match.time = Math.max(0, this.match.time - dt);
    this.updatePlayer(dt, now);
    this.recoverRecoil(dt, now);
    this.updateDamageDirection(dt);
    this.updateBots(dt, now);
    this.updateEffects(dt);
    this.updateHUD();
    this.updateCrosshair();
    this.radarTimer -= dt;
    if (this.radarTimer <= 0) { this.drawRadar(); this.radarTimer = 0.12; }
    this.checkMatchEnd();
  }

  animate = () => {
    if (this.destroyed) return;
    this.animationFrame = requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const now = performance.now() / 1000;
    if (this.started && !this.paused && !this.buyOpen && !this.matchEnded) this.update(dt, now);
    this.updateViewmodel(dt, now);
    this.renderer.clear(true, true, true);
    this.renderer.render(this.scene, this.camera);
    if (this.viewModel?.visible && !this.scoped) {
      this.renderer.clearDepth();
      this.renderer.render(this.viewScene, this.viewCamera);
    }
  };

  destroy() {
    if (this.destroyed) return;
    this.stopInspection();
    this.destroyed = true;
    cancelAnimationFrame(this.animationFrame);
    clearTimeout(this.noticeTimer);
    clearTimeout(this.hitmarkerTimer);
    clearTimeout(this.damageHitmarkerTimer);
    clearTimeout(this.damageOverlayTimer);
    for (const timer of this.killfeedTimers) clearTimeout(timer);
    this.killfeedTimers.clear();
    for (const remove of this.listeners) remove();
    this.listeners = [];
    this.controls.removeEventListener('lock', this.onLock);
    this.controls.removeEventListener('unlock', this.onUnlock);
    this.controls.dispose();
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    for (const bot of this.bots) disposeModel(bot.group);
    if (this.viewModel) disposeModel(this.viewModel);
    this.bots = [];
    this.hitMeshes = [];
    if (this.mapData) disposeMap(this.mapData);
    this.bulletHoles.forEach((hole) => { hole.geometry.dispose(); hole.material.dispose(); hole.removeFromParent(); });
    this.tracers.forEach((tracer) => { tracer.line.geometry.dispose(); tracer.line.material.dispose(); tracer.line.removeFromParent(); });
    this.bulletHoles = [];
    this.tracers = [];
    this.viewModel = null;
    this.muzzleFlash = null;
    this.muzzleLight = null;
    $('killfeed')?.replaceChildren();
    this.bulletHoleTexture.dispose();
    this.renderer.dispose();
    this.sound.dispose();
  }
}
