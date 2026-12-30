import { finiteNumber, makeId } from './core/utils.js';

export const PROFILE_ID_KEY = 'goldsrc_profile_id_v1';
export const PROFILE_DATA_KEY = 'goldsrc_profile_data_v1';
export const MAX_INVENTORY_ITEMS = 500;

const VALID_ID = /^[A-Za-z0-9_-]{8,64}$/;
const REWARD_TYPES = new Set(['kill', 'death', 'match_end']);

function storageOrNull() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

function normalizeInventory(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const inventory = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || typeof entry.uid !== 'string' || !entry.uid || seen.has(entry.uid)) continue;
    if (typeof entry.weapon !== 'string' || !entry.weapon) continue;
    seen.add(entry.uid);
    inventory.push({
      ...entry,
      uid: entry.uid,
      caseId: typeof entry.caseId === 'string' ? entry.caseId : 'unknown',
      itemId: typeof entry.itemId === 'string' ? entry.itemId : 'unknown',
      name: typeof entry.name === 'string' ? entry.name : 'Неизвестный скин',
      rarity: typeof entry.rarity === 'string' ? entry.rarity : 'blue',
      colors: entry.colors && typeof entry.colors === 'object' && !Array.isArray(entry.colors) ? { ...entry.colors } : {},
      obtainedAt: typeof entry.obtainedAt === 'string' ? entry.obtainedAt : new Date().toISOString(),
    });
    if (inventory.length >= MAX_INVENTORY_ITEMS) break;
  }
  return inventory;
}

export function normalizeProfile(profile, id) {
  const source = profile && typeof profile === 'object' && !Array.isArray(profile) ? profile : {};
  const inventory = normalizeInventory(source.inventory);
  const inventoryByUid = new Map(inventory.map((item) => [item.uid, item]));
  const equipped = {};
  if (source.equipped && typeof source.equipped === 'object' && !Array.isArray(source.equipped)) {
    for (const [weapon, uid] of Object.entries(source.equipped)) {
      const item = inventoryByUid.get(uid);
      if (item && item.weapon === weapon) equipped[weapon] = uid;
    }
  }
  const normalizedId = VALID_ID.test(id) ? id : VALID_ID.test(source.id) ? source.id : makeId();
  return {
    id: normalizedId,
    balance: finiteNumber(source.balance, 1000, { integer: true, min: 0 }),
    inventory,
    equipped,
    stats: {
      kills: finiteNumber(source.stats?.kills, 0, { integer: true, min: 0 }),
      deaths: finiteNumber(source.stats?.deaths, 0, { integer: true, min: 0 }),
      wins: finiteNumber(source.stats?.wins, 0, { integer: true, min: 0 }),
      matches: finiteNumber(source.stats?.matches, 0, { integer: true, min: 0 }),
    },
    createdAt: typeof source.createdAt === 'string' ? source.createdAt : new Date().toISOString(),
  };
}

/**
 * Single owner of profile mutations. PHP and localStorage implement the same
 * contract; mutations are serialized so an older response cannot overwrite a
 * newer balance, inventory or statistics update in the UI.
 */
export class ProfileStore {
  constructor(catalog, { storage = storageOrNull(), fetchImpl = globalThis.fetch?.bind(globalThis), random = Math.random } = {}) {
    this.catalog = catalog;
    this.storage = storage;
    this.fetchImpl = fetchImpl;
    this.random = random;
    this.profileId = this.readProfileId();
    this.mode = 'local';
    this.profile = null;
    this.onChange = null;
    this.queue = Promise.resolve();
    this.requestTimeout = 5000;
  }

  readProfileId() {
    try {
      const saved = this.storage?.getItem(PROFILE_ID_KEY);
      if (saved && VALID_ID.test(saved)) return saved;
      const id = makeId();
      this.storage?.setItem(PROFILE_ID_KEY, id);
      return id;
    } catch {
      return makeId();
    }
  }

  setProfile(profile, { persist = false } = {}) {
    this.profile = normalizeProfile(profile, this.profileId);
    if (persist && this.mode === 'local') this.saveLocal();
    this.onChange?.(this.profile);
    return this.profile;
  }

  saveLocal() {
    if (!this.profile) return false;
    try {
      this.storage?.setItem(PROFILE_ID_KEY, this.profileId);
      this.storage?.setItem(PROFILE_DATA_KEY, JSON.stringify(this.profile));
      return Boolean(this.storage);
    } catch {
      return false;
    }
  }

