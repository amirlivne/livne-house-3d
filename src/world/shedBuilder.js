import * as THREE from 'three';

/**
 * Shared Parametric Modern Timber Garden Shed / Woodworking Workshop Builder
 * Lives in WorldManager (shared permanently across v4, v5, and all future plan snapshots).
 *
 * Features:
 *  - Parametric { visible, x, z, width, depth, height, rotDeg } clamped cleanly inside Helka 297
 *  - Warm vertical cedar/timber slatted cladding (procedural PBR albedo/bump/roughness, world-metric UVs)
 *  - Concrete foundation plinth (+0.06m top, -0.35m skirt for slope safety)
 *  - Modern 5° sloped standing-seam anthracite metal roof with overhangs & crisp fascia
 *  - Proportional front double doors (timber frame + upper glass lites + dark handles) & side workbench window
 *  - Cached materials/textures for leak-free 60 FPS live slider resizing & dragging
 *  - Full parity across Real World, Lawn, 3D Tiles, Sketch Mode, X-Ray Opacity, and critic-mask (hidden)
 */

// Safe inner boundary inside Helka 297 (inset cleanly inside the 0.30m vine border fence)
const PARCEL_INNER_BOUNDS = {
  minX: -11.72,
  maxX: 12.62,
  minZ: -9.44,
  maxZ: 9.88,
};

export const SHED_LIMITS = {
  width: { min: 1.5, max: 6.0 },
  depth: { min: 1.5, max: 5.0 },
  height: { min: 1.8, max: 3.0 },
};

export const SHED_PRESETS = {
  nw: { id: 'nw', label: 'NW', title: 'North-West corner (behind pergola & Mamad)', x: -9.9, z: -8.0, rotDeg: 0 },
  sw: { id: 'sw', label: 'SW', title: 'South-West corner (behind living room)', x: -10.3, z: 8.2, rotDeg: 90 },
  n: { id: 'n', label: 'North', title: 'North garden strip', x: -1.5, z: -8.2, rotDeg: 0 },
  se: { id: 'se', label: 'SE', title: 'South-East beside driveway/parking', x: 6.4, z: 8.6, rotDeg: 180 },
};

export const DEFAULT_SHED_CONFIG = {
  visible: false,
  x: -9.9,
  z: -8.0,
  width: 3.0,
  depth: 2.0,
  height: 2.05,
  rotDeg: 0,
};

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

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function roundN(v, digits = 2) {
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}

/**
 * Generates seamless 512x512 procedural vertical cedar/timber cladding textures (albedo, bump, roughness).
 */
