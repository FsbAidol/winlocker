import { ProfileStore } from './profile-store.js';
import { validateCatalog } from './catalog.js';
import { $, escapeHtml } from './core/utils.js';
import { skinArt } from './skin-art.js';

const state = {
  catalog: null,
  store: null,
  profile: null,
  config: {
    mode: 'bots', team: 'CT', map: 'de_dust2', primary: 'ak47', secondary: 'usp',
    difficulty: 'normal', botCount: 5,
  },
  inventoryFilter: 'all',
  openingCase: false,
  currentCaseId: null,
};
let currentGame = null;
let audioContext = null;

function equippedItem(weapon) {
  const uid = state.profile?.equipped?.[weapon];
  return state.profile?.inventory?.find((item) => item.uid === uid) || null;
}

function weaponArt(weapon, item = null) {
  const definition = state.catalog?.weapons?.[weapon];
  const colors = item?.colors && Object.keys(item.colors).length ? item.colors : definition?.colors;
  return skinArt({
    weapon,
    name: item?.name || definition?.name || weapon,
    colors,
  });
}

function updateLoadoutPreview() {
  const container = $('loadout-preview');
  if (!container || !state.catalog) return;
  const render = (slot, weapon) => {
    const definition = state.catalog.weapons[weapon];
    if (!definition) return '';
    const item = equippedItem(weapon);
    return `<div class="loadout-preview-item">
      <span class="loadout-slot">${slot === 'primary' ? 'ОСНОВНОЕ' : 'ПИСТОЛЕТ'}</span>
      <div class="loadout-art">${weaponArt(weapon, item)}</div>
      <strong>${escapeHtml(item?.name || definition.name)}</strong>
      <small>${escapeHtml(definition.name)}${item ? ' · скин экипирован' : ' · стандартная расцветка'}</small>
    </div>`;
  };
  container.innerHTML = render('primary', state.config.primary) + render('secondary', state.config.secondary);
}

function toast(message, error = false) {
  const node = document.createElement('div');
  node.className = `toast${error ? ' error' : ''}`;
  node.textContent = message;
  $('toast-container').appendChild(node);
  setTimeout(() => node.remove(), 4200);
}

function updateProfileUI() {
  const profile = state.profile;
  if (!profile) return;
  $('profile-coins').textContent = profile.balance.toLocaleString('ru-RU');
  $('cases-coins').textContent = profile.balance.toLocaleString('ru-RU');
  $('profile-stats').textContent = `${profile.stats.kills} / ${profile.stats.wins}`;
  $('inventory-count').textContent = profile.inventory.length;
  $('equipped-count').textContent = Object.keys(profile.equipped).length;
  $('storage-status').textContent = state.store.mode === 'php' ? 'PHP API · JSON' : 'LocalStorage · офлайн';
  $('storage-status').classList.toggle('local', state.store.mode !== 'php');
  if ($('tab-inventory').classList.contains('active')) renderInventory();
  updateLoadoutPreview();
}

