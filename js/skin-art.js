import { escapeHtml } from './core/utils.js';

// Vector artwork keeps every skin visible in the lobby, cases and HUD without
// making a network request. Colors are always normalized before entering SVG.
const WEAPONS = new Set(['ak47', 'm4a1', 'awp', 'usp', 'glock', 'deagle', 'knife']);
let artworkId = 0;

function normalizeColor(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `#${(value & 0xffffff).toString(16).padStart(6, '0')}`;
  }
  if (typeof value === 'string') {
    const short = /^#([0-9a-f]{3})$/i.exec(value);
    if (short) return `#${short[1].split('').map((part) => part + part).join('')}`.toLowerCase();
    if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  }
  return fallback;
}

function shade(color, amount) {
  const value = Number.parseInt(color.slice(1), 16);
  const channel = (shift) => Math.max(0, Math.min(255, ((value >> shift) & 255) + amount));
  return `#${[channel(16), channel(8), channel(0)].map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

function path(data, fill, extra = '') {
  return `<path d="${data}" fill="${fill}" ${extra}/>`;
}

function rect(x, y, width, height, fill, radius = 0, extra = '') {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" ${extra}/>`;
}

function circle(x, y, radius, fill, extra = '') {
  return `<circle cx="${x}" cy="${y}" r="${radius}" fill="${fill}" ${extra}/>`;
}

function line(x1, y1, x2, y2, stroke, width = 2, extra = '') {
  return `<path d="M${x1} ${y1}L${x2} ${y2}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" ${extra}/>`;
}

function screws(points, p) {
  return points.map(([x, y]) => `${circle(x, y, 3, p.metal, `stroke="${p.light}" stroke-width="1"`)}${line(x - 1.5, y, x + 1.5, y, p.dark, 1)}`).join('');
}

function rifleShape(id, p) {
  const awp = id === 'awp';
  const m4 = id === 'm4a1';
  const barrelEnd = awp ? 294 : 278;
  const stock = awp
    ? 'M18 61L64 54L82 65L78 94L48 99L20 86Z'
    : m4
      ? 'M22 62L68 57L82 67L76 91L52 96L25 85Z'
      : 'M20 67L61 56L82 65L80 91L54 97L24 86Z';
  return `
    ${path(stock, p.dark, 'stroke="#111713" stroke-width="3"')}
    ${path('M72 57H177L191 67V91H83L72 82Z', p.body, 'stroke="#111713" stroke-width="3"')}
    ${path(`M184 64H${barrelEnd}L${barrelEnd + 10} 72V80H184Z`, p.metal, 'stroke="#111713" stroke-width="2"')}
    ${rect(barrelEnd - 2, 59, 22, 27, p.metal, 2, 'stroke="#111713" stroke-width="2"')}
    ${path(m4 ? 'M119 88H190L184 108H130Z' : 'M119 87H190L183 111H137Z', p.accent, 'stroke="#111713" stroke-width="2"')}
    ${path(awp ? 'M135 94H177L174 137H139Z' : 'M137 96H177L170 137Q164 148 151 143L126 112Z', p.body, 'stroke="#111713" stroke-width="3"')}
    ${path('M91 90H119L107 134L83 127Z', p.dark, 'stroke="#111713" stroke-width="3"')}
    ${path('M111 94Q135 117 153 96', 'none', `stroke="${p.metal}" stroke-width="5" stroke-linecap="round"`)}
    ${path('M91 48H119V57H91Z', p.metal)}
    ${rect(202, 52, 13, 13, p.metal, 1)}
    ${rect(229, 54, 6, 11, p.metal, 1)}
    ${m4 ? `${rect(91, 43, 91, 7, p.metal, 1)}${Array.from({ length: 9 }, (_, index) => rect(96 + index * 9, 40, 5, 4, p.dark, 0)).join('')}` : ''}
    ${awp ? `
      ${rect(116, 25, 100, 17, p.metal, 7, 'stroke="#111713" stroke-width="3"')}
      ${circle(116, 33, 12, p.dark, `stroke="${p.accent}" stroke-width="3"`)}
      ${circle(216, 33, 12, p.dark, `stroke="${p.accent}" stroke-width="3"`)}
      ${circle(116, 33, 6, p.accent)}${circle(216, 33, 6, p.accent)}
      ${line(139, 42, 139, 54, p.metal, 5)}${line(193, 42, 193, 54, p.metal, 5)}
      ${line(211, 104, 190, 145, p.metal, 4)}${line(211, 104, 235, 145, p.metal, 4)}
    ` : ''}
    ${path('M132 101L169 101M130 110L165 110M128 119L160 119', 'none', `stroke="${p.accent}" stroke-width="3" opacity=".65"`)}
    ${rect(82, 65, 76, 8, p.accent, 2, 'opacity=".8"')}
    ${rect(91, 96, 17, 25, p.accent, 2, 'transform="rotate(18 99 108)"')}
    ${line(194, 68, 263, 68, p.light, 2, 'opacity=".45"')}
    ${screws([[91, 73], [164, 73], [205, 70]], p)}
  `;
}

