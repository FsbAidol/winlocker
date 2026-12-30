import THREE from './three.js';
import { getCharacterMaterial, getWeaponMaterial } from './textures.js';

/** Tiny synthesized sound bank; no audio files or network requests required. */
export class SoundFX {
  constructor() {
    this.context = null;
    this.master = null;
    this.timers = new Set();
    this.disposed = false;
  }

  later(callback, delay) {
    if (this.disposed) return null;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (!this.disposed) callback();
    }, delay);
    this.timers.add(timer);
    return timer;
  }

  dispose() {
    this.disposed = true;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    if (this.context) {
      try {
        const result = this.context.close();
        result?.catch?.(() => {});
      } catch {
        // Audio cleanup is best-effort during page teardown.
      }
    }
    this.context = null;
    this.master = null;
  }

  ensure() {
    if (this.disposed) return null;
    try {
      if (!this.context || this.context.state === 'closed') {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) {
          this.context = null;
          this.master = null;
          return null;
        }
        this.context = new AudioContextClass();
        this.master = this.context.createGain();
        this.master.gain.value = 0.32;
        this.master.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') {
        const result = this.context.resume();
        result?.catch?.(() => {});
      }
      return this.context;
    } catch {
      // Audio is optional; never let browser autoplay policy stop gameplay.
      this.context = null;
      this.master = null;
      return null;
    }
  }

  tone(frequency, duration, type = 'square', volume = 0.08, slide = 0) {
    const context = this.ensure();
    if (!context) return;
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, context.currentTime);
      if (slide) oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, frequency + slide), context.currentTime + duration);
      gain.gain.setValueAtTime(volume, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + duration);
      oscillator.connect(gain); gain.connect(this.master);
      oscillator.start(); oscillator.stop(context.currentTime + duration + 0.01);
    } catch {
      // A denied or partially implemented AudioContext must not stop a shot.
    }
  }

  noise(duration = 0.08, volume = 0.15, cutoff = 1600) {
    const context = this.ensure();
    if (!context) return;
    try {
      const length = Math.max(1, Math.floor(context.sampleRate * duration));
      const buffer = context.createBuffer(1, length, context.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
      const source = context.createBufferSource();
      source.buffer = buffer;
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass'; filter.frequency.value = cutoff;
      const gain = context.createGain();
      gain.gain.setValueAtTime(volume, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + duration);
      source.connect(filter); filter.connect(gain); gain.connect(this.master);
      source.start(); source.stop(context.currentTime + duration);
    } catch {
      // Sound is cosmetic; gameplay continues if Web Audio is unavailable.
    }
  }

  shot(weapon = 'ak47', suppressed = false, volume = 1) {
    const heavy = weapon === 'awp' || weapon === 'deagle';
    const duration = heavy ? 0.16 : 0.085;
    this.noise(duration, (suppressed ? 0.055 : heavy ? 0.32 : 0.22) * volume, suppressed ? 650 : heavy ? 1300 : 1900);
    this.tone(heavy ? 72 : 105, duration, 'sawtooth', (suppressed ? 0.025 : 0.12) * volume, -45);
  }

  step() { this.noise(0.045, 0.045, 480); }
  reload() { this.tone(210, 0.045, 'square', 0.045); this.later(() => this.tone(330, 0.04, 'square', 0.035), 180); }
  empty() { this.tone(150, 0.035, 'square', 0.045); }
  hit() { this.tone(1250, 0.045, 'square', 0.055, -250); }
  kill() { this.tone(620, 0.07, 'square', 0.06); this.later(() => this.tone(930, 0.09, 'square', 0.05), 65); }
  buy() { this.tone(440, 0.05, 'square', 0.05); this.later(() => this.tone(660, 0.07, 'square', 0.045), 55); }
  switch() { this.noise(0.035, 0.035, 900); }
}

function material(color, metalness = 0.12) {
  const part = metalness > 0.4 ? 'metal' : 'body';
  return getWeaponMaterial({ body: color, accent: color, metal: color }, part, { metalness });
}

