import THREE from './three.js';

/**
 * Self-contained GoldSrc-style texture sets. Every material has a detailed
 * color map and a matching grayscale bump map; both use NearestFilter so the
 * pixel edges stay crisp without external image requests.
 */
const textureCache = new Map();
const materialCache = new Map();

function randomSource(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function hashString(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function canvasFor(width, height = width) {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  throw new Error('Canvas is not available in this environment.');
}

function fill(ctx, color, size) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, size, size);
}

function noise(ctx, size, random, amount = 24) {
  const image = ctx.getImageData(0, 0, size, size);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const delta = (random() - 0.5) * amount;
    data[i] = Math.max(0, Math.min(255, data[i] + delta));
    data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + delta));
    data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + delta));
  }
  ctx.putImageData(image, 0, 0);
}

function crack(ctx, x, y, length, random, color = 'rgba(45,38,30,.5)') {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, length / 18);
  ctx.beginPath();
  ctx.moveTo(x, y);
  for (let i = 0; i < 5; i += 1) {
    x += (random() - 0.5) * length * 0.35;
    y += length * 0.18;
    ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawSand(ctx, size, random, sandstone = false) {
  fill(ctx, sandstone ? '#b99a68' : '#c8a66d', size);
  noise(ctx, size, random, sandstone ? 38 : 44);
  ctx.globalAlpha = 0.24;
  for (let y = 3; y < size; y += Math.max(5, size / 18)) {
    ctx.strokeStyle = y % 14 ? '#806c4d' : '#ead29a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= size; x += 4) {
      const yy = y + Math.sin((x + y) * 0.22) * 1.5;
      if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  if (sandstone) {
    ctx.strokeStyle = '#806b4e';
    ctx.lineWidth = Math.max(2, size / 64);
    const row = size / 4;
    for (let y = 0; y <= size; y += row) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
      const offset = (y / row) % 2 ? row : 0;
      for (let x = offset; x < size; x += row * 2) {
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + row); ctx.stroke();
      }
    }
    for (let i = 0; i < 8; i += 1) crack(ctx, random() * size, random() * size, size * .18, random, 'rgba(75,60,43,.42)');
  } else {
    for (let i = 0; i < 42; i += 1) {
      const x = Math.floor(random() * size);
      const y = Math.floor(random() * size);
      ctx.fillStyle = random() > 0.5 ? '#8f7954' : '#e0c58d';
      ctx.fillRect(x, y, 1 + Math.floor(random() * 2), 1);
    }
  }
}

function drawBrick(ctx, size, random) {
  fill(ctx, '#6f4938', size);
  noise(ctx, size, random, 28);
  const rowHeight = size / 8;
  const brickWidth = size / 4;
  for (let row = 0; row < 8; row += 1) {
    const y = row * rowHeight;
    const offset = row % 2 ? brickWidth / 2 : 0;
    for (let x = -brickWidth; x < size + brickWidth; x += brickWidth) {
      const xx = x + offset;
      const shade = Math.floor(random() * 28);
      ctx.fillStyle = `rgb(${126 + shade}, ${67 + Math.floor(shade * .55)}, ${48 + Math.floor(shade * .35)})`;
      ctx.fillRect(xx + 1, y + 1, brickWidth - 2, rowHeight - 2);
      ctx.fillStyle = 'rgba(255,210,160,.16)';
      ctx.fillRect(xx + 2, y + 2, brickWidth - 4, 1);
      if (random() > .72) crack(ctx, xx + brickWidth * .4, y + 2, rowHeight * .55, random, 'rgba(70,45,32,.35)');
    }
  }
  ctx.strokeStyle = '#b8a084';
  ctx.lineWidth = 1;
  for (let y = 0; y <= size; y += rowHeight) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
  }
}