function switchTab(tab) {
  if (!['play', 'cases', 'inventory'].includes(tab)) return;
  document.querySelectorAll('.nav-button').forEach((button) => button.classList.toggle('active', button.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach((panel) => panel.classList.toggle('active', panel.id === `tab-${tab}`));
  if (tab === 'inventory') renderInventory();
}

function renderLoadouts() {
  const primary = $('loadout-primary');
  const secondary = $('loadout-secondary');
  primary.innerHTML = Object.entries(state.catalog.weapons)
    .filter(([, weapon]) => weapon.slot === 'primary')
    .map(([id, weapon]) => `<option value="${escapeHtml(id)}" ${id === state.config.primary ? 'selected' : ''}>${escapeHtml(weapon.name)} · $${weapon.price}</option>`).join('');
  secondary.innerHTML = Object.entries(state.catalog.weapons)
    .filter(([, weapon]) => weapon.slot === 'secondary')
    .map(([id, weapon]) => `<option value="${escapeHtml(id)}" ${id === state.config.secondary ? 'selected' : ''}>${escapeHtml(weapon.name)} · $${weapon.price}</option>`).join('');
  updateLoadoutPreview();
}

function drawMapPreview(canvas, map) {
  const ctx = canvas.getContext('2d');
  const width = canvas.width = 300;
  const height = canvas.height = 160;
  const bounds = map.id === 'de_inferno' ? { minX: -30, maxX: 30, minZ: -36, maxZ: 36 } : { minX: -32, maxX: 32, minZ: -36, maxZ: 36 };
  const palette = map.theme === 'sand' ? ['#b99a68', '#806b4e', '#d7b56d'] : map.theme === 'mirage' ? ['#c7b58f', '#8f7c62', '#e0cda4'] : ['#8b6049', '#b7a58a', '#c77b54'];
  ctx.fillStyle = palette[0]; ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = 'rgba(40,46,34,.16)'; ctx.lineWidth = 1;
  for (let x = 0; x < width; x += 15) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
  for (let y = 0; y < height; y += 15) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke(); }
  const project = (x, z) => [18 + ((x - bounds.minX) / (bounds.maxX - bounds.minX)) * (width - 36), 10 + ((z - bounds.minZ) / (bounds.maxZ - bounds.minZ)) * (height - 20)];
  const rect = (x, z, w, d, color = palette[1]) => {
    const [px, py] = project(x - w / 2, z - d / 2);
    const [qx, qy] = project(x + w / 2, z + d / 2);
    ctx.fillStyle = color; ctx.fillRect(px, py, Math.max(2, qx - px), Math.max(2, qy - py));
  };
  // Recognizable block-out cues for each card.
  rect(0, -9, .8, 14); rect(0, 9, .8, 14);
  if (map.id === 'de_dust2') {
    rect(-5, -9, .7, 14); rect(5, -9, .7, 14); rect(-5, 9, .7, 14); rect(5, 9, .7, 14);
    rect(20, 7, 5, 4, '#6f503a'); rect(22, -22, 9, 7, '#d7b56d'); rect(-22, 0, 11, 11, '#596052');
  } else if (map.id === 'de_mirage') {
    rect(0, 0, 16, .8, '#6f5b45'); rect(0, 0, 7, 1.1, palette[0]);
    rect(19, 6, 6, 5, '#6f503a'); rect(-21, 12, 8, .7); rect(-21, -12, 8, .7);
  } else {
    rect(-4.2, 0, 1.1, 1.1, '#5b3c30'); rect(4.2, 0, 1.1, 1.1, '#5b3c30'); rect(0, 0, 9, 1, '#b7a58a');
    for (const [x, z] of [[-17, 7], [-20, 7], [-17, -7], [-21, -8]]) { const [x1, y1] = project(x, z); ctx.fillStyle = '#4b3328'; ctx.beginPath(); ctx.arc(x1, y1, 4, 0, Math.PI * 2); ctx.fill(); }
    rect(19, 6, 6, 5, '#6f503a'); rect(-22, 0, 10, 10, '#596052');
  }
  ctx.font = 'bold 15px monospace'; ctx.textAlign = 'center';
  ctx.fillStyle = '#282e22';
  for (const [label, x, z] of [['A', 22, -22], ['B', -22, 22], ['MID', 0, 0]]) {
    const [px, py] = project(x, z); ctx.fillText(label, px, py + 5);
  }
  ctx.fillStyle = '#7ea6d8'; ctx.fillRect(width / 2 - 3, 12, 6, 6);
  ctx.fillStyle = '#d7a06b'; ctx.fillRect(width / 2 - 3, height - 18, 6, 6);
}

function renderMapCards() {
  $('map-cards').innerHTML = state.catalog.maps.map((map) => `
    <button class="map-card ${map.id === state.config.map ? 'active' : ''}" data-map="${escapeHtml(map.id)}">
      <span class="map-card-tag">${escapeHtml(map.theme.toUpperCase())}</span><canvas></canvas>
      <span class="map-card-info"><strong>${escapeHtml(map.name)}</strong><small>${escapeHtml(map.description)}</small></span>
    </button>`).join('');
  document.querySelectorAll('.map-card').forEach((card) => {
    const map = state.catalog.maps.find((entry) => entry.id === card.dataset.map);
    drawMapPreview(card.querySelector('canvas'), map);
  });
}

function renderCases() {
  $('rarity-legend').innerHTML = Object.entries(state.catalog.rarities).map(([, rarity]) => `<span class="rarity-chip" style="--chip:${rarity.color}">${escapeHtml(rarity.name)}</span>`).join('');
  $('case-cards').innerHTML = state.catalog.cases.map((caseDefinition, index) => `
    <article class="case-card vgui-panel">
      <span class="case-number">CASE // 0${index + 1}</span><h2>${escapeHtml(caseDefinition.name)}</h2>
      <div class="case-card-art">${caseDefinition.items.slice(0, 3).map((item) => skinArt(item, { compact: true })).join('')}</div>
      <p>${escapeHtml(caseDefinition.description)}</p>
      <div class="case-card-footer"><div class="case-price">${caseDefinition.price}<small>CS Coins</small></div><button class="btn" data-open-case="${escapeHtml(caseDefinition.id)}">Открыть</button></div>
    </article>`).join('');
}

function renderInventoryFilters() {
  const filters = [['all', 'Все'], ['secondary', 'Пистолеты']];
  for (const [id, weapon] of Object.entries(state.catalog.weapons)) {
    if (weapon.slot !== 'secondary') filters.push([id, weapon.short || weapon.name]);
  }
  $('inventory-filters').innerHTML = filters.map(([id, label]) => `<button class="filter-button ${state.inventoryFilter === id ? 'active' : ''}" data-filter="${escapeHtml(id)}">${escapeHtml(label)}</button>`).join('');
}

function renderInventory() {
  if (!state.profile) return;
  renderInventoryFilters();
  const items = [...state.profile.inventory].reverse().filter((item) => {
    if (state.inventoryFilter === 'all') return true;
    if (state.inventoryFilter === 'secondary') return state.catalog.weapons[item.weapon]?.slot === 'secondary';
    return item.weapon === state.inventoryFilter;
  });
  if (!items.length) {
    $('inventory-grid').innerHTML = '<div class="empty-state"><strong>Инвентарь пуст</strong>Откройте кейс в разделе «Магазин / Кейсы».</div>';
    return;
  }
  $('inventory-grid').innerHTML = items.map((item) => {
    const rarity = state.catalog.rarities[item.rarity] || { name: item.rarity, color: '#8a927d' };
    const equipped = state.profile.equipped[item.weapon] === item.uid;
    const weaponName = state.catalog.weapons[item.weapon]?.name || item.weapon;
    return `<article class="inventory-card ${equipped ? 'equipped' : ''}" style="--rarity:${rarity.color}">
      <div class="skin-preview">${skinArt(item)}</div>
      <div class="inventory-weapon">${escapeHtml(weaponName)}</div><div class="inventory-name">${escapeHtml(item.name)}</div>
      <div class="inventory-rarity">${escapeHtml(rarity.name)} · ${escapeHtml(item.caseId)}</div>
      <div class="inventory-card-footer">${equipped ? '<span class="equipped-label">✓ ЭКИПИРОВАН</span>' : `<button class="btn" data-equip="${escapeHtml(item.uid)}">Экипировать</button>`}<span class="muted">${escapeHtml(item.itemId)}</span></div>
    </article>`;
  }).join('');
}

function updateDeploySummary() {
  const mode = state.config.mode === 'bots' ? `Боты ${state.config.botCount}v${state.config.botCount}` : 'Deathmatch';
  const difficulty = { easy: 'Лёгкий', normal: 'Нормальный', hard: 'Профессионал' }[state.config.difficulty];
  $('deploy-map').textContent = state.config.map;
  $('deploy-mode').textContent = `${mode} · ${state.config.team} · ${difficulty}`;
  $('mode-description').textContent = state.config.mode === 'bots'
    ? `Командный бой с возрождением. Текущий размер команды: ${state.config.botCount}.`
    : 'Вы против выбранного количества вражеских ботов с быстрым возрождением.';
}

function ensureAudio() {
  try {
    if (!audioContext) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) audioContext = new AudioContextClass();
    }
    if (audioContext?.state === 'suspended') {
      const resumeResult = audioContext.resume();
      resumeResult?.catch?.(() => {});
    }
  } catch {
    // Audio is optional; a browser audio policy must never block case opening.
    audioContext = null;
  }
  return audioContext;
}

