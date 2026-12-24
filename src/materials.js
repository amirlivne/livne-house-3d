import * as THREE from 'three';

/**
 * Deterministic PRNG for repeatable procedural textures across reloads & critic runs.
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(size = 512) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

function finalizeTexture(canvas, repeatX = 1, repeatY = 1, isColor = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Uniform natural warm Galilee mineral plaster (טיח מינרלי טבעי) diffuse + bump maps.
 * Fine quartz mineral grain + soft limewash trowel clouds, used uniformly inside & outside.
 */
function createPlasterTextures(baseRgb, grainStrength = 10, seed = 101) {
  const size = 512;
  const colCanvas = makeCanvas(size);
  const bumpCanvas = makeCanvas(size);
  const cCtx = colCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');

  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rand = mulberry32(seed);

  for (let i = 0; i < size * size; i++) {
    const n = (rand() - 0.5) * 2 * grainStrength;
    const fine = (rand() - 0.5) * (grainStrength * 0.65);
    // Subtle warm/cool mineral quartz speck
    const speck = rand() > 0.985 ? (rand() > 0.5 ? 11 : -13) : 0;
    const idx = i * 4;
    cImg.data[idx] = Math.min(255, Math.max(0, baseRgb[0] + n + fine + speck));
    cImg.data[idx + 1] = Math.min(255, Math.max(0, baseRgb[1] + n * 0.96 + fine + speck));
    cImg.data[idx + 2] = Math.min(255, Math.max(0, baseRgb[2] + n * 0.92 + fine + speck));
    cImg.data[idx + 3] = 255;

    const bVal = Math.min(255, Math.max(0, 128 + n * 5.2 + speck * 1.4));
    bImg.data[idx] = bVal;
    bImg.data[idx + 1] = bVal;
    bImg.data[idx + 2] = bVal;
    bImg.data[idx + 3] = 255;
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  // Soft seamless hand-troweled mineral limewash clouds (wrapped across tile borders)
  for (let k = 0; k < 42; k++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 28 + rand() * 78;
    const light = rand() > 0.48;
    cCtx.fillStyle = light ? 'rgba(246, 241, 232, 0.045)' : 'rgba(138, 124, 106, 0.04)';
    bCtx.fillStyle = light ? 'rgba(162, 162, 162, 0.05)' : 'rgba(98, 98, 98, 0.05)';
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox + r < 0 || x + ox - r > size || y + oy + r < 0 || y + oy - r > size) continue;
        cCtx.beginPath();
        cCtx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        cCtx.fill();
        bCtx.beginPath();
        bCtx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        bCtx.fill();
      }
    }
  }

  return {
    map: finalizeTexture(colCanvas, 0.45, 0.45, true),
    bumpMap: finalizeTexture(bumpCanvas, 0.45, 0.45, false),
  };
}

/**
 * Natural Galilee limestone / travertine organic flagstone paving (אבן מדרך טבעית / אבן טבעית).
 * Seamless Voronoi polygonal stone slabs with earthy mortar joints, warm stone tone variation,
 * sedimentary mineral veins, and chiseled matte stone bump map (no sterile square tile grid).
 */
function createNaturalFlagstoneTextures(seed = 240) {
  const size = 512;
  const colCanvas = makeCanvas(size);
  const bumpCanvas = makeCanvas(size);
  const cCtx = colCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const rand = mulberry32(seed);

  // Jittered 5x5 periodic Voronoi seeds => 25 organic hand-laid natural limestone flagstones per tile
  const gridN = 5;
  const cell = size / gridN;
  const sites = [];
  const palette = [
    [221, 211, 194], // Warm Galilee cream limestone
    [212, 199, 179], // Natural sand limestone
    [203, 189, 167], // Weathered travertine ochre
    [227, 219, 204], // Pale chalk limestone
    [196, 183, 164], // Earthy warm taupe stone
    [217, 206, 187], // Soft buff flagstone
  ];

  for (let gy = 0; gy < gridN; gy++) {
    for (let gx = 0; gx < gridN; gx++) {
      const sx = (gx + 0.18 + rand() * 0.64) * cell;
      const sy = (gy + 0.18 + rand() * 0.64) * cell;
      const base = palette[Math.floor(rand() * palette.length)];
      const shift = (rand() - 0.5) * 14;
      sites.push({
        x: sx,
        y: sy,
        r: Math.min(255, Math.max(0, base[0] + shift)),
        g: Math.min(255, Math.max(0, base[1] + shift * 0.94)),
        b: Math.min(255, Math.max(0, base[2] + shift * 0.88)),
        veinAngle: rand() * Math.PI,
        veinFreq: 0.04 + rand() * 0.05,
        phase: rand() * 6.28,
      });
    }
  }

  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const groutRgb = [154, 144, 128];
  const halfSize = size * 0.5;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let d1 = 1e9;
      let d2 = 1e9;
      let bestIdx = 0;

      for (let s = 0; s < sites.length; s++) {
        let dx = px - sites[s].x;
        let dy = py - sites[s].y;
        if (dx > halfSize) dx -= size;
        else if (dx < -halfSize) dx += size;
        if (dy > halfSize) dy -= size;
        else if (dy < -halfSize) dy += size;
        const dist = Math.hypot(dx, dy);
        if (dist < d1) {
          d2 = d1;
          d1 = dist;
          bestIdx = s;
        } else if (dist < d2) {
          d2 = dist;
        }
      }

      const edgeDist = (d2 - d1) * 0.5; // Approximate distance to Voronoi joint
      const idx = (py * size + px) * 4;
      const grain = (rand() - 0.5) * 15;
      const site = sites[bestIdx];

      // Subtle stone sedimentary veining & surface texture
      const proj = px * Math.cos(site.veinAngle) + py * Math.sin(site.veinAngle);
      const vein = Math.sin(proj * site.veinFreq + site.phase) * 5.5;
      const microPit = rand() > 0.975 ? -14 : 0;

      if (edgeDist < 2.2) {
        // Earthy sand/limestone mortar joint
        const gNoise = (rand() - 0.5) * 14;
        cImg.data[idx] = Math.min(255, Math.max(0, groutRgb[0] + gNoise));
        cImg.data[idx + 1] = Math.min(255, Math.max(0, groutRgb[1] + gNoise));
        cImg.data[idx + 2] = Math.min(255, Math.max(0, groutRgb[2] + gNoise));
        cImg.data[idx + 3] = 255;

        const bv = Math.min(255, Math.max(0, 56 + gNoise * 2));
        bImg.data[idx] = bv;
        bImg.data[idx + 1] = bv;
        bImg.data[idx + 2] = bv;
        bImg.data[idx + 3] = 255;
      } else {
        // Soft chiseled stone bevel darkening right near joint
        const bevelFactor = edgeDist < 6.0 ? (edgeDist - 2.2) / 3.8 : 1.0;
        const edgeShade = (bevelFactor - 1.0) * 20;
        cImg.data[idx] = Math.min(255, Math.max(0, site.r + grain + vein + edgeShade + microPit));
        cImg.data[idx + 1] = Math.min(255, Math.max(0, site.g + grain * 0.95 + vein * 0.9 + edgeShade + microPit));
        cImg.data[idx + 2] = Math.min(255, Math.max(0, site.b + grain * 0.9 + vein * 0.8 + edgeShade + microPit));
        cImg.data[idx + 3] = 255;

        const bv = Math.min(255, Math.max(0, 125 + bevelFactor * 88 + grain * 2.2 + microPit * 2.5));
        bImg.data[idx] = bv;
        bImg.data[idx + 1] = bv;
        bImg.data[idx + 2] = bv;
        bImg.data[idx + 3] = 255;
      }
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  return {
    map: finalizeTexture(colCanvas, 0.42, 0.42, true),
    bumpMap: finalizeTexture(bumpCanvas, 0.42, 0.42, false),
  };
}