function drawPlaster(ctx, size, random) {
  fill(ctx, '#b7a58a', size);
  noise(ctx, size, random, 40);
  for (let i = 0; i < 12; i += 1) crack(ctx, random() * size, random() * size, size * .2, random);
  ctx.fillStyle = 'rgba(104,88,65,.18)';
  for (let i = 0; i < 20; i += 1) ctx.fillRect(random() * size, random() * size, 2 + random() * 9, 2 + random() * 5);
}

function drawWood(ctx, size, random) {
  fill(ctx, '#76503a', size);
  noise(ctx, size, random, 28);
  const plank = size / 4;
  for (let x = 0; x < size; x += plank) {
    ctx.fillStyle = `rgba(35,20,14,${0.16 + random() * 0.12})`;
    ctx.fillRect(x, 0, 2, size);
    ctx.fillStyle = 'rgba(238,183,112,.16)';
    ctx.fillRect(x + 3, 0, 1, size);
    for (let i = 0; i < 14; i += 1) {
      const xx = x + 4 + random() * (plank - 7);
      ctx.strokeStyle = random() > .5 ? 'rgba(48,27,18,.34)' : 'rgba(222,157,91,.18)';
      ctx.beginPath(); ctx.moveTo(xx, 0); ctx.bezierCurveTo(xx + 4, size * .3, xx - 4, size * .7, xx, size); ctx.stroke();
    }
    for (let i = 0; i < 2; i += 1) {
      const kx = x + plank * (.3 + random() * .4);
      const ky = random() * size;
      ctx.strokeStyle = 'rgba(64,25,16,.5)';
      ctx.beginPath(); ctx.ellipse(kx, ky, 3 + random() * 3, 1.5 + random() * 2, 0, 0, Math.PI * 2); ctx.stroke();
    }
  }
  ctx.fillStyle = '#292b27';
  for (let y = 8; y < size; y += size / 2) {
    ctx.fillRect(3, y, 2, 2); ctx.fillRect(size - 5, y, 2, 2);
  }
}

function drawMetal(ctx, size, random) {
  fill(ctx, '#59615d', size);
  noise(ctx, size, random, 32);
  ctx.strokeStyle = '#303735'; ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, size - 4, size - 4);
  ctx.strokeStyle = '#89918a'; ctx.lineWidth = 1;
  ctx.strokeRect(5, 5, size - 10, size - 10);
  for (let x = 8; x < size; x += size / 2) {
    for (let y = 8; y < size; y += size / 2) {
      ctx.fillStyle = '#202725'; ctx.fillRect(x - 1, y - 1, 3, 3);
      ctx.fillStyle = '#a1a79b'; ctx.fillRect(x, y, 1, 1);
    }
  }
  for (let i = 0; i < 24; i += 1) {
    ctx.strokeStyle = random() > .7 ? 'rgba(130,70,45,.25)' : 'rgba(210,215,198,.2)';
    const x = random() * size; const y = random() * size;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + random() * 22, y + random() * 3); ctx.stroke();
  }
}

function drawConcrete(ctx, size, random, dirt = false) {
  fill(ctx, dirt ? '#75634a' : '#77796d', size);
  noise(ctx, size, random, dirt ? 50 : 36);
  for (let i = 0; i < 40; i += 1) {
    ctx.fillStyle = dirt ? (random() > .5 ? '#9a8057' : '#4e4638') : (random() > .5 ? '#969687' : '#555b51');
    const s = 1 + random() * 3;
    ctx.fillRect(random() * size, random() * size, s, s);
  }
  if (!dirt) {
    for (let i = 0; i < 5; i += 1) crack(ctx, random() * size, random() * size, size * .28, random, 'rgba(62,62,56,.4)');
  }
}

function drawTile(ctx, size, random) {
  fill(ctx, '#8d8c79', size);
  noise(ctx, size, random, 24);
  ctx.strokeStyle = '#4f554b'; ctx.lineWidth = 2;
  for (let i = 0; i <= size; i += size / 4) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
  }
  for (let i = 0; i < 8; i += 1) crack(ctx, random() * size, random() * size, size * .12, random, 'rgba(60,65,55,.25)');
}

