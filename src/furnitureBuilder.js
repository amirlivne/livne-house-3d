import * as THREE from 'three';

/**
 * Helper to extrude a 2D world [x, z] polygon upward along +Y [0..height].
 */
function extrudeXZPolygon(pointsXZ, height) {
  if (!Array.isArray(pointsXZ) || pointsXZ.length < 3 || height <= 0.001) return null;
  const clean = [];
  for (const pt of pointsXZ) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const x = Number(pt[0]);
    const z = Number(pt[1]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    if (clean.length > 0 && Math.hypot(x - clean[clean.length - 1][0], z - clean[clean.length - 1][1]) < 1e-4) {
      continue;
    }
    clean.push([x, z]);
  }
  if (clean.length >= 2 && Math.hypot(clean[0][0] - clean[clean.length - 1][0], clean[0][1] - clean[clean.length - 1][1]) < 1e-4) {
    clean.pop();
  }
  if (clean.length < 3) return null;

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
  geo.computeVertexNormals();
  return geo;
}

/**
 * Inwardly offsets a simple rectilinear or convex XZ polygon by `inset` meters,
 * or returns a wall-side backrest strip along edges where polygon vertices form outer walls.
 */
function computePolygonBounds(poly) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of poly) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ, w: maxX - minX, d: maxZ - minZ, cx: (minX + maxX) * 0.5, cz: (minZ + maxZ) * 0.5 };
}

/**
 * Procedural 3D Architectural Furniture Builder consuming `plan.furniture[]`.
 * Cohesive warm modern Israeli villa styling; supports Realistic, Sketch (EdgesGeometry),
 * global 3D Opacity/X-Ray, and cleanly hides in `critic-mask`.
 */
export class FurnitureBuilder {
  constructor(materialLib) {
    this.materialLib = materialLib;
    this.root = new THREE.Group();
    this.root.name = 'furnitureRoot';

    this.floorContainers = {
      1: new THREE.Group(),
      2: new THREE.Group(),
    };
    this.floorContainers[1].name = 'furnitureFloor1';
    this.floorContainers[2].name = 'furnitureFloor2';
    this.root.add(this.floorContainers[1], this.floorContainers[2]);

    this.visible = true;
    this.renderMode = 'realistic';
    this.managedMeshes = [];
    this.sketchEdges = [];
    this.floorElevations = { 1: 0, 2: 3.5 };
  }

  attachTo(parentGroup) {
    if (this.floorContainers[1].parent !== parentGroup) {
      parentGroup.add(this.floorContainers[1]);
    }
  }

  attachFloorGroups(floor1Parent, floor2Parent) {
    if (floor1Parent && this.floorContainers[1].parent !== floor1Parent) {
      floor1Parent.add(this.floorContainers[1]);
    }
    if (floor2Parent && this.floorContainers[2].parent !== floor2Parent) {
      floor2Parent.add(this.floorContainers[2]);
    }
  }

  clear() {
    for (const grp of Object.values(this.floorContainers)) {
      while (grp.children.length > 0) {
        const child = grp.children[0];
        grp.remove(child);
        child.traverse((obj) => {
          if (obj.geometry) obj.geometry.dispose();
        });
      }
    }
    this.managedMeshes = [];
    this.sketchEdges = [];
  }

  _addPart(parent, geo, x, y, z, materialKey, {
    castShadow = true,
    receiveShadow = true,
    addEdges = true,
    edgeThreshold = 26,
    rotX = 0,
    rotY = 0,
    rotZ = 0,
  } = {}) {
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial(materialKey, this.renderMode));
    mesh.position.set(x, y, z);
    if (rotX || rotY || rotZ) mesh.rotation.set(rotX, rotY, rotZ);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.userData.materialKey = materialKey;
    parent.add(mesh);
    this.managedMeshes.push(mesh);

