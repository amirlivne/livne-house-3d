import * as THREE from 'three';
import { resolveSnapshotAssetCandidates } from './planAssets.js';

/**
 * Creates an ExtrudeGeometry from 2D world [x, z] polygon points extruded upward along +Y [0..height].
 * Exact mapping: Shape(x, -z) -> Extrude(depth=height along +Z) -> rotateX(-PI/2) => (x, y, z).
 */
function createExtrudedPolygonGeometry(pointsXZ, height) {
  if (!Array.isArray(pointsXZ) || pointsXZ.length < 3 || height <= 0.0005) {
    return null;
  }

  // Filter out consecutive duplicate points
  const clean = [];
  for (const pt of pointsXZ) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const x = Number(pt[0]);
    const z = Number(pt[1]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    if (clean.length > 0) {
      const prev = clean[clean.length - 1];
      if (Math.hypot(x - prev[0], z - prev[1]) < 1e-4) continue;
    }
    clean.push([x, z]);
  }
  if (clean.length >= 2) {
    const first = clean[0];
    const last = clean[clean.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-4) {
      clean.pop();
    }
  }
  if (clean.length < 3) return null;

  // Verify non-zero signed area
  let area2 = 0;
  for (let i = 0; i < clean.length; i++) {
    const [x1, z1] = clean[i];
    const [x2, z2] = clean[(i + 1) % clean.length];
    area2 += x1 * z2 - x2 * z1;
  }
  if (Math.abs(area2) < 1e-5) return null;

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
 * Helper to create a flat polygon mesh on the XZ plane at y=0 (facing +Y).
 */
function createFlatPolygonGeometry(pointsXZ) {
  if (!Array.isArray(pointsXZ) || pointsXZ.length < 3) return null;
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
  if (clean.length < 3) return null;

  const shape = new THREE.Shape();
  shape.moveTo(clean[0][0], -clean[0][1]);
  for (let i = 1; i < clean.length; i++) {
    shape.lineTo(clean[i][0], -clean[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds and manages the complete Livne House 3D architectural scene graph.
 * Designed cleanly with dedicated groups for Floor 1, future Furniture, and future Floor 2.
 */
export class HouseBuilder {
  constructor(scene, materialLib, renderer) {
    this.scene = scene;
    this.materialLib = materialLib;
    this.renderer = renderer;

    this.root = new THREE.Group();
    this.root.name = 'houseRoot';
    this.scene.add(this.root);

    this.planData = null;
    this.renderMode = 'realistic';
    this.ceilingVisible = false;
    this.doorsOpen = true;
    this.groundVisible = true;
    this.underlayMode = 'none'; // 'cad' | 'colored' | 'none'

    // Tracked collections for instant mode/toggle updates
    this.managedMeshes = [];
    this.sketchEdges = [];
    this.doorPivots = [];
    this.criticOnlyMeshes = [];
    this.hideInCriticMeshes = [];

    this.underlayTextures = { cad: null, colored: null };
    this.underlayMesh = null;

    this.groups = {};
  }

  clear() {
    while (this.root.children.length > 0) {
      const child = this.root.children[0];
      this.root.remove(child);
      child.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
      });
    }
    this.managedMeshes = [];
    this.sketchEdges = [];
    this.doorPivots = [];
    this.criticOnlyMeshes = [];
    this.hideInCriticMeshes = [];
    this.underlayMesh = null;
    this.groups = {};
  }

  /**
   * Registers a mesh with material key, critic role, shadows, and optional crisp Sketch Mode edges.
   */
  _registerMesh(mesh, {
    materialKey,
    criticRole = null,
    castShadow = true,
    receiveShadow = true,
    addSketchEdges = true,
    edgeThreshold = 24,
    hideInCritic = false,
  }) {
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.userData.materialKey = materialKey;
    mesh.userData.criticRole = criticRole;
    mesh.userData.hideInCritic = hideInCritic;

    this.managedMeshes.push(mesh);
    if (hideInCritic) {
      this.hideInCriticMeshes.push(mesh);
    }

    if (addSketchEdges && mesh.geometry) {
      const edgesGeo = new THREE.EdgesGeometry(mesh.geometry, edgeThreshold);
      const edges = new THREE.LineSegments(edgesGeo, this.materialLib.sketchLineMaterial);
      edges.visible = this.renderMode === 'sketch';
      edges.raycast = () => {}; // non-interactive
      edges.renderOrder = 2;
      mesh.add(edges);
      this.sketchEdges.push(edges);
    }

    return mesh;
  }

  /**
   * Builds the entire house geometry from house-plan.json data.
   */
  build(planData) {
    this.clear();
    this.planData = planData;

    const ceilingHeight = planData?.meta?.ceilingHeight ?? 3.0;
    const slabThickness = planData?.meta?.slabThickness ?? 0.15;

    // Clean hierarchical scene graph (ready for Floor 2 & Furniture later)
    const g = {
      ground: new THREE.Group(),
      underlay: new THREE.Group(),
      floors: new THREE.Group(),
      floor1: new THREE.Group(),
      walls: new THREE.Group(),
      lintels: new THREE.Group(),
      openings: new THREE.Group(),
      stairs: new THREE.Group(),
      railings: new THREE.Group(),
      ceiling: new THREE.Group(),
      furniture: new THREE.Group(),
      floor2: new THREE.Group(),
    };
    g.ground.name = 'groundGroup';
    g.underlay.name = 'underlayGroup';
    g.floors.name = 'floorsGroup';
    g.floor1.name = 'floor1Group';
    g.walls.name = 'wallsGroup';
    g.lintels.name = 'lintelsGroup';
    g.openings.name = 'openingsGroup';
    g.stairs.name = 'stairsGroup';
    g.railings.name = 'railingsGroup';
    g.ceiling.name = 'ceilingGroup';
    g.furniture.name = 'furnitureGroup_phase2';
    g.floor2.name = 'floor2Group_phase2';
    g.floor2.position.y = ceilingHeight + 0.16;

    this.root.add(g.ground, g.underlay, g.floors, g.floor1, g.floor2);
    g.floor1.add(g.walls, g.lintels, g.openings, g.stairs, g.railings, g.ceiling, g.furniture);
    this.groups = g;

    this._buildGroundPerimeter(planData);
    this._buildPlanUnderlay(planData);
    this._buildFloorSlabsAndRooms(planData, slabThickness);
    this._buildWallsAndOpenings(planData, ceilingHeight);
    this._buildStairs(planData, ceilingHeight);
    this._buildCeilingSlab(planData, ceilingHeight);

    this.applyDoorsOpenState();
    this.applyRenderMode(this.renderMode);
    this.setCeilingVisible(this.ceilingVisible);
    this.setUnderlayMode(this.underlayMode);
  }

  _buildGroundPerimeter(planData) {
    const wb = planData?.meta?.planImage?.worldBounds || { minX: -12, maxX: 12, minZ: -10, maxZ: 10 };
    const cx = (wb.minX + wb.maxX) * 0.5;
    const cz = (wb.minZ + wb.maxZ) * 0.5;

    const geo = new THREE.PlaneGeometry(260, 260);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial('ground_yard'));
    mesh.position.set(cx, -0.035, cz);
    this._registerMesh(mesh, {
      materialKey: 'ground_yard',
      castShadow: false,
      receiveShadow: true,
      addSketchEdges: false,
      hideInCritic: true,
    });
    this.groups.ground.add(mesh);
  }

  _buildPlanUnderlay(planData) {
    const imgMeta = planData?.meta?.planImage;
    if (!imgMeta) return;

    const wb = imgMeta.worldBounds || {
      minX: -imgMeta.widthMeters / 2,
      maxX: imgMeta.widthMeters / 2,
      minZ: -imgMeta.heightMeters / 2,
      maxZ: imgMeta.heightMeters / 2,
    };

    const width = Number.isFinite(wb.maxX - wb.minX) ? wb.maxX - wb.minX : imgMeta.widthMeters;
    const height = Number.isFinite(wb.maxZ - wb.minZ) ? wb.maxZ - wb.minZ : imgMeta.heightMeters;
    const cx = (wb.minX + wb.maxX) * 0.5;
    const cz = (wb.minZ + wb.maxZ) * 0.5;

    const geo = new THREE.PlaneGeometry(width, height);
    geo.rotateX(-Math.PI / 2);

    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx, 0.004, cz);
    mesh.renderOrder = 1;
    mesh.visible = false;
    mesh.receiveShadow = false;
    mesh.castShadow = false;

    this.underlayMesh = mesh;
    this.groups.underlay.add(mesh);
  }

  /**
   * Preloads CAD and Colored floor plan textures so underlay toggling is instant & synchronous.
   */
  async loadPlanTextures(planData, planBasePath = './plans') {
    const imgMeta = planData?.meta?.planImage;
    if (!imgMeta) return { cad: false, colored: false };

    const loader = new THREE.TextureLoader();
    const maxAniso = this.renderer ? Math.min(16, this.renderer.capabilities.getMaxAnisotropy()) : 8;
    const cacheBust = `?v=${Date.now()}`;

    const loadOne = (url) =>
      new Promise((resolve) => {
        const candidates = resolveSnapshotAssetCandidates(planBasePath, url);
        if (candidates.length === 0) return resolve(null);

        const tryIndex = (idx) => {
          if (idx >= candidates.length) return resolve(null);
          const candidate = candidates[idx];
          const sep = candidate.includes('?') ? '&' : '?';
          const src = /^(data:|blob:)/i.test(candidate) ? candidate : `${candidate}${sep}v=${Date.now()}`;
          loader.load(
            src,
            (tex) => {
              tex.colorSpace = THREE.SRGBColorSpace;
              tex.anisotropy = maxAniso;
              tex.minFilter = THREE.LinearMipmapLinearFilter;
              tex.magFilter = THREE.LinearFilter;
              tex.generateMipmaps = true;
              tex.needsUpdate = true;
              resolve(tex);
            },
            undefined,
            () => tryIndex(idx + 1)
          );
        };

        tryIndex(0);
      });

    const [cadTex, coloredTex] = await Promise.all([
      loadOne(imgMeta.cadUrl),
      loadOne(imgMeta.coloredUrl),
    ]);

    if (this.underlayTextures.cad) this.underlayTextures.cad.dispose();
    if (this.underlayTextures.colored) this.underlayTextures.colored.dispose();

    this.underlayTextures.cad = cadTex;
    this.underlayTextures.colored = coloredTex;
    this.setUnderlayMode(this.underlayMode);

    return { cad: Boolean(cadTex), colored: Boolean(coloredTex) };
  }

  _buildFloorSlabsAndRooms(planData, slabThickness) {
    const indoorPolys = planData?.floorSlab?.indoorPolygons || [];
    const patioPolys = planData?.floorSlab?.patioPolygons || [];

    // Structural foundation slab under indoor footprint: y = [-slabThickness .. 0.000]
    for (const poly of indoorPolys) {
      const geo = createExtrudedPolygonGeometry(poly, slabThickness);
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial('slab_foundation'));
      mesh.position.y = -slabThickness;
      this._registerMesh(mesh, {
        materialKey: 'slab_foundation',
        castShadow: false,
        receiveShadow: true,
        addSketchEdges: true,
        hideInCritic: true,
      });
      this.groups.floors.add(mesh);
    }

    // Outdoor patio slab: y = [-slabThickness .. -0.008]
    for (const poly of patioPolys) {
      const geo = createExtrudedPolygonGeometry(poly, slabThickness - 0.008);
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial('floor_stone_patio'));
      mesh.position.y = -slabThickness;
      this._registerMesh(mesh, {
        materialKey: 'floor_stone_patio',
        castShadow: false,
        receiveShadow: true,
        addSketchEdges: true,
        hideInCritic: true,
      });
      this.groups.floors.add(mesh);
    }

    // Individual Room Floor Finishes at y = 0.0015 (above foundation slab, below 0.004m plan underlay)
    const rooms = planData?.rooms || [];
    for (const room of rooms) {
      if (!Array.isArray(room.polygon) || room.polygon.length < 3) continue;
      const geo = createFlatPolygonGeometry(room.polygon);
      if (!geo) continue;
      const matKey = this.materialLib.getFloorMaterialKey(room.floorMaterial);
      const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial(matKey));
      const isOutdoor = room.floorMaterial === 'stone_patio' || room.floorMaterial === 'grass';
      mesh.position.y = isOutdoor ? -0.004 : 0.0015;
      mesh.userData.roomId = room.id;
      this._registerMesh(mesh, {
        materialKey: matKey,
        castShadow: false,
        receiveShadow: true,
        addSketchEdges: false,
        hideInCritic: true,
      });
      this.groups.floors.add(mesh);
    }
  }

  _buildWallsAndOpenings(planData, defaultHeight) {
    const walls = planData?.walls || [];
    for (const wall of walls) {
      const baseY = wall.baseY ?? 0;
      const wallH = wall.height ?? defaultHeight;
      const matKey = this.materialLib.getWallMaterialKey(wall.type);

      // Case 1: Polygon Wall / Column / Shaft
      if (Array.isArray(wall.polygon) && wall.polygon.length >= 3) {
        const geo = createExtrudedPolygonGeometry(wall.polygon, wallH);
        if (!geo) continue;
        const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial(matKey));
        mesh.position.y = baseY;
        mesh.userData.wallId = wall.id;
        this._registerMesh(mesh, {
          materialKey: matKey,
          criticRole: 'wall',
          castShadow: true,
          receiveShadow: true,
          addSketchEdges: true,
        });
        this.groups.walls.add(mesh);
        continue;
      }

      // Case 2: Straight Wall Segment with Optional Openings
      if (!Array.isArray(wall.start) || !Array.isArray(wall.end)) continue;
      const [x1, z1] = wall.start;
      const [x2, z2] = wall.end;
      const dx = x2 - x1;
      const dz = z2 - z1;
      const length = Math.hypot(dx, dz);
      const thickness = Math.max(0.04, wall.thickness ?? 0.15);
      if (length < 0.005 || wallH < 0.005) continue;

      const angleY = Math.atan2(-dz, dx);

      // Separate local-space groups for wall body, lintels, and openings sharing identical transform
      const wallGroup = new THREE.Group();
      wallGroup.position.set(x1, baseY, z1);
      wallGroup.rotation.y = angleY;
      wallGroup.userData.wallId = wall.id;
      this.groups.walls.add(wallGroup);

      const lintelGroup = new THREE.Group();
      lintelGroup.position.set(x1, baseY, z1);
      lintelGroup.rotation.y = angleY;
      this.groups.lintels.add(lintelGroup);

      const openingGroup = new THREE.Group();
      openingGroup.position.set(x1, baseY, z1);
      openingGroup.rotation.y = angleY;
      this.groups.openings.add(openingGroup);

      const openings = Array.isArray(wall.openings) ? [...wall.openings] : [];
      openings.sort((a, b) => (a.offsetAlongWall ?? 0) - (b.offsetAlongWall ?? 0));

      let cursor = 0;

      for (const op of openings) {
        const rawStart = Math.max(0, Number(op.offsetAlongWall ?? 0));
        const rawWidth = Math.max(0.05, Number(op.width ?? 0.9));
        const oStart = Math.min(length, Math.max(cursor, rawStart));
        const oEnd = Math.min(length, oStart + rawWidth);
        const oW = oEnd - oStart;
        if (oW < 0.04) continue;

        // 1. Solid Pier before opening
        if (oStart - cursor > 0.003) {
          const pierLen = oStart - cursor;
          const pierGeo = new THREE.BoxGeometry(pierLen, wallH, thickness);
          const pierMesh = new THREE.Mesh(pierGeo, this.materialLib.getMaterial(matKey));
          pierMesh.position.set(cursor + pierLen * 0.5, wallH * 0.5, 0);
          this._registerMesh(pierMesh, {
            materialKey: matKey,
            criticRole: 'wall',
            castShadow: true,
            receiveShadow: true,
            addSketchEdges: true,
          });
          wallGroup.add(pierMesh);
        }

        const sillY = Math.min(wallH, Math.max(0, Number(op.sillHeight ?? 0)));
        const opH = Math.min(wallH - sillY, Math.max(0.1, Number(op.height ?? 2.1)));
        const topY = sillY + opH;

        // 2. Solid Sill below window (hidden in critic-mask so cyan opening reads cleanly from BEV)
        if (sillY > 0.005) {
          const sillGeo = new THREE.BoxGeometry(oW, sillY, thickness);
          const sillMesh = new THREE.Mesh(sillGeo, this.materialLib.getMaterial(matKey));
          sillMesh.position.set(oStart + oW * 0.5, sillY * 0.5, 0);
          this._registerMesh(sillMesh, {
            materialKey: matKey,
            criticRole: 'wall',
            castShadow: true,
            receiveShadow: true,
            addSketchEdges: true,
            hideInCritic: true,
          });
          wallGroup.add(sillMesh);
        }

        // 3. Solid Lintel / Header above opening (placed in lintelsGroup so critic-mask BEV reveals cyan opening!)
        const lintelH = wallH - topY;
        if (lintelH > 0.005) {
          const lintelGeo = new THREE.BoxGeometry(oW, lintelH, thickness);
          const lintelMesh = new THREE.Mesh(lintelGeo, this.materialLib.getMaterial(matKey));
          lintelMesh.position.set(oStart + oW * 0.5, topY + lintelH * 0.5, 0);
          this._registerMesh(lintelMesh, {
            materialKey: matKey,
            criticRole: 'wall',
            castShadow: true,
            receiveShadow: true,
            addSketchEdges: true,
            hideInCritic: true,
          });
          lintelGroup.add(lintelMesh);
        }

        // 4. Architectural Opening Assembly (frames, glass, sills, jambs, doors)
        this._buildOpeningAssembly(openingGroup, op, oStart, oW, sillY, opH, thickness);

        cursor = oEnd;
      }

      // Final Solid Pier after last opening
      if (length - cursor > 0.003) {
        const pierLen = length - cursor;
        const pierGeo = new THREE.BoxGeometry(pierLen, wallH, thickness);
        const pierMesh = new THREE.Mesh(pierGeo, this.materialLib.getMaterial(matKey));
        pierMesh.position.set(cursor + pierLen * 0.5, wallH * 0.5, 0);
        this._registerMesh(pierMesh, {
          materialKey: matKey,
          criticRole: 'wall',
          castShadow: true,
          receiveShadow: true,
          addSketchEdges: true,
        });
        wallGroup.add(pierMesh);
      }
    }
  }

  _buildOpeningAssembly(parentGroup, op, oStart, oW, sillY, opH, wallThick) {
    const kind = op.kind || 'door';
    const centerX = oStart + oW * 0.5;
    const centerY = sillY + opH * 0.5;

    // Exact cyan footprint bar visible ONLY in critic-mask mode so BEV alignment sees clean cyan openings
    const criticBarGeo = new THREE.BoxGeometry(oW, Math.max(0.25, opH), wallThick);
    const criticBar = new THREE.Mesh(criticBarGeo, this.materialLib.critic.opening);
    criticBar.position.set(centerX, centerY, 0);
    criticBar.visible = false;
    criticBar.castShadow = false;
    criticBar.receiveShadow = false;
    parentGroup.add(criticBar);
    this.criticOnlyMeshes.push(criticBar);

    const addPart = (geo, x, y, z, materialKey, opts = {}) => {
      const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial(materialKey));
      mesh.position.set(x, y, z);
      this._registerMesh(mesh, {
        materialKey,
        criticRole: 'opening',
        castShadow: opts.castShadow ?? true,
        receiveShadow: opts.receiveShadow ?? true,
        addSketchEdges: opts.addSketchEdges ?? true,
        hideInCritic: opts.hideInCritic ?? true,
      });
      parentGroup.add(mesh);
      return mesh;
    };

    if (kind === 'opening') {
      // Clean open passage / archway with subtle recessed reveal trim
      const trimT = 0.014;
      const trimDepth = wallThick + 0.012;
      addPart(new THREE.BoxGeometry(trimT, opH, trimDepth), oStart + trimT * 0.5, centerY, 0, 'wall_interior', { addSketchEdges: false });
      addPart(new THREE.BoxGeometry(trimT, opH, trimDepth), oStart + oW - trimT * 0.5, centerY, 0, 'wall_interior', { addSketchEdges: false });
      return;
    }

    if (kind === 'window' || kind === 'high_window') {
      const frameFace = 0.045;
      const frameDepth = Math.min(wallThick * 0.58, 0.11);

      // Perimeter dark aluminum frame (4 non-overlapping bars)
      addPart(new THREE.BoxGeometry(oW, frameFace, frameDepth), centerX, sillY + frameFace * 0.5, 0, 'frame_aluminum');
      addPart(new THREE.BoxGeometry(oW, frameFace, frameDepth), centerX, sillY + opH - frameFace * 0.5, 0, 'frame_aluminum');
      const innerH = Math.max(0.05, opH - frameFace * 2);
      addPart(new THREE.BoxGeometry(frameFace, innerH, frameDepth), oStart + frameFace * 0.5, centerY, 0, 'frame_aluminum');
      addPart(new THREE.BoxGeometry(frameFace, innerH, frameDepth), oStart + oW - frameFace * 0.5, centerY, 0, 'frame_aluminum');

      // Mullions for wider windows
      const panes = oW >= 2.1 ? 3 : oW >= 1.1 ? 2 : 1;
      for (let m = 1; m < panes; m++) {
        const mx = oStart + (oW * m) / panes;
        addPart(new THREE.BoxGeometry(0.036, innerH, frameDepth * 0.85), mx, centerY, 0, 'frame_aluminum');
      }

      // Recessed stone window sill cap (skip on floor-to-ceiling windows where sillY <= 0.05)
      if (sillY > 0.05) {
        const sillCapH = 0.028;
        addPart(
          new THREE.BoxGeometry(oW + 0.03, sillCapH, wallThick + 0.045),
          centerX,
          Math.max(0.015, sillY - sillCapH * 0.3),
          0,
          'sill_stone',
          { addSketchEdges: true }
        );
      }

      // Crisp reflective glass pane
      const glassW = Math.max(0.05, oW - frameFace * 2);
      addPart(
        new THREE.BoxGeometry(glassW, innerH, 0.012),
        centerX,
        centerY,
        0,
        'glass',
        { castShadow: false, receiveShadow: false, addSketchEdges: false }
      );
      return;
    }

    if (kind === 'sliding_door') {
      const frameFace = 0.05;
      const frameDepth = Math.min(wallThick * 0.72, 0.14);

      // Outer perimeter track & jambs
      addPart(new THREE.BoxGeometry(oW, 0.02, frameDepth), centerX, sillY + 0.01, 0, 'frame_aluminum');
      addPart(new THREE.BoxGeometry(oW, frameFace, frameDepth), centerX, sillY + opH - frameFace * 0.5, 0, 'frame_aluminum');
      const innerH = Math.max(0.1, opH - frameFace - 0.02);
      const innerCenterY = sillY + 0.02 + innerH * 0.5;
      addPart(new THREE.BoxGeometry(frameFace, innerH, frameDepth), oStart + frameFace * 0.5, innerCenterY, 0, 'frame_aluminum');
      addPart(new THREE.BoxGeometry(frameFace, innerH, frameDepth), oStart + oW - frameFace * 0.5, innerCenterY, 0, 'frame_aluminum');

      // Overlapping sliding glass panels (2 or 3 leaves depending on span)
      const leafCount = oW >= 3.2 ? 3 : 2;
      const innerW = Math.max(0.2, oW - frameFace * 2);
      const leafW = innerW / leafCount + 0.03;
      const stileW = 0.04;

      for (let i = 0; i < leafCount; i++) {
        const lx = oStart + frameFace + (innerW / leafCount) * (i + 0.5);
        const lz = (i % 2 === 0 ? -1 : 1) * (frameDepth * 0.22);

        // Panel stiles & rails
        addPart(new THREE.BoxGeometry(stileW, innerH, 0.036), lx - leafW * 0.5 + stileW * 0.5, innerCenterY, lz, 'frame_aluminum');
        addPart(new THREE.BoxGeometry(stileW, innerH, 0.036), lx + leafW * 0.5 - stileW * 0.5, innerCenterY, lz, 'frame_aluminum');
        addPart(new THREE.BoxGeometry(leafW - stileW * 2, stileW, 0.036), lx, sillY + 0.02 + stileW * 0.5, lz, 'frame_aluminum');
        addPart(new THREE.BoxGeometry(leafW - stileW * 2, stileW, 0.036), lx, sillY + opH - frameFace - stileW * 0.5, lz, 'frame_aluminum');

        // Glass pane
        addPart(
          new THREE.BoxGeometry(Math.max(0.05, leafW - stileW * 2), Math.max(0.1, innerH - stileW * 2), 0.01),
          lx,
          innerCenterY,
          lz,
          'glass',
          { castShadow: false, receiveShadow: false, addSketchEdges: false }
        );
      }
      return;
    }

    // Standard Door / Entrance Door / Mamad Door
    const jambThick = 0.04;
    const jambDepth = wallThick + 0.024;
    const jambMatKey = kind === 'entrance_door' ? 'frame_aluminum' : kind === 'mamad_door' ? 'door_mamad' : 'door_interior';
    const leafMatKey = kind === 'entrance_door' ? 'door_entrance' : kind === 'mamad_door' ? 'door_mamad' : 'door_interior';

    // Jambs (left, right, top header)
    addPart(new THREE.BoxGeometry(jambThick, opH, jambDepth), oStart + jambThick * 0.5, centerY, 0, jambMatKey);
    addPart(new THREE.BoxGeometry(jambThick, opH, jambDepth), oStart + oW - jambThick * 0.5, centerY, 0, jambMatKey);
    const clearW = Math.max(0.2, oW - jambThick * 2);
    const clearH = Math.max(0.4, opH - jambThick);
    addPart(new THREE.BoxGeometry(clearW, jambThick, jambDepth), centerX, sillY + opH - jambThick * 0.5, 0, jambMatKey);

    // Hinged door leaf (pivoted so "Doors Open" toggle swings cleanly out of walking path)
    const swing = op.swing || 'left_in';
    const hingeRight = swing.startsWith('right');
    const swingOut = swing.endsWith('out');

    const pivotX = hingeRight ? oStart + oW - jambThick : oStart + jambThick;
    const pivotZ = swingOut ? wallThick * 0.35 : -wallThick * 0.35;
    const pivot = new THREE.Group();
    pivot.position.set(pivotX, sillY, pivotZ);

    const openDir = (hingeRight ? -1 : 1) * (swingOut ? -1 : 1);
    const openAngle = kind === 'mamad_door' ? openDir * 0.95 : openDir * 1.15; // ~55-66 deg ajar
    pivot.userData.openAngle = openAngle;
    parentGroup.add(pivot);
    this.doorPivots.push(pivot);

    const leafThick = kind === 'mamad_door' ? 0.065 : kind === 'entrance_door' ? 0.055 : 0.042;
    const leafW = Math.max(0.15, clearW - 0.01);
    const leafX = hingeRight ? -leafW * 0.5 : leafW * 0.5;
    const leafMesh = new THREE.Mesh(
      new THREE.BoxGeometry(leafW, clearH - 0.01, leafThick),
      this.materialLib.getMaterial(leafMatKey)
    );
    leafMesh.position.set(leafX, (clearH - 0.01) * 0.5 + 0.005, 0);
    this._registerMesh(leafMesh, {
      materialKey: leafMatKey,
      criticRole: 'opening',
      castShadow: true,
      receiveShadow: true,
      addSketchEdges: true,
      hideInCritic: true,
    });
    pivot.add(leafMesh);

    // Architectural Door Handle (both sides of leaf)
    const handleX = hingeRight ? -leafW + 0.08 : leafW - 0.08;
    const handleY = Math.min(clearH - 0.2, 1.02);
    const handleGeo =
      kind === 'entrance_door'
        ? new THREE.BoxGeometry(0.022, 0.55, leafThick + 0.07)
        : new THREE.BoxGeometry(0.11, 0.02, leafThick + 0.07);
    const handleMesh = new THREE.Mesh(handleGeo, this.materialLib.getMaterial('door_handle'));
    handleMesh.position.set(handleX, handleY, 0);
    this._registerMesh(handleMesh, {
      materialKey: 'door_handle',
      criticRole: 'opening',
      castShadow: false,
      receiveShadow: false,
      addSketchEdges: false,
      hideInCritic: true,
    });
    pivot.add(handleMesh);
  }

  _buildStairs(planData, ceilingHeight = 3.0) {
    const stairsList = planData?.stairs || [];
    const maxRailTopY = ceilingHeight - 0.04;

    for (const stair of stairsList) {
      const steps = Array.isArray(stair.steps) ? [...stair.steps] : [];
      steps.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      if (steps.length === 0) continue;

      const stepCenters = [];

      for (const step of steps) {
        const elev = Number(step.elevation ?? 0.17);
        const stepBaseY = Math.max(0, Number(step.baseY ?? 0));
        const totalH = elev - stepBaseY;
        const poly = step.polygon;
        if (!Array.isArray(poly) || poly.length < 3 || totalH <= 0.005) continue;

        const hideInCritic = Boolean(step.aboveCutPlane);
        const treadThick = Math.min(0.032, totalH * 0.3);
        const bodyH = Math.max(0.01, totalH - treadThick);

        // Solid concrete/plaster stair body (respects cantilevered step.baseY for headroom)
        const bodyGeo = createExtrudedPolygonGeometry(poly, bodyH);
        if (bodyGeo) {
          const bodyMesh = new THREE.Mesh(bodyGeo, this.materialLib.getMaterial('stair_riser'));
          bodyMesh.position.y = stepBaseY;
          this._registerMesh(bodyMesh, {
            materialKey: 'stair_riser',
            criticRole: 'stair',
            castShadow: true,
            receiveShadow: true,
            addSketchEdges: true,
            hideInCritic,
          });
          this.groups.stairs.add(bodyMesh);
        }

        // Warm oak/stone tread top cap
        const treadGeo = createExtrudedPolygonGeometry(poly, treadThick);
        if (treadGeo) {
          const treadMesh = new THREE.Mesh(treadGeo, this.materialLib.getMaterial('stair_tread'));
          treadMesh.position.y = stepBaseY + bodyH;
          this._registerMesh(treadMesh, {
            materialKey: 'stair_tread',
            criticRole: 'stair',
            castShadow: true,
            receiveShadow: true,
            addSketchEdges: true,
            hideInCritic,
          });
          this.groups.stairs.add(treadMesh);
        }

        // Compute centroid + edge point for slim modern handrail
        let sx = 0;
        let sz = 0;
        for (const [px, pz] of poly) {
          sx += px;
          sz += pz;
        }
        stepCenters.push({
          cx: sx / poly.length,
          cz: sz / poly.length,
          y: elev,
          poly,
        });
      }

      // Slim dark-aluminum architectural handrail along step run (clipped cleanly below ceiling slab)
      if (stepCenters.length >= 2) {
        const railHeight = 0.92;
        const railPoints = [];

        for (let i = 0; i < stepCenters.length; i++) {
          const cur = stepCenters[i];
          const prev = stepCenters[Math.max(0, i - 1)];
          const next = stepCenters[Math.min(stepCenters.length - 1, i + 1)];
          const tx = next.cx - prev.cx;
          const tz = next.cz - prev.cz;
          const tLen = Math.hypot(tx, tz) || 1;
          // Right-hand side perpendicular normal
          const nx = -tz / tLen;
          const nz = tx / tLen;

          // Project polygon vertices onto perpendicular to find side edge offset
          let maxProj = 0;
          for (const [px, pz] of cur.poly) {
            const proj = (px - cur.cx) * nx + (pz - cur.cz) * nz;
            if (proj > maxProj) maxProj = proj;
          }
          const offset = Math.max(0.15, maxProj - 0.05);
          const rx = cur.cx + nx * offset;
          const rz = cur.cz + nz * offset;
          const rawTopY = cur.y + railHeight;

          // Stop rail cleanly before penetrating ceilingHeight slab
          if (cur.y >= maxRailTopY - 0.14) {
            break;
          }

          const clippedTopY = Math.min(rawTopY, maxRailTopY);
          const postH = clippedTopY - cur.y;
          if (postH < 0.14) break;

          // If this step hits the ceiling cap, interpolate exact intersection with previous point & stop
          if (rawTopY > maxRailTopY) {
            if (railPoints.length > 0) {
              const lastPt = railPoints[railPoints.length - 1];
              const dy = rawTopY - lastPt.y;
              if (dy > 1e-3 && lastPt.y < maxRailTopY) {
                const t = Math.min(1, Math.max(0, (maxRailTopY - lastPt.y) / dy));
                const ix = lastPt.x + (rx - lastPt.x) * t;
                const iz = lastPt.z + (rz - lastPt.z) * t;
                railPoints.push(new THREE.Vector3(ix, maxRailTopY, iz));
              }
            }
            break;
          }

          railPoints.push(new THREE.Vector3(rx, clippedTopY, rz));

          // Vertical baluster post every 2 steps (plus first and last below ceiling)
          const nextIsClipped = i === stepCenters.length - 1 || stepCenters[i + 1].y + railHeight > maxRailTopY;
          if (i === 0 || nextIsClipped || i % 2 === 0) {
            const postGeo = new THREE.CylinderGeometry(0.012, 0.012, postH, 8);
            const postMesh = new THREE.Mesh(postGeo, this.materialLib.getMaterial('railing'));
            postMesh.position.set(rx, cur.y + postH * 0.5, rz);
            this._registerMesh(postMesh, {
              materialKey: 'railing',
              castShadow: true,
              receiveShadow: false,
              addSketchEdges: false,
              hideInCritic: true,
            });
            this.groups.railings.add(postMesh);
          }
        }

        // Top handrail segments connecting consecutive posts
        for (let i = 0; i < railPoints.length - 1; i++) {
          const p0 = railPoints[i];
          const p1 = railPoints[i + 1];
          const segLen = p0.distanceTo(p1);
          if (segLen < 0.02 || segLen > 2.5) continue;

          const barGeo = new THREE.CylinderGeometry(0.018, 0.018, segLen, 8);
          const barMesh = new THREE.Mesh(barGeo, this.materialLib.getMaterial('railing'));
          barMesh.position.copy(p0).add(p1).multiplyScalar(0.5);
          barMesh.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            p1.clone().sub(p0).normalize()
          );
          this._registerMesh(barMesh, {
            materialKey: 'railing',
            castShadow: true,
            receiveShadow: false,
            addSketchEdges: false,
            hideInCritic: true,
          });
          this.groups.railings.add(barMesh);
        }
      }
    }
  }

  _buildCeilingSlab(planData, ceilingHeight) {
    const indoorPolys = planData?.floorSlab?.indoorPolygons || [];
    const ceilingThick = 0.16;

    for (const poly of indoorPolys) {
      const geo = createExtrudedPolygonGeometry(poly, ceilingThick);
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial('ceiling'));
      mesh.position.y = ceilingHeight;
      this._registerMesh(mesh, {
        materialKey: 'ceiling',
        castShadow: true,
        receiveShadow: true,
        addSketchEdges: true,
        hideInCritic: true,
      });
      this.groups.ceiling.add(mesh);
    }
  }

  applyDoorsOpenState() {
    for (const pivot of this.doorPivots) {
      pivot.rotation.y = this.doorsOpen ? pivot.userData.openAngle : 0;
    }
  }

  setDoorsOpen(open) {
    this.doorsOpen = Boolean(open);
    this.applyDoorsOpenState();
  }

  setCeilingVisible(visible) {
    this.ceilingVisible = Boolean(visible);
    if (this.groups.ceiling) {
      this.groups.ceiling.visible = this.renderMode === 'critic-mask' ? false : this.ceilingVisible;
    }
  }

  setGroundVisible(visible) {
    this.groundVisible = Boolean(visible);
    if (this.groups.ground) {
      this.groups.ground.visible = this.renderMode === 'critic-mask' ? false : this.groundVisible;
    }
  }

  setUnderlayMode(mode) {
    const normalized = mode === 'cad' || mode === 'colored' ? mode : 'none';
    this.underlayMode = normalized;

    if (!this.underlayMesh) return;

    if (this.renderMode === 'critic-mask' || normalized === 'none') {
      this.underlayMesh.visible = false;
      return;
    }

    const tex = normalized === 'cad' ? this.underlayTextures.cad : this.underlayTextures.colored;
    if (tex) {
      this.underlayMesh.material.map = tex;
      this.underlayMesh.material.needsUpdate = true;
      this.underlayMesh.visible = true;
    } else {
      this.underlayMesh.visible = false;
    }
  }

  applyRenderMode(mode) {
    this.renderMode = mode;
    this.materialLib.renderMode = mode;

    const isCritic = mode === 'critic-mask';
    const isSketch = mode === 'sketch';

    for (const mesh of this.managedMeshes) {
      if (isCritic && mesh.userData.hideInCritic) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      mesh.material = this.materialLib.getMaterial(
        mesh.userData.materialKey,
        mode,
        mesh.userData.criticRole
      );
    }

    for (const bar of this.criticOnlyMeshes) {
      bar.visible = isCritic;
    }

    for (const edge of this.sketchEdges) {
      edge.visible = isSketch;
    }

    if (this.groups.ceiling) {
      this.groups.ceiling.visible = isCritic ? false : this.ceilingVisible;
    }
    if (this.groups.lintels) {
      this.groups.lintels.visible = !isCritic;
    }
    if (this.groups.railings) {
      this.groups.railings.visible = !isCritic;
    }
    if (this.groups.ground) {
      this.groups.ground.visible = isCritic ? false : this.groundVisible;
    }
    if (this.groups.floors) {
      this.groups.floors.visible = !isCritic;
    }

    this.setUnderlayMode(this.underlayMode);
  }
}