const painters = {
  sand: (ctx, size, random) => drawSand(ctx, size, random, false),
  sandstone: (ctx, size, random) => drawSand(ctx, size, random, true),
  brick: drawBrick,
  plaster: drawPlaster,
  wood: drawWood,
  metal: drawMetal,
  concrete: (ctx, size, random) => drawConcrete(ctx, size, random, false),
  dirt: (ctx, size, random) => drawConcrete(ctx, size, random, true),
  tile: drawTile,
};

function drawBump(ctx, size, random, type) {
  fill(ctx, '#808080', size);
  noise(ctx, size, random, 38);
  if (type === 'brick' || type === 'sandstone' || type === 'tile') {
    const rows = type === 'tile' ? 4 : 8;
    const rowHeight = size / rows;
    const brickWidth = type === 'tile' ? size / 4 : size / 4;
    ctx.fillStyle = '#3f3f3f';
    for (let y = 0; y <= size; y += rowHeight) ctx.fillRect(0, y - 1, size, 2);
    for (let row = 0; row < rows; row += 1) {
      const offset = row % 2 ? brickWidth / 2 : 0;
      for (let x = -brickWidth; x < size + brickWidth; x += brickWidth) {
        const shade = Math.floor(105 + random() * 75);
        ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
        ctx.fillRect(x + offset + 2, row * rowHeight + 2, brickWidth - 4, rowHeight - 4);
      }
    }
  } else if (type === 'wood') {
    const plank = size / 4;
    for (let x = 0; x < size; x += plank) {
      ctx.fillStyle = '#3d3d3d'; ctx.fillRect(x, 0, 2, size);
      for (let i = 0; i < 18; i += 1) {
        const xx = x + random() * plank;
        ctx.strokeStyle = random() > .5 ? '#a0a0a0' : '#606060';
        ctx.beginPath(); ctx.moveTo(xx, 0); ctx.bezierCurveTo(xx + 3, size * .3, xx - 3, size * .7, xx, size); ctx.stroke();
      }
    }
  } else if (type === 'metal') {
    ctx.strokeStyle = '#404040'; ctx.lineWidth = 3; ctx.strokeRect(2, 2, size - 4, size - 4);
    for (let x = 8; x < size; x += size / 2) {
      for (let y = 8; y < size; y += size / 2) {
        ctx.fillStyle = '#d0d0d0'; ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#707070'; ctx.beginPath(); ctx.arc(x + 1, y + 1, 1, 0, Math.PI * 2); ctx.fill();
      }
    }
  } else {
    for (let i = 0; i < 18; i += 1) crack(ctx, random() * size, random() * size, size * .2, random, '#4a4a4a');
  }
}

const CHARACTER_PALETTES = {
  CT: {
    uniform: '#405c70', uniformDark: '#293e4d', accent: '#8fb7d2', skin: '#b98262',
    gear: '#263238', boots: '#1d2526', metal: '#59615d',
  },
  T: {
    uniform: '#765b3d', uniformDark: '#4e3d2c', accent: '#e0b17a', skin: '#a97555',
    gear: '#3b342b', boots: '#252321', metal: '#5d5b52',
  },
};