function box(parent, width, height, depth, color, x, y, z, options = {}) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), options.material || material(color, options.metalness));
  mesh.position.set(x, y, z);
  if (options.rotation) mesh.rotation.set(...options.rotation);
  parent.add(mesh);
  return mesh;
}

function cylinder(parent, radius, length, color, x, y, z, options = {}) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, options.segments || 8), options.material || material(color, options.metalness ?? 0.45));
  mesh.position.set(x, y, z);
  mesh.rotation.x = options.rotationX ?? Math.PI / 2;
  if (options.rotationZ) mesh.rotation.z = options.rotationZ;
  parent.add(mesh);
  return mesh;
}

function addHands(group, colors, rifle = true) {
  const skin = 0xb98262;
  const sleeve = 0x4b5943;
  box(group, 0.15, 0.15, 0.2, skin, 0.03, -0.16, rifle ? 0.2 : 0.1, { rotation: [0.2, 0, 0] });
  box(group, 0.19, 0.19, 0.28, sleeve, 0.06, -0.22, rifle ? 0.38 : 0.28, { rotation: [0.2, 0, 0] });
  if (rifle) {
    box(group, 0.14, 0.13, 0.2, skin, -0.03, -0.12, -0.38, { rotation: [-0.15, 0, 0] });
    box(group, 0.18, 0.17, 0.28, sleeve, -0.08, -0.18, -0.55, { rotation: [-0.15, 0, 0] });
  }
}

/** Build a first-person low-poly weapon pointing down -Z. */
export function createWeaponModel(id, colors = {}, suppressed = false) {
  const group = new THREE.Group();
  group.name = `viewmodel-${id}`;
  const body = colors.body ?? '#4b5142';
  const accent = colors.accent ?? '#a89c72';
  const metal = colors.metal ?? '#252a29';
  let muzzleZ = -0.8;
  const rifle = ['ak47', 'm4a1', 'awp'].includes(id);

  if (id === 'knife') {
    box(group, 0.085, 0.085, 0.3, body, 0, -0.02, 0.16);
    box(group, 0.22, 0.045, 0.07, metal, 0, 0.01, 0.0, { metalness: 0.65 });
    box(group, 0.075, 0.13, 0.62, accent, 0, 0.04, -0.34, { metalness: 0.55 });
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.2, 4), material(accent, 0.55));
    tip.rotation.x = -Math.PI / 2;
    tip.position.set(0, 0.04, -0.72);
    group.add(tip);
    box(group, 0.025, 0.14, 0.5, metal, 0, 0.04, -0.32, { metalness: 0.7 });
    addHands(group, colors, false);
    muzzleZ = -0.82;
  } else if (rifle) {
    const length = id === 'awp' ? 0.95 : 0.62;
    box(group, 0.19, 0.17, length, body, 0, 0, id === 'awp' ? -0.08 : 0);
    box(group, 0.16, 0.13, id === 'awp' ? 0.65 : 0.42, accent, 0, 0.015, id === 'awp' ? -0.72 : -0.48);
    box(group, 0.17, 0.16, 0.34, body, 0, -0.015, 0.43);
    box(group, 0.13, 0.26, 0.17, metal, 0, -0.19, -0.04, { rotation: [-0.18, 0, 0], metalness: 0.3 });
    box(group, 0.11, 0.23, 0.13, body, 0, -0.17, 0.2, { rotation: [0.25, 0, 0] });
    cylinder(group, 0.026, id === 'awp' ? 0.72 : 0.46, metal, 0, 0.035, id === 'awp' ? -1.12 : -0.88, { metalness: 0.7 });
    box(group, 0.055, 0.09, 0.12, metal, 0, 0.14, -0.12, { metalness: 0.6 });
    box(group, 0.04, 0.12, 0.04, accent, 0, 0.19, -0.18);
    if (id === 'awp') {
      cylinder(group, 0.065, 0.38, metal, 0, 0.18, -0.08, { metalness: 0.65 });
      cylinder(group, 0.075, 0.04, accent, 0, 0.18, -0.29, { metalness: 0.4 });
      box(group, 0.04, 0.28, 0.04, metal, -0.1, -0.2, -0.72, { rotation: [0, 0, -0.25] });
      box(group, 0.04, 0.28, 0.04, metal, 0.1, -0.2, -0.72, { rotation: [0, 0, 0.25] });
      muzzleZ = -1.5;
    } else {
      muzzleZ = id === 'm4a1' && suppressed ? -1.25 : -1.12;
      if (id === 'm4a1' && suppressed) cylinder(group, 0.047, 0.28, metal, 0, 0.035, -1.08, { metalness: 0.65 });
    }
    addHands(group, colors, true);
  } else {
    const deagle = id === 'deagle';
    const glock = id === 'glock';
    box(group, deagle ? 0.17 : 0.15, deagle ? 0.17 : 0.14, deagle ? 0.48 : 0.4, body, 0, 0, -0.04);
    box(group, 0.12, 0.07, 0.3, accent, 0, 0.1, -0.08);
    cylinder(group, deagle ? 0.032 : 0.025, deagle ? 0.32 : 0.25, metal, 0, 0.025, deagle ? -0.42 : -0.36, { metalness: 0.7 });
    box(group, 0.12, 0.27, 0.14, body, 0, -0.2, 0.1, { rotation: [0.18, 0, 0] });
    box(group, 0.1, 0.04, 0.16, metal, 0, -0.09, -0.02, { metalness: 0.5 });
    if (glock) box(group, 0.04, 0.06, 0.12, metal, 0, -0.04, -0.25);
    addHands(group, colors, false);
    muzzleZ = deagle ? -0.6 : -0.51;
  }
  group.userData.muzzlePosition = new THREE.Vector3(0, 0.035, muzzleZ);
  return group;
}

