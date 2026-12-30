const WEAPON_SLOTS = new Set(['primary', 'secondary', 'knife']);
const MAP_IDS = new Set(['de_dust2', 'de_mirage', 'de_inferno']);

function require(condition, message) {
  if (!condition) throw new Error(message);
}

/** Fail early with a useful message instead of rendering broken controls. */
export function validateCatalog(catalog) {
  require(catalog && typeof catalog === 'object', 'Каталог пуст.');
  require(catalog.weapons && typeof catalog.weapons === 'object', 'В каталоге нет оружия.');
  require(Array.isArray(catalog.cases) && catalog.cases.length > 0, 'В каталоге нет кейсов.');
  require(Array.isArray(catalog.maps) && catalog.maps.length > 0, 'В каталоге нет карт.');
  require(catalog.rarities && typeof catalog.rarities === 'object', 'В каталоге нет редкостей.');

  for (const [id, weapon] of Object.entries(catalog.weapons)) {
    require(weapon && typeof weapon === 'object', `Оружие ${id} повреждено.`);
    require(WEAPON_SLOTS.has(weapon.slot), `У оружия ${id} неизвестный слот.`);
    require(Number.isFinite(Number(weapon.price)) && Number(weapon.price) >= 0, `У оружия ${id} неверная цена.`);
    require(Number.isFinite(Number(weapon.mag)) && Number(weapon.mag) > 0, `У оружия ${id} неверный магазин.`);
    require(Number.isFinite(Number(weapon.rpm)) && Number(weapon.rpm) > 0, `У оружия ${id} неверный RPM.`);
    require(weapon.colors && typeof weapon.colors === 'object', `У оружия ${id} нет цветов.`);
  }
  require(catalog.weapons.knife, 'В каталоге отсутствует нож.');

  for (const caseDefinition of catalog.cases) {
    require(caseDefinition && typeof caseDefinition.id === 'string', 'Повреждён кейс.');
    require(Number.isFinite(Number(caseDefinition.price)) && Number(caseDefinition.price) >= 0, `Неверная цена кейса ${caseDefinition.id}.`);
    require(Array.isArray(caseDefinition.items) && caseDefinition.items.length > 0, `Кейс ${caseDefinition.id} пуст.`);
    let chance = 0;
    for (const item of caseDefinition.items) {
      require(item && typeof item.id === 'string' && typeof item.weapon === 'string', `Кейс ${caseDefinition.id} содержит повреждённый предмет.`);
      require(catalog.weapons[item.weapon], `Предмет ${item.id} ссылается на отсутствующее оружие.`);
      require(Number.isFinite(Number(item.chance)) && Number(item.chance) >= 0, `Неверный шанс у ${item.id}.`);
      chance += Number(item.chance);
    }
    require(chance === 100, `Сумма шансов кейса ${caseDefinition.id} должна быть 100, получено ${chance}.`);
  }

  for (const map of catalog.maps) {
    require(map && MAP_IDS.has(map.id), `Неизвестная карта: ${map?.id || '?'}.`);
  }
  return catalog;
}