function drawCharacterColor(ctx, size, random, team, part) {
  const palette = CHARACTER_PALETTES[team] || CHARACTER_PALETTES.CT;
  const base = palette[part] || palette.uniform;
  fill(ctx, base, size);
  noise(ctx, size, random, part === 'skin' ? 10 : 24);

  if (part === 'uniform' || part === 'uniformDark') {
    // Woven fabric, faded camo and stitched pockets remain readable at 128px.
    ctx.globalAlpha = 0.2;
    for (let i = 2; i < size; i += 4) {
      ctx.strokeStyle = i % 8 ? '#d5d0b5' : '#111a1d';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < 16; i += 1) {
      ctx.fillStyle = i % 2 ? 'rgba(12,22,25,.18)' : 'rgba(225,215,180,.10)';
      ctx.beginPath();
      ctx.ellipse(random() * size, random() * size, 3 + random() * 10, 2 + random() * 6, random() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(8,14,17,.48)';
    ctx.lineWidth = Math.max(1, size / 128);
    ctx.strokeRect(3, 3, size - 6, size - 6);
    ctx.strokeRect(size * .1, size * .55, size * .3, size * .27);
    ctx.strokeRect(size * .58, size * .55, size * .3, size * .27);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(size * .7, size * .12, size * .18, size * .1);
    ctx.fillStyle = 'rgba(18,25,26,.7)';
    ctx.fillRect(size * .74, size * .15, size * .1, Math.max(1, size * .018));
  } else if (part === 'gear') {
    // Webbing, pouches and buckles give the vest a tactile silhouette.
    for (let y = size * .16; y < size; y += size * .22) {
      ctx.fillStyle = 'rgba(8,12,13,.5)'; ctx.fillRect(0, y, size, Math.max(2, size * .035));
      ctx.fillStyle = 'rgba(170,180,165,.18)'; ctx.fillRect(0, y + 1, size, 1);
    }
    for (const x of [size * .24, size * .72]) {
      ctx.fillStyle = 'rgba(8,12,13,.55)'; ctx.fillRect(x, 0, Math.max(2, size * .045), size);
      ctx.fillStyle = '#87918a'; ctx.fillRect(x - 2, size * .42, size * .09, size * .12);
      ctx.fillStyle = '#252b2b'; ctx.fillRect(x + 1, size * .45, size * .04, size * .06);
    }
  } else if (part === 'skin') {
    for (let i = 0; i < 24; i += 1) {
      ctx.fillStyle = i % 2 ? 'rgba(75,42,31,.16)' : 'rgba(245,190,145,.12)';
      ctx.fillRect(random() * size, random() * size, 1 + random() * 2, 1 + random() * 2);
    }
  } else if (part === 'boots') {
    ctx.strokeStyle = 'rgba(5,8,8,.65)'; ctx.lineWidth = Math.max(2, size / 64);
    for (let y = size * .25; y < size; y += size * .25) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
    }
    for (let i = 0; i < 14; i += 1) {
      ctx.strokeStyle = 'rgba(190,180,150,.18)';
      const x = random() * size; const y = random() * size;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 5 + random() * 12, y + random() * 3); ctx.stroke();
    }
    ctx.fillStyle = '#111616'; ctx.fillRect(0, size - size * .09, size, size * .09);
  } else if (part === 'metal') {
    for (let i = 0; i < 28; i += 1) {
      ctx.strokeStyle = i % 2 ? 'rgba(220,225,210,.16)' : 'rgba(15,20,20,.22)';
      const y = random() * size;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y + random() * 2); ctx.stroke();
    }
    for (const [x, y] of [[8, 8], [size - 8, 8], [8, size - 8], [size - 8, size - 8]]) {
      ctx.fillStyle = '#202727'; ctx.fillRect(x - 2, y - 2, 4, 4);
      ctx.fillStyle = '#b0b5a8'; ctx.fillRect(x - 1, y - 1, 1, 1);
    }
  } else {
    ctx.strokeStyle = palette.accent; ctx.lineWidth = Math.max(2, size / 64);
    ctx.strokeRect(4, 4, size - 8, size - 8);
    ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fillRect(size * .2, size * .45, size * .6, size * .1);
  }
  ctx.globalAlpha = 1;
}

