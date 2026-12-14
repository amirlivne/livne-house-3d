import * as THREE from 'three';

/**
 * Shared 1.50m High × 0.30m Wide Climbing Vine Property Border Fence
 * Built directly from public/world/site-geo.json's GovMap Gush 19959 · Helka 297 · Lot 4
 * perimeter so it stays permanent and identical across all plan snapshots.
 *
 * Visual & performance design:
 *  - Exact 1.50m height (y = 0 -> 1.50m), exact 0.30m thickness mitered cleanly inside the 4 parcel edges
 *  - Seamless procedural 512x512 Mediterranean ivy/star-jasmine color + bump + roughness maps
 *  - Slim internal dark-metal trellis stakes every ~2.5m (single InstancedMesh)
 *  - ~1,250 sculpted 3D multi-leaf vine sprigs + subtle cream-white jasmine blossom tufts (2 InstancedMeshes)
 *  - Full support for Real World / 3D Tiles / Lawn modes, Sketch Mode, X-Ray Opacity, and critic-mask hiding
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
 * Generates seamless 512x512 procedural climbing vine foliage textures (albedo, bump, roughness).
 */
function createVineFoliageTextures(renderer) {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = bumpCanvas.width = roughCanvas.width = size;
  colorCanvas.height = bumpCanvas.height = roughCanvas.height = size;

  const cCtx = colorCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');
  const rand = mulberry32(19959297);

  // 1. Deep shaded interior foliage base
  cCtx.fillStyle = '#1b2e16';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#202020';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#f0f0f0'; // High roughness in deep shadowed crevices
  rCtx.fillRect(0, 0, size, size);

  // Helper to wrap strokes/shapes seamlessly across all 9 periodic offsets
  const drawWrapped = (fn) => {
    for (let ox = -size; ox <= size; ox += size) {
      for (let oy = -size; oy <= size; oy += size) {
        fn(ox, oy);
      }
    }
  };

  // 2. Tangled climbing vine stems weaving diagonally
  for (let s = 0; s < 36; s++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const angle = (rand() - 0.5) * 1.4 + (s % 2 === 0 ? 0.65 : -0.65);
    const len = 80 + rand() * 140;
    const cx = x0 + Math.cos(angle) * len * 0.5 + (rand() - 0.5) * 34;
    const cy = y0 + Math.sin(angle) * len * 0.5 + (rand() - 0.5) * 34;
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;
    const lw = 2.0 + rand() * 3.0;
    const stemCol = s % 2 === 0 ? '#3b3322' : '#4a402c';

    drawWrapped((ox, oy) => {
      cCtx.strokeStyle = stemCol;
      cCtx.lineWidth = lw;
      cCtx.lineCap = 'round';
      cCtx.beginPath();
      cCtx.moveTo(x0 + ox, y0 + oy);
      cCtx.quadraticCurveTo(cx + ox, cy + oy, x1 + ox, y1 + oy);
      cCtx.stroke();

      bCtx.strokeStyle = '#555555';
      bCtx.lineWidth = lw;
      bCtx.beginPath();
      bCtx.moveTo(x0 + ox, y0 + oy);
      bCtx.quadraticCurveTo(cx + ox, cy + oy, x1 + ox, y1 + oy);
      bCtx.stroke();
    });
  }

  // 3. Layered pointed Mediterranean ivy & jasmine leaves (4 depth passes)
  const passes = [
    {
      count: 280,
      rxRange: [11, 20],
      ryRange: [7, 13],
      colors: ['#1e3819', '#23401c', '#26461f', '#1c3517'],
      bump: '#686868',
      rough: '#dadada',
      vein: null,
    },
    {
      count: 320,
      rxRange: [10, 18],
      ryRange: [6, 12],
      colors: ['#2c5121', '#315925', '#366128', '#2a4d24'],
      bump: '#9e9e9e',
      rough: '#bcbcbc',
      vein: 'rgba(130, 175, 90, 0.25)',
    },
    {
      count: 290,
      rxRange: [8, 16],
      ryRange: [5, 10],
      colors: ['#3c6a2b', '#447430', '#4c7d34', '#39662d'],
      bump: '#cfcfcf',
      rough: '#9c9c9c',
      vein: 'rgba(165, 205, 115, 0.35)',
    },
    {
      count: 170,
      rxRange: [6, 13],
      ryRange: [4, 8],
      colors: ['#568839', '#639441', '#6fa048', '#4e7f34'],
      bump: '#efefef',
      rough: '#828282',
      vein: 'rgba(200, 230, 145, 0.42)',
    },
  ];

  const drawPointedLeaf = (ctx, rx, ry) => {
    ctx.beginPath();
    ctx.moveTo(-rx, 0);
    ctx.bezierCurveTo(-rx * 0.45, -ry * 1.05, rx * 0.45, -ry * 0.95, rx, 0);
    ctx.bezierCurveTo(rx * 0.45, ry * 0.95, -rx * 0.45, ry * 1.05, -rx, 0);
    ctx.closePath();
  };

  for (const pass of passes) {
    for (let i = 0; i < pass.count; i++) {
      const lx = rand() * size;
      const ly = rand() * size;
      const rx = pass.rxRange[0] + rand() * (pass.rxRange[1] - pass.rxRange[0]);
      const ry = pass.ryRange[0] + rand() * (pass.ryRange[1] - pass.ryRange[0]);
      const rot = rand() * Math.PI * 2;
      const col = pass.colors[Math.floor(rand() * pass.colors.length)];

      drawWrapped((ox, oy) => {
        const px = lx + ox;
        const py = ly + oy;
        if (px < -30 || px > size + 30 || py < -30 || py > size + 30) return;

        // Color leaf + subtle dark outline shadow for crisp depth separation
        cCtx.save();
        cCtx.translate(px, py);
        cCtx.rotate(rot);
        drawPointedLeaf(cCtx, rx, ry);
        cCtx.fillStyle = col;
        cCtx.fill();
        cCtx.strokeStyle = 'rgba(16, 30, 12, 0.35)';
        cCtx.lineWidth = 0.9;
        cCtx.stroke();
        if (pass.vein) {
          cCtx.strokeStyle = pass.vein;
          cCtx.lineWidth = 0.85;
          cCtx.beginPath();
          cCtx.moveTo(-rx * 0.72, 0);
          cCtx.lineTo(rx * 0.72, 0);
          cCtx.stroke();
        }
        cCtx.restore();

        // Bump leaf
        bCtx.save();
        bCtx.translate(px, py);
        bCtx.rotate(rot);
        drawPointedLeaf(bCtx, rx, ry);
        bCtx.fillStyle = pass.bump;
        bCtx.fill();
        bCtx.restore();

        // Roughness leaf
        rCtx.save();
        rCtx.translate(px, py);
        rCtx.rotate(rot);
        drawPointedLeaf(rCtx, rx, ry);
        rCtx.fillStyle = pass.rough;
        rCtx.fill();
        rCtx.restore();
      });
    }
  }

  // 4. Delicate Mediterranean star-jasmine cream-white blossoms scattered sparsely
  for (let f = 0; f < 30; f++) {
    const fx = rand() * size;
    const fy = rand() * size;
    const r = 3.2 + rand() * 2.2;
    const baseRot = rand() * Math.PI * 2;
    drawWrapped((ox, oy) => {
      const px = fx + ox;
      const py = fy + oy;
      if (px < -12 || px > size + 12 || py < -12 || py > size + 12) return;
      cCtx.save();
      cCtx.translate(px, py);
      cCtx.rotate(baseRot);
      cCtx.fillStyle = '#faf7ec';
      for (let p = 0; p < 5; p++) {
        cCtx.save();
        cCtx.rotate((p * Math.PI * 2) / 5);
        cCtx.beginPath();
        cCtx.ellipse(r * 0.55, 0, r * 0.55, r * 0.24, 0, 0, Math.PI * 2);
        cCtx.fill();
        cCtx.restore();
      }
      cCtx.fillStyle = '#e7c95e';
      cCtx.beginPath();
      cCtx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
      cCtx.fill();
      cCtx.restore();
    });
  }

  const maxAniso = renderer ? Math.min(16, renderer.capabilities.getMaxAnisotropy()) : 8;
  const setupTex = (canvas, isColor) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAniso;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: setupTex(colorCanvas, true),
    bumpMap: setupTex(bumpCanvas, false),
    roughnessMap: setupTex(roughCanvas, false),
  };
}

