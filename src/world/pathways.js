import * as THREE from 'three';

/**
 * Shared Mediterranean Flagstone Walkways, Double Driveway Apron & East Street Frontage
 * Styled after the v4 Colored Plan natural organic stone pavers, shared permanently
 * across all plan snapshots (v4, v5, and future revisions) via public/world/site-geo.json.
 *
 * Zones rendered cleanly from site-geo.json `pathways[]`:
 *   - 'stone' / 'flagstone': Warm Galilee organic cobblestone / flagstone walkways & driveway apron
 *     (NE walkway to Floor 2 exterior stairs + SE main entrance & double parking apron)
 *   - 'sidewalk': Light brushed concrete east sidewalk & curb strip along Helka 297 frontage
 *   - 'asphalt': Fine-grain dark asphalt east street strip meeting both paved entrances cleanly
 *
 * Clean mode parity:
 *   - Visible in Real World & Lawn modes; architectural light paving + EdgesGeometry in Sketch Mode
 *   - Hidden automatically in google-3d-tiles, critic-mask, and whenever 2D Plan Underlay is active
 */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates seamless 512x512 organic Mediterranean limestone flagstone/cobble textures
 * (albedo + bump + roughness) matching the v4 Colored Plan stone paving aesthetic.
 */
function createFlagstoneTextures(renderer) {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = bumpCanvas.width = roughCanvas.width = size;
  colorCanvas.height = bumpCanvas.height = roughCanvas.height = size;

  const cCtx = colorCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');
  const rand = mulberry32(19959480);

  // Warm sandy-limestone mortar / gravel joint backdrop
  cCtx.fillStyle = '#c8bfb0';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#383838'; // Recessed joints
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#f2f2f2'; // Matte sandy joints
  rCtx.fillRect(0, 0, size, size);

  // Subtle fine sand speckle in mortar
  for (let i = 0; i < 1800; i++) {
    const sx = rand() * size;
    const sy = rand() * size;
    const v = 178 + Math.floor(rand() * 34);
    cCtx.fillStyle = `rgb(${v},${v - 7},${v - 16})`;
    cCtx.fillRect(sx, sy, 2, 2);
  }

  // Generate organic jittered grid of rounded Galilee limestone flagstones (seamless torus wrap)
  const cells = 7;
  const cellW = size / cells;
  const seeds = [];
  for (let gy = 0; gy < cells; gy++) {
    for (let gx = 0; gx < cells; gx++) {
      seeds.push({
        x: (gx + 0.18 + rand() * 0.64) * cellW,
        y: (gy + 0.18 + rand() * 0.64) * cellW,
        rx: cellW * (0.34 + rand() * 0.18),
        ry: cellW * (0.28 + rand() * 0.17),
        rot: rand() * Math.PI,
        sides: 6 + Math.floor(rand() * 3),
        radii: Array.from({ length: 9 }, () => 0.80 + rand() * 0.34),
        shade: rand(),
      });
    }
  }
  // Add secondary smaller interstitial pebbles to match the organic v4 colored paving look
  for (let p = 0; p < 34; p++) {
    seeds.push({
      x: rand() * size,
      y: rand() * size,
      rx: 13 + rand() * 14,
      ry: 10 + rand() * 12,
      rot: rand() * Math.PI,
      sides: 6,
      radii: Array.from({ length: 6 }, () => 0.84 + rand() * 0.28),
      shade: rand(),
    });
  }

  const stonePalette = [
    '#ebe6dc',
    '#e5dfd3',
    '#dfd8ca',
    '#eeeae2',
    '#d8d0c1',
    '#e8e2d7',
    '#e2dcd0',
  ];

  const traceRoundedStone = (ctx, cx, cy, s) => {
    const pts = [];
    for (let k = 0; k < s.sides; k++) {
      const a = (k / s.sides) * Math.PI * 2;
      const rScale = s.radii[k % s.radii.length];
      const lx = Math.cos(a) * s.rx * rScale;
      const ly = Math.sin(a) * s.ry * rScale;
      const cosR = Math.cos(s.rot);
      const sinR = Math.sin(s.rot);
      pts.push([cx + lx * cosR - ly * sinR, cy + lx * sinR + ly * cosR]);
    }
    ctx.beginPath();
    const last = pts[pts.length - 1];
    const first = pts[0];
    ctx.moveTo((last[0] + first[0]) * 0.5, (last[1] + first[1]) * 0.5);
    for (let k = 0; k < pts.length; k++) {
      const curr = pts[k];
      const next = pts[(k + 1) % pts.length];
      ctx.quadraticCurveTo(curr[0], curr[1], (curr[0] + next[0]) * 0.5, (curr[1] + next[1]) * 0.5);
    }
    ctx.closePath();
  };

  for (const s of seeds) {
    const col = stonePalette[Math.floor(s.shade * stonePalette.length) % stonePalette.length];
    const bumpVal = 175 + Math.floor(s.shade * 55);
    const roughVal = 182 + Math.floor((1 - s.shade) * 35);

    for (let ox = -size; ox <= size; ox += size) {
      for (let oy = -size; oy <= size; oy += size) {
        const cx = s.x + ox;
        const cy = s.y + oy;
        if (cx < -90 || cx > size + 90 || cy < -90 || cy > size + 90) continue;

        // Color stone + warm mortar shadow edge
        traceRoundedStone(cCtx, cx, cy, s);
        cCtx.fillStyle = col;
        cCtx.fill();
        cCtx.strokeStyle = 'rgba(132, 122, 108, 0.45)';
        cCtx.lineWidth = 2.4;
        cCtx.stroke();

        // Bump raised stone face
        traceRoundedStone(bCtx, cx, cy, s);
        bCtx.fillStyle = `rgb(${bumpVal},${bumpVal},${bumpVal})`;
        bCtx.fill();
        bCtx.strokeStyle = '#606060';
        bCtx.lineWidth = 2.2;
        bCtx.stroke();

        // Roughness stone face
        traceRoundedStone(rCtx, cx, cy, s);
        rCtx.fillStyle = `rgb(${roughVal},${roughVal},${roughVal})`;
        rCtx.fill();
      }
    }
  }

  const maxAniso = renderer ? Math.min(16, renderer.capabilities.getMaxAnisotropy()) : 8;
  const wrap = (canvas, isColor) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAniso;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: wrap(colorCanvas, true),
    bumpMap: wrap(bumpCanvas, false),
    roughnessMap: wrap(roughCanvas, false),
  };
}