    if (addEdges) {
      const eGeo = new THREE.EdgesGeometry(geo, edgeThreshold);
      const lines = new THREE.LineSegments(eGeo, this.materialLib.sketchLineMaterial);
      lines.visible = this.renderMode === 'sketch';
      lines.raycast = () => {};
      lines.renderOrder = 2;
      mesh.add(lines);
      this.sketchEdges.push(lines);
    }
    return mesh;
  }

  build(planData) {
    this.clear();
    this.floorElevations = { 1: 0, 2: 3.5 };
    if (Array.isArray(planData?.meta?.floors)) {
      for (const f of planData.meta.floors) {
        const lvl = f.level ?? (f.id === 'floor2' ? 2 : 1);
        if (Number.isFinite(f.elevation)) {
          this.floorElevations[lvl] = Number(f.elevation);
        }
      }
    }

    const items = Array.isArray(planData?.furniture) ? planData.furniture : [];
    for (const item of items) {
      if (!item || !item.kind) continue;
      this._buildItem(item);
    }

    // Also render non-paver outdoorFeatures[] (e.g. v6 NW BBQ/outdoor kitchen, NW storage shed/workshop)
    const outdoorItems = Array.isArray(planData?.outdoorFeatures) ? planData.outdoorFeatures : [];
    for (const feat of outdoorItems) {
      if (!feat || !feat.kind) continue;
      const k = String(feat.kind).toLowerCase();
      if (k === 'stepping_stone' || k === 'paver' || k === 'patio_pad') continue;
      this._buildItem(feat);
    }

    this.applyRenderMode(this.renderMode);
    this.setVisible(this.visible);
  }

  _getItemFloor(item) {
    if (item.floor === 2 || item.floor === '2' || item.floor === 'floor2') return 2;
    const rawY = Number.isFinite(item.baseY) ? item.baseY : item.yBase;
    if (Number.isFinite(rawY) && rawY >= 2.5) return 2;
    return 1;
  }

  _getItemBaseY(item) {
    if (Number.isFinite(item.baseY)) return Number(item.baseY);
    if (Number.isFinite(item.yBase)) return Number(item.yBase);
    const fl = this._getItemFloor(item);
    return this.floorElevations[fl] ?? 0;
  }

  _getItemContainer(item) {
    const fl = this._getItemFloor(item);
    return this.floorContainers[fl] || this.floorContainers[1];
  }

  _createLocalGroup(item) {
    const g = new THREE.Group();
    g.name = item.id || item.kind;
    const [cx, cz] = Array.isArray(item.center) ? item.center : [0, 0];
    const baseY = this._getItemBaseY(item);
    // rotationDeg: clockwise in top-down XZ plan -> negative Y rotation in Three.js
    const rotRad = -((Number(item.rotationDeg) || 0) * Math.PI) / 180;
    g.position.set(cx, baseY, cz);
    g.rotation.y = rotRad;
    this._getItemContainer(item).add(g);
    return g;
  }

  _buildItem(item) {
    const kind = String(item.kind).toLowerCase();
    const w = Math.max(0.15, Number(item.width) || 0.8);
    const d = Math.max(0.15, Number(item.depth) || 0.8);
    const h = Math.max(0.1, Number(item.height) || 0.75);

    switch (kind) {
      case 'l_sofa':
        return this._buildLSofa(item, w, d, h);
      case 'coffee_table':
        return this._buildCoffeeTable(item, w, d, h);
      case 'armchair':
        return this._buildArmchair(item, w, d, h);
      case 'tv_console':
        return this._buildTvConsole(item, w, d, h);
      case 'dining_table':
        return this._buildDiningTable(item, w, d, h);
      case 'chair':
        return this._buildChair(item, w, d, h);
      case 'kitchen_counter':
        return this._buildKitchenCounter(item, w, d, h);
      case 'kitchen_island':
        return this._buildKitchenIsland(item, w, d, h);
      case 'bar_stool':
        return this._buildBarStool(item, w, d, h);
      case 'fridge':
        return this._buildFridge(item, w, d, h);
      case 'cooktop':
        return this._buildCooktop(item, w, d, h);
      case 'sink':
        return this._buildSink(item, w, d, h);
      case 'double_bed':
        return this._buildBed(item, w, d, h, true);
      case 'single_bed':
        return this._buildBed(item, w, d, h, false);
      case 'nightstand':
        return this._buildNightstand(item, w, d, h);
      case 'wardrobe':
        return this._buildWardrobe(item, w, d, h);
      case 'toilet':
        return this._buildToilet(item, w, d, h);
      case 'vanity':
        return this._buildVanity(item, w, d, h);
      case 'shower':
        return this._buildShower(item, w, d, h);
      case 'washer_dryer':
        return this._buildWasherDryer(item, w, d, h);
      case 'desk':
        return this._buildDesk(item, w, d, h);
      case 'sofa':
        return this._buildLSofa({ ...item, polygon: null }, w, d, h);
      case 'bench':
      case 'built_in_bench':
        return this._buildBench(item, w, d, h);
      case 'bathtub':
      case 'tub':
        return this._buildBathtub(item, w, d, h);
      case 'outdoor_bbq_kitchen':
      case 'outdoor_kitchen':
      case 'bbq_kitchen':
      case 'bbq':
        return this._buildOutdoorBbqKitchen(item, w, d, h);
      case 'nw_storage_shed':
      case 'storage_shed':
      case 'workshop_shed':
      case 'shed':
        return this._buildNwStorageShed(item, w, d, h);
      case 'stepping_stone':
      case 'paver':
        return this._buildSteppingStone(item, w, d, h);
      default: {
        // Clean generic fallback box so unknown future kinds still render accurately
        const g = this._createLocalGroup(item);
        this._addPart(g, new THREE.BoxGeometry(w, h, d), 0, h * 0.5, 0, 'furn_wood_oak');
      }
    }
  }

  _buildLSofa(item, w, d, h) {
    const seatH = Math.min(0.43, h * 0.54);
    const baseH = 0.14;
    const cushionH = seatH - baseH;
    const backH = Math.max(0.32, h - seatH);
    const backT = 0.2;

    if (Array.isArray(item.polygon) && item.polygon.length >= 4) {
      const g = new THREE.Group();
      g.name = item.id || 'l_sofa';
      g.position.y = this._getItemBaseY(item);
      this._getItemContainer(item).add(g);

      // Subtle dark recessed plinth base
      const plinthGeo = extrudeXZPolygon(item.polygon, baseH);
      this._addPart(g, plinthGeo, 0, 0.04, 0, 'furn_wood_walnut');

      // Plush linen seat deck following exact L-polygon
      const seatGeo = extrudeXZPolygon(item.polygon, cushionH);
      this._addPart(g, seatGeo, 0, 0.04 + baseH, 0, 'furn_linen');

      // Detect outer two longest perimeter edges lying on the bounding-box exterior for sleek backrest + cushions
      const poly = item.polygon;
      const bounds = computePolygonBounds(poly);
      const tol = 0.08;
      const isOuterBboxEdge = (a, b) =>
        (Math.abs(a[0] - bounds.minX) < tol && Math.abs(b[0] - bounds.minX) < tol) ||
        (Math.abs(a[0] - bounds.maxX) < tol && Math.abs(b[0] - bounds.maxX) < tol) ||
        (Math.abs(a[1] - bounds.minZ) < tol && Math.abs(b[1] - bounds.minZ) < tol) ||
        (Math.abs(a[1] - bounds.maxZ) < tol && Math.abs(b[1] - bounds.maxZ) < tol);

      const edges = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len > 0.25) edges.push({ a, b, len, outer: isOuterBboxEdge(a, b) });
      }
      const outerEdges = edges.filter((e) => e.outer);
      const candidates = outerEdges.length >= 2 ? outerEdges : edges;
      candidates.sort((e1, e2) => e2.len - e1.len);

      for (const edge of candidates.slice(0, 2)) {
        const mx = (edge.a[0] + edge.b[0]) * 0.5;
        const mz = (edge.a[1] + edge.b[1]) * 0.5;
        const dx = edge.b[0] - edge.a[0];
        const dz = edge.b[1] - edge.a[1];
        const len = edge.len;
        const angleY = Math.atan2(-dz, dx);

        // Determine inward normal pointing toward polygon centroid
        let nx = -dz / len;
        let nz = dx / len;
        if (nx * (bounds.cx - mx) + nz * (bounds.cz - mz) < 0) {
          nx = -nx;
          nz = -nz;
        }

        const bx = mx + nx * (backT * 0.5);
        const bz = mz + nz * (backT * 0.5);
        this._addPart(
          g,
          new THREE.BoxGeometry(len - 0.04, backH, backT),
          bx,
          0.04 + seatH + backH * 0.5,
          bz,
          'furn_linen',
          { rotY: angleY }
        );

        // Soft accent back cushions along each sofa wing
        const cushionCount = Math.max(2, Math.round(len / 0.78));
        const cw = (len - 0.28) / cushionCount - 0.05;
        for (let c = 0; c < cushionCount; c++) {
          const frac = -0.5 + (c + 0.5) / cushionCount;
          const cx = mx + dx * frac * 0.88 + nx * (backT + 0.08);
          const cz = mz + dz * frac * 0.88 + nz * (backT + 0.08);
          this._addPart(
            g,
            new THREE.BoxGeometry(Math.max(0.32, cw), backH * 0.78, 0.14),
            cx,
            0.04 + seatH + backH * 0.42,
            cz,
            c % 2 === 0 ? 'furn_linen_accent' : 'furn_linen',
            { rotY: angleY, addEdges: false }
          );
        }
      }
      return;
    }

    // Rectangular sofa fallback
    const g = this._createLocalGroup(item);
    this._addPart(g, new THREE.BoxGeometry(w, baseH, d), 0, 0.04 + baseH * 0.5, 0, 'furn_wood_walnut');
    this._addPart(g, new THREE.BoxGeometry(w - 0.04, cushionH, d - 0.04), 0, 0.04 + baseH + cushionH * 0.5, 0, 'furn_linen');
    this._addPart(g, new THREE.BoxGeometry(w, backH, backT), 0, 0.04 + seatH + backH * 0.5, -d * 0.5 + backT * 0.5, 'furn_linen');
    this._addPart(g, new THREE.BoxGeometry(0.16, backH * 0.6, d), -w * 0.5 + 0.08, 0.04 + seatH + backH * 0.3, 0, 'furn_linen');
    this._addPart(g, new THREE.BoxGeometry(0.16, backH * 0.6, d), w * 0.5 - 0.08, 0.04 + seatH + backH * 0.3, 0, 'furn_linen');
  }

  _buildCoffeeTable(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const topT = 0.04;
    const legH = Math.max(0.12, h - topT);
    const isOval = item.shape === 'oval' || Math.abs(w - d) < Math.max(w, d) * 0.45;

    if (isOval) {
      const topGeo = new THREE.CylinderGeometry(0.5, 0.5, topT, 24);
      topGeo.scale(w, 1, d);
      this._addPart(g, topGeo, 0, legH + topT * 0.5, 0, 'furn_wood_oak', { edgeThreshold: 35 });

      // Sculptural crossed base / 4 slim legs
      const lx = w * 0.28;
      const lz = d * 0.28;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          this._addPart(
            g,
            new THREE.CylinderGeometry(0.018, 0.014, legH, 8),
            sx * lx,
            legH * 0.5,
            sz * lz,
            'furn_metal_dark',
            { addEdges: false }
          );
        }
      }
    } else {
      this._addPart(g, new THREE.BoxGeometry(w, topT, d), 0, legH + topT * 0.5, 0, 'furn_wood_oak');
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          this._addPart(
            g,
            new THREE.CylinderGeometry(0.018, 0.014, legH, 8),
            sx * (w * 0.42),
            legH * 0.5,
            sz * (d * 0.42),
            'furn_metal_dark',
            { addEdges: false }
          );
        }
      }
    }
  }

  _buildArmchair(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const legH = 0.16;
    const seatT = 0.22;
    const seatTop = legH + seatT;
    const backH = Math.max(0.32, h - seatTop);
    const armH = backH * 0.55;

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this._addPart(
          g,
          new THREE.CylinderGeometry(0.018, 0.013, legH, 8),
          sx * (w * 0.38),
          legH * 0.5,
          sz * (d * 0.36),
          'furn_wood_walnut',
          { addEdges: false }
        );
      }
    }
    this._addPart(g, new THREE.BoxGeometry(w - 0.04, seatT, d - 0.04), 0, legH + seatT * 0.5, 0, 'furn_linen_accent');
    this._addPart(g, new THREE.BoxGeometry(w, backH, 0.16), 0, seatTop + backH * 0.5, -d * 0.5 + 0.08, 'furn_linen_accent');
    this._addPart(g, new THREE.BoxGeometry(0.12, armH, d * 0.88), -w * 0.5 + 0.06, seatTop + armH * 0.5, 0.04, 'furn_linen_accent');
    this._addPart(g, new THREE.BoxGeometry(0.12, armH, d * 0.88), w * 0.5 - 0.06, seatTop + armH * 0.5, 0.04, 'furn_linen_accent');
  }

  _buildTvConsole(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const consoleH = Math.min(0.52, h);
    const legH = 0.12;
    const bodyH = consoleH - legH;

    this._addPart(g, new THREE.BoxGeometry(w, bodyH, d), 0, legH + bodyH * 0.5, 0, 'furn_wood_walnut');
    this._addPart(g, new THREE.BoxGeometry(w + 0.01, 0.025, d + 0.01), 0, consoleH + 0.012, 0, 'furn_stone_counter');
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this._addPart(
          g,
          new THREE.BoxGeometry(0.03, legH, 0.03),
          sx * (w * 0.44),
          legH * 0.5,
          sz * (d * 0.38),
          'furn_metal_dark',
          { addEdges: false }
        );
      }
    }

    // Wall-mounted sleek modern OLED TV above console
    const tvW = Math.min(1.55, w * 0.72);
    const tvH = tvW * 0.56;
    const tvY = consoleH + 0.24 + tvH * 0.5;
    this._addPart(g, new THREE.BoxGeometry(tvW, tvH, 0.035), 0, tvY, -d * 0.32, 'furn_glass_dark');
  }

  _buildDiningTable(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const topT = 0.045;
    const legH = Math.max(0.5, h - topT);

    this._addPart(g, new THREE.BoxGeometry(w, topT, d), 0, legH + topT * 0.5, 0, 'furn_wood_oak');
    const lx = Math.max(0.25, w * 0.42);
    const lz = Math.max(0.2, d * 0.38);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this._addPart(
          g,
          new THREE.BoxGeometry(0.055, legH, 0.055),
          sx * lx,
          legH * 0.5,
          sz * lz,
          'furn_wood_oak'
        );
      }
    }
  }

  _buildChair(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const seatH = 0.46;
    const seatT = 0.045;
    const backH = Math.max(0.32, h - seatH);

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this._addPart(
          g,
          new THREE.CylinderGeometry(0.015, 0.012, seatH - seatT, 6),
          sx * (w * 0.4),
          (seatH - seatT) * 0.5,
          sz * (d * 0.38),
          'furn_wood_oak',
          { addEdges: false }
        );
      }
    }
    this._addPart(g, new THREE.BoxGeometry(w, seatT, d), 0, seatH - seatT * 0.5, 0, 'furn_linen');
    this._addPart(g, new THREE.BoxGeometry(w * 0.96, backH, 0.04), 0, seatH + backH * 0.5, -d * 0.5 + 0.025, 'furn_wood_oak');
  }

  _buildKitchenCounter(item, w, d, h) {
    const counterH = Number(item.height) || 0.9;
    const toeH = 0.1;
    const topT = 0.04;
    const bodyH = Math.max(0.2, counterH - toeH - topT);

    if (Array.isArray(item.polygon) && item.polygon.length >= 3) {
      const g = new THREE.Group();
      g.name = item.id || 'kitchen_counter';
      g.position.y = this._getItemBaseY(item);
      this._getItemContainer(item).add(g);

      const toeGeo = extrudeXZPolygon(item.polygon, toeH);
      this._addPart(g, toeGeo, 0, 0, 0, 'furn_metal_dark', { addEdges: false });

      const bodyGeo = extrudeXZPolygon(item.polygon, bodyH);
      this._addPart(g, bodyGeo, 0, toeH, 0, 'furn_cabinet');

      const topGeo = extrudeXZPolygon(item.polygon, topT);
      this._addPart(g, topGeo, 0, toeH + bodyH, 0, 'furn_stone_counter');
      return;
    }

    const g = this._createLocalGroup(item);
    this._addPart(g, new THREE.BoxGeometry(w - 0.04, toeH, d - 0.06), 0, toeH * 0.5, 0, 'furn_metal_dark', { addEdges: false });
    this._addPart(g, new THREE.BoxGeometry(w, bodyH, d), 0, toeH + bodyH * 0.5, 0, 'furn_cabinet');
    this._addPart(g, new THREE.BoxGeometry(w + 0.015, topT, d + 0.015), 0, toeH + bodyH + topT * 0.5, 0, 'furn_stone_counter');
  }

  _buildKitchenIsland(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const islandH = Number(item.height) || 0.9;
    const toeH = 0.09;
    const topT = 0.045;
    const bodyH = Math.max(0.3, islandH - toeH - topT);

    this._addPart(g, new THREE.BoxGeometry(w - 0.08, toeH, d - 0.14), 0, toeH * 0.5, 0, 'furn_metal_dark', { addEdges: false });
    // Warm wood base with subtle seating overhang
    this._addPart(g, new THREE.BoxGeometry(w - 0.04, bodyH, d - 0.12), 0, toeH + bodyH * 0.5, 0, 'furn_wood_oak');
    // Sleek quartz stone countertop
    this._addPart(g, new THREE.BoxGeometry(w, topT, d), 0, toeH + bodyH + topT * 0.5, 0, 'furn_stone_counter');
  }

  _buildBarStool(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const seatH = Math.min(0.68, Number(item.height) || 0.66);
    const r = Math.min(w, d) * 0.46;

    // Slim dark architectural frame legs
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this._addPart(
          g,
          new THREE.CylinderGeometry(0.011, 0.011, seatH - 0.05, 6),
          sx * (r * 0.62),
          (seatH - 0.05) * 0.5,
          sz * (r * 0.62),
          'furn_metal_dark',
          { addEdges: false }
        );
      }
    }
    // Footrest ring
    this._addPart(g, new THREE.BoxGeometry(r * 1.25, 0.016, r * 1.25), 0, 0.22, 0, 'furn_metal_dark', { addEdges: false });
    // Cushioned round/squircle seat
    this._addPart(g, new THREE.CylinderGeometry(r, r * 0.92, 0.055, 16), 0, seatH - 0.025, 0, 'furn_linen_accent', { edgeThreshold: 35 });
    // Low curved backrest lip
    this._addPart(g, new THREE.BoxGeometry(r * 1.5, 0.14, 0.035), 0, seatH + 0.07, -r * 0.82, 'furn_wood_oak');
  }

  _buildFridge(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const fridgeH = Math.max(1.8, Number(item.height) || 2.0);
    // Main brushed stainless cabinet
    this._addPart(g, new THREE.BoxGeometry(w, fridgeH, d), 0, fridgeH * 0.5, 0, 'furn_stainless');
    // Subtle French-door vertical seam + slim handles on front face (+Z)
    this._addPart(g, new THREE.BoxGeometry(0.012, fridgeH * 0.92, 0.01), 0, fridgeH * 0.5, d * 0.5 + 0.004, 'furn_metal_dark', { addEdges: false });
    this._addPart(g, new THREE.BoxGeometry(0.018, 0.55, 0.032), -0.045, fridgeH * 0.64, d * 0.5 + 0.018, 'furn_metal_dark', { addEdges: false });
    this._addPart(g, new THREE.BoxGeometry(0.018, 0.55, 0.032), 0.045, fridgeH * 0.64, d * 0.5 + 0.018, 'furn_metal_dark', { addEdges: false });
  }

  _buildCooktop(item, w, d, _h) {
    const g = this._createLocalGroup(item);
    const surfaceY = Number(item.elevation ?? 0.905);
    this._addPart(g, new THREE.BoxGeometry(w, 0.014, d), 0, surfaceY + 0.007, 0, 'furn_glass_dark');
    // 4 subtle induction burner rings
    for (const sx of [-0.24, 0.24]) {
      for (const sz of [-0.22, 0.22]) {
        const ringR = Math.min(w, d) * 0.16;
        this._addPart(
          g,
          new THREE.CylinderGeometry(ringR, ringR, 0.004, 16),
          sx * w,
          surfaceY + 0.016,
          sz * d,
          'furn_metal_dark',
          { addEdges: false, castShadow: false }
        );
      }
    }
  }

  _buildSink(item, w, d, _h) {
    const g = this._createLocalGroup(item);
    const surfaceY = Number(item.elevation ?? 0.905);
    // Stainless basin rim + recessed dark interior
    this._addPart(g, new THREE.BoxGeometry(w, 0.015, d), 0, surfaceY + 0.006, 0, 'furn_stainless');
    this._addPart(g, new THREE.BoxGeometry(w * 0.84, 0.01, d * 0.78), 0, surfaceY + 0.012, 0.02, 'furn_metal_dark', { addEdges: false });
    // Sleek gooseneck faucet
    this._addPart(g, new THREE.CylinderGeometry(0.014, 0.016, 0.26, 8), 0, surfaceY + 0.14, -d * 0.42, 'furn_stainless', { addEdges: false });
    this._addPart(g, new THREE.BoxGeometry(0.022, 0.022, 0.15), 0, surfaceY + 0.26, -d * 0.28, 'furn_stainless', { addEdges: false });
  }

  _buildBed(item, w, d, h, isDouble) {
    const g = this._createLocalGroup(item);
    const baseH = 0.26;
    const mattH = 0.24;
    const headH = Math.max(0.95, Number(item.height) || 1.05);

    // Warm oak bed frame + headboard at -Z
    this._addPart(g, new THREE.BoxGeometry(w, baseH, d), 0, baseH * 0.5, 0, 'furn_wood_oak');
    this._addPart(g, new THREE.BoxGeometry(w + 0.06, headH, 0.08), 0, headH * 0.5, -d * 0.5 + 0.04, 'furn_linen_accent');

    // Crisp white mattress
    const mW = w - 0.06;
    const mD = d - 0.12;
    this._addPart(g, new THREE.BoxGeometry(mW, mattH, mD), 0, baseH + mattH * 0.5, 0.03, 'furn_bed_sheet');

    // Folded soft duvet cover over lower 68% of bed
    const duvetD = mD * 0.66;
    this._addPart(
      g,
      new THREE.BoxGeometry(mW + 0.02, mattH * 0.55, duvetD),
      0,
      baseH + mattH * 0.78,
      mD * 0.5 - duvetD * 0.5 + 0.04,
      'furn_bed_duvet'
    );

    // Plump pillows near headboard
    const pillowCount = isDouble ? 2 : 1;
    const pW = isDouble ? mW * 0.42 : mW * 0.68;
    for (let i = 0; i < pillowCount; i++) {
      const px = isDouble ? (i === 0 ? -mW * 0.24 : mW * 0.24) : 0;
      this._addPart(
        g,
        new THREE.BoxGeometry(pW, 0.14, 0.38),
        px,
        baseH + mattH + 0.06,
        -d * 0.5 + 0.32,
        'furn_bed_sheet',
        { addEdges: false }
      );
    }
  }

  _buildNightstand(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const nsH = Math.min(0.56, Number(item.height) || 0.5);
    this._addPart(g, new THREE.BoxGeometry(w, nsH - 0.08, d), 0, 0.08 + (nsH - 0.08) * 0.5, 0, 'furn_wood_oak');
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this._addPart(
          g,
          new THREE.BoxGeometry(0.025, 0.08, 0.025),
          sx * (w * 0.4),
          0.04,
          sz * (d * 0.38),
          'furn_metal_dark',
          { addEdges: false }
        );
      }
    }
    // Minimalist bedside lamp
    this._addPart(g, new THREE.CylinderGeometry(0.04, 0.055, 0.14, 10), 0, nsH + 0.07, 0, 'furn_ceramic', { addEdges: false });
    this._addPart(g, new THREE.CylinderGeometry(0.09, 0.11, 0.15, 12), 0, nsH + 0.2, 0, 'furn_linen', { addEdges: false });
  }

  _buildWardrobe(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const wardH = Math.max(2.1, Math.min(2.6, Number(item.height) || 2.4));
    this._addPart(g, new THREE.BoxGeometry(w, wardH, d), 0, wardH * 0.5, 0, 'furn_cabinet');

    // Vertical door panel reveals & slim warm-oak handles on front face (+Z)
    const doors = w < 0.78 ? 1 : Math.max(2, Math.round(w / 0.55));
    const doorW = w / doors;
    for (let i = 1; i < doors; i++) {
      const gx = -w * 0.5 + i * doorW;
      this._addPart(g, new THREE.BoxGeometry(0.008, wardH - 0.06, 0.008), gx, wardH * 0.5, d * 0.5 + 0.003, 'furn_metal_dark', { addEdges: false });
    }
    for (let i = 0; i < doors; i++) {
      const hx = -w * 0.5 + (i + 0.5) * doorW + (i % 2 === 0 ? doorW * 0.34 : -doorW * 0.34);
      this._addPart(g, new THREE.BoxGeometry(0.015, 0.42, 0.022), hx, 1.15, d * 0.5 + 0.012, 'furn_wood_oak', { addEdges: false });
    }
  }

  _buildToilet(item, w, d, _h) {
    const g = this._createLocalGroup(item);
    // Wall-hung ceramic bowl + concealed cistern ledge
    this._addPart(g, new THREE.BoxGeometry(w * 0.95, 0.95, d * 0.24), 0, 0.475, -d * 0.38, 'furn_ceramic');
    this._addPart(g, new THREE.CylinderGeometry(w * 0.44, w * 0.36, 0.28, 14), 0, 0.28, d * 0.1, 'furn_ceramic', { edgeThreshold: 35 });
    this._addPart(g, new THREE.CylinderGeometry(w * 0.45, w * 0.45, 0.03, 14), 0, 0.435, d * 0.1, 'furn_ceramic', { addEdges: false });
  }

  _buildVanity(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const vanH = Number(item.height) || 0.85;
    const cabH = 0.48;
    const baseY = vanH - cabH - 0.03;

    // Floating warm oak cabinet + crisp ceramic countertop + basin + mirror
    this._addPart(g, new THREE.BoxGeometry(w, cabH, d), 0, baseY + cabH * 0.5, 0, 'furn_wood_oak');
    this._addPart(g, new THREE.BoxGeometry(w + 0.01, 0.03, d + 0.01), 0, vanH - 0.015, 0, 'furn_ceramic');
    this._addPart(g, new THREE.BoxGeometry(Math.min(0.5, w * 0.55), 0.08, Math.min(0.34, d * 0.65)), 0, vanH + 0.04, 0.02, 'furn_ceramic');
    this._addPart(g, new THREE.CylinderGeometry(0.012, 0.014, 0.14, 8), 0, vanH + 0.08, -d * 0.34, 'furn_stainless', { addEdges: false });
    // Sleek mirror above vanity
    this._addPart(g, new THREE.BoxGeometry(w * 0.86, 0.78, 0.02), 0, vanH + 0.58, -d * 0.46, 'furn_mirror', { castShadow: false });
  }

  _buildShower(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const glassH = Math.min(2.1, Number(item.height) || 2.05);
    // Low stone shower floor tray
    this._addPart(g, new THREE.BoxGeometry(w, 0.035, d), 0, 0.018, 0, 'furn_stone_counter');
    // Frameless glass partition panel along front/open edge (+Z)
    this._addPart(g, new THREE.BoxGeometry(w * 0.65, glassH, 0.014), -w * 0.17, 0.035 + glassH * 0.5, d * 0.5 - 0.02, 'glass', {
      castShadow: false,
      receiveShadow: false,
      addEdges: true,
    });
    // Slim chrome shower column + rain head
    this._addPart(g, new THREE.CylinderGeometry(0.012, 0.012, 1.35, 8), 0, 1.45, -d * 0.46, 'furn_stainless', { addEdges: false });
    this._addPart(g, new THREE.CylinderGeometry(0.11, 0.11, 0.016, 14), 0, 2.1, -d * 0.28, 'furn_stainless', { addEdges: false });
  }

  _buildWasherDryer(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const machH = Number(item.height) || 0.85;
    const isPair = w >= 1.05;
    const count = isPair ? 2 : 1;
    const unitW = isPair ? w * 0.5 - 0.02 : w;

    for (let i = 0; i < count; i++) {
      const ux = isPair ? (i === 0 ? -w * 0.25 : w * 0.25) : 0;
      this._addPart(g, new THREE.BoxGeometry(unitW, machH, d), ux, machH * 0.5, 0, 'furn_ceramic');
      // Dark front-load glass porthole door on +Z face
      const doorGeo = new THREE.CylinderGeometry(unitW * 0.34, unitW * 0.34, 0.025, 16);
      doorGeo.rotateX(Math.PI / 2);
      this._addPart(g, doorGeo, ux, machH * 0.48, d * 0.5 + 0.01, 'furn_glass_dark', { addEdges: false });
    }
  }

  _buildDesk(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const deskH = Number(item.height) || 0.75;
    const topT = 0.035;
    const legH = deskH - topT;
    this._addPart(g, new THREE.BoxGeometry(w, topT, d), 0, legH + topT * 0.5, 0, 'furn_wood_oak');
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this._addPart(
          g,
          new THREE.BoxGeometry(0.035, legH, 0.035),
          sx * (w * 0.45),
          legH * 0.5,
          sz * (d * 0.4),
          'furn_metal_dark',
          { addEdges: false }
        );
      }
    }
  }

  _buildBench(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const benchH = Math.min(0.55, Number(item.height) || 0.45);
    const seatT = 0.06;
    this._addPart(g, new THREE.BoxGeometry(w - 0.04, benchH - seatT, d - 0.04), 0, (benchH - seatT) * 0.5, 0, 'furn_cabinet');
    this._addPart(g, new THREE.BoxGeometry(w, seatT, d), 0, benchH - seatT * 0.5, 0, 'furn_wood_oak');
  }

  _buildBathtub(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const tubH = Math.min(0.62, Number(item.height) || 0.55);
    const rim = 0.07;
    // Outer ceramic tub surround + recessed basin floor
    this._addPart(g, new THREE.BoxGeometry(w, 0.14, d), 0, 0.07, 0, 'furn_ceramic');
    this._addPart(g, new THREE.BoxGeometry(w, tubH - 0.14, rim), 0, 0.14 + (tubH - 0.14) * 0.5, -d * 0.5 + rim * 0.5, 'furn_ceramic');
    this._addPart(g, new THREE.BoxGeometry(w, tubH - 0.14, rim), 0, 0.14 + (tubH - 0.14) * 0.5, d * 0.5 - rim * 0.5, 'furn_ceramic');
    this._addPart(g, new THREE.BoxGeometry(rim, tubH - 0.14, d - rim * 2), -w * 0.5 + rim * 0.5, 0.14 + (tubH - 0.14) * 0.5, 0, 'furn_ceramic');
    this._addPart(g, new THREE.BoxGeometry(rim, tubH - 0.14, d - rim * 2), w * 0.5 - rim * 0.5, 0.14 + (tubH - 0.14) * 0.5, 0, 'furn_ceramic');
    this._addPart(g, new THREE.CylinderGeometry(0.014, 0.016, 0.16, 8), -w * 0.36, tubH + 0.08, 0, 'furn_stainless', { addEdges: false });
  }

  /**
   * Modern Mediterranean Outdoor BBQ & Prep Kitchen Counter (e.g. v6 NW outdoor zone):
   * limestone/concrete base, recessed cedar cabinet doors, thick stone countertop,
   * built-in stainless BBQ grill with hood/grates/knobs, and prep sink with faucet.
   */
  _buildOutdoorBbqKitchen(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const counterH = Math.min(1.0, Math.max(0.82, Number(item.height) || 0.90));
    const topT = 0.055;
    const baseH = counterH - topT;
    const kickH = 0.07;

    // Support L-shaped polygon outdoor kitchen OR standard rectangular counter
    const isLongZ = d > w * 1.15;
    const span = isLongZ ? d : w;
    const depth = isLongZ ? w : d;
    const innerG = new THREE.Group();
    if (isLongZ) {
      innerG.rotation.y = Math.PI / 2;
    }
    g.add(innerG);

    // Recessed concrete toe-kick + masonry body
    this._addPart(innerG, new THREE.BoxGeometry(span - 0.06, kickH, depth - 0.08), 0, kickH * 0.5, 0, 'slab_foundation');
    this._addPart(innerG, new THREE.BoxGeometry(span - 0.04, baseH - kickH, depth - 0.04), 0, kickH + (baseH - kickH) * 0.5, 0, 'wall_exterior');

    // Thick travertine / concrete countertop with subtle overhang
    this._addPart(innerG, new THREE.BoxGeometry(span, topT, depth + 0.03), 0, baseH + topT * 0.5, 0.01, 'furn_stone_counter');

    // Low rear splashback curb along -Z back edge
    this._addPart(innerG, new THREE.BoxGeometry(span, 0.12, 0.045), 0, counterH + 0.06, -depth * 0.5 + 0.025, 'furn_stone_counter');

    // Cedar cabinet doors + dark pulls along the front (+Z) face
    const doorCount = Math.max(2, Math.min(5, Math.round(span / 0.62)));
    const doorW = (span - 0.16) / doorCount - 0.02;
    const doorH = baseH - kickH - 0.14;
    for (let i = 0; i < doorCount; i++) {
      const dx = -span * 0.5 + 0.08 + (i + 0.5) * ((span - 0.16) / doorCount);
      this._addPart(innerG, new THREE.BoxGeometry(doorW, doorH, 0.024), dx, kickH + 0.05 + doorH * 0.5, depth * 0.5 - 0.01, 'pergola_wood');
      this._addPart(innerG, new THREE.BoxGeometry(0.014, 0.12, 0.02), dx + doorW * 0.34, kickH + 0.05 + doorH * 0.72, depth * 0.5 + 0.012, 'furn_metal_dark', { addEdges: false });
    }

    // Built-in Stainless Steel BBQ Grill on left/center-left section
    const grillW = Math.min(0.92, Math.max(0.55, span * 0.34));
    const grillD = Math.min(0.58, depth * 0.72);
    const grillX = span >= 1.6 ? -span * 0.22 : 0;

    // Grill firebox & dark cooking grates
    this._addPart(innerG, new THREE.BoxGeometry(grillW, 0.07, grillD), grillX, counterH + 0.035, 0.02, 'furn_metal_dark');
    const grateCount = Math.max(4, Math.round(grillW / 0.08));
    for (let i = 0; i < grateCount; i++) {
      const gx = grillX - grillW * 0.44 + (i / (grateCount - 1)) * (grillW * 0.88);
      this._addPart(innerG, new THREE.BoxGeometry(0.012, 0.012, grillD * 0.84), gx, counterH + 0.075, 0.02, 'furn_stainless', { addEdges: false });
    }
    // Sloped stainless grill hood/lid + pull handle + control knobs
    this._addPart(innerG, new THREE.BoxGeometry(grillW, 0.24, grillD * 0.62), grillX, counterH + 0.19, -grillD * 0.16, 'furn_stainless');
    this._addPart(innerG, new THREE.BoxGeometry(grillW * 0.98, 0.18, grillD * 0.44), grillX, counterH + 0.15, grillD * 0.16, 'furn_stainless', { rotX: 0.42 });
    this._addPart(innerG, new THREE.BoxGeometry(grillW * 0.72, 0.018, 0.032), grillX, counterH + 0.16, grillD * 0.42, 'furn_metal_dark', { addEdges: false });
    for (let k = 0; k < 4; k++) {
      const kx = grillX - grillW * 0.32 + (k / 3) * (grillW * 0.64);
      const knob = new THREE.CylinderGeometry(0.018, 0.018, 0.022, 10);
      knob.rotateX(Math.PI / 2);
      this._addPart(innerG, knob, kx, baseH - 0.06, depth * 0.5 + 0.006, 'furn_stainless', { addEdges: false });
    }

    // Built-in Prep Sink + Goose-neck Faucet on right side (when counter is wide enough)
    if (span >= 1.5) {
      const sinkW = Math.min(0.52, span * 0.22);
      const sinkD = Math.min(0.42, depth * 0.56);
      const sinkX = span * 0.28;
      this._addPart(innerG, new THREE.BoxGeometry(sinkW, 0.016, sinkD), sinkX, counterH + 0.008, 0.02, 'furn_stainless');
      this._addPart(innerG, new THREE.BoxGeometry(sinkW - 0.05, 0.012, sinkD - 0.05), sinkX, counterH + 0.012, 0.02, 'furn_metal_dark', { addEdges: false });
      // Goose-neck faucet
      this._addPart(innerG, new THREE.CylinderGeometry(0.013, 0.016, 0.26, 8), sinkX, counterH + 0.13, -sinkD * 0.46, 'furn_stainless', { addEdges: false });
      this._addPart(innerG, new THREE.BoxGeometry(0.022, 0.022, 0.15), sinkX, counterH + 0.26, -sinkD * 0.46 + 0.07, 'furn_stainless', { addEdges: false });
    }
  }

  /**
   * Compact Architectural Cedar-Clad Storage Shed / Woodworking Workshop inside v6 NW Zone.
   */
  _buildNwStorageShed(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const shedH = Math.max(1.85, Number(item.height) || 2.15);
    const plinthH = 0.06;
    const wallBaseY = plinthH;
    const frontH = shedH - plinthH;
    const slopeDrop = Math.min(0.24, Math.max(0.10, d * 0.07));
    const backH = Math.max(1.55, frontH - slopeDrop);

    // Concrete foundation plinth
    this._addPart(g, new THREE.BoxGeometry(w + 0.06, plinthH, d + 0.06), 0, plinthH * 0.5, 0, 'slab_foundation');

    // Sloped-top cedar timber body (extruded along X so front +Z is tall, back -Z slopes down)
    const wallShape = new THREE.Shape();
    wallShape.moveTo(-d * 0.5, 0);
    wallShape.lineTo(d * 0.5, 0);
    wallShape.lineTo(d * 0.5, frontH);
    wallShape.lineTo(-d * 0.5, backH);
    wallShape.closePath();
    const wallGeo = new THREE.ExtrudeGeometry(wallShape, { depth: w, bevelEnabled: false, curveSegments: 1 });
    wallGeo.translate(0, 0, -w * 0.5);
    wallGeo.rotateY(-Math.PI / 2);
    wallGeo.computeVertexNormals();
    this._addPart(g, wallGeo, 0, wallBaseY, 0, 'pergola_wood');

    // Dark vertical architectural corner trim posts
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const ch = sz > 0 ? frontH : backH;
        this._addPart(
          g,
          new THREE.BoxGeometry(0.055, ch, 0.055),
          sx * (w * 0.5 - 0.015),
          wallBaseY + ch * 0.5,
          sz * (d * 0.5 - 0.015),
          'railing'
        );
      }
    }

    // Sloped standing-seam anthracite roof with front brow & perimeter overhang
    const overhangSide = 0.12;
    const overhangFront = 0.16;
    const overhangBack = 0.10;
    const roofW = w + overhangSide * 2;
    const roofRun = d + overhangFront + overhangBack;
    const roofSlopeAngle = Math.atan2(frontH - backH, d);
    const roofLen = roofRun / Math.cos(roofSlopeAngle);
    const roofMidZ = (overhangFront - overhangBack) * 0.5;
    const roofMidY = wallBaseY + (frontH + backH) * 0.5 + 0.045;
    this._addPart(
      g,
      new THREE.BoxGeometry(roofW, 0.07, roofLen),
      0,
      roofMidY,
      roofMidZ,
      'railing',
      { rotX: -roofSlopeAngle }
    );

    // Proportional front glazed double doors on +Z face
    const doorTotalW = Math.min(1.52, Math.max(0.88, w * 0.48));
    const doorH = Math.min(frontH - 0.14, 1.92);
    const frontZ = d * 0.5 + 0.012;
    // Outer frame
    this._addPart(g, new THREE.BoxGeometry(doorTotalW + 0.08, doorH + 0.04, 0.045), 0, wallBaseY + (doorH + 0.04) * 0.5, frontZ, 'door_entrance');
    // Left & right door leaves + upper glass panes + dark pull handles
    const leafW = doorTotalW * 0.5 - 0.015;
    for (const side of [-1, 1]) {
      const lx = side * (leafW * 0.5 + 0.008);
      this._addPart(g, new THREE.BoxGeometry(leafW, doorH - 0.02, 0.03), lx, wallBaseY + doorH * 0.5, frontZ + 0.015, 'furn_wood_walnut');
      this._addPart(g, new THREE.BoxGeometry(leafW * 0.68, doorH * 0.36, 0.014), lx, wallBaseY + doorH * 0.72, frontZ + 0.028, 'glass', { castShadow: false, addEdges: false });
      this._addPart(g, new THREE.BoxGeometry(0.018, 0.24, 0.032), side * 0.045, wallBaseY + 0.98, frontZ + 0.04, 'furn_metal_dark', { addEdges: false });
    }

    // Side horizontal workshop window on +X face
    const winW = Math.min(1.1, Math.max(0.6, d * 0.52));
    const winH = 0.52;
    const winY = wallBaseY + Math.min(backH - 0.45, 1.28);
    this._addPart(g, new THREE.BoxGeometry(0.045, winH + 0.06, winW + 0.06), w * 0.5 + 0.01, winY, 0, 'door_entrance');
    this._addPart(g, new THREE.BoxGeometry(0.018, winH, winW), w * 0.5 + 0.025, winY, 0, 'glass', { castShadow: false, addEdges: false });
  }

  _buildSteppingStone(item, w, d, h) {
    const g = this._createLocalGroup(item);
    const thick = Math.max(0.025, Math.min(0.06, Number(item.height) || 0.036));
    if (Array.isArray(item.polygon) && item.polygon.length >= 3) {
      const geo = extrudeXZPolygon(item.polygon, thick);
      if (geo) {
        const mesh = this._addPart(g, geo, -g.position.x, 0, -g.position.z, 'floor_stone_patio', { castShadow: false });
        if (mesh) g.rotation.y = 0;
      }
      return;
    }
    const geo = new THREE.CylinderGeometry(1, 1.03, thick, 20);
    geo.scale(w * 0.5, 1, d * 0.5);
    this._addPart(g, geo, 0, thick * 0.5, 0, 'floor_stone_patio', { castShadow: false });
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    const show = this.renderMode === 'critic-mask' ? false : this.visible;
    this.floorContainers[1].visible = show;
    this.floorContainers[2].visible = show;
  }

  applyRenderMode(mode) {
    this.renderMode = mode;
    const isCritic = mode === 'critic-mask';
    const isSketch = mode === 'sketch';

    this.floorContainers[1].visible = isCritic ? false : this.visible;
    this.floorContainers[2].visible = isCritic ? false : this.visible;
    if (isCritic) return;

    for (const mesh of this.managedMeshes) {
      mesh.material = this.materialLib.getMaterial(mesh.userData.materialKey, mode);
    }
    for (const lines of this.sketchEdges) {
      lines.visible = isSketch;
    }
  }
}