/** Detailed low-poly bot with separately addressable head and body hitboxes. */
export function createBotModel(team) {
  const group = new THREE.Group();
  const side = team === 'T' ? 'T' : 'CT';
  const materials = {
    uniform: getCharacterMaterial(side, 'uniform'),
    dark: getCharacterMaterial(side, 'uniformDark'),
    accent: getCharacterMaterial(side, 'accent'),
    skin: getCharacterMaterial(side, 'skin'),
    gear: getCharacterMaterial(side, 'gear'),
    boots: getCharacterMaterial(side, 'boots'),
    metal: getCharacterMaterial(side, 'metal', { metalness: 0.7, roughness: 0.38 }),
  };

  const body = box(group, 0.68, 1.18, 0.38, 0xffffff, 0, 0.93, 0, { material: materials.uniform });
  body.name = 'bot-body';
  // Armor, pouches and belt are visual children, not extra raycast targets.
  box(group, 0.58, 0.68, 0.43, 0xffffff, 0, 1.02, 0, { material: materials.gear });
  for (const x of [-0.18, 0, 0.18]) {
    box(group, 0.14, 0.18, 0.08, 0xffffff, x, 1.03, -0.25, { material: materials.dark });
  }
  box(group, 0.2, 0.16, 0.42, 0xffffff, -0.36, 1.37, 0, { material: materials.gear });
  box(group, 0.2, 0.16, 0.42, 0xffffff, 0.36, 1.37, 0, { material: materials.gear });
  box(group, 0.72, 0.1, 0.42, 0xffffff, 0, 0.43, 0, { material: materials.gear });
  box(group, 0.18, 0.1, 0.025, 0xffffff, 0, 1.28, -0.225, { material: materials.accent });

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 8), materials.skin);
  head.position.set(0, 1.72, 0);
  head.name = 'bot-head';
  group.add(head);
  for (const x of [-0.23, 0.23]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 4), materials.skin);
    ear.position.set(x, 1.72, 0);
    group.add(ear);
  }
  // Eyes, nose and mouth sit just in front of the head sphere.
  box(group, 0.055, 0.035, 0.025, 0xffffff, -0.075, 1.77, -0.235, { material: materials.gear });
  box(group, 0.055, 0.035, 0.025, 0xffffff, 0.075, 1.77, -0.235, { material: materials.gear });
  box(group, 0.055, 0.08, 0.06, 0xffffff, 0, 1.7, -0.26, { material: materials.skin });
  box(group, 0.12, 0.025, 0.02, 0xffffff, 0, 1.63, -0.245, { material: materials.gear });

  if (side === 'CT') {
    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.255, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.42),
      materials.gear,
    );
    helmet.position.set(0, 1.74, 0);
    group.add(helmet);
    box(group, 0.42, 0.055, 0.12, 0xffffff, 0, 1.8, -0.22, { material: materials.gear });
    box(group, 0.32, 0.14, 0.06, 0xffffff, 0, 1.62, -0.25, { material: materials.gear });
  } else {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.27, 0.12, 8), materials.dark);
    cap.position.set(0, 1.91, 0);
    group.add(cap);
    box(group, 0.4, 0.045, 0.14, 0xffffff, 0, 1.85, -0.22, { material: materials.dark });
    box(group, 0.34, 0.055, 0.025, 0xffffff, 0, 1.84, -0.25, { material: materials.accent });
  }

  const leftLeg = box(group, 0.23, 0.72, 0.25, 0xffffff, -0.18, 0.38, 0, { material: materials.dark });
  const rightLeg = box(group, 0.23, 0.72, 0.25, 0xffffff, 0.18, 0.38, 0, { material: materials.dark });
  leftLeg.name = 'bot-body';
  rightLeg.name = 'bot-body';
  for (const leg of [leftLeg, rightLeg]) {
    box(leg, 0.25, 0.18, 0.34, 0xffffff, 0, -0.28, -0.055, { material: materials.boots });
    box(leg, 0.19, 0.12, 0.05, 0xffffff, 0, 0.02, -0.14, { material: materials.gear });
  }

  const leftArm = box(group, 0.18, 0.7, 0.2, 0xffffff, -0.44, 1.0, 0, { material: materials.uniform, rotation: [0, 0, -0.12] });
  const rightArm = box(group, 0.18, 0.7, 0.2, 0xffffff, 0.44, 1.0, 0, { material: materials.uniform, rotation: [0, 0, 0.12] });
  box(leftArm, 0.17, 0.16, 0.2, 0xffffff, 0, -0.34, -0.03, { material: materials.skin });
  box(rightArm, 0.17, 0.16, 0.2, 0xffffff, 0, -0.05, -0.22, { material: materials.skin });
  box(leftArm, 0.19, 0.12, 0.21, 0xffffff, 0, 0.18, 0, { material: materials.accent });

  // The rifle follows the right arm instead of floating beside the bot.
  const weapon = new THREE.Group();
  weapon.name = 'bot-weapon';
  weapon.position.set(0, 0.02, -0.28);
  rightArm.add(weapon);
  box(weapon, 0.12, 0.12, 0.62, 0xffffff, 0, 0, -0.18, { material: materials.metal });
  box(weapon, 0.1, 0.1, 0.28, 0xffffff, 0, -0.01, 0.22, { material: materials.dark });
  cylinder(weapon, 0.025, 0.42, 0xffffff, 0, 0.02, -0.68, { material: materials.metal, segments: 6 });
  box(weapon, 0.08, 0.18, 0.12, 0xffffff, 0, -0.13, 0.02, { material: materials.gear });

  group.userData.body = body;
  group.userData.head = head;
  group.userData.leftLeg = leftLeg;
  group.userData.rightLeg = rightLeg;
  group.userData.leftArm = leftArm;
  group.userData.rightArm = rightArm;
  group.userData.weapon = weapon;
  group.userData.materials = materials;
  group.userData.team = side;
  group.userData.hitboxes = [body, head, leftLeg, rightLeg];
  return group;
}