function createCedarCladdingTextures(renderer) {
  const size = 512;
  const cCanvas = document.createElement('canvas');
  const bCanvas = document.createElement('canvas');
  const rCanvas = document.createElement('canvas');
  cCanvas.width = bCanvas.width = rCanvas.width = size;
  cCanvas.height = bCanvas.height = rCanvas.height = size;

  const cCtx = cCanvas.getContext('2d');
  const bCtx = bCanvas.getContext('2d');
  const rCtx = rCanvas.getContext('2d');
  const rand = mulberry32(73319959);

  const plankCount = 12;
  const plankW = size / plankCount;

  for (let p = 0; p < plankCount; p++) {
    const x0 = p * plankW;
    // Warm architectural cedar/teak tonal variation per vertical slat
    const toneShift = (rand() - 0.5) * 26;
    const baseR = clamp(Math.round(166 + toneShift), 125, 200);
    const baseG = clamp(Math.round(115 + toneShift * 0.78), 85, 148);
    const baseB = clamp(Math.round(74 + toneShift * 0.55), 52, 102);

    cCtx.fillStyle = `rgb(${baseR},${baseG},${baseB})`;
    cCtx.fillRect(x0, 0, plankW, size);

    const bumpBase = 185 + Math.floor((rand() - 0.5) * 22);
    bCtx.fillStyle = `rgb(${bumpBase},${bumpBase},${bumpBase})`;
    bCtx.fillRect(x0, 0, plankW, size);

    const roughBase = 178 + Math.floor((rand() - 0.5) * 24);
    rCtx.fillStyle = `rgb(${roughBase},${roughBase},${roughBase})`;
    rCtx.fillRect(x0, 0, plankW, size);

    // Fine vertical wood grain streaks
    for (let s = 0; s < 26; s++) {
      const gx = x0 + 3 + rand() * (plankW - 6);
      const dark = rand() > 0.45;
      cCtx.strokeStyle = dark
        ? `rgba(68, 40, 20, ${0.06 + rand() * 0.12})`
        : `rgba(225, 185, 138, ${0.05 + rand() * 0.09})`;
      cCtx.lineWidth = 0.8 + rand() * 1.8;
      cCtx.beginPath();
      cCtx.moveTo(gx, 0);
      cCtx.bezierCurveTo(
        gx + (rand() - 0.5) * 3,
        size * 0.33,
        gx + (rand() - 0.5) * 3,
        size * 0.66,
        gx,
        size
      );
      cCtx.stroke();
    }

    // Crisp tongue-and-groove shadow seam between vertical cedar slats
    cCtx.fillStyle = 'rgba(42, 24, 12, 0.72)';
    cCtx.fillRect(x0, 0, 2.4, size);
    cCtx.fillStyle = 'rgba(230, 195, 152, 0.16)';
    cCtx.fillRect(x0 + 2.4, 0, 1.5, size);

    bCtx.fillStyle = '#262626';
    bCtx.fillRect(x0, 0, 3.0, size);
    rCtx.fillStyle = '#efefef';
    rCtx.fillRect(x0, 0, 3.0, size);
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
    map: wrap(cCanvas, true),
    bumpMap: wrap(bCanvas, false),
    roughnessMap: wrap(rCanvas, false),
  };
}

/**
 * Generates seamless 256x256 standing-seam anthracite metal roof textures.
 */