function drawCharacterBump(ctx, size, random, team, part) {
  fill(ctx, '#808080', size);
  noise(ctx, size, random, part === 'skin' ? 8 : 20);
  if (part === 'uniform' || part === 'uniformDark') {
    for (let i = 2; i < size; i += 4) {
      ctx.strokeStyle = i % 8 ? '#a0a0a0' : '#585858';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
    }
    ctx.strokeStyle = '#404040'; ctx.lineWidth = Math.max(1, size / 96);
    ctx.strokeRect(3, 3, size - 6, size - 6);
    ctx.strokeRect(size * .1, size * .55, size * .3, size * .27);
    ctx.strokeRect(size * .58, size * .55, size * .3, size * .27);
    ctx.fillStyle = '#b0b0b0'; ctx.fillRect(size * .7, size * .12, size * .18, size * .1);
  } else if (part === 'gear') {
    for (let y = size * .16; y < size; y += size * .22) {
      ctx.fillStyle = '#484848'; ctx.fillRect(0, y, size, Math.max(2, size * .035));
    }
    for (const x of [size * .24, size * .72]) {
      ctx.fillStyle = '#484848'; ctx.fillRect(x, 0, Math.max(2, size * .045), size);
      ctx.fillStyle = '#c0c0c0'; ctx.fillRect(x - 2, size * .42, size * .09, size * .12);
    }
  } else if (part === 'boots') {
    ctx.strokeStyle = '#454545'; ctx.lineWidth = Math.max(2, size / 64);
    for (let y = size * .25; y < size; y += size * .25) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
    }
    ctx.fillStyle = '#303030'; ctx.fillRect(0, size - size * .09, size, size * .09);
  } else if (part === 'metal') {
    for (let i = 0; i < 28; i += 1) {
      ctx.strokeStyle = i % 2 ? '#a0a0a0' : '#606060';
      const y = random() * size;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
    }
  } else if (part === 'accent') {
    ctx.strokeStyle = '#b0b0b0'; ctx.lineWidth = Math.max(2, size / 64);
    ctx.strokeRect(4, 4, size - 8, size - 8);
  }
}