  async request(action, payload = {}) {
    if (typeof this.fetchImpl !== 'function') throw new Error('Fetch API недоступен.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeout);
    try {
      const response = await this.fetchImpl('api.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, action, id: this.profileId }),
        cache: 'no-store',
        signal: controller.signal,
      });
      let data;
      try { data = await response.json(); } catch { throw new Error('API вернул некорректный ответ.'); }
      if (!data || typeof data !== 'object') throw new Error('API вернул некорректный ответ.');
      if (!response.ok || !data.ok) throw new Error(data.error || `API error (${response.status})`);
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  enqueue(operation) {
    const result = this.queue.then(operation, operation);
    this.queue = result.catch(() => {});
    return result;
  }

  async init() {
    try {
      const data = await this.request('profile');
      this.mode = 'php';
      return this.setProfile(data.profile);
    } catch {
      this.mode = 'local';
      let saved = null;
      try { saved = JSON.parse(this.storage?.getItem(PROFILE_DATA_KEY) || 'null'); } catch { saved = null; }
      return this.setProfile(saved || { id: this.profileId }, { persist: true });
    }
  }

  refresh() {
    if (this.mode !== 'php') return Promise.resolve(this.profile);
    return this.enqueue(async () => {
      const data = await this.request('profile');
      return this.setProfile(data.profile);
    });
  }

  async openCase(caseId) {
    return this.enqueue(async () => {
      if (this.mode === 'php') {
        const data = await this.request('open_case', { caseId });
        this.setProfile(data.profile);
        return data;
      }
      const caseDefinition = this.catalog.cases.find((item) => item.id === caseId);
      if (!caseDefinition) throw new Error('Кейс не найден.');
      if (this.profile.inventory.length >= MAX_INVENTORY_ITEMS) throw new Error('Инвентарь заполнен.');
      if (this.profile.balance < caseDefinition.price) throw new Error('Недостаточно CS Coins.');
      const roll = this.random() * 100;
      let cumulative = 0;
      let selected = caseDefinition.items[caseDefinition.items.length - 1];
      for (const item of caseDefinition.items) {
        cumulative += Number(item.chance) || 0;
        if (roll <= cumulative) { selected = item; break; }
      }
      if (!selected) throw new Error('В кейсе нет предметов.');
      const instance = {
        uid: makeId(), caseId, itemId: selected.id, weapon: selected.weapon,
        name: selected.name, rarity: selected.rarity, colors: { ...selected.colors },
        obtainedAt: new Date().toISOString(),
      };
      this.profile.balance -= caseDefinition.price;
      this.profile.inventory.push(instance);
      this.setProfile(this.profile, { persist: true });
      return { drop: instance, profile: this.profile };
    });
  }

  async equip(uid) {
    return this.enqueue(async () => {
      if (this.mode === 'php') {
        const data = await this.request('equip', { uid });
        return this.setProfile(data.profile);
      }
      const item = this.profile.inventory.find((entry) => entry.uid === uid);
      if (!item) throw new Error('Предмет не найден.');
      if (!this.catalog.weapons[item.weapon]) throw new Error('Для этого предмета нет оружия.');
      this.profile.equipped[item.weapon] = uid;
      return this.setProfile(this.profile, { persist: true });
    });
  }

  async reward(type, extra = {}) {
    return this.enqueue(async () => {
      if (this.mode === 'php') {
        const data = await this.request('reward', { ...extra, reward: type });
        return this.setProfile(data.profile);
      }
      if (!REWARD_TYPES.has(type)) throw new Error('Неизвестный тип награды.');
      const player = this.profile;
      let awarded = 0;
      if (type === 'kill' || type === 'death') {
        awarded = 5;
        if (type === 'kill') player.stats.kills += 1;
        else player.stats.deaths += 1;
      } else {
        const mode = extra.mode || 'bots';
        if (!['deathmatch', 'bots'].includes(mode)) throw new Error('Неизвестный режим матча.');
        const won = Boolean(extra.won);
        awarded = won ? (mode === 'deathmatch' ? 100 : 150) : 0;
        player.stats.matches += 1;
        if (won) player.stats.wins += 1;
      }
      player.balance += awarded;
      return this.setProfile(player, { persist: true });
    });
  }
}
