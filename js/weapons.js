import THREE from './three.js';
import { getCharacterMaterial, getWeaponMaterial } from './textures.js';

/** Tiny synthesized sound bank; no audio files or network requests required. */
export class SoundFX {
  constructor() {
    this.context = null;
    this.master = null;
    this.noiseBuffer = null;
    this.timers = new Set();
    this.disposed = false;
    this.stepSide = 1;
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
    this.noiseBuffer = null;
  }

  ensure() {
    if (this.disposed || typeof window === 'undefined') return null;
    try {
      if (!this.context || this.context.state === 'closed') {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return null;
        this.context = new AudioContextClass();
        this.master = this.context.createGain();
        this.master.gain.value = 0.28;
        this.master.connect(this.context.destination);
        this.noiseBuffer = null;
      }
      if (this.context.state === 'suspended') {
        const result = this.context.resume();
        result?.catch?.(() => {});
      }
      return this.context;
    } catch {
      this.context = null;
      this.master = null;
      this.noiseBuffer = null;
      return null;
    }
  }

  getNoiseBuffer(context) {
    if (this.noiseBuffer) return this.noiseBuffer;
    const length = Math.max(1, Math.floor(context.sampleRate * 1.2));
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    let smoothed = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      smoothed = smoothed * 0.72 + white * 0.28;
      data[i] = white * 0.72 + smoothed * 0.28;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  route(node, pan = 0) {
    if (!this.master) return;
    if (pan && typeof this.context?.createStereoPanner === 'function') {
      const panner = this.context.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      node.connect(panner);
      panner.connect(this.master);
    } else node.connect(this.master);
  }

  tone(frequency, duration, type = 'sine', volume = 0.08, slide = 0, pan = 0, delay = 0) {
    const context = this.ensure();
    if (!context) return;
    try {
      const start = context.currentTime + delay;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(Math.max(20, frequency), start);
      if (slide) oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, frequency + slide), start + duration);
      gain.gain.setValueAtTime(Math.max(0.0001, volume), start);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain);
      this.route(gain, pan);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.02);
    } catch {
      // Audio is cosmetic and must never interrupt gameplay.
    }
  }

  noise(duration = 0.08, volume = 0.15, cutoff = 1600, pan = 0, delay = 0, options = {}) {
    const context = this.ensure();
    if (!context) return;
    try {
      const start = context.currentTime + delay;
      const source = context.createBufferSource();
      source.buffer = this.getNoiseBuffer(context);
      const filter = context.createBiquadFilter();
      filter.type = options.type || 'lowpass';
      filter.frequency.setValueAtTime(Math.max(40, cutoff), start);
      if (options.endCutoff) filter.frequency.exponentialRampToValueAtTime(Math.max(40, options.endCutoff), start + duration);
      filter.Q.value = options.q ?? 0.7;
      const gain = context.createGain();
      gain.gain.setValueAtTime(Math.max(0.0001, volume), start);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      source.connect(filter);
      filter.connect(gain);
      this.route(gain, pan);
      source.start(start, Math.random() * 0.2);
      source.stop(start + duration + 0.01);
    } catch {
      // Sound is cosmetic; gameplay continues if Web Audio is unavailable.
    }
  }

  shot(weapon = 'ak47', suppressed = false, volume = 1, pan = 0) {
    const heavy = weapon === 'awp' || weapon === 'deagle';
    const level = Math.max(0.05, Math.min(1, volume));
    // Crack, filtered body and low thump read as a gunshot rather than a beep.
    this.noise(heavy ? 0.24 : 0.16, (suppressed ? 0.045 : heavy ? 0.28 : 0.20) * level,
      suppressed ? 700 : heavy ? 1500 : 2400, pan, 0, { endCutoff: suppressed ? 250 : 180, q: 0.8 });
    this.noise(0.035, (suppressed ? 0.025 : 0.16) * level, suppressed ? 900 : 4200, pan, 0,
      { type: 'highpass', endCutoff: 1200 });
    this.tone(heavy ? 82 : 115, heavy ? 0.20 : 0.12, 'sine', (suppressed ? 0.018 : 0.14) * level, -55, pan);
    if (!suppressed) {
      this.noise(0.055, 0.07 * level, 900, pan, 0.045, { endCutoff: 300 });
      this.tone(1800, 0.018, 'square', 0.018 * level, -500, pan, 0.005);
    }
  }

  step(walking = false) {
    this.stepSide *= -1;
    const pan = this.stepSide * 0.12;
    this.noise(0.055, walking ? 0.028 : 0.045, 620, pan, 0, { endCutoff: 180 });
    this.tone(95, 0.035, 'sine', 0.018, -30, pan);
  }

  reload() {
    this.noise(0.035, 0.035, 1500);
    this.noise(0.045, 0.03, 900, 0, 0.16);
    this.tone(180, 0.04, 'triangle', 0.025, -40, 0, 0.18);
    this.noise(0.06, 0.04, 700, 0, 0.42);
    this.tone(260, 0.035, 'triangle', 0.02, -60, 0, 0.72);
    this.noise(0.04, 0.03, 1100, 0, 1.05);
  }

  empty() {
    this.noise(0.025, 0.035, 2400, 0, 0, { type: 'highpass' });
    this.tone(150, 0.035, 'triangle', 0.025, -40);
  }

  hit() {
    this.tone(1250, 0.045, 'sine', 0.04, -250);
    this.noise(0.025, 0.025, 1800, 0, 0, { type: 'highpass' });
  }

  kill() {
    this.tone(620, 0.07, 'sine', 0.045, 80);
    this.tone(930, 0.09, 'sine', 0.035, 120, 0, 0.065);
  }

  buy() {
    this.noise(0.03, 0.025, 1300);
    this.tone(440, 0.05, 'triangle', 0.035, 80);
    this.tone(660, 0.07, 'triangle', 0.03, 100, 0, 0.055);
  }

  switch() {
    this.noise(0.035, 0.035, 900, 0, 0, { endCutoff: 400 });
  }

  inspect() {
    this.noise(0.09, 0.025, 750, 0, 0, { endCutoff: 300 });
    this.tone(320, 0.025, 'triangle', 0.018, -80, 0, 0.12);
  }

  melee() {
    this.noise(0.12, 0.06, 900, 0, 0, { type: 'bandpass', endCutoff: 300, q: 1.2 });
    this.tone(130, 0.08, 'sine', 0.025, -70);
  }
}