function configureTexture(texture, repeatX, repeatY, color = false) {
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function getTexturePair(type, repeatX, repeatY, size) {
  const key = `${type}:${repeatX}:${repeatY}:${size}`;
  if (textureCache.has(key)) return textureCache.get(key);
  const painter = painters[type] || painters.concrete;
  const random = randomSource(hashString(key));
  const colorCanvas = canvasFor(size);
  painter(colorCanvas.getContext('2d'), size, random);
  const bumpCanvas = canvasFor(size);
  drawBump(bumpCanvas.getContext('2d'), size, randomSource(hashString(`${key}:bump`)), type);
  const map = configureTexture(new THREE.CanvasTexture(colorCanvas), repeatX, repeatY, true);
  const bumpMap = configureTexture(new THREE.CanvasTexture(bumpCanvas), repeatX, repeatY, false);
  const pair = { map, bumpMap };
  textureCache.set(key, pair);
  return pair;
}

export function getTexture(type = 'concrete', repeatX = 1, repeatY = 1, size = 128) {
  return getTexturePair(type, repeatX, repeatY, size).map;
}

export function getMaterial(type = 'concrete', repeatX = 1, repeatY = 1, options = {}) {
  const size = options.size || (['brick', 'sandstone', 'wood', 'metal'].includes(type) ? 256 : 128);
  const bumpScale = options.bumpScale ?? ({ brick: 0.045, sandstone: 0.04, wood: 0.035, metal: 0.025, plaster: 0.03, concrete: 0.025, dirt: 0.035, tile: 0.03, sand: 0.018 }[type] || 0.02);
  const key = `${type}:${repeatX}:${repeatY}:${size}:${bumpScale}:${JSON.stringify(options)}`;
  if (materialCache.has(key)) return materialCache.get(key);
  const pair = getTexturePair(type, repeatX, repeatY, size);
  const material = new THREE.MeshStandardMaterial({
    map: pair.map,
    bumpMap: pair.bumpMap,
    bumpScale,
    color: options.color ?? 0xffffff,
    roughness: options.roughness ?? 0.92,
    metalness: options.metalness ?? 0.02,
    flatShading: true,
    transparent: Boolean(options.transparent),
    opacity: options.opacity ?? 1,
    side: options.side || THREE.FrontSide,
  });
  material.userData.shared = true;
  materialCache.set(key, material);
  return material;
}

function getCharacterTexturePair(team, part, size) {
  const key = `character:${team}:${part}:${size}`;
  if (textureCache.has(key)) return textureCache.get(key);
  const colorCanvas = canvasFor(size);
  drawCharacterColor(colorCanvas.getContext('2d'), size, randomSource(hashString(key)), team, part);
  const bumpCanvas = canvasFor(size);
  drawCharacterBump(bumpCanvas.getContext('2d'), size, randomSource(hashString(key)), team, part);
  const pair = {
    map: configureTexture(new THREE.CanvasTexture(colorCanvas), 1, 1, true),
    bumpMap: configureTexture(new THREE.CanvasTexture(bumpCanvas), 1, 1, false),
  };
  textureCache.set(key, pair);
  return pair;
}

export function getCharacterTexture(team = 'CT', part = 'uniform', size = 128) {
  const normalizedTeam = team === 'T' ? 'T' : 'CT';
  return getCharacterTexturePair(normalizedTeam, part, size).map;
}

export function getCharacterMaterial(team = 'CT', part = 'uniform', options = {}) {
  const normalizedTeam = team === 'T' ? 'T' : 'CT';
  const normalizedPart = ['uniform', 'uniformDark', 'accent', 'skin', 'gear', 'boots', 'metal'].includes(part) ? part : 'uniform';
  const size = options.size || (['uniform', 'uniformDark'].includes(normalizedPart) ? 256 : 128);
  const bumpScale = options.bumpScale ?? ({ uniform: 0.018, uniformDark: 0.018, gear: 0.026, skin: 0.006, boots: 0.02, metal: 0.012, accent: 0.01 }[normalizedPart] || 0.015);
  const key = `character-material:${normalizedTeam}:${normalizedPart}:${size}:${bumpScale}:${JSON.stringify(options)}`;
  if (materialCache.has(key)) return materialCache.get(key);
  const pair = getCharacterTexturePair(normalizedTeam, normalizedPart, size);
  const material = new THREE.MeshStandardMaterial({
    map: pair.map,
    bumpMap: pair.bumpMap,
    bumpScale,
    color: options.color ?? 0xffffff,
    roughness: options.roughness ?? (normalizedPart === 'metal' ? 0.42 : 0.88),
    metalness: options.metalness ?? (normalizedPart === 'metal' ? 0.62 : normalizedPart === 'boots' ? 0.08 : 0.02),
    flatShading: true,
    side: options.side || THREE.FrontSide,
  });
  material.userData.shared = true;
  materialCache.set(key, material);
  return material;
}

function weaponColor(value) {
  if (typeof value === 'number') return `#${(value & 0xffffff).toString(16).padStart(6, '0')}`;
  if (typeof value === 'string' && value) return value;
  return '#4b5142';
}

function drawWeaponColor(ctx, size, random, color, part) {
  fill(ctx, color, size);
  noise(ctx, size, random, part === 'metal' ? 20 : 16);
  for (let i = 0; i < 22; i += 1) {
    ctx.strokeStyle = i % 2 ? 'rgba(235,235,215,.16)' : 'rgba(15,18,18,.24)';
    ctx.lineWidth = 1;
    const x = random() * size; const y = random() * size;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 3 + random() * 18, y + random() * 3); ctx.stroke();
  }
  if (part === 'metal') {
    for (let y = 8; y < size; y += 16) {
      ctx.strokeStyle = 'rgba(220,225,210,.12)';
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
    }
    for (const [x, y] of [[7, 7], [size - 7, 7], [7, size - 7], [size - 7, size - 7]]) {
      ctx.fillStyle = '#202727'; ctx.fillRect(x - 2, y - 2, 4, 4);
      ctx.fillStyle = '#c0c5b8'; ctx.fillRect(x - 1, y - 1, 1, 1);
    }
  } else {
    ctx.strokeStyle = 'rgba(15,18,18,.35)'; ctx.lineWidth = 2;
    ctx.strokeRect(3, 3, size - 6, size - 6);
    ctx.fillStyle = 'rgba(255,255,235,.12)'; ctx.fillRect(7, 7, size - 14, 2);
  }
}