function pistolShape(id, p) {
  const deagle = id === 'deagle';
  const usp = id === 'usp';
  const width = deagle ? 184 : usp ? 158 : 148;
  const start = deagle ? 60 : 76;
  return `
    ${path(`M${start} 49H${start + width}L${start + width + 14} 61V81H${start + 18}L${start} 70Z`, p.body, 'stroke="#111713" stroke-width="3"')}
    ${rect(start + width - 2, 56, deagle ? 43 : 32, 17, p.metal, 2, 'stroke="#111713" stroke-width="2"')}
    ${path(`M${start + 24} 80H${start + 82}L${start + 65} 143H${start + 5}Z`, p.dark, 'stroke="#111713" stroke-width="3"')}
    ${path(`M${start + 86} 82Q${start + 112} 111 ${start + 135} 83`, 'none', `stroke="${p.metal}" stroke-width="5" stroke-linecap="round"`)}
    ${rect(start + 26, 91, 35, 37, p.accent, 3, 'transform="rotate(12 70 110)" opacity=".85"')}
    ${rect(start + 9, 43, 29, 7, p.metal, 1)}
    ${rect(start + width - 19, 43, 7, 7, p.metal, 1)}
    ${Array.from({ length: deagle ? 7 : 5 }, (_, index) => line(start + width - 48 + index * 6, 53, start + width - 48 + index * 6, 73, p.dark, 2)).join('')}
    ${line(start + 30, 101, start + 55, 132, p.light, 2, 'opacity=".45"')}
    ${line(start + 39, 96, start + 64, 127, p.light, 2, 'opacity=".3"')}
    ${deagle ? `${path(`M${start + 2} 48L${start - 9} 39L${start + 8} 42Z`, p.metal)}${circle(start + 22, 65, 4, p.accent)}` : ''}
    ${usp ? rect(start + width - 30, 86, 22, 7, p.metal, 2) : ''}
    ${screws([[start + 22, 64], [start + width - 22, 65]], p)}
  `;
}

function knifeShape(p) {
  return `
    ${path('M42 91L102 69L119 91L60 112Z', p.dark, 'stroke="#111713" stroke-width="3"')}
    ${path('M101 69L239 43L286 53L247 79L119 105Z', p.accent, 'stroke="#111713" stroke-width="3"')}
    ${path('M119 77L239 53L267 55L239 65L124 88Z', p.light, 'opacity=".55"')}
    ${path('M105 65L119 105', 'none', `stroke="${p.metal}" stroke-width="8"`)}
    ${rect(48, 83, 54, 22, p.body, 5, 'transform="rotate(-18 75 94)"')}
    ${line(58, 91, 91, 79, p.accent, 3)}${line(62, 99, 96, 87, p.accent, 3)}
    ${circle(105, 86, 4, p.metal)}${circle(105, 98, 4, p.metal)}
    ${line(142, 75, 229, 58, p.dark, 2, 'opacity=".5"')}
  `;
}

/** Return a self-contained SVG illustration for a catalog item or color set. */
export function skinArt(item = {}, options = {}) {
  const source = item && typeof item === 'object' ? item : {};
  const weapon = WEAPONS.has(source.weapon) ? source.weapon : WEAPONS.has(options.weapon) ? options.weapon : 'ak47';
  const colors = source.colors && typeof source.colors === 'object' ? source.colors : source;
  const body = normalizeColor(colors.body, '#4b5142');
  const accent = normalizeColor(colors.accent, '#a89c72');
  const metal = normalizeColor(colors.metal, '#252a29');
  const id = ++artworkId;
  const p = {
    body: `url(#art-${id}-body)`, accent: `url(#art-${id}-accent)`, metal: `url(#art-${id}-metal)`,
    dark: shade(body, -42), light: shade(accent, 35),
  };
  const name = source.name || options.name || 'Weapon skin';
  const shape = weapon === 'knife' ? knifeShape(p) : ['ak47', 'm4a1', 'awp'].includes(weapon) ? rifleShape(weapon, p) : pistolShape(weapon, p);
  return `<svg class="skin-art${options.compact ? ' skin-art-compact' : ''}" viewBox="0 0 320 160" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escapeHtml(name)}" data-weapon="${weapon}" data-skin="${escapeHtml(name)}">
    <title>${escapeHtml(name)}</title>
    <defs>
      <linearGradient id="art-${id}-body" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${shade(body, 24)}"/><stop offset=".52" stop-color="${body}"/><stop offset="1" stop-color="${shade(body, -28)}"/></linearGradient>
      <linearGradient id="art-${id}-accent" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${shade(accent, 30)}"/><stop offset=".55" stop-color="${accent}"/><stop offset="1" stop-color="${shade(accent, -32)}"/></linearGradient>
      <linearGradient id="art-${id}-metal" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${shade(metal, 35)}"/><stop offset=".45" stop-color="${metal}"/><stop offset="1" stop-color="${shade(metal, -25)}"/></linearGradient>
    </defs>
    <g stroke-linejoin="round">${shape}</g>
  </svg>`;
}

export function skinArtDataUri(item = {}, options = {}) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(skinArt(item, options))}`;
}