function playRouletteTick(progress) {
  const context = audioContext;
  if (!context) return;
  try {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'square';
    oscillator.frequency.value = 850 + progress * 500;
    gain.gain.setValueAtTime(0.025 * (1 - progress * .6), context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.035);
    oscillator.connect(gain); gain.connect(context.destination);
    oscillator.start(); oscillator.stop(context.currentTime + 0.04);
  } catch {
    // Some browsers expose AudioContext but deny oscillator playback.
    // Sound is cosmetic and must not interrupt the roulette animation.
  }
}

function animateRoulette(caseDefinition, drop) {
  const viewport = $('roulette-viewport');
  const strip = $('roulette-strip');
  const mobile = window.innerWidth <= 700;
  const itemWidth = mobile ? 90 : 112;
  const stride = mobile ? 96 : 120;
  const count = 36;
  const finalIndex = count - 1;
  const items = Array.from({ length: count }, (_, index) => index === finalIndex ? drop : caseDefinition.items[Math.floor(Math.random() * caseDefinition.items.length)]);
  strip.innerHTML = items.map((item) => {
    const rarity = state.catalog.rarities[item.rarity] || { color: '#8a927d', name: item.rarity };
    return `<div class="roulette-item" style="--rarity:${rarity.color}"><div class="roulette-art">${skinArt(item, { compact: true })}</div><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(rarity.name)}</small></div>`;
  }).join('');
  const firstOffset = viewport.clientWidth / 2 - itemWidth / 2;
  const target = firstOffset - finalIndex * stride;
  strip.style.transform = `translateX(${firstOffset}px)`;
  $('roulette-status').textContent = 'Рулетка прокручивается...';
  return new Promise((resolve) => {
    const start = performance.now();
    const duration = 4800;
    const raf = globalThis.requestAnimationFrame?.bind(globalThis) || ((callback) => setTimeout(() => callback(performance.now()), 16));
    let previousTick = -1;
    let finished = false;
    let fallbackTimer;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(fallbackTimer);
      strip.style.transform = `translateX(${target}px)`;
      resolve();
    };
    const frame = (now) => {
      if (finished) return;
      const linear = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - linear, 4);
      const x = firstOffset + (target - firstOffset) * eased;
      strip.style.transform = `translateX(${x}px)`;
      const tick = Math.floor((firstOffset - x) / stride);
      if (tick !== previousTick) { playRouletteTick(linear); previousTick = tick; }
      if (linear < 1) raf(frame);
      else finish();
    };
    // A background tab can throttle rAF completely. The timeout guarantees
    // that a paid case still produces its result instead of blocking forever.
    fallbackTimer = setTimeout(finish, duration + 400);
    raf(frame);
  });
}