/**
 * Computes exact inward-mitered inner polygon offset by `width` meters inside a closed XZ polygon.
 */
function computeInwardOffsetPolygon(outerPts, width) {
  const n = outerPts.length;
  // Determine winding in XZ (signed area > 0 means CW in screen-space X-right, Z-down -> inward normal is (-dz, +dx))
  let signedArea2 = 0;
  for (let i = 0; i < n; i++) {
    const [x1, z1] = outerPts[i];
    const [x2, z2] = outerPts[(i + 1) % n];
    signedArea2 += x1 * z2 - x2 * z1;
  }
  const inwardSign = signedArea2 >= 0 ? 1 : -1;

  // For each edge i -> (i+1), build shifted line P_i + t * D_i
  const lines = [];
  for (let i = 0; i < n; i++) {
    const [ax, az] = outerPts[i];
    const [bx, bz] = outerPts[(i + 1) % n];
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;
    const nx = (-uz * inwardSign);
    const nz = (ux * inwardSign);
    lines.push({
      px: ax + nx * width,
      pz: az + nz * width,
      dx: ux,
      dz: uz,
      nx,
      nz,
      len,
    });
  }

  // Intersect adjacent shifted edges to obtain exact mitered inner corners
  const innerPts = [];
  for (let i = 0; i < n; i++) {
    const prev = lines[(i - 1 + n) % n];
    const curr = lines[i];
    const det = prev.dx * curr.dz - prev.dz * curr.dx;
    if (Math.abs(det) < 1e-6) {
      innerPts.push([curr.px, curr.pz]);
    } else {
      const rx = curr.px - prev.px;
      const rz = curr.pz - prev.pz;
      const t = (rx * curr.dz - rz * curr.dx) / det;
      innerPts.push([prev.px + t * prev.dx, prev.pz + t * prev.dz]);
    }
  }

  return { innerPts, lines };
}