/**
 * Generates seamless 256x256 fine-grain asphalt & brushed concrete textures.
 */
function createStreetTextures(renderer) {
  const size = 256;
  const maxAniso = renderer ? Math.min(16, renderer.capabilities.getMaxAnisotropy()) : 8;
  const rand = mulberry32(48019959);

  // Asphalt canvas
  const aCanvas = document.createElement('canvas');
  aCanvas.width = aCanvas.height = size;
  const aCtx = aCanvas.getContext('2d');
  aCtx.fillStyle = '#43474d';
  aCtx.fillRect(0, 0, size, size);
  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const g = 52 + Math.floor(rand() * 42);
    aCtx.fillStyle = `rgb(${g},${g + 1},${g + 3})`;
    aCtx.fillRect(x, y, 1.5, 1.5);
  }
  const asphaltTex = new THREE.CanvasTexture(aCanvas);
  asphaltTex.wrapS = THREE.RepeatWrapping;
  asphaltTex.wrapT = THREE.RepeatWrapping;
  asphaltTex.anisotropy = maxAniso;
  asphaltTex.colorSpace = THREE.SRGBColorSpace;
  asphaltTex.needsUpdate = true;

  // Brushed light-concrete sidewalk canvas with subtle expansion joints
  const sCanvas = document.createElement('canvas');
  sCanvas.width = sCanvas.height = size;
  const sCtx = sCanvas.getContext('2d');
  sCtx.fillStyle = '#d1cdc4';
  sCtx.fillRect(0, 0, size, size);
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const g = 192 + Math.floor(rand() * 28);
    sCtx.fillStyle = `rgb(${g},${g - 3},${g - 8})`;
    sCtx.fillRect(x, y, 2, 2);
  }
  // Subtle sidewalk paver seam lines
  sCtx.strokeStyle = 'rgba(130, 125, 116, 0.32)';
  sCtx.lineWidth = 1.5;
  for (let k = 0; k < size; k += 64) {
    sCtx.beginPath();
    sCtx.moveTo(0, k);
    sCtx.lineTo(size, k);
    sCtx.stroke();
  }
  const sidewalkTex = new THREE.CanvasTexture(sCanvas);
  sidewalkTex.wrapS = THREE.RepeatWrapping;
  sidewalkTex.wrapT = THREE.RepeatWrapping;
  sidewalkTex.anisotropy = maxAniso;
  sidewalkTex.colorSpace = THREE.SRGBColorSpace;
  sidewalkTex.needsUpdate = true;

  return { asphaltTex, sidewalkTex };
}