function showCaseResult(caseDefinition, drop) {
  const rarity = state.catalog.rarities[drop.rarity] || { name: drop.rarity, color: '#8a927d' };
  const result = $('case-result');
  result.hidden = false;
  result.style.setProperty('--rarity', rarity.color);
  result.innerHTML = `<div class="case-result-art">${skinArt(drop)}</div><strong>${escapeHtml(rarity.name)}</strong><span>${escapeHtml(drop.name)}</span><small>${escapeHtml(state.catalog.weapons[drop.weapon]?.name || drop.weapon)}</small>`;
  $('roulette-status').textContent = 'Предмет добавлен в инвентарь';
  $('case-again').hidden = state.profile.balance < caseDefinition.price;
  $('case-to-inventory').hidden = false;
  $('case-close').hidden = false;
}

async function openCase(caseId) {
  if (state.openingCase) return;
  const caseDefinition = state.catalog.cases.find((entry) => entry.id === caseId);
  if (!caseDefinition) return;
  if (state.profile.balance < caseDefinition.price) { toast('Недостаточно CS Coins для этого кейса.', true); return; }
  state.openingCase = true;
  state.currentCaseId = caseId;
  $('case-modal').hidden = false;
  $('case-modal-title').textContent = caseDefinition.name;
  $('case-close').hidden = true;
  $('case-result').hidden = true;
  $('case-again').hidden = true;
  $('case-to-inventory').hidden = true;
  $('roulette-status').textContent = 'Получаем результат...';
  $('roulette-strip').innerHTML = '';
  let result = null;
  try {
    ensureAudio();
    result = await state.store.openCase(caseId);
    await animateRoulette(caseDefinition, result.drop);
    showCaseResult(caseDefinition, result.drop);
  } catch (error) {
    console.error('Case opening failed:', error);
    // The store commits the drop before the cosmetic animation. If the
    // animation itself fails, still show the awarded item instead of letting
    // the player open another case and lose track of the previous reward.
    if (result?.drop) {
      showCaseResult(caseDefinition, result.drop);
      toast(`Предмет получен, но анимация завершилась с ошибкой: ${error.message}`, true);
    } else {
      $('roulette-status').textContent = error.message;
      toast(error.message, true);
    }
    $('case-close').hidden = false;
  } finally {
    state.openingCase = false;
  }
}

