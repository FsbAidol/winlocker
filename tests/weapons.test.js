import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const catalog = JSON.parse(fs.readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));

test('weapon models include detailed geometry and animated parts', async (t) => {
  const previousDocument = globalThis.document;
  const context = new Proxy({
    getImageData: (x, y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4).fill(255) }),
    createRadialGradient: () => ({ addColorStop() {} }),
  }, {
    get(target, property) { return property in target ? target[property] : () => {}; },
    set(target, property, value) { target[property] = value; return true; },
  });
  globalThis.document = {
    createElement: (tag) => tag === 'canvas'
      ? { width: 0, height: 0, getContext: () => context }
      : { tagName: tag.toUpperCase() },
  };
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });

  const { createWeaponModel } = await import('../js/weapons.js');
  for (const [id, definition] of Object.entries(catalog.weapons)) {
    const model = createWeaponModel(id, definition.colors, id === 'm4a1');
    assert.equal(model.userData.detailLevel, 'high', id);
    let meshCount = 0;
    model.traverse((object) => { if (object.isMesh) meshCount += 1; });
    assert.ok(meshCount >= 14, id);
    assert.ok(model.userData.muzzlePosition.isVector3, id);
    if (['ak47', 'm4a1', 'awp'].includes(id)) {
      assert.ok(model.userData.bolt, id);
      assert.ok(model.userData.magazine, id);
    } else if (id !== 'knife') {
      assert.ok(model.userData.slide, id);
      assert.ok(model.userData.magazine, id);
    }
  }
});
