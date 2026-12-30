import THREE from '../three.js';
import { disposeObject, escapeHtml, formatTime } from '../core/utils.js';

export const UP = new THREE.Vector3(0, 1, 0);
export { escapeHtml, formatTime };

export function disposeModel(root) {
  // Cached character/weapon/environment materials are marked shared and stay
  // alive; per-instance geometry and materials are released by the utility.
  disposeObject(root);
}

export function weaponIconMarkup(id) {
  if (id === 'knife') return '<svg viewBox="0 0 64 28" aria-hidden="true"><path d="M3 18h13l6-6h35l-9 6H25l-5 6H3z"/></svg>';
  if (['usp', 'glock', 'deagle'].includes(id)) return '<svg viewBox="0 0 64 28" aria-hidden="true"><path d="M7 4h45v8H36l-5 5H24l-4 12h-9l4-15H7z"/></svg>';
  if (id === 'awp') return '<svg viewBox="0 0 64 28" aria-hidden="true"><path d="M1 12h38l5-5h12l2 5h5v5H43l-4 4H27l-3 7h-7l2-8H8l-4 4H0v-6h7zM25 5h17v4H25z"/></svg>';
  return '<svg viewBox="0 0 64 28" aria-hidden="true"><path d="M2 9h31l5-4h13l3 4h8v6H39l-4 4H26l-3 9h-7l3-10H9l-4 5H0v-6h8z"/></svg>';
}