function drawWeaponBump(ctx, size, random, part) {
  fill(ctx, '#808080', size);
  noise(ctx, size, random, 18);
  for (let i = 0; i < 22; i += 1) {
    ctx.strokeStyle = i % 2 ? '#a0a0a0' : '#585858';
    const x = random() * size; const y = random() * size;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 3 + random() * 18, y + random() * 3); ctx.stroke();
  }
  if (part === 'metal') {
    for (const [x, y] of [[7, 7], [size - 7, 7], [7, size - 7], [size - 7, size - 7]]) {
      ctx.fillStyle = '#c0c0c0'; ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill();
    }
  } else {
    ctx.strokeStyle = '#505050'; ctx.lineWidth = 2; ctx.strokeRect(3, 3, size - 6, size - 6);
  }
}

function getWeaponTexturePair(color, part, size) {
  const key = `weapon:${part}:${color}:${size}`;
  if (textureCache.has(key)) return textureCache.get(key);
  const colorCanvas = canvasFor(size);
  drawWeaponColor(colorCanvas.getContext('2d'), size, randomSource(hashString(key)), color, part);
  const bumpCanvas = canvasFor(size);
  drawWeaponBump(bumpCanvas.getContext('2d'), size, randomSource(hashString(key)), part);
  const pair = {
    map: configureTexture(new THREE.CanvasTexture(colorCanvas), 1, 1, true),
    bumpMap: configureTexture(new THREE.CanvasTexture(bumpCanvas), 1, 1, false),
  };
  textureCache.set(key, pair);
  return pair;
}

export function getWeaponMaterial(colors = {}, part = 'body', options = {}) {
  const normalizedPart = ['body', 'accent', 'metal'].includes(part) ? part : 'body';
  const color = weaponColor(colors[normalizedPart] ?? colors.body);
  const size = options.size || 128;
  const metalness = options.metalness ?? (normalizedPart === 'metal' ? 0.65 : 0.16);
  const roughness = options.roughness ?? (normalizedPart === 'metal' ? 0.42 : 0.62);
  const bumpScale = options.bumpScale ?? (normalizedPart === 'metal' ? 0.012 : 0.008);
  const key = `weapon-material:${normalizedPart}:${color}:${size}:${metalness}:${roughness}:${bumpScale}:${options.side || THREE.FrontSide}`;
  if (materialCache.has(key)) return materialCache.get(key);
  const pair = getWeaponTexturePair(color, normalizedPart, size);
  const material = new THREE.MeshStandardMaterial({
    map: pair.map, bumpMap: pair.bumpMap, bumpScale, color: 0xffffff,
    roughness, metalness, flatShading: true, side: options.side || THREE.FrontSide,
  });
  material.userData.shared = true;
  materialCache.set(key, material);
  return material;
}

export function makeLabelTexture(text, options = {}) {
  const canvas = canvasFor(256, 128);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = options.background || '#2d3527';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = options.border || '#d5b66f';
  ctx.lineWidth = 8;
  ctx.strokeRect(5, 5, 246, 118);
  ctx.fillStyle = options.color || '#ffb000';
  ctx.font = `bold ${options.fontSize || 64}px monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 66);
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function makeBulletHoleTexture() {
  const canvas = canvasFor(32);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 32, 32);
  const gradient = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  gradient.addColorStop(0, 'rgba(0,0,0,1)');
  gradient.addColorStop(.35, 'rgba(12,10,8,.95)');
  gradient.addColorStop(.55, 'rgba(45,35,25,.65)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 32, 32);
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  return texture;
}

export function clearTextureCache() {
  for (const pair of textureCache.values()) {
    pair.map.dispose();
    pair.bumpMap.dispose();
  }
  for (const material of materialCache.values()) material.dispose();
  textureCache.clear();
  materialCache.clear();
}
