export const $ = (id) => document.getElementById(id);

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

export function makeId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `local_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

export function finiteNumber(value, fallback = 0, { integer = false, min = -Infinity } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  const normalized = integer ? Math.trunc(number) : number;
  return Math.max(min, normalized);
}

export function formatTime(seconds) {
  const value = Math.max(0, Math.ceil(Number(seconds) || 0));
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

export function normalizeAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function shortestAngleDelta(from, to) {
  return normalizeAngle(to - from);
}

export function disposeObject(root, { disposeMaterials = true, disposeTextures = false } = {}) {
  if (!root) return;
  root.traverse((object) => {
    object.geometry?.dispose?.();
    if (!disposeMaterials || !object.material) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (material.userData?.shared) continue;
      if (disposeTextures || material.userData?.disposeMapTexture) {
        material.map?.dispose?.();
        material.bumpMap?.dispose?.();
      }
      material.dispose?.();
    }
  });
  root.removeFromParent?.();
}