/**
 * Single-slab natural chiseled Galilee limestone texture for individual stepping stones (אבן מדרך טבעית).
 * Zero tile grid lines — pure organic cleft limestone grain, subtle mineral veining & matte texture.
 */
function createSteppingStoneTextures(baseRgb = [219, 209, 191], seed = 275) {
  const size = 256;
  const colCanvas = makeCanvas(size);
  const bumpCanvas = makeCanvas(size);
  const cCtx = colCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rand = mulberry32(seed);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const idx = (py * size + px) * 4;
      const n = (rand() - 0.5) * 18;
      const wave =
        Math.sin(px * 0.045 + Math.sin(py * 0.03) * 1.4) * 6.5 +
        Math.cos(py * 0.055 - px * 0.02) * 4.5;
      const pit = rand() > 0.972 ? -18 : rand() > 0.985 ? 12 : 0;

      cImg.data[idx] = Math.min(255, Math.max(0, baseRgb[0] + n + wave + pit));
      cImg.data[idx + 1] = Math.min(255, Math.max(0, baseRgb[1] + n * 0.95 + wave * 0.92 + pit));
      cImg.data[idx + 2] = Math.min(255, Math.max(0, baseRgb[2] + n * 0.88 + wave * 0.85 + pit));
      cImg.data[idx + 3] = 255;

      const bv = Math.min(255, Math.max(0, 140 + n * 3.5 + wave * 4.0 + pit * 3.0));
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  return {
    map: finalizeTexture(colCanvas, 0.85, 0.85, true),
    bumpMap: finalizeTexture(bumpCanvas, 0.85, 0.85, false),
  };
}

/**
 * Clean honed natural architectural travertine / limestone slabs (90x90cm large-format hairline joints).
 * Serene, refined natural matte flooring for pergolas, upper balconies, and roof terraces —
 * visually distinct from the rustic organic Voronoi flagstone used on walkways, patio & NW workshop.
 */