function material(color, metalness = 0.12) {
  const part = metalness > 0.4 ? 'metal' : 'body';
  return getWeaponMaterial({ body: color, accent: color, metal: color }, part, { metalness });
}

function beveledGeometry(width, height, depth, radius = 0.02) {
  const x = -width / 2;
  const y = -height / 2;
  const r = Math.max(0.001, Math.min(radius, width / 3, height / 3));
  const shape = new THREE.Shape();
  shape.moveTo(x + r, y);
  shape.lineTo(x + width - r, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + r);
  shape.lineTo(x + width, y + height - r);
  shape.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  shape.lineTo(x + r, y + height);
  shape.quadraticCurveTo(x, y + height, x, y + height - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  const bevel = Math.min(0.012, width / 10, height / 10, depth / 10);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, steps: 1, curveSegments: 2, bevelEnabled: true,
    bevelSegments: 1, bevelSize: bevel, bevelThickness: bevel,
  });
  geometry.center();
  return geometry;
}

function box(parent, width, height, depth, color, x, y, z, options = {}) {
  const geometry = options.bevel
    ? beveledGeometry(width, height, depth, options.radius)
    : new THREE.BoxGeometry(width, height, depth);
  const mesh = new THREE.Mesh(geometry, options.material || material(color, options.metalness));
  mesh.position.set(x, y, z);
  if (options.rotation) mesh.rotation.set(...options.rotation);
  parent.add(mesh);
  return mesh;
}

function cylinder(parent, radius, length, color, x, y, z, options = {}) {
  const geometry = new THREE.CylinderGeometry(options.radiusTop ?? radius, options.radiusBottom ?? radius, length, options.segments || 12);
  const mesh = new THREE.Mesh(geometry, options.material || material(color, options.metalness ?? 0.45));
  mesh.position.set(x, y, z);
  mesh.rotation.set(options.rotationX ?? Math.PI / 2, options.rotationY || 0, options.rotationZ || 0);
  parent.add(mesh);
  return mesh;
}