function createStandingSeamRoofTextures(renderer) {
  const size = 256;
  const cCanvas = document.createElement('canvas');
  const bCanvas = document.createElement('canvas');
  cCanvas.width = bCanvas.width = size;
  cCanvas.height = bCanvas.height = size;

  const cCtx = cCanvas.getContext('2d');
  const bCtx = bCanvas.getContext('2d');

  cCtx.fillStyle = '#333840';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  const panels = 4;
  const pw = size / panels;
  for (let i = 0; i < panels; i++) {
    const x = i * pw;
    // Subtle metallic tonal gradient across each roof sheet
    const grad = cCtx.createLinearGradient(x, 0, x + pw, 0);
    grad.addColorStop(0.0, '#2a2f36');
    grad.addColorStop(0.12, '#3a4049');
    grad.addColorStop(0.88, '#323740');
    grad.addColorStop(1.0, '#262a31');
    cCtx.fillStyle = grad;
    cCtx.fillRect(x, 0, pw, size);

    // Raised standing-seam rib
    cCtx.fillStyle = '#4a525e';
    cCtx.fillRect(x, 0, 3, size);
    cCtx.fillStyle = '#1b1f25';
    cCtx.fillRect(x + 3, 0, 2.5, size);

    bCtx.fillStyle = '#f2f2f2';
    bCtx.fillRect(x, 0, 4, size);
    bCtx.fillStyle = '#303030';
    bCtx.fillRect(x + 4, 0, 2, size);
  }

  const maxAniso = renderer ? Math.min(16, renderer.capabilities.getMaxAnisotropy()) : 8;
  const map = new THREE.CanvasTexture(cCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAniso;
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = maxAniso;
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

/**
 * Builds a clean sloped-top box wall volume with world-metric UVs on all 4 vertical faces:
 * X in [-w/2 .. +w/2], Z in [-d/2 .. +d/2], Y from `yBase` up to linear roof plane
 * (`frontTopY` at Z = +d/2, `backTopY` at Z = -d/2).
 */
function createSlopedShedBodyGeometry(w, d, yBase, frontTopY, backTopY, tileM = 1.6) {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const positions = [];
  const uvs = [];
  const indices = [];
  let v = 0;

  const pushQuad = (p0, p1, p2, p3, uv0, uv1, uv2, uv3) => {
    positions.push(
      p0[0], p0[1], p0[2],
      p1[0], p1[1], p1[2],
      p2[0], p2[1], p2[2],
      p3[0], p3[1], p3[2]
    );
    uvs.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1], uv3[0], uv3[1]);
    indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
    v += 4;
  };

  const hF = (frontTopY - yBase) / tileM;
  const hB = (backTopY - yBase) / tileM;
  const uW = w / tileM;
  const uD = d / tileM;

  // Front face (+Z)
  pushQuad(
    [-hw, yBase, hd], [hw, yBase, hd], [hw, frontTopY, hd], [-hw, frontTopY, hd],
    [0, 0], [uW, 0], [uW, hF], [0, hF]
  );
  // Back face (-Z)
  pushQuad(
    [hw, yBase, -hd], [-hw, yBase, -hd], [-hw, backTopY, -hd], [hw, backTopY, -hd],
    [0, 0], [uW, 0], [uW, hB], [0, hB]
  );
  // Right face (+X)
  pushQuad(
    [hw, yBase, hd], [hw, yBase, -hd], [hw, backTopY, -hd], [hw, frontTopY, hd],
    [0, 0], [uD, 0], [uD, hB], [0, hF]
  );
  // Left face (-X)
  pushQuad(
    [-hw, yBase, -hd], [-hw, yBase, hd], [-hw, frontTopY, hd], [-hw, backTopY, -hd],
    [0, 0], [uD, 0], [uD, hF], [0, hB]
  );
  // Top closing deck under roof
  pushQuad(
    [-hw, frontTopY, hd], [hw, frontTopY, hd], [hw, backTopY, -hd], [-hw, backTopY, -hd],
    [0, 0], [uW, 0], [uW, uD], [0, uD]
  );

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Scales UVs on a BoxGeometry proportionally to world meters so roof/trim textures never stretch.
 */
function createWorldUvBox(w, h, d, tileM = 1.6) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const uv = geo.attributes.uv;
  const inv = 1.0 / tileM;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (ny > 0.5) {
      uv.setXY(i, (x + w * 0.5) * inv, (z + d * 0.5) * inv);
    } else if (nx > 0.5) {
      uv.setXY(i, (z + d * 0.5) * inv, (y + h * 0.5) * inv);
    } else {
      uv.setXY(i, (x + w * 0.5) * inv, (y + h * 0.5) * inv);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

export class ShedBuilder {
  constructor(renderer = null) {
    this.renderer = renderer;
    this.config = { ...DEFAULT_SHED_CONFIG };
    this.renderStyle = 'realistic';
    this.opacity = 1.0;

    this.group = new THREE.Group();
    this.group.name = 'gardenShedRoot';

    this.shedContainer = new THREE.Group();
    this.shedContainer.name = 'gardenShedBody';
    this.group.add(this.shedContainer);

    this._matsInitialized = false;
    this._textures = [];
    this._mats = {};
    this._sketchMats = {};
    this._meshes = [];
    this._sketchEdges = [];

    this._clampConfigInPlace();
  }

  _ensureMaterials() {
    if (this._matsInitialized) return;
    const cedar = createCedarCladdingTextures(this.renderer);
    const roof = createStandingSeamRoofTextures(this.renderer);
    this._textures.push(cedar.map, cedar.bumpMap, cedar.roughnessMap, roof.map, roof.bumpMap);

    this._mats = {
      cedar: new THREE.MeshStandardMaterial({
        map: cedar.map,
        bumpMap: cedar.bumpMap,
        bumpScale: 0.025,
        roughnessMap: cedar.roughnessMap,
        roughness: 0.82,
        metalness: 0.02,
      }),
      trim: new THREE.MeshStandardMaterial({
        color: 0x5b4029, // Rich warm dark cedar frame joinery
        roughness: 0.68,
        metalness: 0.04,
      }),
      roof: new THREE.MeshStandardMaterial({
        map: roof.map,
        bumpMap: roof.bumpMap,
        bumpScale: 0.018,
        roughness: 0.44,
        metalness: 0.46,
      }),
      metal: new THREE.MeshStandardMaterial({
        color: 0x262a30, // Anthracite fascia & handles
        roughness: 0.42,
        metalness: 0.58,
      }),
      plinth: new THREE.MeshStandardMaterial({
        color: 0xbcb7ac, // Clean architectural concrete pad
        roughness: 0.92,
        metalness: 0.02,
      }),
      glass: new THREE.MeshStandardMaterial({
        color: 0x2d4456,
        roughness: 0.14,
        metalness: 0.44,
        envMapIntensity: 0.95,
      }),
    };

    this._sketchMats = {
      cedar: new THREE.MeshBasicMaterial({
        color: 0xeae6dd,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
      trim: new THREE.MeshBasicMaterial({
        color: 0xd4cec2,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
      roof: new THREE.MeshBasicMaterial({
        color: 0xcfd4dc,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
      metal: new THREE.MeshBasicMaterial({
        color: 0xa6aeb8,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
      plinth: new THREE.MeshBasicMaterial({
        color: 0xdcd9d1,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
      glass: new THREE.MeshBasicMaterial({
        color: 0xc8d4e0,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
      edge: new THREE.LineBasicMaterial({
        color: 0x4b5563,
        transparent: true,
        opacity: 0.72,
      }),
    };

    this._matsInitialized = true;
  }

  /**
   * Clamps dimensions and rotated parcel position strictly inside Helka 297 inner bounds.
   */
  _clampConfigInPlace() {
    const c = this.config;
    c.width = roundN(clamp(Number(c.width) || DEFAULT_SHED_CONFIG.width, SHED_LIMITS.width.min, SHED_LIMITS.width.max), 2);
    c.depth = roundN(clamp(Number(c.depth) || DEFAULT_SHED_CONFIG.depth, SHED_LIMITS.depth.min, SHED_LIMITS.depth.max), 2);
    c.height = roundN(clamp(Number(c.height) || DEFAULT_SHED_CONFIG.height, SHED_LIMITS.height.min, SHED_LIMITS.height.max), 2);

    const rawRot = Number(c.rotDeg);
    c.rotDeg = Number.isFinite(rawRot) ? ((rawRot % 360) + 360) % 360 : 0;

    // Rotated footprint half-extents (including subtle 0.14m roof/plinth margin)
    const rad = (c.rotDeg * Math.PI) / 180;
    const cosR = Math.abs(Math.cos(rad));
    const sinR = Math.abs(Math.sin(rad));
    const effW = c.width + 0.16;
    const effD = c.depth + 0.16;
    const halfSpanX = (cosR * effW + sinR * effD) * 0.5;
    const halfSpanZ = (sinR * effW + cosR * effD) * 0.5;

    const minX = PARCEL_INNER_BOUNDS.minX + halfSpanX;
    const maxX = PARCEL_INNER_BOUNDS.maxX - halfSpanX;
    const minZ = PARCEL_INNER_BOUNDS.minZ + halfSpanZ;
    const maxZ = PARCEL_INNER_BOUNDS.maxZ - halfSpanZ;

    c.x = roundN(clamp(Number.isFinite(Number(c.x)) ? Number(c.x) : DEFAULT_SHED_CONFIG.x, minX, maxX), 2);
    c.z = roundN(clamp(Number.isFinite(Number(c.z)) ? Number(c.z) : DEFAULT_SHED_CONFIG.z, minZ, maxZ), 2);
  }

  /**
   * Rebuilds the shed meshes from the current parametric config (zero material/texture leaks).
   */
  rebuild() {
    this._ensureMaterials();
    this._clearGeometryOnly();
    this._clampConfigInPlace();

    const { x, z, width, depth, height, rotDeg } = this.config;
    const plinthTopY = 0.06;
    const plinthSkirtDepth = 0.35;
    const plinthH = plinthTopY + plinthSkirtDepth; // 0.41m

    // Gentle 5° modern roof slope toward back (-Z)
    const roofPitchRad = (5.0 * Math.PI) / 180;
    const roofThick = 0.085;
    const roofRise = depth * Math.tan(roofPitchRad);
    // Keep front roof fascia peak right at `height`
    const frontWallTopY = Math.max(plinthTopY + 1.55, height - roofThick);
    const backWallTopY = Math.max(plinthTopY + 1.40, frontWallTopY - roofRise);
    const actualPitchRad = Math.atan2(frontWallTopY - backWallTopY, depth);

    const addPart = (geo, matKey, { pos = [0, 0, 0], rot = [0, 0, 0], cast = true, receive = true, edges = true } = {}) => {
      const mesh = new THREE.Mesh(geo, this._mats[matKey]);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.rotation.set(rot[0], rot[1], rot[2]);
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      mesh.userData = { matKey };
      if (edges) {
        const line = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 28), this._sketchMats.edge);
        line.visible = false;
        mesh.add(line);
        this._sketchEdges.push(line);
      }
      this._meshes.push(mesh);
      this.shedContainer.add(mesh);
      return mesh;
    };

    // 1. Concrete Foundation Plinth (+0.06m top, -0.35m skirt)
    addPart(
      new THREE.BoxGeometry(width + 0.14, plinthH, depth + 0.14),
      'plinth',
      { pos: [0, plinthTopY - plinthH * 0.5, 0], cast: true, receive: true, edges: true }
    );

    // 2. Vertical Cedar-Clad Sloped Wall Body
    const bodyGeo = createSlopedShedBodyGeometry(width, depth, plinthTopY, frontWallTopY, backWallTopY, 1.55);
    addPart(bodyGeo, 'cedar', { cast: true, receive: true, edges: true });

    // Slim corner vertical dark-cedar trim strips (architectural finish on all 4 vertical corners)
    const cornerT = 0.055;
    const corners = [
      [-width * 0.5, depth * 0.5, frontWallTopY],
      [width * 0.5, depth * 0.5, frontWallTopY],
      [-width * 0.5, -depth * 0.5, backWallTopY],
      [width * 0.5, -depth * 0.5, backWallTopY],
    ];
    for (const [cx, cz, topY] of corners) {
      const ch = topY - plinthTopY;
      addPart(new THREE.BoxGeometry(cornerT, ch, cornerT), 'trim', {
        pos: [cx, plinthTopY + ch * 0.5, cz],
        cast: false,
        edges: false,
      });
    }

    // 3. Modern 5° Sloped Standing-Seam Anthracite Roof (+0.14m front overhang, +0.12m sides/back)
    const overSide = 0.12;
    const overFront = 0.16;
    const overBack = 0.12;
    const roofW = width + overSide * 2;
    const roofRun = depth + overFront + overBack;
    const roofSlopeLen = roofRun / Math.cos(actualPitchRad);
    const roofMidZ = (overFront - overBack) * 0.5;
    const roofMidY =
      (frontWallTopY + backWallTopY) * 0.5 +
      roofMidZ * Math.tan(actualPitchRad) +
      roofThick * 0.52;

    const roofGeo = createWorldUvBox(roofW, roofThick, roofSlopeLen, 1.45);
    addPart(roofGeo, 'roof', {
      pos: [0, roofMidY, roofMidZ],
      rot: [-actualPitchRad, 0, 0],
      cast: true,
      receive: true,
      edges: true,
    });

    // Crisp anthracite front gutter/fascia drip lip
    addPart(new THREE.BoxGeometry(roofW + 0.02, roofThick + 0.02, 0.04), 'metal', {
      pos: [0, frontWallTopY + overFront * Math.tan(actualPitchRad) + roofThick * 0.5, depth * 0.5 + overFront],
      cast: true,
      edges: false,
    });

    // 4. Proportional Front Double Doors (+Z face)
    const wallClearH = frontWallTopY - plinthTopY;
    const doorW = clamp(width * 0.48, 0.92, Math.min(1.62, width - 0.34));
    const doorH = clamp(wallClearH - 0.16, 1.42, 2.02);
    const doorBaseY = plinthTopY;
    const doorCenterY = doorBaseY + doorH * 0.5;
    const frontZ = depth * 0.5;
    const frameW = 0.065;
    const leafW = (doorW - frameW * 2 - 0.02) * 0.5;

    // Outer door surround frame (top, left, right, sill threshold)
    addPart(new THREE.BoxGeometry(doorW, frameW, 0.09), 'trim', {
      pos: [0, doorBaseY + doorH - frameW * 0.5, frontZ + 0.015],
      cast: false,
      edges: false,
    });
    addPart(new THREE.BoxGeometry(frameW, doorH, 0.09), 'trim', {
      pos: [-doorW * 0.5 + frameW * 0.5, doorCenterY, frontZ + 0.015],
      cast: false,
      edges: false,
    });
    addPart(new THREE.BoxGeometry(frameW, doorH, 0.09), 'trim', {
      pos: [doorW * 0.5 - frameW * 0.5, doorCenterY, frontZ + 0.015],
      cast: false,
      edges: false,
    });
    addPart(new THREE.BoxGeometry(doorW + 0.08, 0.035, 0.14), 'metal', {
      pos: [0, doorBaseY + 0.015, frontZ + 0.03],
      cast: false,
      edges: false,
    });

    // Two double-door leaves with lower timber panel + upper reflective glass lite + slim handles
    const glassFrac = 0.42;
    const innerH = doorH - frameW * 1.4;
    const glassH = innerH * glassFrac;
    const panelH = innerH * (1 - glassFrac) - 0.06;
    for (const side of [-1, 1]) {
      const lx = side * (leafW * 0.5 + 0.012);
      // Leaf backing stile/frame
      addPart(new THREE.BoxGeometry(leafW, innerH, 0.045), 'trim', {
        pos: [lx, doorCenterY - 0.01, frontZ + 0.01],
        cast: false,
        edges: true,
      });
      // Lower cedar panel inset
      addPart(createWorldUvBox(leafW - 0.10, panelH, 0.052, 1.55), 'cedar', {
        pos: [lx, doorBaseY + 0.05 + panelH * 0.5, frontZ + 0.014],
        cast: false,
        edges: false,
      });
      // Upper reflective glass pane
      addPart(new THREE.BoxGeometry(leafW - 0.11, glassH, 0.054), 'glass', {
        pos: [lx, doorBaseY + doorH - frameW - 0.06 - glassH * 0.5, frontZ + 0.016],
        cast: false,
        edges: false,
      });
      // Slim vertical dark-metal pull handle near center meeting edge
      addPart(new THREE.BoxGeometry(0.024, 0.22, 0.045), 'metal', {
        pos: [side * 0.065, doorBaseY + Math.min(1.02, doorH * 0.52), frontZ + 0.048],
        cast: false,
        edges: false,
      });
    }

    // Center meeting astragal strip
    addPart(new THREE.BoxGeometry(0.028, innerH, 0.055), 'metal', {
      pos: [0, doorCenterY - 0.01, frontZ + 0.018],
      cast: false,
      edges: false,
    });

    // 5. Side Horizontal Workbench Window (+X side wall)
    const sideWinW = clamp(depth * 0.48, 0.65, Math.min(1.50, depth - 0.42));
    const sideWinH = clamp((Math.min(frontWallTopY, backWallTopY) - plinthTopY) * 0.32, 0.46, 0.68);
    const sideSillY = plinthTopY + clamp((Math.min(frontWallTopY, backWallTopY) - plinthTopY) * 0.50, 0.85, 1.12);
    const sideWinCy = sideSillY + sideWinH * 0.5;
    const rightX = width * 0.5;

    // Window glass + dark-cedar surround frame + center mullion + sill
    addPart(new THREE.BoxGeometry(0.05, sideWinH - 0.09, sideWinW - 0.09), 'glass', {
      pos: [rightX + 0.012, sideWinCy, 0],
      cast: false,
      edges: false,
    });
    addPart(new THREE.BoxGeometry(0.09, 0.055, sideWinW), 'trim', {
      pos: [rightX + 0.015, sideWinCy + sideWinH * 0.5 - 0.025, 0],
      cast: false,
      edges: false,
    });
    addPart(new THREE.BoxGeometry(0.11, 0.055, sideWinW + 0.06), 'trim', {
      pos: [rightX + 0.022, sideWinCy - sideWinH * 0.5 + 0.025, 0],
      cast: false,
      edges: false,
    });
    addPart(new THREE.BoxGeometry(0.09, sideWinH, 0.055), 'trim', {
      pos: [rightX + 0.015, sideWinCy, -sideWinW * 0.5 + 0.025],
      cast: false,
      edges: false,
    });
    addPart(new THREE.BoxGeometry(0.09, sideWinH, 0.055), 'trim', {
      pos: [rightX + 0.015, sideWinCy, sideWinW * 0.5 - 0.025],
      cast: false,
      edges: false,
    });
    addPart(new THREE.BoxGeometry(0.08, sideWinH - 0.06, 0.036), 'trim', {
      pos: [rightX + 0.015, sideWinCy, 0],
      cast: false,
      edges: false,
    });

    // Apply exact world placement & orientation
    this.shedContainer.position.set(x, 0, z);
    this.shedContainer.rotation.y = (rotDeg * Math.PI) / 180;

    this._applyState();
  }

  setVisible(visible) {
    this.config.visible = Boolean(visible);
    if (this.config.visible && this._meshes.length === 0) {
      this.rebuild();
    } else {
      this._applyState();
    }
    return this.getState();
  }

  setConfig(partial = {}) {
    if (partial && typeof partial === 'object') {
      if (partial.visible !== undefined) this.config.visible = Boolean(partial.visible);
      if (partial.x !== undefined) this.config.x = Number(partial.x);
      if (partial.z !== undefined) this.config.z = Number(partial.z);
      if (partial.width !== undefined) this.config.width = Number(partial.width);
      if (partial.depth !== undefined) this.config.depth = Number(partial.depth);
      if (partial.height !== undefined) this.config.height = Number(partial.height);
      if (partial.rotDeg !== undefined) this.config.rotDeg = Number(partial.rotDeg);
    }
    this.rebuild();
    return this.getState();
  }

  /**
   * Moves shed to a built-in Helka 297 preset while preserving user's chosen width/depth/height.
   */
  setPreset(presetId) {
    const key = String(presetId || '').toLowerCase();
    const preset = SHED_PRESETS[key];
    if (!preset) return this.getState();
    this.config.x = preset.x;
    this.config.z = preset.z;
    this.config.rotDeg = preset.rotDeg;
    this.rebuild();
    return this.getState();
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
    if (!this._matsInitialized) return;
    const op = this.opacity;
    const isTrans = op < 0.99;
    const mats = [...Object.values(this._mats), ...Object.values(this._sketchMats)].filter(
      (m) => m && !m.isLineBasicMaterial
    );
    for (const mat of mats) {
      mat.opacity = op;
      mat.transparent = isTrans;
      mat.depthWrite = !isTrans;
      mat.needsUpdate = true;
    }
  }

  _applyState() {
    const isCritic = this.renderStyle === 'critic-mask';
    const isSketch = this.renderStyle === 'sketch';

    this.group.visible = this.config.visible && !isCritic;
    if (!this.group.visible || !this._matsInitialized) return;

    for (const m of this._meshes) {
      const k = m.userData?.matKey || 'cedar';
      m.material = isSketch ? this._sketchMats[k] : this._mats[k];
      m.castShadow = !isSketch && k !== 'glass';
    }
    for (const e of this._sketchEdges) {
      e.visible = isSketch;
    }
    this._applyOpacity();
  }

  getState() {
    const { visible, x, z, width, depth, height, rotDeg } = this.config;
    const areaSqm = roundN(width * depth, 2);
    const permitExempt = areaSqm <= 6.01 && height <= 2.06;
    return {
      visible,
      x,
      z,
      width,
      depth,
      height,
      rotDeg,
      areaSqm,
      permitExempt,
    };
  }

  _clearGeometryOnly() {
    while (this.shedContainer.children.length > 0) {
      const obj = this.shedContainer.children[0];
      this.shedContainer.remove(obj);
      obj.traverse((child) => {
        if (child.geometry) child.geometry.dispose();
      });
    }
    this._meshes = [];
    this._sketchEdges = [];
  }

  dispose() {
    this._clearGeometryOnly();
    for (const tex of this._textures) {
      tex?.dispose();
    }
    this._textures = [];
    for (const mat of [...Object.values(this._mats), ...Object.values(this._sketchMats)]) {
      mat?.dispose();
    }
    this._mats = {};
    this._sketchMats = {};
    this._matsInitialized = false;
  }
}

export default ShedBuilder;