function createCleanNaturalStoneTextures(seed = 290) {
  const size = 512;
  const colCanvas = makeCanvas(size);
  const bumpCanvas = makeCanvas(size);
  const cCtx = colCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const rand = mulberry32(seed);

  const tilesPerUnit = 2; // 2x2 slabs per ~1.8m tile => crisp 90x90cm architectural slabs
  const tilePx = size / tilesPerUnit;
  const groutW = 2;

  cCtx.fillStyle = '#c2b9a8'; // Subtle hairline sand grout
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#7c7c7c';
  bCtx.fillRect(0, 0, size, size);

  const baseRgb = [223, 214, 199]; // Warm matte sand-cream honed travertine (#dfd6c7)

  for (let ty = 0; ty < tilesPerUnit; ty++) {
    for (let tx = 0; tx < tilesPerUnit; tx++) {
      const shift = (rand() - 0.5) * 9;
      const r = Math.min(255, Math.max(0, Math.round(baseRgb[0] + shift)));
      const g = Math.min(255, Math.max(0, Math.round(baseRgb[1] + shift * 0.95)));
      const b = Math.min(255, Math.max(0, Math.round(baseRgb[2] + shift * 0.9)));

      const x0 = Math.round(tx * tilePx) + 1;
      const y0 = Math.round(ty * tilePx) + 1;
      const w = tilePx - groutW;
      const h = tilePx - groutW;

      cCtx.fillStyle = `rgb(${r},${g},${b})`;
      cCtx.fillRect(x0, y0, w, h);
      bCtx.fillStyle = '#d8d8d8';
      bCtx.fillRect(x0, y0, w, h);

      // Delicate honed linear travertine mineral banding & fine stone micro-grain
      cCtx.save();
      cCtx.beginPath();
      cCtx.rect(x0, y0, w, h);
      cCtx.clip();
      for (let v = 0; v < 14; v++) {
        const vy = y0 + rand() * h;
        cCtx.strokeStyle = rand() > 0.45 ? 'rgba(255,252,246,0.09)' : 'rgba(150,138,118,0.075)';
        cCtx.lineWidth = 2 + rand() * 8;
        cCtx.beginPath();
        cCtx.moveTo(x0, vy);
        cCtx.bezierCurveTo(
          x0 + w * 0.33, vy + (rand() - 0.5) * 6,
          x0 + w * 0.66, vy + (rand() - 0.5) * 6,
          x0 + w, vy + (rand() - 0.5) * 4
        );
        cCtx.stroke();
      }
      // Subtle matte mineral flecks
      for (let s = 0; s < 140; s++) {
        cCtx.fillStyle = rand() > 0.5 ? 'rgba(248,244,236,0.12)' : 'rgba(148,136,118,0.10)';
        cCtx.fillRect(x0 + rand() * w, y0 + rand() * h, 1.5, 1.5);
      }
      cCtx.restore();
    }
  }

  return {
    map: finalizeTexture(colCanvas, 0.555, 0.555, true), // ~90cm clean natural stone slabs per world meter
    bumpMap: finalizeTexture(bumpCanvas, 0.555, 0.555, false),
  };
}

/**
 * Large-format architectural porcelain / ceramic tile textures
 */
function createTileTextures({ baseHex, groutHex, tilesPerUnit = 2, variation = 6, seed = 202 }) {
  const size = 512;
  const colCanvas = makeCanvas(size);
  const bumpCanvas = makeCanvas(size);
  const cCtx = colCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const rand = mulberry32(seed);

  const baseColor = new THREE.Color(baseHex);
  const br = Math.round(baseColor.r * 255);
  const bg = Math.round(baseColor.g * 255);
  const bb = Math.round(baseColor.b * 255);

  const tilePx = size / tilesPerUnit;
  const groutW = Math.max(2, Math.round(size * 0.006));

  cCtx.fillStyle = groutHex;
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#555555';
  bCtx.fillRect(0, 0, size, size);

  for (let ty = 0; ty < tilesPerUnit; ty++) {
    for (let tx = 0; tx < tilesPerUnit; tx++) {
      const delta = (rand() - 0.5) * 2 * variation;
      const r = Math.min(255, Math.max(0, Math.round(br + delta)));
      const g = Math.min(255, Math.max(0, Math.round(bg + delta)));
      const b = Math.min(255, Math.max(0, Math.round(bb + delta)));

      const x0 = Math.round(tx * tilePx) + groutW * 0.5;
      const y0 = Math.round(ty * tilePx) + groutW * 0.5;
      const w = tilePx - groutW;
      const h = tilePx - groutW;

      cCtx.fillStyle = `rgb(${r},${g},${b})`;
      cCtx.fillRect(x0, y0, w, h);

      // Subtle mineral veining on tile
      cCtx.save();
      cCtx.beginPath();
      cCtx.rect(x0, y0, w, h);
      cCtx.clip();
      for (let v = 0; v < 5; v++) {
        cCtx.strokeStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(90,82,70,0.05)';
        cCtx.lineWidth = 4 + rand() * 14;
        cCtx.beginPath();
        cCtx.moveTo(x0 + rand() * w, y0 + rand() * h);
        cCtx.bezierCurveTo(
          x0 + rand() * w, y0 + rand() * h,
          x0 + rand() * w, y0 + rand() * h,
          x0 + rand() * w, y0 + rand() * h
        );
        cCtx.stroke();
      }
      cCtx.restore();

      bCtx.fillStyle = '#dcdcdc';
      bCtx.fillRect(x0, y0, w, h);
    }
  }

  return {
    map: finalizeTexture(colCanvas, 0.625, 0.625, true), // ~80cm tiles per world meter
    bumpMap: finalizeTexture(bumpCanvas, 0.625, 0.625, false),
  };
}

/**
 * Warm European oak plank wood flooring
 */