function closeCaseModal() {
  if (state.openingCase) return;
  $('case-modal').hidden = true;
}

function resetMatchOverlays() {
  for (const id of ['pause-menu', 'buy-menu', 'death-screen', 'match-end', 'scope-overlay', 'damage-direction']) {
    $(id).hidden = true;
  }
  $('click-to-play').hidden = true;
  $('crosshair').hidden = false;
  $('damage-overlay').style.opacity = '0';
  $('inspect-label').hidden = true;
  $('damage-hitmarker').classList.remove('active');
  $('hitmarker').classList.remove('active');
  $('game-notice').classList.remove('show');
  $('killfeed').replaceChildren();
}

let matchQueue = Promise.resolve();

function queueMatchOperation(operation) {
  const result = matchQueue.then(operation, operation);
  const handled = result.catch((error) => {
    console.error('Match transition failed:', error);
    toast(`Не удалось завершить переход: ${error.message}`, true);
  });
  matchQueue = handled;
  return handled;
}

function destroyCurrentGame() {
  const game = currentGame;
  currentGame = null;
  try { game?.destroy(); } catch (error) { console.error('Game cleanup failed:', error); }
}

async function startMatchNow() {
  if (!state.catalog || !state.profile || (currentGame && !currentGame.destroyed)) return;
  destroyCurrentGame();
  resetMatchOverlays();
  $('deploy-button').disabled = true;
  $('lobby').hidden = true;
  $('game-screen').hidden = false;
  let game = null;
  try {
    const { Game } = await import('./game.js');
    game = new Game({
      canvas: $('game-canvas'), catalog: state.catalog, config: { ...state.config },
      profile: state.profile,
      callbacks: {
        onReward: async (type, extra) => {
          try { await state.store.reward(type, extra); } catch (error) { toast(`Не удалось сохранить награду: ${error.message}`, true); }
        },
        onExit: () => exitToLobby(false),
        onRestart: () => exitToLobby(true),
      },
    });
    currentGame = game;
    await game.start();
  } catch (error) {
    console.error(error);
    try { game?.destroy(); } catch (cleanupError) { console.error('Game cleanup failed:', cleanupError); }
    if (currentGame === game) currentGame = null;
    $('game-screen').hidden = true;
    $('lobby').hidden = false;
    toast(`Не удалось запустить 3D-матч: ${error.message}. Проверьте локальные модули Three.js.`, true);
  } finally {
    $('deploy-button').disabled = false;
  }
}