function addHands(group, colors, rifle = true) {
  const skin = 0xb98262;
  const sleeve = 0x4b5943;
  const handOptions = { bevel: true, radius: 0.018 };
  const hands = new THREE.Group();
  hands.name = 'weapon-hands';
  group.add(hands);
  group.userData.hands = hands;
  const rightZ = rifle ? 0.2 : 0.1;
  box(hands, 0.11, 0.11, 0.16, skin, 0.03, -0.15, rightZ, { ...handOptions, rotation: [0.2, 0, 0] });
  box(hands, 0.11, 0.11, rifle ? 0.26 : 0.24, sleeve, 0.07, -0.22, rifle ? 0.36 : 0.28, { ...handOptions, rotation: [0.2, 0, 0] });
  for (let i = 0; i < 3; i += 1) {
    box(hands, 0.025, 0.026, 0.09, skin, 0.085, -0.12 - i * 0.03, rightZ - 0.01, { bevel: true, radius: 0.007, rotation: [0.2, 0, 0] });
  }
  if (rifle) {
    box(hands, 0.10, 0.10, 0.16, skin, -0.03, -0.12, -0.38, { ...handOptions, rotation: [-0.15, 0, 0] });
    box(hands, 0.11, 0.11, 0.26, sleeve, -0.10, -0.23, -0.22, { ...handOptions, rotation: [-0.15, 0, 0] });
    for (let i = 0; i < 3; i += 1) {
      box(hands, 0.025, 0.025, 0.09, skin, -0.085, -0.09 - i * 0.03, -0.38, { bevel: true, radius: 0.007, rotation: [-0.15, 0, 0] });
    }
  }
}

