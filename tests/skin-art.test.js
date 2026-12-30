import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { skinArt, skinArtDataUri } from '../js/skin-art.js';

const catalog = JSON.parse(fs.readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));

test('skin artwork covers every catalog skin and base weapon', () => {
  const items = catalog.cases.flatMap((caseDefinition) => caseDefinition.items);
  for (const item of items) {
    const svg = skinArt(item);
    assert.match(svg, /^<svg /);
    assert.match(svg, new RegExp(`data-weapon="${item.weapon}"`));
    assert.ok(svg.includes(`<title>${item.name}</title>`));
    assert.ok(!svg.includes('undefined'));
  }
  for (const [id, weapon] of Object.entries(catalog.weapons)) {
    const svg = skinArt({ weapon: id, name: weapon.name, colors: weapon.colors });
    assert.match(svg, new RegExp(`data-weapon="${id}"`));
    assert.ok(svg.includes(weapon.name));
  }
});

test('skin artwork escapes labels and normalizes untrusted colors', () => {
  const svg = skinArt({
    weapon: 'ak47',
    name: '<img src=x onerror=alert(1)>',
    colors: { body: 'not-a-color', accent: 0xabcdef, metal: '#fff' },
  });
  assert.ok(!svg.includes('<img'));
  assert.ok(svg.includes('&lt;img'));
  assert.ok(svg.includes('#abcdef'));
  assert.ok(svg.includes('#ffffff'));
  assert.ok(svg.includes('#4b5142'));
  assert.ok(skinArtDataUri({ weapon: 'deagle' }).startsWith('data:image/svg+xml'));
});