function createWoodTextures(seed = 303) {
  const size = 512;
  const colCanvas = makeCanvas(size);
  const bumpCanvas = makeCanvas(size);
  const cCtx = colCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const rand = mulberry32(seed);

  const plankRows = 8;
  const plankH = size / plankRows;

  cCtx.fillStyle = '#8b6f4e';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#707070';
  bCtx.fillRect(0, 0, size, size);

  for (let row = 0; row < plankRows; row++) {
    const y0 = row * plankH;
    const jointX = Math.round(((row * 0.37 + 0.2) % 1) * size);
    const segments = [
      [0, jointX],
      [jointX, size],
    ];

    for (const [sx, ex] of segments) {
      const tone = (rand() - 0.5) * 18;
      const r = Math.min(255, Math.max(0, Math.round(198 + tone)));
      const g = Math.min(255, Math.max(0, Math.round(164 + tone * 0.85)));
      const b = Math.min(255, Math.max(0, Math.round(124 + tone * 0.7)));

      cCtx.fillStyle = `rgb(${r},${g},${b})`;
      cCtx.fillRect(sx + 1, y0 + 1, ex - sx - 2, plankH - 2);
      bCtx.fillStyle = '#d4d4d4';
      bCtx.fillRect(sx + 1, y0 + 1, ex - sx - 2, plankH - 2);

      // Wood grain streaks
      for (let gLine = 0; gLine < 18; gLine++) {
        const gy = y0 + 2 + rand() * (plankH - 4);
        cCtx.strokeStyle = rand() > 0.45 ? 'rgba(110, 78, 46, 0.14)' : 'rgba(240, 218, 186, 0.12)';
        cCtx.lineWidth = 0.8 + rand() * 1.8;
        cCtx.beginPath();
        cCtx.moveTo(sx + 1, gy);
        cCtx.bezierCurveTo(
          sx + (ex - sx) * 0.33, gy + (rand() - 0.5) * 3,
          sx + (ex - sx) * 0.66, gy + (rand() - 0.5) * 3,
          ex - 1, gy
        );
        cCtx.stroke();
      }
    }
  }

  return {
    map: finalizeTexture(colCanvas, 0.55, 0.55, true),
    bumpMap: finalizeTexture(bumpCanvas, 0.55, 0.55, false),
  };
}

/**
 * Fine architectural timber grain texture (for wooden window frames, sliding doors, and door leaves).
 */
function createTimberTextures({
  baseRgb = [148, 102, 62],
  streakDark = 'rgba(72, 42, 20, 0.22)',
  streakLight = 'rgba(222, 182, 134, 0.16)',
  repeatX = 1.5,
  repeatY = 1.5,
  seed = 350,
}) {
  const size = 256;
  const colCanvas = makeCanvas(size);
  const bumpCanvas = makeCanvas(size);
  const cCtx = colCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const rand = mulberry32(seed);

  cCtx.fillStyle = `rgb(${baseRgb[0]},${baseRgb[1]},${baseRgb[2]})`;
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Subtle tonal wood fiber bands
  for (let i = 0; i < 64; i++) {
    const x = rand() * size;
    const w = 1.5 + rand() * 7;
    const tone = (rand() - 0.5) * 22;
    const r = Math.min(255, Math.max(0, Math.round(baseRgb[0] + tone)));
    const g = Math.min(255, Math.max(0, Math.round(baseRgb[1] + tone * 0.85)));
    const b = Math.min(255, Math.max(0, Math.round(baseRgb[2] + tone * 0.7)));
    cCtx.fillStyle = `rgba(${r},${g},${b},0.35)`;
    cCtx.fillRect(x, 0, w, size);

    const bVal = Math.min(255, Math.max(0, Math.round(128 + tone * 1.4)));
    bCtx.fillStyle = `rgba(${bVal},${bVal},${bVal},0.4)`;
    bCtx.fillRect(x, 0, w, size);
  }

  // Flowing organic grain lines
  for (let i = 0; i < 95; i++) {
    const gx = rand() * size;
    const sway = (rand() - 0.5) * 8;
    cCtx.strokeStyle = rand() > 0.42 ? streakDark : streakLight;
    cCtx.lineWidth = 0.7 + rand() * 1.6;
    cCtx.beginPath();
    cCtx.moveTo(gx, 0);
    cCtx.bezierCurveTo(gx + sway, size * 0.33, gx - sway, size * 0.66, gx + sway * 0.3, size);
    cCtx.stroke();

    bCtx.strokeStyle = rand() > 0.5 ? 'rgba(95,95,95,0.28)' : 'rgba(165,165,165,0.22)';
    bCtx.lineWidth = 0.8 + rand() * 1.2;
    bCtx.beginPath();
    bCtx.moveTo(gx, 0);
    bCtx.bezierCurveTo(gx + sway, size * 0.33, gx - sway, size * 0.66, gx + sway * 0.3, size);
    bCtx.stroke();
  }

  return {
    map: finalizeTexture(colCanvas, repeatX, repeatY, true),
    bumpMap: finalizeTexture(bumpCanvas, repeatX, repeatY, false),
  };
}

/**
 * Soft architectural lawn grass texture
 */
function createGrassTextures(seed = 404) {
  const size = 256;
  const colCanvas = makeCanvas(size);
  const cCtx = colCanvas.getContext('2d');
  const img = cCtx.createImageData(size, size);
  const rand = mulberry32(seed);

  for (let i = 0; i < size * size; i++) {
    const n = (rand() - 0.5) * 22;
    const idx = i * 4;
    img.data[idx] = Math.min(255, Math.max(0, 124 + n * 0.7));
    img.data[idx + 1] = Math.min(255, Math.max(0, 148 + n));
    img.data[idx + 2] = Math.min(255, Math.max(0, 102 + n * 0.6));
    img.data[idx + 3] = 255;
  }
  cCtx.putImageData(img, 0, 0);

  cCtx.globalAlpha = 0.08;
  for (let k = 0; k < 28; k++) {
    cCtx.fillStyle = rand() > 0.5 ? '#9bb57d' : '#5f734a';
    cCtx.beginPath();
    cCtx.arc(rand() * size, rand() * size, 14 + rand() * 34, 0, Math.PI * 2);
    cCtx.fill();
  }

  return {
    map: finalizeTexture(colCanvas, 28, 28, true),
  };
}

/**
 * Material Library managing Realistic, Sketch, and Critic-Mask palettes
 * plus global 3D opacity control cleanly across all architectural parts.
 */