function addWeaponDetails(group, id, colors, suppressed) {
  const bodyMaterial = getWeaponMaterial(colors, 'body', { metalness: 0.18, roughness: 0.58 });
  const accentMaterial = getWeaponMaterial(colors, 'accent', { metalness: 0.24, roughness: 0.5 });
  const metalMaterial = getWeaponMaterial(colors, 'metal', { metalness: 0.72, roughness: 0.34 });
  const part = (width, height, depth, mat, x, y, z, options = {}) => box(group, width, height, depth, 0xffffff, x, y, z, { ...options, material: mat });
  const cyl = (radius, length, mat, x, y, z, options = {}) => cylinder(group, radius, length, 0xffffff, x, y, z, { ...options, material: mat });
  const screw = (x, y, z, scale = 1) => cyl(0.018 * scale, 0.012, metalMaterial, x, y, z, { rotationX: 0, rotationZ: Math.PI / 2, segments: 6 });
  const guard = (x, y, z, scale = 1) => {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(0.085 * scale, 0.012 * scale, 6, 12, Math.PI), metalMaterial);
    mesh.position.set(x, y, z);
    mesh.rotation.z = Math.PI;
    group.add(mesh);
    return mesh;
  };

  if (['ak47', 'm4a1', 'awp'].includes(id)) {
    const awp = id === 'awp';
    const m4 = id === 'm4a1';
    // Top rail teeth and handguard ribs remain separate meshes so the silhouette
    // reads as hardware rather than a single colored box.
    for (let i = 0; i < 8; i += 1) part(0.21, 0.022, 0.035, metalMaterial, 0, 0.105, -0.32 + i * 0.075);
    for (let i = 0; i < 5; i += 1) part(0.17, 0.018, 0.035, accentMaterial, 0, 0.09, -0.62 + i * 0.07);
    for (let i = 0; i < 3; i += 1) part(0.012, 0.17, 0.025, metalMaterial, 0.071, -0.18, -0.09 + i * 0.055, { rotation: [-0.18, 0, 0] });
    part(0.16, 0.15, 0.025, metalMaterial, 0, -0.015, 0.61, { bevel: true, radius: 0.012 });
    guard(0, -0.12, 0.08, 1);
    group.userData.trigger = part(0.025, 0.07, 0.025, metalMaterial, 0, -0.11, 0.08, { rotation: [-0.25, 0, 0] });
    group.userData.bolt = part(0.08, 0.045, 0.12, metalMaterial, 0.12, 0.04, 0.12);
    for (const z of [-0.95, -0.72]) cyl(0.04, 0.025, metalMaterial, 0, 0.035, z);
    screw(-0.101, 0.03, -0.18); screw(0.101, 0.03, 0.18);
    if (awp) {
      cyl(0.052, 0.012, metalMaterial, 0, 0.18, -0.305);
      cyl(0.04, 0.014, metalMaterial, 0, 0.18, 0.135);
      part(0.04, 0.04, 0.04, metalMaterial, -0.11, -0.34, -0.72);
      part(0.04, 0.04, 0.04, metalMaterial, 0.11, -0.34, -0.72);
      for (let i = 0; i < 4; i += 1) part(0.04, 0.018, 0.035, metalMaterial, 0, 0.245, -0.22 + i * 0.09);
    } else if (m4) {
      if (suppressed) for (const z of [-1.0, -1.2]) cyl(0.052, 0.025, metalMaterial, 0, 0.035, z);
      part(0.04, 0.055, 0.04, metalMaterial, 0, 0.15, -0.42);
    } else {
      cyl(0.038, 0.12, metalMaterial, 0, 0.035, -1.14);
      part(0.04, 0.055, 0.04, metalMaterial, 0, 0.15, -0.42);
    }
  } else if (id === 'knife') {
    for (let i = 0; i < 4; i += 1) part(0.09, 0.015, 0.025, metalMaterial, 0, -0.02, 0.06 + i * 0.045);
    part(0.012, 0.018, 0.5, accentMaterial, 0.041, 0.04, -0.34);
    screw(-0.12, 0.01, 0, 0.8); screw(0.12, 0.01, 0, 0.8);
  } else {
    const deagle = id === 'deagle';
    const usp = id === 'usp';
    const slideWidth = deagle ? 0.17 : 0.15;
    for (let i = 0; i < (deagle ? 7 : 5); i += 1) {
      part(0.012, 0.055, 0.018, metalMaterial, slideWidth / 2 + 0.002, 0.035, -0.18 + i * 0.035);
    }
    guard(0, -0.11, -0.02, 0.72);
    group.userData.trigger = part(0.025, 0.065, 0.025, metalMaterial, 0, -0.1, -0.02, { rotation: [-0.2, 0, 0] });
    group.userData.hammer = part(0.04, 0.07, 0.04, metalMaterial, 0, 0.1, 0.18, { rotation: [-0.4, 0, 0] });
    const magazineBase = part(deagle ? 0.13 : 0.12, 0.025, 0.15, metalMaterial, 0, deagle ? -0.35 : -0.34, 0.1);
    group.userData.magazine = magazineBase;
    for (const side of [-1, 1]) {
      part(0.012, 0.16, 0.1, accentMaterial, side * (slideWidth / 2 - 0.01), -0.2, 0.1, { rotation: [0.18, 0, 0] });
      screw(side * (slideWidth / 2 + 0.002), -0.2, 0.1, 0.65);
    }
    part(0.035, 0.035, 0.04, metalMaterial, 0, 0.15, deagle ? -0.22 : -0.18);
    if (deagle) for (let i = 0; i < 3; i += 1) part(0.04, 0.012, 0.025, metalMaterial, 0, 0.145, -0.22 + i * 0.06);
    if (usp) part(0.04, 0.025, 0.08, metalMaterial, 0, -0.07, -0.25);
  }
  group.userData.detailLevel = 'high';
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
    box(group, 0.085, 0.085, 0.3, body, 0, -0.02, 0.16, { bevel: true, radius: 0.015 });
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
    box(group, 0.19, 0.17, length, body, 0, 0, id === 'awp' ? -0.08 : 0, { bevel: true, radius: 0.025 });
    box(group, 0.16, 0.13, id === 'awp' ? 0.65 : 0.42, accent, 0, 0.015, id === 'awp' ? -0.72 : -0.48, { bevel: true, radius: 0.02 });
    box(group, 0.17, 0.16, 0.34, body, 0, -0.015, 0.43, { bevel: true, radius: 0.022 });
    const magazine = box(group, 0.13, 0.26, 0.17, metal, 0, -0.19, -0.04, { rotation: [-0.18, 0, 0], metalness: 0.3 });
    magazine.name = 'weapon-magazine';
    group.userData.magazine = magazine;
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
    const slide = box(group, deagle ? 0.17 : 0.15, deagle ? 0.17 : 0.14, deagle ? 0.48 : 0.4, body, 0, 0, -0.04, { bevel: true, radius: 0.018 });
    slide.name = 'weapon-slide';
    group.userData.slide = slide;
    box(group, 0.12, 0.07, 0.3, accent, 0, 0.1, -0.08);
    cylinder(group, deagle ? 0.032 : 0.025, deagle ? 0.32 : 0.25, metal, 0, 0.025, deagle ? -0.42 : -0.36, { metalness: 0.7 });
    box(group, 0.12, 0.27, 0.14, body, 0, -0.2, 0.1, { rotation: [0.18, 0, 0], bevel: true, radius: 0.018 });
    box(group, 0.1, 0.04, 0.16, metal, 0, -0.09, -0.02, { metalness: 0.5 });
    if (glock) box(group, 0.04, 0.06, 0.12, metal, 0, -0.04, -0.25);
    addHands(group, colors, false);
    muzzleZ = deagle ? -0.6 : -0.51;
  }
  addWeaponDetails(group, id, { body, accent, metal }, suppressed);
  for (const key of ['slide', 'magazine', 'bolt', 'trigger', 'hammer']) {
    const part = group.userData[key];
    if (!part) continue;
    part.userData.basePosition = part.position.clone();
    part.userData.baseRotation = part.rotation.clone();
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