/**
 * Builds a single mitered hedge wall segment geometry with exact world-metric UVs on all exposed faces.
 * outerA -> outerB lies exactly on the parcel perimeter; innerA -> innerB lies 0.30m inside.
 * When `capStart` or `capEnd` is true (an opening jamb cut), adds a clean vine end-cap quad.
 */
function createMiteredHedgeSegmentGeometry(
  outerA,
  outerB,
  innerA,
  innerB,
  height,
  tileM = 1.35,
  { capStart = false, capEnd = false } = {}
) {
  const positions = [];
  const uvs = [];
  const indices = [];
  let vCursor = 0;

  const pushQuad = (p0, p1, p2, p3, u0, u1, v0, v1) => {
    positions.push(
      p0[0], p0[1], p0[2],
      p1[0], p1[1], p1[2],
      p2[0], p2[1], p2[2],
      p3[0], p3[1], p3[2]
    );
    uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    indices.push(vCursor, vCursor + 1, vCursor + 2, vCursor, vCursor + 2, vCursor + 3);
    vCursor += 4;
  };

  const lenOuter = Math.hypot(outerB[0] - outerA[0], outerB[1] - outerA[1]);
  const lenInner = Math.hypot(innerB[0] - innerA[0], innerB[1] - innerA[1]);
  const uOuter = lenOuter / tileM;
  const uInner = lenInner / tileM;
  const vH = height / tileM;
  const widthM = Math.hypot(innerA[0] - outerA[0], innerA[1] - outerA[1]);
  const vW = Math.max(0.22, widthM / tileM);

  // Outer vertical face (facing outward away from parcel center)
  // Check outward orientation: outerA->outerB is CW around parcel (inward is right),
  // so looking from outside, outerA is on right and outerB is on left => CCW front face is (outerB, outerA, outerA_top, outerB_top)
  pushQuad(
    [outerB[0], 0, outerB[1]],
    [outerA[0], 0, outerA[1]],
    [outerA[0], height, outerA[1]],
    [outerB[0], height, outerB[1]],
    0, uOuter, 0, vH
  );

  // Inner vertical face (facing inward toward the house & yard)
  pushQuad(
    [innerA[0], 0, innerA[1]],
    [innerB[0], 0, innerB[1]],
    [innerB[0], height, innerB[1]],
    [innerA[0], height, innerA[1]],
    0, uInner, 0, vH
  );

  // Top horizontal face (facing +Y)
  pushQuad(
    [outerA[0], height, outerA[1]],
    [innerA[0], height, innerA[1]],
    [innerB[0], height, innerB[1]],
    [outerB[0], height, outerB[1]],
    0, vW, 0, uOuter
  );

  // Start opening jamb end-cap (outward normal pointing -edgeDir, into the opening)
  if (capStart) {
    pushQuad(
      [outerA[0], 0, outerA[1]],
      [innerA[0], 0, innerA[1]],
      [innerA[0], height, innerA[1]],
      [outerA[0], height, outerA[1]],
      0, vW, 0, vH
    );
  }

  // End opening jamb end-cap (outward normal pointing +edgeDir, into the opening)
  if (capEnd) {
    pushQuad(
      [innerB[0], 0, innerB[1]],
      [outerB[0], 0, outerB[1]],
      [outerB[0], height, outerB[1]],
      [innerB[0], height, innerB[1]],
      0, vW, 0, vH
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a compact sculpted 3D vine leaf sprig (5 pointed curved leaves fanned organically).
 * Solid 3D geometry (no alpha-cutout depth issues) that casts real solar shadows and blends cleanly in X-Ray.
 */
function createVineSprigGeometry() {
  const positions = [];
  const normals = [];
  const indices = [];
  let vBase = 0;

  // 5 leaves radiating at varied angles & pitches for a lively organic vine cluster
  const leaves = [
    { yaw: 0.0, pitch: 0.28, roll: 0.0, len: 0.135, wid: 0.068, oy: 0.0 },
    { yaw: 0.85, pitch: 0.42, roll: 0.3, len: 0.12, wid: 0.06, oy: 0.012 },
    { yaw: -0.92, pitch: 0.36, roll: -0.28, len: 0.125, wid: 0.062, oy: 0.008 },
    { yaw: 2.05, pitch: 0.55, roll: 0.22, len: 0.105, wid: 0.055, oy: -0.006 },
    { yaw: -2.15, pitch: 0.52, roll: -0.24, len: 0.105, wid: 0.054, oy: -0.008 },
  ];

  const v = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();

  for (const lf of leaves) {
    e.set(lf.pitch, lf.yaw, lf.roll, 'YXZ');
    q.setFromEuler(e);

    // 5-vertex slightly cupped pointed leaf diamond (stem, left, mid-ridge, right, tip)
    const rawPts = [
      [0, 0, 0],
      [-lf.wid * 0.5, 0.009, lf.len * 0.42],
      [0, 0.016, lf.len * 0.48],
      [lf.wid * 0.5, 0.009, lf.len * 0.42],
      [0, -0.008, lf.len],
    ];

    for (const pt of rawPts) {
      v.set(pt[0], pt[1], pt[2]).applyQuaternion(q);
      positions.push(v.x, v.y + lf.oy, v.z);
      normals.push(0, 1, 0);
    }

    // 4 triangles forming a slightly cupped pointed leaf blade
    indices.push(
      vBase + 0, vBase + 2, vBase + 1,
      vBase + 0, vBase + 3, vBase + 2,
      vBase + 1, vBase + 2, vBase + 4,
      vBase + 2, vBase + 3, vBase + 4
    );
    vBase += 5;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export class VineBorderFence {
  constructor(renderer = null) {
    this.renderer = renderer;
    this.height = 1.5;
    this.width = 0.3;
    this.visible = true;
    this.renderStyle = 'realistic';
    this.opacity = 1.0;

    this.group = new THREE.Group();
    this.group.name = 'vinePropertyBorderFence';

    this._textures = null;
    this._coreMeshes = [];
    this._sketchEdges = [];
    this._realisticMats = [];
    this._sketchMats = [];
    this._foliageInstanced = [];
    this._trellisInstanced = [];
    this._metrics = null;
  }

  /**
   * Builds the full 4-sided 1.50m x 0.30m climbing vine hedge along `parcelPoints` ([[x,z],...]),
   * cleanly splitting around any `openings` (e.g. East NE stairs path & main entrance/driveway)
   * with trimmed vine jamb end-caps and architectural gate-post piers.
   */
  build(parcelPoints, openings = []) {
    this.clear();
    if (!Array.isArray(parcelPoints) || parcelPoints.length < 3) return;

    const outerPts = parcelPoints.map((p) => [Number(p[0]), Number(p[1])]);
    const { innerPts, lines } = computeInwardOffsetPolygon(outerPts, this.width);
    const n = outerPts.length;

    // 1. Procedural high-res vine foliage textures & PBR material
    this._textures = createVineFoliageTextures(this.renderer);
    const coreRealisticMat = new THREE.MeshStandardMaterial({
      map: this._textures.map,
      bumpMap: this._textures.bumpMap,
      bumpScale: 0.045,
      roughnessMap: this._textures.roughnessMap,
      roughness: 0.86,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    const coreSketchMat = new THREE.MeshBasicMaterial({
      color: 0xdce6d4, // Soft architectural sage-clay
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      side: THREE.DoubleSide,
    });
    const gatePostRealisticMat = new THREE.MeshStandardMaterial({
      color: 0x2d3035, // Slim dark architectural bronze-charcoal metal post
      roughness: 0.44,
      metalness: 0.52,
    });
    const gatePostCapRealisticMat = new THREE.MeshStandardMaterial({
      color: 0x3b3f46,
      roughness: 0.38,
      metalness: 0.58,
    });
    const gatePostSketchMat = new THREE.MeshBasicMaterial({
      color: 0x9aa4ad,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const sketchEdgeMat = new THREE.LineBasicMaterial({
      color: 0x4b5e49,
      transparent: true,
      opacity: 0.72,
    });
    this._realisticMats.push(coreRealisticMat, gatePostRealisticMat, gatePostCapRealisticMat);
    this._sketchMats.push(coreSketchMat, gatePostSketchMat);

    // 1b. Resolve and normalize openings per parcel edge (0=N, 1=E, 2=S, 3=W)
    const openingsByEdge = Array.from({ length: n }, () => []);
    const resolvedOpenings = [];
    const edgeNameMap = { north: 0, east: 1, south: 2, west: 3 };

    if (Array.isArray(openings)) {
      for (const raw of openings) {
        if (!raw) continue;
        let edgeIdx = Number.isInteger(raw.edge) ? raw.edge : edgeNameMap[String(raw.edge || '').toLowerCase()];
        if (!Number.isInteger(edgeIdx) || edgeIdx < 0 || edgeIdx >= n) continue;

        const oA = outerPts[edgeIdx];
        const oB = outerPts[(edgeIdx + 1) % n];
        const edgeLen = lines[edgeIdx].len;

        let t0 = Number(raw.tStart);
        let t1 = Number(raw.tEnd);
        if (!Number.isFinite(t0) || !Number.isFinite(t1)) {
          // Project zStart/zEnd along edge Z span when parametric t is not given
          const dz = oB[1] - oA[1];
          if (Math.abs(dz) > 1e-4 && Number.isFinite(Number(raw.zStart)) && Number.isFinite(Number(raw.zEnd))) {
            t0 = (Number(raw.zStart) - oA[1]) / dz;
            t1 = (Number(raw.zEnd) - oA[1]) / dz;
          } else {
            continue;
          }
        }
        if (t0 > t1) [t0, t1] = [t1, t0];
        t0 = Math.max(0.0, Math.min(1.0, t0));
        t1 = Math.max(0.0, Math.min(1.0, t1));
        if (t1 - t0 < 0.01) continue;

        const zStart = oA[1] + (oB[1] - oA[1]) * t0;
        const zEnd = oA[1] + (oB[1] - oA[1]) * t1;
        const entry = {
          id: raw.id || `opening_${edgeIdx}_${openingsByEdge[edgeIdx].length}`,
          label: raw.label || 'Passage Opening',
          edge: edgeIdx,
          tStart: Number(t0.toFixed(5)),
          tEnd: Number(t1.toFixed(5)),
          zStart: Number(Math.min(zStart, zEnd).toFixed(3)),
          zEnd: Number(Math.max(zStart, zEnd).toFixed(3)),
          widthM: Number(((t1 - t0) * edgeLen).toFixed(3)),
        };
        openingsByEdge[edgeIdx].push(entry);
        resolvedOpenings.push(entry);
      }
    }

    // 2. Split each parcel edge around openings into solid sub-segments with perpendicular jambs
    const solidSegments = [];
    const gateJambs = [];
    let totalPerimeter = 0;
    let totalSolidLength = 0;
    const edgeLengths = [];

    for (let i = 0; i < n; i++) {
      const oA = outerPts[i];
      const oB = outerPts[(i + 1) % n];
      const iA = innerPts[i];
      const iB = innerPts[(i + 1) % n];
      const line = lines[i];
      const len = line.len;
      totalPerimeter += len;
      edgeLengths.push(Number(len.toFixed(3)));

      // Sort & merge any overlapping opening intervals on edge i
      const sortedOps = [...openingsByEdge[i]].sort((a, b) => a.tStart - b.tStart);
      const mergedOps = [];
      for (const op of sortedOps) {
        if (mergedOps.length > 0 && op.tStart <= mergedOps[mergedOps.length - 1].tEnd + 0.002) {
          mergedOps[mergedOps.length - 1].tEnd = Math.max(mergedOps[mergedOps.length - 1].tEnd, op.tEnd);
        } else {
          mergedOps.push({ tStart: op.tStart, tEnd: op.tEnd });
        }
      }

      // Compute complementary solid intervals in [0, 1]
      const solidIntervals = [];
      let cursor = 0.0;
      for (const op of mergedOps) {
        if (op.tStart - cursor > 0.004) {
          solidIntervals.push([cursor, op.tStart]);
        }
        cursor = Math.max(cursor, op.tEnd);
      }
      if (1.0 - cursor > 0.004) {
        solidIntervals.push([cursor, 1.0]);
      }

      const cutOuter = (t) => [oA[0] + (oB[0] - oA[0]) * t, oA[1] + (oB[1] - oA[1]) * t];
      const cutInner = (t) => {
        const oc = cutOuter(t);
        return [oc[0] + line.nx * this.width, oc[1] + line.nz * this.width];
      };

      for (let sIdx = 0; sIdx < solidIntervals.length; sIdx++) {
        const [ta, tb] = solidIntervals[sIdx];
        const capStart = ta > 0.001;
        const capEnd = tb < 0.999;

        const segOA = capStart ? cutOuter(ta) : oA;
        const segIA = capStart ? cutInner(ta) : iA;
        const segOB = capEnd ? cutOuter(tb) : oB;
        const segIB = capEnd ? cutInner(tb) : iB;
        const segLen = Math.hypot(segOB[0] - segOA[0], segOB[1] - segOA[1]);
        if (segLen < 0.08) continue;

        totalSolidLength += segLen;
        solidSegments.push({
          edgeIdx: i,
          subIdx: sIdx,
          oA: segOA,
          oB: segOB,
          iA: segIA,
          iB: segIB,
          line,
          segLen,
          capStart,
          capEnd,
        });

        // Build core vine hedge mesh for this solid sub-segment
        const segGeo = createMiteredHedgeSegmentGeometry(
          segOA,
          segOB,
          segIA,
          segIB,
          this.height,
          1.35,
          { capStart, capEnd }
        );
        const mesh = new THREE.Mesh(segGeo, coreRealisticMat);
        mesh.name = `vineFenceSegment_${i}_${sIdx}`;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData = { realisticMat: coreRealisticMat, sketchMat: coreSketchMat };

        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(segGeo, 28), sketchEdgeMat);
        edges.visible = false;
        mesh.add(edges);
        this._sketchEdges.push(edges);
        this._coreMeshes.push(mesh);
        this.group.add(mesh);

        // Register architectural gate-post piers flush against each cut opening jamb
        // (inset 0.035m into the solid vine side so the clear opening stays 100% full width)
        const postInset = 0.035;
        if (capStart) {
          gateJambs.push({
            x: (segOA[0] + segIA[0]) * 0.5 + line.dx * postInset,
            z: (segOA[1] + segIA[1]) * 0.5 + line.dz * postInset,
            yaw: Math.atan2(line.dx, line.dz),
          });
        }
        if (capEnd) {
          gateJambs.push({
            x: (segOB[0] + segIB[0]) * 0.5 - line.dx * postInset,
            z: (segOB[1] + segIB[1]) * 0.5 - line.dz * postInset,
            yaw: Math.atan2(line.dx, line.dz),
          });
        }
      }
    }

    // 2b. Build slim architectural gate-post piers + bevelled caps flanking every opening
    const postH = this.height + 0.04; // 1.54m crisp architectural framing
    for (let gIdx = 0; gIdx < gateJambs.length; gIdx++) {
      const jb = gateJambs[gIdx];
      const pierGeo = new THREE.BoxGeometry(this.width + 0.025, postH, 0.08);
      const pierMesh = new THREE.Mesh(pierGeo, gatePostRealisticMat);
      pierMesh.name = `vineFenceGatePost_${gIdx}`;
      pierMesh.position.set(jb.x, postH * 0.5 - 0.01, jb.z);
      pierMesh.rotation.y = jb.yaw;
      pierMesh.castShadow = true;
      pierMesh.receiveShadow = true;
      pierMesh.userData = { realisticMat: gatePostRealisticMat, sketchMat: gatePostSketchMat };

      const pierEdges = new THREE.LineSegments(new THREE.EdgesGeometry(pierGeo, 28), sketchEdgeMat);
      pierEdges.visible = false;
      pierMesh.add(pierEdges);
      this._sketchEdges.push(pierEdges);
      this._coreMeshes.push(pierMesh);
      this.group.add(pierMesh);

      const capGeo = new THREE.BoxGeometry(this.width + 0.055, 0.036, 0.11);
      const capMesh = new THREE.Mesh(capGeo, gatePostCapRealisticMat);
      capMesh.position.set(jb.x, postH + 0.008, jb.z);
      capMesh.rotation.y = jb.yaw;
      capMesh.castShadow = true;
      capMesh.receiveShadow = true;
      capMesh.userData = { realisticMat: gatePostCapRealisticMat, sketchMat: gatePostSketchMat };
      this._coreMeshes.push(capMesh);
      this.group.add(capMesh);
    }

    // 3. Slim internal dark-metal / cedar trellis stakes every ~2.5m strictly along solid sub-segments
    const postPositions = [];
    for (const seg of solidSegments) {
      const midAx = (seg.oA[0] + seg.iA[0]) * 0.5;
      const midAz = (seg.oA[1] + seg.iA[1]) * 0.5;
      const midBx = (seg.oB[0] + seg.iB[0]) * 0.5;
      const midBz = (seg.oB[1] + seg.iB[1]) * 0.5;
      const segLen = Math.hypot(midBx - midAx, midBz - midAz);
      if (segLen < 0.4) continue;
      const count = Math.max(1, Math.round(segLen / 2.5));
      const padStart = seg.capStart ? Math.min(0.25, segLen * 0.25) / segLen : 0.0;
      const padEnd = seg.capEnd ? Math.min(0.25, segLen * 0.25) / segLen : 0.0;
      const span = Math.max(0.05, 1.0 - padStart - padEnd);
      for (let k = 0; k < count; k++) {
        const frac = count === 1 ? 0.5 : k / count;
        const t = padStart + frac * span;
        postPositions.push([
          midAx + (midBx - midAx) * t,
          midAz + (midBz - midAz) * t,
          Math.atan2(midBx - midAx, midBz - midAz),
        ]);
      }
    }

    const postGeo = new THREE.BoxGeometry(0.036, this.height + 0.02, 0.036);
    postGeo.translate(0, (this.height - 0.02) * 0.5, 0);
    const postMat = new THREE.MeshStandardMaterial({
      color: 0x3b352c,
      roughness: 0.78,
      metalness: 0.25,
    });
    this._realisticMats.push(postMat);
    const postsMesh = new THREE.InstancedMesh(postGeo, postMat, Math.max(1, postPositions.length));
    postsMesh.name = 'vineFenceTrellisPosts';
    postsMesh.castShadow = false;
    postsMesh.receiveShadow = true;

    const dummy = new THREE.Object3D();
    for (let p = 0; p < postPositions.length; p++) {
      const [px, pz, rotY] = postPositions[p];
      dummy.position.set(px, 0, pz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postsMesh.setMatrixAt(p, dummy.matrix);
    }
    postsMesh.count = postPositions.length;
    postsMesh.instanceMatrix.needsUpdate = true;
    this._trellisInstanced.push(postsMesh);
    this.group.add(postsMesh);

    // 4. Organic protruding 3D climbing vine leaf sprigs strictly along solid sub-segments
    //    (pulled back cleanly from opening jambs so ZERO leaves float inside openings!)
    const rand = mulberry32(29719959);
    const sprigMatrices = [];
    const sprigColors = [];
    const blossomMatrices = [];
    const tmpColor = new THREE.Color();

    const leafPalette = [
      0x2c5622,
      0x346427,
      0x3d702d,
      0x497d34,
      0x558a3c,
      0x639845,
      0x2f5e2a,
    ];

    for (const seg of solidSegments) {
      const { oA, oB, iA, iB, line, segLen, capStart, capEnd } = seg;

      // Inward normal (nx, nz), outward normal (-nx, -nz)
      const inYaw = Math.atan2(line.nx, line.nz);
      const outYaw = Math.atan2(-line.nx, -line.nz);

      // Pull back 12cm from opening jambs so sprigs stay neatly behind the gate posts
      const marginStart = capStart ? Math.min(0.12, segLen * 0.22) / segLen : 0.01;
      const marginEnd = capEnd ? Math.min(0.12, segLen * 0.22) / segLen : 0.01;
      const tSpan = Math.max(0.02, 1.0 - marginStart - marginEnd);

      // Outer & inner side faces: ~6.5 sprigs per meter per side
      const sideCount = Math.max(2, Math.round(segLen * 6.5));
      for (const isInner of [false, true]) {
        const ax = isInner ? iA[0] : oA[0];
        const az = isInner ? iA[1] : oA[1];
        const bx = isInner ? iB[0] : oB[0];
        const bz = isInner ? iB[1] : oB[1];
        if (Math.hypot(bx - ax, bz - az) < 0.15) continue;
        const normalX = isInner ? line.nx : -line.nx;
        const normalZ = isInner ? line.nz : -line.nz;
        const baseYaw = isInner ? inYaw : outYaw;

        for (let k = 0; k < sideCount; k++) {
          const u = (k + 0.15 + rand() * 0.7) / sideCount;
          const t = marginStart + u * tSpan;
          const px = ax + (bx - ax) * t + normalX * (0.008 + rand() * 0.022);
          const pz = az + (bz - az) * t + normalZ * (0.008 + rand() * 0.022);
          const py = 0.10 + rand() * (this.height - 0.16);

          dummy.position.set(px, py, pz);
          dummy.rotation.set(
            (rand() - 0.45) * 0.55,
            baseYaw + (rand() - 0.5) * 0.9,
            (rand() - 0.5) * 0.55
          );
          const sc = 0.78 + rand() * 0.62;
          dummy.scale.set(sc, sc * (0.85 + rand() * 0.3), sc);
          dummy.updateMatrix();
          sprigMatrices.push(dummy.matrix.clone());

          const baseHex = leafPalette[Math.floor(rand() * leafPalette.length)];
          tmpColor.setHex(baseHex);
          // Slightly warmer sunlit greens near top of hedge, deeper shade near ground
          const hLift = (py / this.height) * 0.055 - 0.02;
          tmpColor.offsetHSL((rand() - 0.5) * 0.02, (rand() - 0.5) * 0.06, hLift);
          sprigColors.push(tmpColor.clone());

          // ~9% chance of a delicate cream-white jasmine blossom tucked near outer leaf cluster
          if (rand() < 0.09 && py > 0.35) {
            dummy.position.set(
              px + normalX * 0.032,
              py + (rand() - 0.5) * 0.03,
              pz + normalZ * 0.032
            );
            dummy.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
            const bsc = 0.75 + rand() * 0.45;
            dummy.scale.set(bsc, bsc, bsc);
            dummy.updateMatrix();
            blossomMatrices.push(dummy.matrix.clone());
          }
        }
      }

      // Top crest sprigs (~3.6 per meter) for a soft botanical silhouette (max height ~1.55m)
      const topCount = Math.max(1, Math.round(segLen * 3.6));
      for (let k = 0; k < topCount; k++) {
        const u = (k + 0.1 + rand() * 0.8) / topCount;
        const t = marginStart + u * tSpan;
        const mixAcross = 0.18 + rand() * 0.64;
        const ox = oA[0] + (oB[0] - oA[0]) * t;
        const oz = oA[1] + (oB[1] - oA[1]) * t;
        const ix = iA[0] + (iB[0] - iA[0]) * t;
        const iz = iA[1] + (iB[1] - iA[1]) * t;
        const px = ox + (ix - ox) * mixAcross;
        const pz = oz + (iz - oz) * mixAcross;
        const py = this.height - 0.015 + rand() * 0.035;

        dummy.position.set(px, py, pz);
        dummy.rotation.set(
          -0.85 + (rand() - 0.5) * 0.45, // Aim gently upward & outward
          rand() * Math.PI * 2,
          (rand() - 0.5) * 0.4
        );
        const sc = 0.72 + rand() * 0.42;
        dummy.scale.set(sc, sc * 0.82, sc);
        dummy.updateMatrix();
        sprigMatrices.push(dummy.matrix.clone());

        tmpColor.setHex(leafPalette[Math.floor(rand() * leafPalette.length)]);
        tmpColor.offsetHSL((rand() - 0.5) * 0.018, 0.04, 0.045);
        sprigColors.push(tmpColor.clone());
      }
    }

    const sprigGeo = createVineSprigGeometry();
    const sprigMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    this._realisticMats.push(sprigMat);

    const sprigMesh = new THREE.InstancedMesh(sprigGeo, sprigMat, sprigMatrices.length);
    sprigMesh.name = 'vineFenceLeafSprigs';
    sprigMesh.castShadow = true;
    sprigMesh.receiveShadow = true;
    for (let i = 0; i < sprigMatrices.length; i++) {
      sprigMesh.setMatrixAt(i, sprigMatrices[i]);
      sprigMesh.setColorAt(i, sprigColors[i]);
    }
    sprigMesh.instanceMatrix.needsUpdate = true;
    if (sprigMesh.instanceColor) sprigMesh.instanceColor.needsUpdate = true;
    this._foliageInstanced.push(sprigMesh);
    this.group.add(sprigMesh);

    // 5. Delicate star-jasmine white blossom tufts (single InstancedMesh)
    if (blossomMatrices.length > 0) {
      const blossomGeo = new THREE.OctahedronGeometry(0.022, 0);
      const blossomMat = new THREE.MeshStandardMaterial({
        color: 0xfbf8ec,
        emissive: 0x3a3420,
        emissiveIntensity: 0.08,
        roughness: 0.55,
        metalness: 0.0,
      });
      this._realisticMats.push(blossomMat);
      const blossomMesh = new THREE.InstancedMesh(blossomGeo, blossomMat, blossomMatrices.length);
      blossomMesh.name = 'vineFenceJasmineBlossoms';
      blossomMesh.castShadow = false;
      blossomMesh.receiveShadow = true;
      for (let i = 0; i < blossomMatrices.length; i++) {
        blossomMesh.setMatrixAt(i, blossomMatrices[i]);
      }
      blossomMesh.instanceMatrix.needsUpdate = true;
      this._foliageInstanced.push(blossomMesh);
      this.group.add(blossomMesh);
    }

    this._metrics = {
      heightM: this.height,
      widthM: this.width,
      perimeterM: Number(totalPerimeter.toFixed(2)),
      solidLengthM: Number(totalSolidLength.toFixed(2)),
      edgeLengthsM: edgeLengths,
      solidSegmentCount: solidSegments.length,
      gatePostCount: gateJambs.length,
      openings: resolvedOpenings,
      trellisPostCount: postPositions.length,
      leafSprigCount: sprigMatrices.length,
      blossomCount: blossomMatrices.length,
    };

    this._applyState();
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    this._applyState();
  }

  isVisible() {
    return this.visible;
  }

  setRenderStyle(style) {
    this.renderStyle = style || 'realistic';
    this._applyState();
  }

  setOpacity(opacity) {
    const clamped = THREE.MathUtils.clamp(Number(opacity), 0, 1);
    if (!Number.isFinite(clamped)) return;
    this.opacity = clamped;
    this._applyOpacity();
  }

  _applyOpacity() {
    const op = this.opacity;
    const isTransparent = op < 0.99;
    const allMats = [...this._realisticMats, ...this._sketchMats];
    for (const mat of allMats) {
      mat.opacity = op;
      mat.transparent = isTransparent;
      mat.depthWrite = !isTransparent;
      mat.needsUpdate = true;
    }
    // At very low X-Ray opacity (< 0.15), hide fine leaf clutter so CAD lines stay razor crisp
    const showFoliage = this.renderStyle === 'realistic' && op >= 0.12;
    for (const inst of this._foliageInstanced) {
      inst.visible = showFoliage;
    }
  }

  _applyState() {
    const isCritic = this.renderStyle === 'critic-mask';
    const isSketch = this.renderStyle === 'sketch';

    this.group.visible = this.visible && !isCritic;
    if (!this.group.visible) return;

    for (const m of this._coreMeshes) {
      m.material = isSketch ? m.userData.sketchMat : m.userData.realisticMat;
      m.castShadow = !isSketch;
    }
    for (const e of this._sketchEdges) {
      e.visible = isSketch;
    }
    for (const t of this._trellisInstanced) {
      t.visible = !isSketch;
    }
    for (const inst of this._foliageInstanced) {
      inst.visible = !isSketch && this.opacity >= 0.12;
    }
    this._applyOpacity();
  }

  getMetrics() {
    return {
      ...(this._metrics || { heightM: this.height, widthM: this.width }),
      visible: this.visible,
    };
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
    if (this._textures) {
      this._textures.map?.dispose();
      this._textures.bumpMap?.dispose();
      this._textures.roughnessMap?.dispose();
      this._textures = null;
    }
    this._coreMeshes = [];
    this._sketchEdges = [];
    this._realisticMats = [];
    this._sketchMats = [];
    this._foliageInstanced = [];
    this._trellisInstanced = [];
  }

  dispose() {
    this.clear();
  }
}

export default VineBorderFence;