export class MaterialLibrary {
  constructor() {
    this.opacity = 1.0;
    this.renderMode = 'realistic'; // 'realistic' | 'sketch' | 'critic-mask'

    // Single uniform natural warm mineral plaster (טיח מינרלי טבעי) used across ALL walls inside & outside
    const mineralPlaster = createPlasterTextures([226, 217, 203], 8.5, 101);
    const porcelain = createTileTextures({ baseHex: '#ded8ce', groutHex: '#ada497', tilesPerUnit: 2, variation: 7, seed: 201 });
    const bathTile = createTileTextures({ baseHex: '#d2d8d4', groutHex: '#9fa9a3', tilesPerUnit: 4, variation: 7, seed: 202 });
    const naturalFlagstone = createNaturalFlagstoneTextures(240);
    const cleanNaturalStone = createCleanNaturalStoneTextures(290);
    const steppingStoneBase = createSteppingStoneTextures([220, 210, 192], 275);
    const steppingStoneWarm = createSteppingStoneTextures([211, 198, 178], 276);
    const steppingStonePale = createSteppingStoneTextures([228, 220, 205], 277);
    const oakWood = createWoodTextures(303);
    const frameWood = createTimberTextures({
      baseRgb: [148, 102, 62], // Warm natural architectural oak / teak
      streakDark: 'rgba(78, 46, 22, 0.24)',
      streakLight: 'rgba(226, 186, 138, 0.16)',
      repeatX: 1.8,
      repeatY: 1.8,
      seed: 351,
    });
    const interiorDoorWood = createTimberTextures({
      baseRgb: [182, 136, 92], // Warm honey natural oak for interior doors & jambs
      streakDark: 'rgba(105, 68, 36, 0.2)',
      streakLight: 'rgba(238, 206, 166, 0.18)',
      repeatX: 1.2,
      repeatY: 1.2,
      seed: 352,
    });
    const entranceDoorWood = createTimberTextures({
      baseRgb: [110, 70, 42], // Rich warm walnut-teak for main entrance door
      streakDark: 'rgba(48, 26, 12, 0.28)',
      streakLight: 'rgba(182, 132, 88, 0.16)',
      repeatX: 1.3,
      repeatY: 1.3,
      seed: 353,
    });
    const mamadDoorWood = createTimberTextures({
      baseRgb: [158, 114, 76], // Warm oak wood-clad finish for mamad door
      streakDark: 'rgba(84, 52, 26, 0.22)',
      streakLight: 'rgba(220, 182, 140, 0.15)',
      repeatX: 1.2,
      repeatY: 1.2,
      seed: 354,
    });
    const grass = createGrassTextures(404);

    // Realistic PBR Materials
    this.realistic = {
      // Uniform Natural Mineral Plaster (טיח מינרלי טבעי) across ALL exterior, interior, mamad, column, parapet & beam surfaces
      wall_exterior: new THREE.MeshStandardMaterial({
        map: mineralPlaster.map,
        bumpMap: mineralPlaster.bumpMap,
        bumpScale: 0.013,
        roughness: 0.9,
        metalness: 0.01,
      }),
      wall_interior: new THREE.MeshStandardMaterial({
        map: mineralPlaster.map,
        bumpMap: mineralPlaster.bumpMap,
        bumpScale: 0.011,
        roughness: 0.9,
        metalness: 0.01,
      }),
      wall_mamad: new THREE.MeshStandardMaterial({
        map: mineralPlaster.map,
        bumpMap: mineralPlaster.bumpMap,
        bumpScale: 0.013,
        roughness: 0.9,
        metalness: 0.01,
      }),
      wall_column: new THREE.MeshStandardMaterial({
        map: mineralPlaster.map,
        bumpMap: mineralPlaster.bumpMap,
        bumpScale: 0.013,
        roughness: 0.9,
        metalness: 0.01,
      }),
      wall_low: new THREE.MeshStandardMaterial({
        map: mineralPlaster.map,
        bumpMap: mineralPlaster.bumpMap,
        bumpScale: 0.013,
        roughness: 0.9,
        metalness: 0.01,
      }),
      wall_shaft: new THREE.MeshStandardMaterial({
        map: mineralPlaster.map,
        bumpMap: mineralPlaster.bumpMap,
        bumpScale: 0.011,
        roughness: 0.9,
        metalness: 0.01,
      }),
      wall_parapet: new THREE.MeshStandardMaterial({
        map: mineralPlaster.map,
        bumpMap: mineralPlaster.bumpMap,
        bumpScale: 0.013,
        roughness: 0.9,
        metalness: 0.01,
      }),
      parapet_cap: new THREE.MeshStandardMaterial({
        map: mineralPlaster.map,
        bumpMap: mineralPlaster.bumpMap,
        bumpScale: 0.01,
        roughness: 0.86,
        metalness: 0.01,
      }),
      railing_glass: new THREE.MeshPhysicalMaterial({
        color: 0xdcf1fa,
        roughness: 0.05,
        metalness: 0.05,
        reflectivity: 0.92,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        envMapIntensity: 1.5,
        side: THREE.DoubleSide,
      }),
      pergola_wood: new THREE.MeshStandardMaterial({
        map: frameWood.map,
        bumpMap: frameWood.bumpMap,
        bumpScale: 0.01,
        roughness: 0.5,
        metalness: 0.02,
      }),
      roof_membrane: new THREE.MeshStandardMaterial({
        map: mineralPlaster.map,
        bumpMap: mineralPlaster.bumpMap,
        bumpScale: 0.014,
        color: 0xf4f0e8,
        roughness: 0.92,
        metalness: 0.01,
      }),
      terrace_tile: new THREE.MeshStandardMaterial({
        map: cleanNaturalStone.map,
        bumpMap: cleanNaturalStone.bumpMap,
        bumpScale: 0.008,
        roughness: 0.85,
        metalness: 0.01,
      }),
      floor_pergola_clean: new THREE.MeshStandardMaterial({
        map: cleanNaturalStone.map,
        bumpMap: cleanNaturalStone.bumpMap,
        bumpScale: 0.008,
        roughness: 0.85,
        metalness: 0.01,
      }),
      frame_aluminum: new THREE.MeshStandardMaterial({
        map: frameWood.map,
        bumpMap: frameWood.bumpMap,
        bumpScale: 0.008,
        roughness: 0.46,
        metalness: 0.03,
      }),
      sill_stone: new THREE.MeshStandardMaterial({
        map: steppingStonePale.map,
        bumpMap: steppingStonePale.bumpMap,
        bumpScale: 0.01,
        roughness: 0.78,
        metalness: 0.02,
      }),
      glass: new THREE.MeshPhysicalMaterial({
        color: 0xd9eef8,
        roughness: 0.06,
        metalness: 0.06,
        reflectivity: 0.92,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
        envMapIntensity: 1.4,
        side: THREE.DoubleSide,
      }),
      door_interior: new THREE.MeshStandardMaterial({
        map: interiorDoorWood.map,
        bumpMap: interiorDoorWood.bumpMap,
        bumpScale: 0.007,
        roughness: 0.48,
        metalness: 0.02,
      }),
      door_entrance: new THREE.MeshStandardMaterial({
        map: entranceDoorWood.map,
        bumpMap: entranceDoorWood.bumpMap,
        bumpScale: 0.009,
        roughness: 0.44,
        metalness: 0.04,
      }),
      door_mamad: new THREE.MeshStandardMaterial({
        map: mamadDoorWood.map,
        bumpMap: mamadDoorWood.bumpMap,
        bumpScale: 0.008,
        roughness: 0.48,
        metalness: 0.05,
      }),
      door_handle: new THREE.MeshStandardMaterial({
        color: 0xb8a382,
        roughness: 0.3,
        metalness: 0.8,
      }),
      floor_porcelain_tile: new THREE.MeshStandardMaterial({
        map: porcelain.map,
        bumpMap: porcelain.bumpMap,
        bumpScale: 0.006,
        roughness: 0.4,
        metalness: 0.04,
      }),
      floor_wood: new THREE.MeshStandardMaterial({
        map: oakWood.map,
        bumpMap: oakWood.bumpMap,
        bumpScale: 0.008,
        roughness: 0.54,
        metalness: 0.02,
      }),
      floor_bath_tile: new THREE.MeshStandardMaterial({
        map: bathTile.map,
        bumpMap: bathTile.bumpMap,
        bumpScale: 0.007,
        roughness: 0.42,
        metalness: 0.05,
      }),
      floor_stone_patio: new THREE.MeshStandardMaterial({
        map: naturalFlagstone.map,
        bumpMap: naturalFlagstone.bumpMap,
        bumpScale: 0.022,
        roughness: 0.89,
        metalness: 0.01,
      }),
      stepping_stone: new THREE.MeshStandardMaterial({
        map: steppingStoneBase.map,
        bumpMap: steppingStoneBase.bumpMap,
        bumpScale: 0.022,
        roughness: 0.9,
        metalness: 0.01,
      }),
      stepping_stone_warm: new THREE.MeshStandardMaterial({
        map: steppingStoneWarm.map,
        bumpMap: steppingStoneWarm.bumpMap,
        bumpScale: 0.022,
        roughness: 0.9,
        metalness: 0.01,
      }),
      stepping_stone_pale: new THREE.MeshStandardMaterial({
        map: steppingStonePale.map,
        bumpMap: steppingStonePale.bumpMap,
        bumpScale: 0.022,
        roughness: 0.9,
        metalness: 0.01,
      }),
      floor_concrete: new THREE.MeshStandardMaterial({
        map: mineralPlaster.map,
        bumpMap: mineralPlaster.bumpMap,
        bumpScale: 0.012,
        roughness: 0.88,
        metalness: 0.01,
      }),
      floor_grass: new THREE.MeshStandardMaterial({
        map: grass.map,
        roughness: 0.96,
        metalness: 0.0,
      }),
      slab_foundation: new THREE.MeshStandardMaterial({
        map: mineralPlaster.map,
        bumpMap: mineralPlaster.bumpMap,
        bumpScale: 0.012,
        roughness: 0.9,
        metalness: 0.01,
      }),
      ceiling: new THREE.MeshStandardMaterial({
        map: mineralPlaster.map,
        bumpMap: mineralPlaster.bumpMap,
        bumpScale: 0.008,
        roughness: 0.91,
        metalness: 0.01,
      }),
      stair_riser: new THREE.MeshStandardMaterial({
        color: 0xe6e1d7,
        roughness: 0.75,
        metalness: 0.02,
      }),
      stair_tread: new THREE.MeshStandardMaterial({
        map: oakWood.map,
        color: 0xdecbb2,
        roughness: 0.5,
        metalness: 0.02,
      }),
      railing: new THREE.MeshStandardMaterial({
        color: 0x25282e,
        roughness: 0.32,
        metalness: 0.65,
      }),
      ground_yard: new THREE.MeshStandardMaterial({
        map: grass.map,
        color: 0xd5dfc9,
        roughness: 0.96,
        metalness: 0.0,
      }),
      // Furniture Materials (warm modern Israeli architectural palette)
      furn_linen: new THREE.MeshStandardMaterial({
        color: 0xd9d1c5,
        roughness: 0.9,
        metalness: 0.0,
      }),
      furn_linen_accent: new THREE.MeshStandardMaterial({
        color: 0xb5a692,
        roughness: 0.88,
        metalness: 0.0,
      }),
      furn_wood_oak: new THREE.MeshStandardMaterial({
        map: interiorDoorWood.map,
        bumpMap: interiorDoorWood.bumpMap,
        bumpScale: 0.005,
        roughness: 0.5,
        metalness: 0.02,
      }),
      furn_wood_walnut: new THREE.MeshStandardMaterial({
        map: entranceDoorWood.map,
        bumpMap: entranceDoorWood.bumpMap,
        bumpScale: 0.006,
        roughness: 0.45,
        metalness: 0.03,
      }),
      furn_cabinet: new THREE.MeshStandardMaterial({
        color: 0xebe6dd,
        roughness: 0.55,
        metalness: 0.02,
      }),
      furn_stone_counter: new THREE.MeshStandardMaterial({
        color: 0xf1eee8,
        roughness: 0.34,
        metalness: 0.04,
      }),
      furn_metal_dark: new THREE.MeshStandardMaterial({
        color: 0x2c3036,
        roughness: 0.35,
        metalness: 0.72,
      }),
      furn_stainless: new THREE.MeshStandardMaterial({
        color: 0xcfd4d9,
        roughness: 0.28,
        metalness: 0.82,
      }),
      furn_ceramic: new THREE.MeshStandardMaterial({
        color: 0xf8f8f6,
        roughness: 0.18,
        metalness: 0.04,
      }),
      furn_glass_dark: new THREE.MeshStandardMaterial({
        color: 0x16191e,
        roughness: 0.14,
        metalness: 0.22,
      }),
      furn_bed_sheet: new THREE.MeshStandardMaterial({
        color: 0xf7f5f0,
        roughness: 0.88,
        metalness: 0.0,
      }),
      furn_bed_duvet: new THREE.MeshStandardMaterial({
        color: 0xc2b8a8,
        roughness: 0.9,
        metalness: 0.0,
      }),
      furn_mirror: new THREE.MeshStandardMaterial({
        color: 0xdce6ee,
        roughness: 0.06,
        metalness: 0.92,
      }),
    };

    // Architectural Sketch Mode (unlit crisp white clay + ink edges)
    this.sketch = {
      wall_exterior: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      wall_interior: new THREE.MeshBasicMaterial({ color: 0xf6f7f8 }),
      wall_mamad: new THREE.MeshBasicMaterial({ color: 0xebeef2 }),
      wall_column: new THREE.MeshBasicMaterial({ color: 0xe8ecf0 }),
      wall_low: new THREE.MeshBasicMaterial({ color: 0xfafafa }),
      wall_shaft: new THREE.MeshBasicMaterial({ color: 0xeef0f3 }),
      wall_parapet: new THREE.MeshBasicMaterial({ color: 0xf8f9fa }),
      parapet_cap: new THREE.MeshBasicMaterial({ color: 0xe9ecef }),
      railing_glass: new THREE.MeshBasicMaterial({
        color: 0xc2def0,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      pergola_wood: new THREE.MeshBasicMaterial({ color: 0xebe6dd }),
      roof_membrane: new THREE.MeshBasicMaterial({ color: 0xe6e8eb }),
      terrace_tile: new THREE.MeshBasicMaterial({ color: 0xedeae3 }),
      frame_aluminum: new THREE.MeshBasicMaterial({ color: 0x3b424c }),
      sill_stone: new THREE.MeshBasicMaterial({ color: 0xe8eaed }),
      glass: new THREE.MeshBasicMaterial({
        color: 0xbcd8eb,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      door_interior: new THREE.MeshBasicMaterial({ color: 0xf2f2ef }),
      door_entrance: new THREE.MeshBasicMaterial({ color: 0xd6d9de }),
      door_mamad: new THREE.MeshBasicMaterial({ color: 0xdce1e6 }),
      door_handle: new THREE.MeshBasicMaterial({ color: 0x454c56 }),
      floor_porcelain_tile: new THREE.MeshBasicMaterial({ color: 0xf0f1ee }),
      floor_wood: new THREE.MeshBasicMaterial({ color: 0xedeae3 }),
      floor_bath_tile: new THREE.MeshBasicMaterial({ color: 0xe8eeec }),
      floor_stone_patio: new THREE.MeshBasicMaterial({ color: 0xe7e5df }),
      floor_pergola_clean: new THREE.MeshBasicMaterial({ color: 0xedeae3 }),
      stepping_stone: new THREE.MeshBasicMaterial({ color: 0xe8e5dd }),
      stepping_stone_warm: new THREE.MeshBasicMaterial({ color: 0xe4e0d8 }),
      stepping_stone_pale: new THREE.MeshBasicMaterial({ color: 0xedeae3 }),
      floor_concrete: new THREE.MeshBasicMaterial({ color: 0xe4e6e8 }),
      floor_grass: new THREE.MeshBasicMaterial({ color: 0xe4ece0 }),
      slab_foundation: new THREE.MeshBasicMaterial({ color: 0xe2e5e8 }),
      ceiling: new THREE.MeshBasicMaterial({ color: 0xf9fafb }),
      stair_riser: new THREE.MeshBasicMaterial({ color: 0xe8ebee }),
      stair_tread: new THREE.MeshBasicMaterial({ color: 0xf4f5f6 }),
      railing: new THREE.MeshBasicMaterial({ color: 0x2d333b }),
      ground_yard: new THREE.MeshBasicMaterial({ color: 0xf1f3f5 }),
      // Sketch Furniture (clean light architectural paper tones)
      furn_linen: new THREE.MeshBasicMaterial({ color: 0xf3f2ee }),
      furn_linen_accent: new THREE.MeshBasicMaterial({ color: 0xe7e5df }),
      furn_wood_oak: new THREE.MeshBasicMaterial({ color: 0xeeece6 }),
      furn_wood_walnut: new THREE.MeshBasicMaterial({ color: 0xe5e2da }),
      furn_cabinet: new THREE.MeshBasicMaterial({ color: 0xf6f6f3 }),
      furn_stone_counter: new THREE.MeshBasicMaterial({ color: 0xfafaf8 }),
      furn_metal_dark: new THREE.MeshBasicMaterial({ color: 0x4b525c }),
      furn_stainless: new THREE.MeshBasicMaterial({ color: 0xe3e6ea }),
      furn_ceramic: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      furn_glass_dark: new THREE.MeshBasicMaterial({ color: 0x4a5058 }),
      furn_bed_sheet: new THREE.MeshBasicMaterial({ color: 0xfbfbfa }),
      furn_bed_duvet: new THREE.MeshBasicMaterial({ color: 0xebe9e3 }),
      furn_mirror: new THREE.MeshBasicMaterial({ color: 0xdbe6ef }),
    };

    // Critic-Mask Flat Unlit Exact-RGB Materials
    this.critic = {
      wall: new THREE.MeshBasicMaterial({ color: 0xff00ff, side: THREE.DoubleSide }),
      opening: new THREE.MeshBasicMaterial({ color: 0x00ffff, side: THREE.DoubleSide }),
      stair: new THREE.MeshBasicMaterial({ color: 0xffff00, side: THREE.DoubleSide }),
    };

    this.sketchLineMaterial = new THREE.LineBasicMaterial({
      color: 0x1f262e,
      transparent: true,
      opacity: 0.78,
    });

    // Save base opacities so scaling respects glass transparency
    this._allAdjustable = [];
    for (const palette of [this.realistic, this.sketch]) {
      for (const [key, mat] of Object.entries(palette)) {
        if (key === 'ground_yard') continue;
        const baseOpacity = mat.transparent ? mat.opacity : 1.0;
        mat.userData.baseOpacity = baseOpacity;
        mat.userData.alwaysTransparent = mat.transparent;
        mat.userData.materialKey = key;
        this._allAdjustable.push(mat);
      }
    }
  }

  getWallMaterialKey(type) {
    switch (type) {
      case 'exterior': return 'wall_exterior';
      case 'mamad': return 'wall_mamad';
      case 'column': return 'wall_column';
      case 'low_wall': return 'wall_low';
      case 'shaft': return 'wall_shaft';
      case 'parapet': return 'wall_parapet';
      case 'sloped_parapet':
      case 'arched_beam':
      case 'arched_header':
      case 'arch':
        return 'wall_exterior';
      case 'railing': return 'railing';
      case 'interior':
      default:
        return 'wall_interior';
    }
  }

  getFloorMaterialKey(floorMaterial) {
    switch (floorMaterial) {
      case 'wood': return 'floor_wood';
      case 'bath_tile': return 'floor_bath_tile';
      case 'stone_patio':
      case 'floor_stone_patio': return 'floor_stone_patio';
      case 'pergola_clean':
      case 'floor_pergola_clean':
      case 'clean_stone':
      case 'honed_stone': return 'floor_pergola_clean';
      case 'terrace':
      case 'balcony': return 'terrace_tile';
      case 'roof_inaccessible':
      case 'roof_membrane': return 'roof_membrane';
      case 'concrete': return 'floor_concrete';
      case 'grass': return 'floor_grass';
      case 'porcelain_tile':
      default:
        return 'floor_porcelain_tile';
    }
  }

  getMaterial(key, mode = this.renderMode, criticRole = null) {
    if (mode === 'critic-mask') {
      if (criticRole === 'wall') return this.critic.wall;
      if (criticRole === 'opening') return this.critic.opening;
      if (criticRole === 'stair') return this.critic.stair;
      return this.critic.wall;
    }
    const palette = mode === 'sketch' ? this.sketch : this.realistic;
    return palette[key] || palette.wall_interior;
  }

  setOpacity(value) {
    const clamped = Math.min(1, Math.max(0, Number(value)));
    this.opacity = clamped;
    const isTransparent = clamped < 0.995;

    for (const mat of this._allAdjustable) {
      const baseOp = mat.userData.baseOpacity ?? 1.0;
      const alwaysTrans = mat.userData.alwaysTransparent === true;
      const key = mat.userData.materialKey || '';
      const isFloorOrSlab = key.startsWith('floor_') || key === 'slab_foundation';

      if (alwaysTrans) {
        mat.transparent = true;
        mat.opacity = baseOp * clamped;
        mat.depthWrite = false;
      } else {
        mat.transparent = isTransparent;
        // Fade floor finishes slightly faster in X-Ray so 2D plan underneath stays crystal clear
        mat.opacity = isTransparent && isFloorOrSlab ? clamped * 0.55 : clamped;
        mat.depthWrite = !isTransparent;
      }
      mat.needsUpdate = true;
    }

    this.sketchLineMaterial.opacity = Math.max(0.2, clamped * 0.82);
  }
}