function startMatch() {
  return queueMatchOperation(startMatchNow);
}

async function exitToLobbyNow(restart = false) {
  destroyCurrentGame();
  resetMatchOverlays();
  $('game-screen').hidden = true;
  $('lobby').hidden = false;
  try { await state.store.refresh(); } catch (error) { toast(`Профиль не обновлён: ${error.message}`, true); }
  updateProfileUI();
  if (restart) await startMatchNow();
}

function exitToLobby(restart = false) {
  return queueMatchOperation(() => exitToLobbyNow(restart));
}

function bindEvents() {
  document.querySelectorAll('[data-tab]').forEach((button) => button.addEventListener('click', () => switchTab(button.dataset.tab)));
  document.querySelectorAll('[data-mode]').forEach((button) => button.addEventListener('click', () => {
    state.config.mode = button.dataset.mode;
    document.querySelectorAll('[data-mode]').forEach((entry) => entry.classList.toggle('active', entry === button));
    updateDeploySummary();
  }));
  document.querySelectorAll('[data-team]').forEach((button) => button.addEventListener('click', () => {
    state.config.team = button.dataset.team;
    document.querySelectorAll('[data-team]').forEach((entry) => entry.classList.toggle('active', entry === button));
    updateDeploySummary();
  }));
  $('difficulty').addEventListener('change', (event) => { state.config.difficulty = event.target.value; updateDeploySummary(); });
  $('bot-count').addEventListener('change', (event) => { state.config.botCount = Number(event.target.value); updateDeploySummary(); });
  $('loadout-primary').addEventListener('change', (event) => { state.config.primary = event.target.value; updateLoadoutPreview(); });
  $('loadout-secondary').addEventListener('change', (event) => { state.config.secondary = event.target.value; updateLoadoutPreview(); });
  $('map-cards').addEventListener('click', (event) => {
    const card = event.target.closest('[data-map]');
    if (!card) return;
    state.config.map = card.dataset.map;
    document.querySelectorAll('.map-card').forEach((entry) => entry.classList.toggle('active', entry === card));
    updateDeploySummary();
  });
  $('deploy-button').addEventListener('click', startMatch);
  $('case-cards').addEventListener('click', (event) => {
    const button = event.target.closest('[data-open-case]');
    if (button) openCase(button.dataset.openCase);
  });
  $('inventory-filters').addEventListener('click', (event) => {
    const button = event.target.closest('[data-filter]');
    if (!button) return;
    state.inventoryFilter = button.dataset.filter;
    renderInventory();
  });
  $('inventory-grid').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-equip]');
    if (!button) return;
    try { await state.store.equip(button.dataset.equip); toast('Скин экипирован и будет виден в матче.'); }
    catch (error) { toast(error.message, true); }
  });
  $('case-close').addEventListener('click', closeCaseModal);
  $('case-to-inventory').addEventListener('click', () => { closeCaseModal(); switchTab('inventory'); });
  $('case-again').addEventListener('click', () => { if (state.currentCaseId) openCase(state.currentCaseId); });
  $('case-modal').addEventListener('click', (event) => { if (event.target === $('case-modal')) closeCaseModal(); });
  window.addEventListener('beforeunload', () => currentGame?.destroy());
}

async function init() {
  bindEvents();
  $('deploy-button').disabled = true;
  try {
    const response = await fetch('data/catalog.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.catalog = validateCatalog(await response.json());
    state.store = new ProfileStore(state.catalog);
    state.store.onChange = (profile) => { state.profile = profile; updateProfileUI(); };
    state.profile = await state.store.init();
    renderLoadouts();
    renderMapCards();
    renderCases();
    renderInventory();
    updateDeploySummary();
    updateProfileUI();
    $('deploy-button').disabled = false;
  } catch (error) {
    console.error(error);
    $('deploy-button').disabled = true;
    toast(`Не удалось загрузить каталог: ${error.message}. Запустите проект через локальный HTTP-сервер.`, true);
  }
}

init();