/**
 * Builds an extruded 2D XZ polygon slab with exact world-space planar UVs (zero stretching!).
 * Extrudes from `baseY` to `baseY + height`.
 */
function createWorldUvPavingGeometry(pointsXZ, baseY, height, tileMeters = 2.6) {
  if (!Array.isArray(pointsXZ) || pointsXZ.length < 3) return null;
  const clean = [];
  for (const pt of pointsXZ) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const x = Number(pt[0]);
    const z = Number(pt[1]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    if (clean.length > 0) {
      const prev = clean[clean.length - 1];
      if (Math.hypot(x - prev[0], z - prev[1]) < 0.015) continue;
    }
    clean.push([x, z]);
  }
  if (clean.length >= 2) {
    const first = clean[0];
    const last = clean[clean.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.015) clean.pop();
  }
  if (clean.length < 3) return null;

  let area2 = 0;
  for (let i = 0; i < clean.length; i++) {
    const [x1, z1] = clean[i];
    const [x2, z2] = clean[(i + 1) % clean.length];
    area2 += x1 * z2 - x2 * z1;
  }
  if (Math.abs(area2) < 0.05) return null;

  const shape = new THREE.Shape();
  shape.moveTo(clean[0][0], -clean[0][1]);
  for (let i = 1; i < clean.length; i++) {
    shape.lineTo(clean[i][0], -clean[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, baseY, 0);

  // Assign exact world-space planar UVs from XZ coordinates so curved stone paths tile seamlessly
  const pos = geo.attributes.position;
  const uvs = new Float32Array(pos.count * 2);
  const invTile = 1.0 / tileMeters;
  for (let i = 0; i < pos.count; i++) {
    uvs[i * 2] = pos.getX(i) * invTile;
    uvs[i * 2 + 1] = pos.getZ(i) * invTile;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

export class PropertyPathways {
  constructor(renderer = null) {
    this.renderer = renderer;
    this.visible = true;
    this.underlayActive = false;
    this.renderStyle = 'realistic';
    this.opacity = 1.0;

    this.group = new THREE.Group();
    this.group.name = 'propertyPathwaysGroup';

    this._textures = [];
    this._meshes = [];
    this._sketchEdges = [];
    this._realisticMats = [];
    this._sketchMats = [];
    this._summary = [];
  }

  /**
   * Builds all shared pathways, driveway apron, sidewalk, and east asphalt frontage
   * from `site-geo.json` `pathways[]`.
   */
  build(pathwaysData) {
    this.clear();
    if (!Array.isArray(pathwaysData) || pathwaysData.length === 0) return;

    const flag = createFlagstoneTextures(this.renderer);
    const street = createStreetTextures(this.renderer);
    this._textures.push(flag.map, flag.bumpMap, flag.roughnessMap, street.asphaltTex, street.sidewalkTex);

    const stoneMat = new THREE.MeshStandardMaterial({
      map: flag.map,
      bumpMap: flag.bumpMap,
      bumpScale: 0.018,
      roughnessMap: flag.roughnessMap,
      roughness: 0.88,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: street.sidewalkTex,
      color: 0xdcd7cd,
      roughness: 0.9,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const asphaltMat = new THREE.MeshStandardMaterial({
      map: street.asphaltTex,
      color: 0xffffff,
      roughness: 0.93,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -0.5,
      polygonOffsetUnits: -0.5,
    });
    const curbMat = new THREE.MeshStandardMaterial({
      color: 0xc5bfb3,
      roughness: 0.86,
      metalness: 0.02,
    });

    const sketchStoneMat = new THREE.MeshBasicMaterial({
      color: 0xe6e3dc,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const sketchSidewalkMat = new THREE.MeshBasicMaterial({
      color: 0xdcdde0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const sketchAsphaltMat = new THREE.MeshBasicMaterial({
      color: 0xcfd3da,
      polygonOffset: true,
      polygonOffsetFactor: -0.5,
      polygonOffsetUnits: -0.5,
    });
    const sketchEdgeMat = new THREE.LineBasicMaterial({
      color: 0x6b7280,
      transparent: true,
      opacity: 0.58,
    });

    this._realisticMats.push(stoneMat, sidewalkMat, asphaltMat, curbMat);
    this._sketchMats.push(sketchStoneMat, sketchSidewalkMat, sketchAsphaltMat);

    const kindSpec = {
      stone: { baseY: -0.032, height: 0.028, tileM: 2.35, mat: stoneMat, sketchMat: sketchStoneMat, renderOrder: 3 },
      flagstone: { baseY: -0.032, height: 0.028, tileM: 2.35, mat: stoneMat, sketchMat: sketchStoneMat, renderOrder: 3 },
      sidewalk: { baseY: -0.036, height: 0.026, tileM: 3.0, mat: sidewalkMat, sketchMat: sketchSidewalkMat, renderOrder: 2 },
      curb: { baseY: -0.036, height: 0.034, tileM: 2.0, mat: curbMat, sketchMat: sketchSidewalkMat, renderOrder: 2 },
      asphalt: { baseY: -0.036, height: 0.020, tileM: 4.5, mat: asphaltMat, sketchMat: sketchAsphaltMat, renderOrder: 1 },
    };

    for (const item of pathwaysData) {
      if (!item || !Array.isArray(item.polygon) || item.polygon.length < 3) continue;
      const kind = String(item.kind || 'stone').toLowerCase();
      const spec = kindSpec[kind] || kindSpec.stone;
      const baseY = Number.isFinite(item.baseY) ? item.baseY : spec.baseY;
      const height = Number.isFinite(item.height) ? item.height : spec.height;

      const geo = createWorldUvPavingGeometry(item.polygon, baseY, height, spec.tileM);
      if (!geo) continue;

      const mesh = new THREE.Mesh(geo, spec.mat);
      mesh.name = `pathway_${item.id || this._meshes.length}`;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.renderOrder = spec.renderOrder;
      mesh.userData = { realisticMat: spec.mat, sketchMat: spec.sketchMat };

      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 32), sketchEdgeMat);
      edges.visible = false;
      mesh.add(edges);
      this._sketchEdges.push(edges);
      this._meshes.push(mesh);
      this.group.add(mesh);

      this._summary.push({
        id: item.id || mesh.name,
        label: item.label || item.id || kind,
        kind,
        vertexCount: item.polygon.length,
        topY: Number((baseY + height).toFixed(4)),
      });
    }

    this._applyState();
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    this._applyState();
  }

  setUnderlayActive(active) {
    this.underlayActive = Boolean(active);
    this._applyState();
  }

  setRenderStyle(style) {
    this.renderStyle = style || 'realistic';
    this._applyState();
  }

  setOpacity(opacity) {
    const val = THREE.MathUtils.clamp(Number(opacity), 0, 1);
    if (!Number.isFinite(val)) return;
    this.opacity = val;
    this._applyOpacity();
  }

  _applyOpacity() {
    const raw = this.opacity;
    const isTrans = raw < 0.99;
    const eff = isTrans ? Math.max(0.2, raw) : 1.0;
    for (const mat of [...this._realisticMats, ...this._sketchMats]) {
      mat.opacity = eff;
      mat.transparent = isTrans;
      mat.depthWrite = !isTrans;
      mat.needsUpdate = true;
    }
  }

  _applyState() {
    const isCritic = this.renderStyle === 'critic-mask';
    const isSketch = this.renderStyle === 'sketch';
    // Automatically hide whenever 2D CAD/Colored plan underlay is active so the 2D paper stays 100% crisp
    this.group.visible = this.visible && !isCritic && !this.underlayActive;
    if (!this.group.visible) return;

    for (const m of this._meshes) {
      m.material = isSketch ? m.userData.sketchMat : m.userData.realisticMat;
    }
    for (const e of this._sketchEdges) {
      e.visible = isSketch;
    }
    this._applyOpacity();
  }

  getSummary() {
    return this._summary.map((s) => ({ ...s }));
  }

  clear() {
    while (this.group.children.length > 0) {
      const obj = this.group.children[0];
      this.group.remove(obj);
      obj.traverse((child) => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) m.dispose();
        }
      });
    }
    for (const tex of this._textures) {
      tex?.dispose();
    }
    this._textures = [];
    this._meshes = [];
    this._sketchEdges = [];
    this._realisticMats = [];
    this._sketchMats = [];
    this._summary = [];
  }

  dispose() {
    this.clear();
  }
}

export default PropertyPathways;
