import * as THREE from 'three';
import { resolveSnapshotAssetCandidates } from './planAssets.js';

const SPLIT_OFFSET_Y = 3.8;

function cleanPolygonXZ(pointsXZ) {
  if (!Array.isArray(pointsXZ) || pointsXZ.length < 3) return null;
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

  let area2 = 0;
  for (let i = 0; i < clean.length; i++) {
    const [x1, z1] = clean[i];
    const [x2, z2] = clean[(i + 1) % clean.length];
    area2 += x1 * z2 - x2 * z1;
  }
  if (Math.abs(area2) < 1e-5) return null;
  return clean;
}

/**
 * Signed area of a 2D polygon in Three.js Shape space (x, -z).
 * Positive (> 0) = CCW; Negative (< 0) = CW.
 */
function signedAreaShape2D(ptsXZ) {
  let area2 = 0;
  for (let i = 0; i < ptsXZ.length; i++) {
    const [x1, z1] = ptsXZ[i];
    const [x2, z2] = ptsXZ[(i + 1) % ptsXZ.length];
    area2 += x1 * (-z2) - x2 * (-z1);
  }
  return area2 * 0.5;
}

/**
 * Builds a Three.js Shape in (x, -z) with guaranteed valid winding:
 * outer contour strictly CCW (area > 0) and every hole strictly CW (area < 0).
 * Prevents Three.js r169 ExtrudeGeometry from skipping hole-winding reversal
 * (which otherwise renders inner vertical cutout walls inside-out / backface-culled!).
 */
function buildNormalizedShapeXZ(pointsXZ, holesXZ = null) {
  const clean = cleanPolygonXZ(pointsXZ);
  if (!clean) return null;

  const outer = signedAreaShape2D(clean) < 0 ? [...clean].reverse() : clean;
  const shape = new THREE.Shape();
  shape.moveTo(outer[0][0], -outer[0][1]);
  for (let i = 1; i < outer.length; i++) {
    shape.lineTo(outer[i][0], -outer[i][1]);
  }
  shape.closePath();

  if (Array.isArray(holesXZ)) {
    for (const rawHole of holesXZ) {
      const holeClean = cleanPolygonXZ(rawHole);
      if (!holeClean) continue;
      const hole = signedAreaShape2D(holeClean) > 0 ? [...holeClean].reverse() : holeClean;
      const holePath = new THREE.Path();
      holePath.moveTo(hole[0][0], -hole[0][1]);
      for (let i = 1; i < hole.length; i++) {
        holePath.lineTo(hole[i][0], -hole[i][1]);
      }
      holePath.closePath();
      shape.holes.push(holePath);
    }
  }

  return shape;
}

/**
 * Splits a non-indexed ExtrudeGeometry (after rotateX(-PI/2) so +Y is Up) into 3 contiguous material groups:
 *   group 0: top cap faces (normal.y > 0.5)
 *   group 1: vertical side & inner void cutout walls (|normal.y| <= 0.5)
 *   group 2: bottom cap / ceiling soffit faces (normal.y < -0.5)
 */
function splitExtrudeGeometryTopSideBottom(geo) {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  const posAttr = nonIndexed.getAttribute('position');
  const normAttr = nonIndexed.getAttribute('normal');
  const uvAttr = nonIndexed.getAttribute('uv');
  if (!posAttr || !normAttr) return nonIndexed;

  const vertCount = posAttr.count;
  const buckets = [[], [], []]; // 0 = top, 1 = side, 2 = bottom

  for (let i = 0; i < vertCount; i += 3) {
    const ny = (normAttr.getY(i) + normAttr.getY(i + 1) + normAttr.getY(i + 2)) / 3;
    const matIdx = ny > 0.5 ? 0 : ny < -0.5 ? 2 : 1;
    buckets[matIdx].push(i, i + 1, i + 2);
  }

  const newPos = new Float32Array(vertCount * 3);
  const newNorm = new Float32Array(vertCount * 3);
  const newUv = uvAttr ? new Float32Array(vertCount * 2) : null;

  nonIndexed.clearGroups();
  let writeVert = 0;
  for (let matIdx = 0; matIdx < 3; matIdx++) {
    const indices = buckets[matIdx];
    if (indices.length === 0) continue;
    const groupStart = writeVert;
    for (let k = 0; k < indices.length; k++) {
      const src = indices[k];
      newPos[writeVert * 3] = posAttr.getX(src);
      newPos[writeVert * 3 + 1] = posAttr.getY(src);
      newPos[writeVert * 3 + 2] = posAttr.getZ(src);

      newNorm[writeVert * 3] = normAttr.getX(src);
      newNorm[writeVert * 3 + 1] = normAttr.getY(src);
      newNorm[writeVert * 3 + 2] = normAttr.getZ(src);

      if (newUv && uvAttr) {
        newUv[writeVert * 2] = uvAttr.getX(src);
        newUv[writeVert * 2 + 1] = uvAttr.getY(src);
      }
      writeVert++;
    }
    nonIndexed.addGroup(groupStart, indices.length, matIdx);
  }

  nonIndexed.setAttribute('position', new THREE.BufferAttribute(newPos, 3));
  nonIndexed.setAttribute('normal', new THREE.BufferAttribute(newNorm, 3));
  if (newUv) {
    nonIndexed.setAttribute('uv', new THREE.BufferAttribute(newUv, 2));
  }
  return nonIndexed;
}

/**
 * Creates an ExtrudeGeometry from 2D world [x, z] polygon points (plus optional hole polygons)
 * extruded upward along +Y [0..height].
 * Exact mapping: Shape(x, -z) -> Extrude(depth=height along +Z) -> rotateX(-PI/2) => (x, y, z).
 * When `splitTopBottom` is true, geometry has 3 groups: 0=top, 1=sides/cutouts, 2=bottom soffit.
 */
function createExtrudedPolygonGeometry(pointsXZ, height, holesXZ = null, { splitTopBottom = false } = {}) {
  if (height <= 0.0005) return null;
  const shape = buildNormalizedShapeXZ(pointsXZ, holesXZ);
  if (!shape) return null;

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return splitTopBottom ? splitExtrudeGeometryTopSideBottom(geo) : geo;
}

/**
 * Helper to create a flat polygon mesh on the XZ plane at y=0 (facing +Y), supporting optional holes.
 */
function createFlatPolygonGeometry(pointsXZ, holesXZ = null) {
  const shape = buildNormalizedShapeXZ(pointsXZ, holesXZ);
  if (!shape) return null;

  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates an organic chiseled natural limestone stepping stone (אבן מדרך טבעית)
 * with deterministic multi-harmonic cleft contour and beveled top edge.
 * Top surface sits at y = thick (bottom at y = 0).
 */
function createOrganicSteppingStoneGeometry(rx, rz, thick, seed = 1) {
  const segs = 24;
  const bevelT = Math.min(0.009, thick * 0.24);
  const bevelS = Math.min(0.016, Math.min(rx, rz) * 0.08);
  const coreDepth = Math.max(0.01, thick - bevelT * 2);

  // Deterministic phases per stone so each stepping stone has its own hand-quarried silhouette
  const p1 = (seed * 1.73) % 6.283;
  const p2 = (seed * 2.91 + 1.1) % 6.283;
  const p3 = (seed * 4.17 + 2.3) % 6.283;
  const p4 = (seed * 5.43 + 0.7) % 6.283;

  const shape = new THREE.Shape();
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const wobble =
      1.0 +
      0.048 * Math.sin(a * 2 + p1) +
      0.042 * Math.cos(a * 3 + p2) +
      0.026 * Math.sin(a * 5 + p3) +
      0.016 * Math.cos(a * 7 + p4);
    const x = Math.cos(a) * Math.max(0.08, rx - bevelS) * wobble;
    const y = Math.sin(a) * Math.max(0.08, rz - bevelS) * wobble;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: coreDepth,
    bevelEnabled: true,
    bevelThickness: bevelT,
    bevelSize: bevelS,
    bevelSegments: 2,
    curveSegments: 1,
  });
  // Shift along +Z so geometry spans z = [0 .. thick], then rotateX(-PI/2) => y = [0 .. thick]
  geo.translate(0, 0, bevelT);
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a gently arched header beam geometry (local X in [0..length], Y in [0..beamH], Z in [-thickness/2..+thickness/2])
 * with a smooth circular segmental arch underside (springing at y=0, rising to y=archRise at mid-span)
 * and a flat top at y=beamH (or optional gentle topArchRise).
 */
function createArchedBeamGeometry(length, beamH, thickness, archRise, topArchRise = 0) {
  const safeLen = Math.max(0.1, length);
  const safeH = Math.max(0.12, beamH);
  const maxRise = Math.max(0.02, safeH - 0.12);
  const r = Math.min(maxRise, Math.max(0.02, archRise));

  const halfL = safeLen * 0.5;
  const radius = (halfL * halfL + r * r) / (2 * r);
  const centerY = r - radius;
  const segs = 32;

  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  for (let i = 1; i <= segs; i++) {
    const x = (safeLen * i) / segs;
    const dx = x - halfL;
    const underY = Math.max(0, centerY + Math.sqrt(Math.max(0, radius * radius - dx * dx)));
    shape.lineTo(x, underY);
  }
  shape.lineTo(safeLen, safeH);

  if (topArchRise > 0.01) {
    const tr = Math.min(safeH * 0.5, topArchRise);
    const tRad = (halfL * halfL + tr * tr) / (2 * tr);
    const tCy = safeH + tr - tRad;
    for (let i = segs - 1; i >= 0; i--) {
      const x = (safeLen * i) / segs;
      const dx = x - halfL;
      const topY = tCy + Math.sqrt(Math.max(0, tRad * tRad - dx * dx));
      shape.lineTo(x, topY);
    }
  } else {
    shape.lineTo(0, safeH);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.translate(0, 0, -thickness * 0.5);
  geo.computeVertexNormals();
  return geo;
}

function makeFloorBucket(level) {
  const container = new THREE.Group();
  container.name = `floor${level}Group`;

  const slabs = new THREE.Group();
  slabs.name = `floor${level}_slabs`;
  const walls = new THREE.Group();
  walls.name = `floor${level}_walls`;
  const lintels = new THREE.Group();
  lintels.name = `floor${level}_lintels`;
  const openings = new THREE.Group();
  openings.name = `floor${level}_openings`;
  const stairs = new THREE.Group();
  stairs.name = `floor${level}_stairs`;
  const railings = new THREE.Group();
  railings.name = `floor${level}_railings`;
  const pergolas = new THREE.Group();
  pergolas.name = `floor${level}_pergolas`;
  const underlay = new THREE.Group();
  underlay.name = `floor${level}_underlay`;
  const ceiling = new THREE.Group();
  ceiling.name = `floor${level}_ceiling`;
  const furniture = new THREE.Group();
  furniture.name = `floor${level}_furniture`;

  container.add(slabs, walls, lintels, openings, stairs, railings, pergolas, underlay, ceiling, furniture);

  return {
    container,
    slabs,
    walls,
    lintels,
    openings,
    stairs,
    railings,
    pergolas,
    underlay,
    ceiling,
    furniture,
  };
}

/**
 * Builds and manages the complete Livne House 3D architectural scene graph.
 * Supports both 1-floor plans (v4) and multi-floor plans (v5, 2 floors + voids + pergolas + split view).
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
    this.floorCount = 1;
    this.floorsMeta = [];
    this.floorElevations = { 1: 0.0, 2: 3.5 };
    this.floorHeights = { 1: 3.0, 2: 3.0 };

    this.renderMode = 'realistic';
    this.floorView = 'all'; // 'all' | '1' | '2' | 'split'
    this.criticFloor = 1;   // 1 | 2
    this.ceilingVisible = false;
    this.doorsOpen = true;
    this.groundVisible = true;
    this.underlayMode = 'none'; // 'cad' | 'colored' | 'none'

    this._splitCurrentY = 0;
    this._splitTargetY = 0;

    // Tracked collections for instant mode/toggle updates
    this.managedMeshes = [];
    this.sketchEdges = [];
    this.doorPivots = [];
    this.criticOnlyMeshes = [];
    this.hideInCriticMeshes = [];

    this.underlayTextures = {
      1: { cad: null, cadTransparent: null, colored: null },
      2: { cad: null, cadTransparent: null, colored: null },
    };
    this.underlayMeshes = { 1: null, 2: null };
    this.splitGuidesGroup = null;

    this.floorGroups = {};
    this.groups = {};
  }

  clear() {
    while (this.root.children.length > 0) {
      const child = this.root.children[0];
      this.root.remove(child);
      child.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material && obj.userData?.ownMaterial) {
          obj.material.dispose();
        }
      });
    }
    this.managedMeshes = [];
    this.sketchEdges = [];
    this.doorPivots = [];
    this.criticOnlyMeshes = [];
    this.hideInCriticMeshes = [];
    this.underlayMeshes = { 1: null, 2: null };
    this.splitGuidesGroup = null;
    this.floorGroups = {};
    this.groups = {};
  }

  _registerMesh(mesh, {
    materialKey,
    materialKeys = null,
    criticRole = null,
    castShadow = true,
    receiveShadow = true,
    addSketchEdges = true,
    edgeThreshold = 24,
    hideInCritic = false,
    floor = 1,
  }) {
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.userData.materialKey = materialKey;
    mesh.userData.materialKeys = Array.isArray(materialKeys) ? materialKeys : null;
    mesh.userData.criticRole = criticRole;
    mesh.userData.hideInCritic = hideInCritic;
    mesh.userData.floor = floor;

    this.managedMeshes.push(mesh);
    if (hideInCritic) {
      this.hideInCriticMeshes.push(mesh);
    }

    if (addSketchEdges && mesh.geometry) {
      const edgesGeo = new THREE.EdgesGeometry(mesh.geometry, edgeThreshold);
      const edges = new THREE.LineSegments(edgesGeo, this.materialLib.sketchLineMaterial);
      edges.visible = this.renderMode === 'sketch';
      edges.raycast = () => {};
      edges.renderOrder = 2;
      mesh.add(edges);
      this.sketchEdges.push(edges);
    }

    return mesh;
  }

  _parseFloorsMeta(planData) {
    const rawFloors = planData?.meta?.floors;
    if (Array.isArray(rawFloors) && rawFloors.length > 0) {
      const parsed = rawFloors.map((f, idx) => ({
        level: Number(f.level ?? (f.id === 'floor2' ? 2 : idx + 1)),
        id: f.id || `floor${idx + 1}`,
        label: f.label || `Floor ${idx + 1}`,
        labelHe: f.labelHe || '',
        elevation: Number(f.elevation ?? (idx === 0 ? 0 : 3.5)),
        ceilingHeight: Number(f.ceilingHeight ?? planData?.meta?.ceilingHeight ?? 3.0),
        slabThickness: Number(f.slabThickness ?? planData?.meta?.slabThickness ?? 0.3),
        cadUrl:
          f.cadUrl ??
          f.planCadUrl ??
          (idx === 0
            ? planData?.meta?.planImage?.cadUrl ?? null
            : planData?.meta?.planImage?.cadF2Url ?? null),
        coloredUrl:
          f.coloredUrl ??
          f.planColoredUrl ??
          (idx === 0 ? planData?.meta?.planImage?.coloredUrl ?? null : null),
      }));
      parsed.sort((a, b) => a.level - b.level);
      return parsed;
    }

    return [
      {
        level: 1,
        id: 'floor1',
        label: 'Floor 1',
        labelHe: 'קומת קרקע',
        elevation: 0.0,
        ceilingHeight: Number(planData?.meta?.ceilingHeight ?? 3.0),
        slabThickness: Number(planData?.meta?.slabThickness ?? 0.15),
        cadUrl: planData?.meta?.planImage?.cadUrl || null,
        coloredUrl: planData?.meta?.planImage?.coloredUrl || null,
      },
    ];
  }

  _itemFloor(obj) {
    if (obj?.floor === 2 || obj?.floor === '2' || obj?.floor === 'floor2') return 2;
    const rawY = Number.isFinite(obj?.baseY) ? obj.baseY : obj?.yBase;
    if (Number.isFinite(rawY) && rawY >= 2.5 && this.floorCount >= 2) return 2;
    return 1;
  }

  /**
   * Builds the entire house geometry from house-plan.json data.
   */
  build(planData) {
    this.clear();
    this.planData = planData;

    this.floorsMeta = this._parseFloorsMeta(planData);
    this.floorCount = this.floorsMeta.length;
    this.floorElevations = { 1: 0.0, 2: 3.5 };
    this.floorHeights = { 1: 3.0, 2: 3.0 };
    for (const fm of this.floorsMeta) {
      this.floorElevations[fm.level] = fm.elevation;
      this.floorHeights[fm.level] = fm.ceilingHeight;
    }

    const slabThickness = this.floorsMeta[0]?.slabThickness ?? (planData?.meta?.slabThickness ?? 0.15);

    const ground = new THREE.Group();
    ground.name = 'groundGroup';
    const f1 = makeFloorBucket(1);
    const f2 = makeFloorBucket(2);

    this.splitGuidesGroup = new THREE.Group();
    this.splitGuidesGroup.name = 'splitGuidesGroup';
    this.splitGuidesGroup.visible = false;

    this.root.add(ground, f1.container, f2.container, this.splitGuidesGroup);
    this.floorGroups = { 1: f1, 2: f2 };
    this.groups = {
      ground,
      floors: f1.slabs,
      floor1: f1.container,
      floor2: f2.container,
      walls: f1.walls,
      lintels: f1.lintels,
      openings: f1.openings,
      stairs: f1.stairs,
      railings: f1.railings,
      pergolas: f1.pergolas,
      underlay: f1.underlay,
      ceiling: this.floorCount >= 2 ? f2.ceiling : f1.ceiling,
      furniture: f1.furniture,
      furnitureFloor2: f2.furniture,
    };

    this._buildGroundPerimeter(planData);
    this._buildPlanUnderlays(planData);
    this._buildFloorSlabsAndRooms(planData, slabThickness);
    this._buildWallsAndOpenings(planData);
    this._buildStairs(planData);
    this._buildPergolas(planData);
    this._buildCeilingAndRoofSlabs(planData);
    if (this.floorCount >= 2) {
      this._buildSplitGuideLines(planData);
    }

    if (this.floorCount < 2) {
      this.floorView = 'all';
      this.criticFloor = 1;
      this._splitCurrentY = 0;
      this._splitTargetY = 0;
    }

    this.applyDoorsOpenState();
    this.applyFloorViewState({ immediate: true });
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
      floor: 1,
    });
    this.groups.ground.add(mesh);
  }

  _buildPlanUnderlays(planData) {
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

    for (const fm of this.floorsMeta) {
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
      mesh.userData.ownMaterial = true;
      mesh.position.set(cx, fm.elevation + 0.004, cz);
      mesh.renderOrder = 1;
      mesh.visible = false;
      mesh.receiveShadow = false;
      mesh.castShadow = false;

      this.underlayMeshes[fm.level] = mesh;
      this.floorGroups[fm.level]?.underlay.add(mesh);
    }
  }

  /**
   * Derives a crisp transparent-paper CanvasTexture from a white-paper CAD plan PNG:
   * smoothly keys near-white paper pixels (min(r,g,b) > 235) to alpha = 0 with an
   * anti-aliased edge ramp and white un-matting so dark walls, red envelope, blue 297
   * parcel lines, and CM dimensions render razor-sharp over Floor 1 without blocking it.
   */
  _createTransparentPaperTexture(sourceTex, maxAniso = 8) {
    const img = sourceTex?.image;
    if (!img || !img.width || !img.height) return null;

    try {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;

      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const data = imageData.data;

      const HIGH_CUTOFF = 235; // min(r,g,b) > 235 => alpha = 0 (transparent paper)
      const LOW_SOLID = 200;   // min(r,g,b) <= 200 => alpha = 255 (100% opaque CAD ink)
      const SPAN = HIGH_CUTOFF - LOW_SOLID;

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);

        if (minC > HIGH_CUTOFF) {
          // Neutral dark RGB under alpha=0 prevents white halo bleed during mipmap/bilinear filtering
          data[i] = 42;
          data[i + 1] = 42;
          data[i + 2] = 42;
          data[i + 3] = 0;
        } else if (minC > LOW_SOLID) {
          const t = (HIGH_CUTOFF - minC) / SPAN; // 0..1 smooth anti-aliased edge ramp
          const inv = 1 - t;
          const denom = t > 0.25 ? t : 0.25;
          data[i] = Math.max(0, Math.min(255, Math.round((r - inv * 255) / denom)));
          data[i + 1] = Math.max(0, Math.min(255, Math.round((g - inv * 255) / denom)));
          data[i + 2] = Math.max(0, Math.min(255, Math.round((b - inv * 255) / denom)));
          data[i + 3] = Math.round(t * 255);
        } else {
          data[i + 3] = 255;
        }
      }

      ctx.putImageData(imageData, 0, 0);

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = maxAniso;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
      return tex;
    } catch (_) {
      return null;
    }
  }

  hasColoredUnderlay() {
    if (this.underlayTextures[1]?.colored || this.underlayTextures[2]?.colored) return true;
    return this.floorsMeta.some((fm) => Boolean(fm.coloredUrl));
  }

  /**
   * Preloads CAD and Colored floor plan textures for every floor so underlay toggling is instant.
   */
  async loadPlanTextures(planData, planBasePath = './plans') {
    const loader = new THREE.TextureLoader();
    const maxAniso = this.renderer ? Math.min(16, this.renderer.capabilities.getMaxAnisotropy()) : 8;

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

    // Dispose previous textures cleanly
    for (const lvl of [1, 2]) {
      if (this.underlayTextures[lvl]?.cad) this.underlayTextures[lvl].cad.dispose();
      if (this.underlayTextures[lvl]?.cadTransparent) this.underlayTextures[lvl].cadTransparent.dispose();
      if (this.underlayTextures[lvl]?.colored) this.underlayTextures[lvl].colored.dispose();
      this.underlayTextures[lvl] = { cad: null, cadTransparent: null, colored: null };
    }

    const tasks = this.floorsMeta.map(async (fm) => {
      const [cadTex, coloredTex] = await Promise.all([
        loadOne(fm.cadUrl),
        loadOne(fm.coloredUrl),
      ]);
      const cadTransparent =
        fm.level >= 2 && cadTex ? this._createTransparentPaperTexture(cadTex, maxAniso) : null;
      this.underlayTextures[fm.level] = {
        cad: cadTex,
        cadTransparent,
        colored: coloredTex,
      };
    });

    await Promise.all(tasks);
    this.setUnderlayMode(this.underlayMode);

    return {
      cad: Boolean(this.underlayTextures[1]?.cad),
      colored: Boolean(this.underlayTextures[1]?.colored),
      floor2Cad: Boolean(this.underlayTextures[2]?.cad),
      floor2CadTransparent: Boolean(this.underlayTextures[2]?.cadTransparent),
    };
  }

  _buildFloorSlabsAndRooms(planData, slabThickness) {
    const indoorPolys = planData?.floorSlab?.indoorPolygons || [];
    const patioPolys = planData?.floorSlab?.patioPolygons || [];
    const baseThickness = Math.min(0.22, Math.max(0.12, slabThickness));

    // Floor 1 Structural foundation slab: y = [-baseThickness .. 0.000]
    for (const poly of indoorPolys) {
      const geo = createExtrudedPolygonGeometry(poly, baseThickness);
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial('slab_foundation'));
      mesh.position.y = -baseThickness;
      this._registerMesh(mesh, {
        materialKey: 'slab_foundation',
        castShadow: false,
        receiveShadow: true,
        addSketchEdges: true,
        hideInCritic: true,
        floor: 1,
      });
      this.floorGroups[1].slabs.add(mesh);
    }

    // Floor 1 Outdoor patio slab: y = [-baseThickness .. -0.008]
    for (const rawPatio of patioPolys) {
      const poly = Array.isArray(rawPatio?.polygon) ? rawPatio.polygon : rawPatio;
      const matKey = this.materialLib.getFloorMaterialKey(rawPatio?.floorMaterial || rawPatio?.material || 'stone_patio');
      const geo = createExtrudedPolygonGeometry(poly, baseThickness - 0.008);
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial(matKey));
      mesh.position.y = -baseThickness;
      this._registerMesh(mesh, {
        materialKey: matKey,
        castShadow: false,
        receiveShadow: true,
        addSketchEdges: true,
        hideInCritic: true,
        floor: 1,
      });
      this.floorGroups[1].slabs.add(mesh);
    }

    // Upper floor structural slabs with exact void cutouts (e.g. stairwell & central patio)
    const upperSlabs = planData?.floorSlab?.upperSlabs || [];
    for (const slab of upperSlabs) {
      const fl = this._itemFloor(slab) === 2 || Number(slab.elevation) >= 2.0 ? 2 : 1;
      const elev = Number(slab.elevation ?? this.floorElevations[2] ?? 3.5);
      const thick = Math.max(0.12, Number(slab.thickness ?? 0.38));
      const holes = Array.isArray(slab.holes) ? slab.holes : null;
      const geo = createExtrudedPolygonGeometry(slab.polygon, thick, holes, { splitTopBottom: true });
      if (!geo) continue;

      let topMatKey = 'slab_foundation';
      if (slab.kind === 'terrace' || slab.kind === 'balcony') {
        topMatKey = 'terrace_tile';
      } else if (slab.kind === 'roof_inaccessible') {
        topMatKey = 'roof_membrane';
      } else if (slab.kind === 'indoor') {
        topMatKey = 'floor_porcelain_tile';
      }

      // Group 0 (top cap) = floor/terrace finish;
      // Group 1 (vertical perimeter fascia & inner void cutout walls) = uniform mineral plaster ('wall_exterior');
      // Group 2 (bottom underside / interior ceiling & patio soffit) = uniform mineral plaster ('ceiling')!
      const matKeys = [topMatKey, 'wall_exterior', 'ceiling'];
      const mesh = new THREE.Mesh(
        geo,
        matKeys.map((k) => this.materialLib.getMaterial(k))
      );
      mesh.position.y = elev - thick;
      this._registerMesh(mesh, {
        materialKey: topMatKey,
        materialKeys: matKeys,
        castShadow: true,
        receiveShadow: true,
        addSketchEdges: true,
        hideInCritic: true,
        floor: fl,
      });
      this.floorGroups[fl].slabs.add(mesh);
    }

    // Individual Room Floor Finishes (Floor 1 at y = 0.0015, Floor 2 at y = f2Elev + 0.0015)
    const rooms = planData?.rooms || [];
    for (const room of rooms) {
      if (!Array.isArray(room.polygon) || room.polygon.length < 3) continue;
      const fl = this._itemFloor(room);
      const baseElev = Number.isFinite(room.elevation)
        ? Number(room.elevation)
        : (this.floorElevations[fl] ?? 0);
      const geo = createFlatPolygonGeometry(room.polygon, room.holes || null);
      if (!geo) continue;
      const matKey = this.materialLib.getFloorMaterialKey(room.floorMaterial);
      const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial(matKey));
      const isOutdoor =
        room.floorMaterial === 'stone_patio' ||
        room.floorMaterial === 'floor_stone_patio' ||
        room.floorMaterial === 'pergola_clean' ||
        room.floorMaterial === 'floor_pergola_clean' ||
        room.floorMaterial === 'clean_stone' ||
        room.floorMaterial === 'honed_stone' ||
        room.floorMaterial === 'grass';
      mesh.position.y = fl === 1 && isOutdoor ? -0.004 : baseElev + 0.0018;
      mesh.userData.roomId = room.id;
      this._registerMesh(mesh, {
        materialKey: matKey,
        castShadow: false,
        receiveShadow: true,
        addSketchEdges: false,
        hideInCritic: true,
        floor: fl,
      });
      this.floorGroups[fl].slabs.add(mesh);
    }

    // Optional top-level slabs[] (e.g. NW paved patio pad / stepping-stone pads in v6+)
    const extraSlabs = Array.isArray(planData?.slabs) ? planData.slabs : [];
    for (const slab of extraSlabs) {
      if (!Array.isArray(slab?.polygon) || slab.polygon.length < 3) continue;
      const fl = this._itemFloor(slab);
      const thick = Math.max(0.02, Number(slab.thickness ?? 0.05));
      const rawElev = Number.isFinite(slab.elevation)
        ? Number(slab.elevation)
        : Number.isFinite(slab.topY)
          ? Number(slab.topY)
          : Number.isFinite(slab.baseY)
            ? Number(slab.baseY) + thick
            : Number.isFinite(slab.yBase)
              ? Number(slab.yBase) + thick
              : (this.floorElevations[fl] ?? 0) + 0.005;
      const geo = createExtrudedPolygonGeometry(slab.polygon, thick, slab.holes || null);
      if (!geo) continue;
      const matKey = this.materialLib.getFloorMaterialKey(slab.floorMaterial || slab.material || 'stone_patio');
      const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial(matKey));
      mesh.position.y = rawElev - thick;
      this._registerMesh(mesh, {
        materialKey: matKey,
        castShadow: false,
        receiveShadow: true,
        addSketchEdges: true,
        hideInCritic: true,
        floor: fl,
      });
      this.floorGroups[fl].slabs.add(mesh);
    }

    // Ground-level outdoor stepping stones & patio pads inside outdoorFeatures[] (always grounded on yard)
    const outdoorFeatures = Array.isArray(planData?.outdoorFeatures) ? planData.outdoorFeatures : [];
    const stoneVariants = ['stepping_stone', 'stepping_stone_warm', 'stepping_stone_pale'];
    let stoneIdx = 0;
    for (const feat of outdoorFeatures) {
      if (!feat || !feat.kind) continue;
      const kind = String(feat.kind).toLowerCase();
      if (kind !== 'stepping_stone' && kind !== 'paver' && kind !== 'patio_pad') continue;
      const fl = this._itemFloor(feat);
      const isSteppingStone = kind === 'stepping_stone' || kind === 'paver';
      const matKey = isSteppingStone
        ? stoneVariants[stoneIdx % stoneVariants.length]
        : this.materialLib.getFloorMaterialKey(feat.material || 'stone_patio');
      stoneIdx += 1;

      const thick = Math.max(0.032, Number(feat.height ?? feat.thickness ?? 0.045));
      // Default top at y = -0.002m: cleanly above Lawn (-0.035m) & Real World (-0.045m),
      // while staying cleanly below Floor 1 CAD underlay (+0.004m) so zero z-fighting when CAD is ON.
      const baseY = Number.isFinite(feat.baseY)
        ? Number(feat.baseY)
        : Number.isFinite(feat.yBase)
          ? Number(feat.yBase)
          : -0.002 - thick;

      if (Array.isArray(feat.polygon) && feat.polygon.length >= 3) {
        const geo = createExtrudedPolygonGeometry(feat.polygon, thick);
        if (!geo) continue;
        const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial(matKey));
        mesh.position.y = baseY;
        this._registerMesh(mesh, {
          materialKey: matKey,
          castShadow: isSteppingStone,
          receiveShadow: true,
          addSketchEdges: true,
          hideInCritic: true,
          floor: fl,
        });
        this.floorGroups[fl].slabs.add(mesh);
      } else if (Array.isArray(feat.center) && feat.center.length >= 2) {
        const rx = Math.max(0.12, Number(feat.width ?? 0.6) * 0.5);
        const rz = Math.max(0.12, Number(feat.depth ?? 0.4) * 0.5);
        const seed = stoneIdx * 13.7 + Number(feat.center[0]) * 3.1 + Number(feat.center[1]) * 5.3;
        const geo = createOrganicSteppingStoneGeometry(rx, rz, thick, seed);
        const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial(matKey));
        mesh.position.set(Number(feat.center[0]), baseY, Number(feat.center[1]));
        if (Number.isFinite(feat.rotationDeg)) {
          mesh.rotation.y = -(Number(feat.rotationDeg) * Math.PI) / 180;
        }
        this._registerMesh(mesh, {
          materialKey: matKey,
          castShadow: isSteppingStone,
          receiveShadow: true,
          addSketchEdges: true,
          edgeThreshold: 28,
          hideInCritic: true,
          floor: fl,
        });
        this.floorGroups[fl].slabs.add(mesh);
      }
    }
  }

  _buildWallsAndOpenings(planData) {
    const walls = planData?.walls || [];
    for (const wall of walls) {
      const fl = this._itemFloor(wall);
      const defaultElev = this.floorElevations[fl] ?? 0;
      const defaultH = this.floorHeights[fl] ?? 3.0;
      const baseY = Number.isFinite(wall.baseY)
        ? Number(wall.baseY)
        : Number.isFinite(wall.yBase)
          ? Number(wall.yBase)
          : defaultElev;
      const wallH = Number.isFinite(wall.height) ? Number(wall.height) : defaultH;
      const matKey = this.materialLib.getWallMaterialKey(wall.type);
      const bucket = this.floorGroups[fl] || this.floorGroups[1];

      const isParapet = wall.type === 'parapet';
      const hideWallInCritic = isParapet || Boolean(wall.hideInCritic);

      // Case 1: Polygon Wall / Column / Shaft / Parapet
      if (Array.isArray(wall.polygon) && wall.polygon.length >= 3) {
        const geo = createExtrudedPolygonGeometry(wall.polygon, wallH);
        if (!geo) continue;
        const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial(matKey));
        mesh.position.y = baseY;
        mesh.userData.wallId = wall.id;
        this._registerMesh(mesh, {
          materialKey: matKey,
          criticRole: wall.type === 'railing' ? 'opening' : 'wall',
          castShadow: true,
          receiveShadow: true,
          addSketchEdges: true,
          hideInCritic: hideWallInCritic,
          floor: fl,
        });
        bucket.walls.add(mesh);
        continue;
      }

      // Case 2: Straight Wall / Parapet / Glass Railing Segment
      if (!Array.isArray(wall.start) || !Array.isArray(wall.end)) continue;
      const [x1, z1] = wall.start;
      const [x2, z2] = wall.end;
      const dx = x2 - x1;
      const dz = z2 - z1;
      const length = Math.hypot(dx, dz);
      const thickness = Math.max(0.04, wall.thickness ?? 0.15);
      if (length < 0.005 || wallH < 0.005) continue;

      const angleY = Math.atan2(-dz, dx);

      // Special Architectural Type: Sloped / Raked Exterior Stair Parapet (מעקה)
      if (wall.type === 'sloped_parapet') {
        this._buildSlopedParapet(bucket.walls, wall, x1, z1, baseY, length, thickness, angleY, matKey, fl);
        continue;
      }

      // Special Architectural Type: Gently Arched Header Beam (e.g. patio entrance beam)
      if (
        wall.type === 'arched_beam' ||
        wall.type === 'arched_header' ||
        wall.type === 'arch' ||
        (Number(wall.archRise) > 0.01 && (!Array.isArray(wall.openings) || wall.openings.length === 0))
      ) {
        this._buildArchedBeam(bucket.lintels, wall, x1, z1, baseY, wallH, length, thickness, angleY, matKey, fl);
        continue;
      }

      // Special Architectural Type: Vertical-Bar Anthracite Metal (or Glass) Balustrade Railing
      if (wall.type === 'railing') {
        this._buildBalustradeRailing(bucket.walls, wall, x1, z1, baseY, length, wallH, thickness, angleY, fl);
        continue;
      }

      const wallGroup = new THREE.Group();
      wallGroup.position.set(x1, baseY, z1);
      wallGroup.rotation.y = angleY;
      wallGroup.userData.wallId = wall.id;
      bucket.walls.add(wallGroup);

      const lintelGroup = new THREE.Group();
      lintelGroup.position.set(x1, baseY, z1);
      lintelGroup.rotation.y = angleY;
      bucket.lintels.add(lintelGroup);

      const openingGroup = new THREE.Group();
      openingGroup.position.set(x1, baseY, z1);
      openingGroup.rotation.y = angleY;
      bucket.openings.add(openingGroup);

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
            hideInCritic: hideWallInCritic,
            floor: fl,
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
            floor: fl,
          });
          wallGroup.add(sillMesh);
        }

        // 3. Solid Lintel / Header above opening (supports optional gentle segmental arch soffit; hidden in critic-mask)
        const lintelH = wallH - topY;
        if (lintelH > 0.005) {
          const opArchRise = Number(op.archRise ?? (op.kind === 'arched_opening' ? 0.3 : 0));
          if (opArchRise > 0.01 && lintelH > 0.14) {
            const archGeo = createArchedBeamGeometry(oW, lintelH, thickness, opArchRise, Number(op.topArchRise ?? 0));
            const archMesh = new THREE.Mesh(archGeo, this.materialLib.getMaterial(matKey));
            archMesh.position.set(oStart, topY, 0);
            this._registerMesh(archMesh, {
              materialKey: matKey,
              criticRole: 'wall',
              castShadow: true,
              receiveShadow: true,
              addSketchEdges: true,
              edgeThreshold: 20,
              hideInCritic: true,
              floor: fl,
            });
            lintelGroup.add(archMesh);
          } else {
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
              floor: fl,
            });
            lintelGroup.add(lintelMesh);
          }
        }

        // 4. Architectural Opening Assembly
        this._buildOpeningAssembly(openingGroup, op, oStart, oW, sillY, opH, thickness, fl);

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
          hideInCritic: hideWallInCritic,
          floor: fl,
        });
        wallGroup.add(pierMesh);
      }

      // Crisp stone coping cap on roof parapets (hidden in critic-mask so footprint width stays exact)
      if (wall.type === 'parapet' && openings.length === 0) {
        const capH = 0.04;
        const capGeo = new THREE.BoxGeometry(length + 0.02, capH, thickness + 0.035);
        const capMesh = new THREE.Mesh(capGeo, this.materialLib.getMaterial('parapet_cap'));
        capMesh.position.set(length * 0.5, wallH + capH * 0.5, 0);
        this._registerMesh(capMesh, {
          materialKey: 'parapet_cap',
          criticRole: 'wall',
          castShadow: true,
          receiveShadow: true,
          addSketchEdges: true,
          hideInCritic: true,
          floor: fl,
        });
        wallGroup.add(capMesh);
      }
    }
  }

  /**
   * Builds a solid raked/trapezoidal stucco parapet wall sloping linearly from
   * `baseY + startHeight` at `start` to `baseY + endHeight` at `end`, topped with
   * a crisp sloped stone coping cap (e.g. exterior East staircase parapet in v6).
   */
  _buildSlopedParapet(parentGroup, wall, x1, z1, baseY, length, thickness, angleY, matKey, floor) {
    const startH = Math.max(0.05, Number(wall.startHeight ?? wall.height ?? 1.05));
    const endH = Math.max(0.05, Number(wall.endHeight ?? wall.height ?? startH));

    const g = new THREE.Group();
    g.position.set(x1, baseY, z1);
    g.rotation.y = angleY;
    g.userData.wallId = wall.id;
    parentGroup.add(g);

    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(length, 0);
    shape.lineTo(length, endH);
    shape.lineTo(0, startH);
    shape.closePath();

    const bodyGeo = new THREE.ExtrudeGeometry(shape, {
      depth: thickness,
      bevelEnabled: false,
      curveSegments: 1,
    });
    bodyGeo.translate(0, 0, -thickness * 0.5);
    bodyGeo.computeVertexNormals();

    const bodyMesh = new THREE.Mesh(bodyGeo, this.materialLib.getMaterial(matKey));
    bodyMesh.userData.wallId = wall.id;
    this._registerMesh(bodyMesh, {
      materialKey: matKey,
      criticRole: 'wall',
      castShadow: true,
      receiveShadow: true,
      addSketchEdges: true,
      hideInCritic: Boolean(wall.hideInCritic),
      floor,
    });
    g.add(bodyMesh);

    // Crisp sloped stone coping cap flush along the raked top edge (hidden in critic-mask)
    const dh = endH - startH;
    const slopeLen = Math.hypot(length, dh);
    const slopeAngle = Math.atan2(dh, length);
    const capH = 0.042;
    const capGeo = new THREE.BoxGeometry(slopeLen + 0.03, capH, thickness + 0.038);
    const capMesh = new THREE.Mesh(capGeo, this.materialLib.getMaterial('parapet_cap'));
    capMesh.rotation.z = slopeAngle;
    capMesh.position.set(
      length * 0.5 - Math.sin(slopeAngle) * (capH * 0.5),
      (startH + endH) * 0.5 + Math.cos(slopeAngle) * (capH * 0.5),
      0
    );
    this._registerMesh(capMesh, {
      materialKey: 'parapet_cap',
      criticRole: 'wall',
      castShadow: true,
      receiveShadow: true,
      addSketchEdges: true,
      hideInCritic: true,
      floor,
    });
    g.add(capMesh);
  }

  /**
   * Builds a gently arched stucco header beam spanning from `start` to `end`
   * with a smooth circular segmental arch underside (`soffitY` rising by `archRise` at mid-span)
   * and a flat top flush with the adjacent mineral-plaster facade.
   */
  _buildArchedBeam(parentGroup, wall, x1, z1, baseY, wallH, length, thickness, angleY, matKey, floor) {
    const topY = baseY + wallH;
    const soffitY = Number.isFinite(wall.soffitY)
      ? Number(wall.soffitY)
      : Number.isFinite(wall.springY)
        ? Number(wall.springY)
        : baseY;
    const beamH = Math.max(0.16, topY - soffitY);
    const archRise = Number(wall.archRise ?? 0.32);
    const topArchRise = Number(wall.topArchRise ?? 0);

    const g = new THREE.Group();
    g.position.set(x1, soffitY, z1);
    g.rotation.y = angleY;
    g.userData.wallId = wall.id;
    parentGroup.add(g);

    const geo = createArchedBeamGeometry(length, beamH, thickness, archRise, topArchRise);
    const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial(matKey));
    mesh.userData.wallId = wall.id;
    this._registerMesh(mesh, {
      materialKey: matKey,
      criticRole: 'wall',
      castShadow: true,
      receiveShadow: true,
      addSketchEdges: true,
      edgeThreshold: 20,
      hideInCritic: wall.hideInCritic !== false,
      floor,
    });
    g.add(mesh);
  }

  _buildBalustradeRailing(parentGroup, wall, x1, z1, baseY, length, height, thickness, angleY, floor) {
    const g = new THREE.Group();
    g.position.set(x1, baseY, z1);
    g.rotation.y = angleY;
    g.userData.wallId = wall.id;
    parentGroup.add(g);

    const railH = Math.max(0.85, height || 1.05);
    const hideAllInCritic = wall.hideInCritic === true;

    // Optional glass balustrade style if explicitly requested
    if (wall.style === 'glass') {
      const baseShoeH = 0.06;
      const topBarH = 0.05;
      const glassH = Math.max(0.2, railH - baseShoeH - topBarH);

      const shoeMesh = new THREE.Mesh(
        new THREE.BoxGeometry(length, baseShoeH, Math.min(0.08, Math.max(0.05, thickness))),
        this.materialLib.getMaterial('railing')
      );
      shoeMesh.position.set(length * 0.5, baseShoeH * 0.5, 0);
      this._registerMesh(shoeMesh, {
        materialKey: 'railing',
        criticRole: 'opening',
        castShadow: true,
        receiveShadow: true,
        addSketchEdges: true,
        hideInCritic: hideAllInCritic,
        floor,
      });
      g.add(shoeMesh);

      const glassMesh = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(0.05, length - 0.04), glassH, 0.018),
        this.materialLib.getMaterial('railing_glass')
      );
      glassMesh.position.set(length * 0.5, baseShoeH + glassH * 0.5, 0);
      this._registerMesh(glassMesh, {
        materialKey: 'railing_glass',
        criticRole: 'opening',
        castShadow: false,
        receiveShadow: false,
        addSketchEdges: false,
        hideInCritic: true,
        floor,
      });
      g.add(glassMesh);

      const topMesh = new THREE.Mesh(
        new THREE.BoxGeometry(length + 0.02, topBarH, 0.065),
        this.materialLib.getMaterial('frame_aluminum')
      );
      topMesh.position.set(length * 0.5, railH - topBarH * 0.5, 0);
      this._registerMesh(topMesh, {
        materialKey: 'frame_aluminum',
        criticRole: 'opening',
        castShadow: true,
        receiveShadow: true,
        addSketchEdges: true,
        hideInCritic: true,
        floor,
      });
      g.add(topMesh);
      return;
    }

    // Default sleek architectural vertical-bar anthracite metal balustrade
    const railDepth = Math.min(0.06, Math.max(0.04, thickness * 0.65));
    const topRailH = 0.045;
    const botRailH = 0.032;
    const botClearY = 0.055;
    const postSize = 0.042;
    const balusterSize = 0.018;
    const balusterH = Math.max(0.2, railH - topRailH - (botClearY + botRailH));
    const balusterCenterY = botClearY + botRailH + balusterH * 0.5;

    // Bottom horizontal rail
    const botRail = new THREE.Mesh(
      new THREE.BoxGeometry(length, botRailH, railDepth),
      this.materialLib.getMaterial('railing')
    );
    botRail.position.set(length * 0.5, botClearY + botRailH * 0.5, 0);
    this._registerMesh(botRail, {
      materialKey: 'railing',
      criticRole: 'opening',
      castShadow: true,
      receiveShadow: true,
      addSketchEdges: true,
      hideInCritic: hideAllInCritic,
      floor,
    });
    g.add(botRail);

    // Top horizontal handrail
    const topRail = new THREE.Mesh(
      new THREE.BoxGeometry(length + 0.02, topRailH, railDepth + 0.012),
      this.materialLib.getMaterial('railing')
    );
    topRail.position.set(length * 0.5, railH - topRailH * 0.5, 0);
    this._registerMesh(topRail, {
      materialKey: 'railing',
      criticRole: 'opening',
      castShadow: true,
      receiveShadow: true,
      addSketchEdges: true,
      hideInCritic: true,
      floor,
    });
    g.add(topRail);

    // Slim structural end & intermediate posts (~1.6m max span)
    const postSpans = Math.max(1, Math.ceil(length / 1.65));
    const postXs = [];
    for (let i = 0; i <= postSpans; i++) {
      const px = i === 0 ? Math.min(length * 0.5, postSize * 0.5)
        : i === postSpans ? Math.max(length * 0.5, length - postSize * 0.5)
        : (length * i) / postSpans;
      postXs.push(px);
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(postSize, railH - topRailH, postSize),
        this.materialLib.getMaterial('railing')
      );
      post.position.set(px, (railH - topRailH) * 0.5, 0);
      this._registerMesh(post, {
        materialKey: 'railing',
        criticRole: 'opening',
        castShadow: true,
        receiveShadow: true,
        addSketchEdges: true,
        hideInCritic: true,
        floor,
      });
      g.add(post);
    }

    // Evenly spaced vertical square balusters (~0.11m pitch)
    const spacing = 0.11;
    const innerStart = postSize + 0.04;
    const innerEnd = length - postSize - 0.04;
    if (innerEnd > innerStart) {
      const count = Math.max(1, Math.round((innerEnd - innerStart) / spacing));
      const step = (innerEnd - innerStart) / count;
      for (let i = 0; i <= count; i++) {
        const bx = innerStart + i * step;
        // Skip balusters that coincide with an intermediate structural post
        if (postXs.some((px) => Math.abs(bx - px) < postSize * 0.85)) continue;
        const bar = new THREE.Mesh(
          new THREE.BoxGeometry(balusterSize, balusterH, balusterSize),
          this.materialLib.getMaterial('railing')
        );
        bar.position.set(bx, balusterCenterY, 0);
        this._registerMesh(bar, {
          materialKey: 'railing',
          criticRole: 'opening',
          castShadow: true,
          receiveShadow: false,
          addSketchEdges: false,
          hideInCritic: true,
          floor,
        });
        g.add(bar);
      }
    }
  }

  _buildOpeningAssembly(parentGroup, op, oStart, oW, sillY, opH, wallThick, floor = 1) {
    const kind = op.kind || 'door';
    const centerX = oStart + oW * 0.5;
    const centerY = sillY + opH * 0.5;

    // Exact cyan footprint bar visible ONLY in critic-mask mode
    const criticBarGeo = new THREE.BoxGeometry(oW, Math.max(0.25, opH), wallThick);
    const criticBar = new THREE.Mesh(criticBarGeo, this.materialLib.critic.opening);
    criticBar.position.set(centerX, centerY, 0);
    criticBar.visible = false;
    criticBar.castShadow = false;
    criticBar.receiveShadow = false;
    criticBar.userData.floor = floor;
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
        floor,
      });
      parentGroup.add(mesh);
      return mesh;
    };

    if (kind === 'opening') {
      const trimT = 0.014;
      const trimDepth = wallThick + 0.012;
      addPart(new THREE.BoxGeometry(trimT, opH, trimDepth), oStart + trimT * 0.5, centerY, 0, 'wall_interior', { addSketchEdges: false });
      addPart(new THREE.BoxGeometry(trimT, opH, trimDepth), oStart + oW - trimT * 0.5, centerY, 0, 'wall_interior', { addSketchEdges: false });
      return;
    }

    if (kind === 'window' || kind === 'high_window') {
      const frameFace = 0.045;
      const frameDepth = Math.min(wallThick * 0.58, 0.11);

      addPart(new THREE.BoxGeometry(oW, frameFace, frameDepth), centerX, sillY + frameFace * 0.5, 0, 'frame_aluminum');
      addPart(new THREE.BoxGeometry(oW, frameFace, frameDepth), centerX, sillY + opH - frameFace * 0.5, 0, 'frame_aluminum');
      const innerH = Math.max(0.05, opH - frameFace * 2);
      addPart(new THREE.BoxGeometry(frameFace, innerH, frameDepth), oStart + frameFace * 0.5, centerY, 0, 'frame_aluminum');
      addPart(new THREE.BoxGeometry(frameFace, innerH, frameDepth), oStart + oW - frameFace * 0.5, centerY, 0, 'frame_aluminum');

      const panes = oW >= 2.1 ? 3 : oW >= 1.1 ? 2 : 1;
      for (let m = 1; m < panes; m++) {
        const mx = oStart + (oW * m) / panes;
        addPart(new THREE.BoxGeometry(0.036, innerH, frameDepth * 0.85), mx, centerY, 0, 'frame_aluminum');
      }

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

      addPart(new THREE.BoxGeometry(oW, 0.02, frameDepth), centerX, sillY + 0.01, 0, 'frame_aluminum');
      addPart(new THREE.BoxGeometry(oW, frameFace, frameDepth), centerX, sillY + opH - frameFace * 0.5, 0, 'frame_aluminum');
      const innerH = Math.max(0.1, opH - frameFace - 0.02);
      const innerCenterY = sillY + 0.02 + innerH * 0.5;
      addPart(new THREE.BoxGeometry(frameFace, innerH, frameDepth), oStart + frameFace * 0.5, innerCenterY, 0, 'frame_aluminum');
      addPart(new THREE.BoxGeometry(frameFace, innerH, frameDepth), oStart + oW - frameFace * 0.5, innerCenterY, 0, 'frame_aluminum');

      const leafCount = oW >= 3.2 ? 3 : 2;
      const innerW = Math.max(0.2, oW - frameFace * 2);
      const leafW = innerW / leafCount + 0.03;
      const stileW = 0.04;

      for (let i = 0; i < leafCount; i++) {
        const lx = oStart + frameFace + (innerW / leafCount) * (i + 0.5);
        const lz = (i % 2 === 0 ? -1 : 1) * (frameDepth * 0.22);

        addPart(new THREE.BoxGeometry(stileW, innerH, 0.036), lx - leafW * 0.5 + stileW * 0.5, innerCenterY, lz, 'frame_aluminum');
        addPart(new THREE.BoxGeometry(stileW, innerH, 0.036), lx + leafW * 0.5 - stileW * 0.5, innerCenterY, lz, 'frame_aluminum');
        addPart(new THREE.BoxGeometry(leafW - stileW * 2, stileW, 0.036), lx, sillY + 0.02 + stileW * 0.5, lz, 'frame_aluminum');
        addPart(new THREE.BoxGeometry(leafW - stileW * 2, stileW, 0.036), lx, sillY + opH - frameFace - stileW * 0.5, lz, 'frame_aluminum');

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

    addPart(new THREE.BoxGeometry(jambThick, opH, jambDepth), oStart + jambThick * 0.5, centerY, 0, jambMatKey);
    addPart(new THREE.BoxGeometry(jambThick, opH, jambDepth), oStart + oW - jambThick * 0.5, centerY, 0, jambMatKey);
    const clearW = Math.max(0.2, oW - jambThick * 2);
    const clearH = Math.max(0.4, opH - jambThick);
    addPart(new THREE.BoxGeometry(clearW, jambThick, jambDepth), centerX, sillY + opH - jambThick * 0.5, 0, jambMatKey);

    const swing = op.swing || 'left_in';
    const hingeRight = swing.startsWith('right');
    const swingOut = swing.endsWith('out');

    const pivotX = hingeRight ? oStart + oW - jambThick : oStart + jambThick;
    const pivotZ = swingOut ? wallThick * 0.35 : -wallThick * 0.35;
    const pivot = new THREE.Group();
    pivot.position.set(pivotX, sillY, pivotZ);

    const openDir = (hingeRight ? -1 : 1) * (swingOut ? -1 : 1);
    const openAngle = kind === 'mamad_door' ? openDir * 0.95 : openDir * 1.15;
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
      floor,
    });
    pivot.add(leafMesh);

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
      floor,
    });
    pivot.add(handleMesh);
  }

  _buildStairs(planData) {
    const stairsList = planData?.stairs || [];

    for (const stair of stairsList) {
      const fl = this._itemFloor(stair);
      const bucket = this.floorGroups[fl] || this.floorGroups[1];
      const steps = Array.isArray(stair.steps) ? [...stair.steps] : [];
      steps.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      if (steps.length === 0) continue;

      // On 2-floor plans stairs climb cleanly up to Floor 2 (3.50m + 0.95m handrail);
      // on 1-floor plans clip handrail cleanly under the 3.0m ceiling slab.
      const maxRailTopY =
        this.floorCount >= 2
          ? (this.floorElevations[2] ?? 3.5) + 0.98
          : (this.floorHeights[1] ?? 3.0) - 0.04;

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
            floor: fl,
          });
          bucket.stairs.add(bodyMesh);
        }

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
            floor: fl,
          });
          bucket.stairs.add(treadMesh);
        }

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

      if (stepCenters.length >= 2) {
        const railHeight = 0.92;
        const COS_MAX_TURN = Math.cos((35 * Math.PI) / 180); // Split flights when direction turns > 35° (e.g. U-stair winders)

        // Partition steps into clean straight flights so winder corners never spawn floating jumped bars
        const flights = [];
        let curFlight = [stepCenters[0]];
        let prevDir = null;

        for (let i = 1; i < stepCenters.length; i++) {
          const prev = stepCenters[i - 1];
          const cur = stepCenters[i];
          const dx = cur.cx - prev.cx;
          const dz = cur.cz - prev.cz;
          const dist = Math.hypot(dx, dz);
          if (dist < 0.01) continue;
          const dir = { x: dx / dist, z: dz / dist };

          const tooFar = dist > 1.15;
          const sharpTurn = prevDir !== null && dir.x * prevDir.x + dir.z * prevDir.z < COS_MAX_TURN;

          if (tooFar || sharpTurn) {
            if (curFlight.length >= 2) {
              flights.push(curFlight);
            }
            curFlight = [cur];
            prevDir = null;
          } else {
            curFlight.push(cur);
            prevDir = dir;
          }
        }
        if (curFlight.length >= 2) {
          flights.push(curFlight);
        }

        for (const flight of flights) {
          const first = flight[0];
          const last = flight[flight.length - 1];
          const ftx = last.cx - first.cx;
          const ftz = last.cz - first.cz;
          const ftLen = Math.hypot(ftx, ftz);
          if (ftLen < 0.25) continue;

          // Consistent straight-flight normal (right side of travel direction)
          const nx = -ftz / ftLen;
          const nz = ftx / ftLen;

          const railPoints = [];
          const postRecords = [];

          for (let i = 0; i < flight.length; i++) {
            const cur = flight[i];
            let maxProj = 0;
            for (const [px, pz] of cur.poly) {
              const proj = (px - cur.cx) * nx + (pz - cur.cz) * nz;
              if (proj > maxProj) maxProj = proj;
            }
            const offset = Math.max(0.15, maxProj - 0.05);
            const rx = cur.cx + nx * offset;
            const rz = cur.cz + nz * offset;
            const rawTopY = cur.y + railHeight;

            if (cur.y >= maxRailTopY - 0.14) break;
            const clippedTopY = Math.min(rawTopY, maxRailTopY);
            const postH = clippedTopY - cur.y;
            if (postH < 0.14) break;

            if (rawTopY > maxRailTopY) {
              if (railPoints.length > 0) {
                const lastPt = railPoints[railPoints.length - 1];
                const dy = rawTopY - lastPt.y;
                if (dy > 1e-3 && lastPt.y < maxRailTopY) {
                  const t = Math.min(1, Math.max(0, (maxRailTopY - lastPt.y) / dy));
                  railPoints.push(
                    new THREE.Vector3(
                      lastPt.x + (rx - lastPt.x) * t,
                      maxRailTopY,
                      lastPt.z + (rz - lastPt.z) * t
                    )
                  );
                }
              }
              break;
            }

            railPoints.push(new THREE.Vector3(rx, clippedTopY, rz));
            postRecords.push({ rx, rz, baseY: cur.y, postH });
          }

          // Require at least 2 valid anchored points before emitting any bar/posts
          if (railPoints.length < 2) continue;

          for (let i = 0; i < postRecords.length; i++) {
            if (i === 0 || i === postRecords.length - 1 || i % 2 === 0) {
              const pr = postRecords[i];
              const postGeo = new THREE.CylinderGeometry(0.012, 0.012, pr.postH, 8);
              const postMesh = new THREE.Mesh(postGeo, this.materialLib.getMaterial('railing'));
              postMesh.position.set(pr.rx, pr.baseY + pr.postH * 0.5, pr.rz);
              this._registerMesh(postMesh, {
                materialKey: 'railing',
                castShadow: true,
                receiveShadow: false,
                addSketchEdges: false,
                hideInCritic: true,
                floor: fl,
              });
              bucket.railings.add(postMesh);
            }
          }

          for (let i = 0; i < railPoints.length - 1; i++) {
            const p0 = railPoints[i];
            const p1 = railPoints[i + 1];
            const segLen = p0.distanceTo(p1);
            if (segLen < 0.02 || segLen > 2.2) continue;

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
              floor: fl,
            });
            bucket.railings.add(barMesh);
          }
        }
      }
    }
  }

  /**
   * Builds slatted architectural wooden pergolas (e.g. West Garden Patio & North Laundry terrace).
   */
  _buildPergolas(planData) {
    const pergolas = Array.isArray(planData?.pergolas) ? planData.pergolas : [];
    for (const pg of pergolas) {
      const fl = pg.floor === 2 || pg.floor === '2' || Number(pg.elevation ?? pg.baseY ?? pg.yBase) >= 4.5 ? 2 : 1;
      const bucket = this.floorGroups[fl] || this.floorGroups[1];
      const elev = Number(pg.elevation ?? pg.baseY ?? pg.yBase ?? (fl === 2 ? 6.35 : (this.floorHeights[1] ?? 3.12)));
      const beamH = Math.max(0.08, Number(pg.beamHeight ?? pg.height ?? 0.16));

      // Case 1: Explicit slat polygons provided by CAD extractor
      if (Array.isArray(pg.slats) && pg.slats.length > 0) {
        for (const slatPoly of pg.slats) {
          const poly = Array.isArray(slatPoly?.polygon) ? slatPoly.polygon : slatPoly;
          const geo = createExtrudedPolygonGeometry(poly, beamH);
          if (!geo) continue;
          const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial('pergola_wood'));
          mesh.position.y = elev;
          this._registerMesh(mesh, {
            materialKey: 'pergola_wood',
            castShadow: true,
            receiveShadow: true,
            addSketchEdges: true,
            hideInCritic: true,
            floor: fl,
          });
          bucket.pergolas.add(mesh);
        }
      }

      // Perimeter frame beams & auto-slats from bounding polygon
      const cleanPoly = cleanPolygonXZ(pg.polygon);
      if (cleanPoly) {
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const [x, z] of cleanPoly) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
        const spanX = maxX - minX;
        const spanZ = maxZ - minZ;
        const cx = (minX + maxX) * 0.5;
        const cz = (minZ + maxZ) * 0.5;
        const frameW = 0.11;
        const frameH = beamH + 0.04;

        // 4 outer timber perimeter fascia beams
        const addBeam = (w, h, d, x, y, z) => {
          const mesh = new THREE.Mesh(
            new THREE.BoxGeometry(w, h, d),
            this.materialLib.getMaterial('pergola_wood')
          );
          mesh.position.set(x, y, z);
          this._registerMesh(mesh, {
            materialKey: 'pergola_wood',
            castShadow: true,
            receiveShadow: true,
            addSketchEdges: true,
            hideInCritic: true,
            floor: fl,
          });
          bucket.pergolas.add(mesh);
        };

        addBeam(spanX, frameH, frameW, cx, elev + frameH * 0.5, minZ + frameW * 0.5);
        addBeam(spanX, frameH, frameW, cx, elev + frameH * 0.5, maxZ - frameW * 0.5);
        addBeam(frameW, frameH, Math.max(0.1, spanZ - frameW * 2), minX + frameW * 0.5, elev + frameH * 0.5, cz);
        addBeam(frameW, frameH, Math.max(0.1, spanZ - frameW * 2), maxX - frameW * 0.5, elev + frameH * 0.5, cz);

        // If no explicit slats were provided, generate crisp architectural timber slats across shorter span
        if (!Array.isArray(pg.slats) || pg.slats.length === 0) {
          const slatW = Math.max(0.035, Number(pg.slatWidth ?? 0.055));
          const slatSpacing = Math.max(0.12, Number(pg.slatSpacing ?? 0.24));
          const axis = pg.slatAxis || (spanX <= spanZ ? 'x' : 'z');

          if (axis === 'x') {
            // Slats span along X, arrayed along Z
            const count = Math.max(2, Math.floor((spanZ - frameW * 2) / slatSpacing));
            const step = (spanZ - frameW * 2) / (count + 1);
            for (let i = 1; i <= count; i++) {
              addBeam(Math.max(0.1, spanX - frameW * 2), beamH, slatW, cx, elev + beamH * 0.5, minZ + frameW + i * step);
            }
          } else {
            // Slats span along Z, arrayed along X
            const count = Math.max(2, Math.floor((spanX - frameW * 2) / slatSpacing));
            const step = (spanX - frameW * 2) / (count + 1);
            for (let i = 1; i <= count; i++) {
              addBeam(slatW, beamH, Math.max(0.1, spanZ - frameW * 2), minX + frameW + i * step, elev + beamH * 0.5, cz);
            }
          }
        }
      }
    }
  }

  _buildCeilingAndRoofSlabs(planData) {
    if (this.floorCount >= 2) {
      // Floor 2 roof slabs (toggleable via Ceiling/Roof switch)
      const roofSlabs = planData?.floorSlab?.roofSlabs || [];
      const f2Top = (this.floorElevations[2] ?? 3.5) + (this.floorHeights[2] ?? 3.0);

      if (roofSlabs.length > 0) {
        for (const slab of roofSlabs) {
          const elev = Number(slab.elevation ?? f2Top);
          const thick = Math.max(0.14, Number(slab.thickness ?? 0.26));
          const geo = createExtrudedPolygonGeometry(slab.polygon, thick, slab.holes || null, { splitTopBottom: true });
          if (!geo) continue;
          const matKeys = ['ceiling', 'wall_exterior', 'ceiling'];
          const mesh = new THREE.Mesh(
            geo,
            matKeys.map((k) => this.materialLib.getMaterial(k))
          );
          mesh.position.y = elev;
          this._registerMesh(mesh, {
            materialKey: 'ceiling',
            materialKeys: matKeys,
            castShadow: true,
            receiveShadow: true,
            addSketchEdges: true,
            hideInCritic: true,
            floor: 2,
          });
          this.floorGroups[2].ceiling.add(mesh);
        }
      } else {
        // Fallback: use Floor 2 indoor upperSlabs as roof footprint
        const f2Indoor = (planData?.floorSlab?.upperSlabs || []).filter((s) => s.kind === 'indoor');
        for (const slab of f2Indoor) {
          const geo = createExtrudedPolygonGeometry(slab.polygon, 0.24, slab.holes || null);
          if (!geo) continue;
          const mesh = new THREE.Mesh(geo, this.materialLib.getMaterial('ceiling'));
          mesh.position.y = f2Top;
          this._registerMesh(mesh, {
            materialKey: 'ceiling',
            castShadow: true,
            receiveShadow: true,
            addSketchEdges: true,
            hideInCritic: true,
            floor: 2,
          });
          this.floorGroups[2].ceiling.add(mesh);
        }
      }
      return;
    }

    // 1-floor plan (v4): Floor 1 ceiling slab at ceilingHeight
    const ceilingHeight = this.floorHeights[1] ?? 3.0;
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
        floor: 1,
      });
      this.floorGroups[1].ceiling.add(mesh);
    }
  }

  /**
   * Builds subtle vertical dashed corner guide lines connecting Floor 1 to exploded Floor 2 in Split view.
   */
  _buildSplitGuideLines(planData) {
    const f2Walls = (planData?.walls || []).filter((w) => this._itemFloor(w) === 2);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const addPt = (x, z) => {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    };
    for (const w of f2Walls) {
      if (Array.isArray(w.start) && Array.isArray(w.end)) {
        addPt(w.start[0], w.start[1]);
        addPt(w.end[0], w.end[1]);
      } else if (Array.isArray(w.polygon)) {
        for (const [x, z] of w.polygon) addPt(x, z);
      }
    }
    if (!Number.isFinite(minX)) {
      minX = -8; maxX = 8; minZ = -6; maxZ = 6;
    }

    const corners = [
      [minX, minZ],
      [maxX, minZ],
      [maxX, maxZ],
      [minX, maxZ],
    ];
    const y0 = this.floorHeights[1] ?? 3.12;
    const y1 = y0 + SPLIT_OFFSET_Y;

    const lineMat = new THREE.LineDashedMaterial({
      color: 0x38bdf8,
      dashSize: 0.25,
      gapSize: 0.18,
      transparent: true,
      opacity: 0.72,
    });

    for (const [cx, cz] of corners) {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(cx, y0, cz),
        new THREE.Vector3(cx, y1, cz),
      ]);
      const line = new THREE.Line(geo, lineMat);
      line.computeLineDistances();
      line.userData.ownMaterial = true;
      this.splitGuidesGroup.add(line);
    }
  }

  setFloorView(mode, { immediate = false } = {}) {
    const raw = String(mode ?? 'all').trim().toLowerCase();
    const mapped = raw === 'both' ? 'all' : raw;
    const allowed = ['all', '1', '2', 'split'];
    const normalized = this.floorCount >= 2 && allowed.includes(mapped) ? mapped : 'all';
    this.floorView = normalized;
    this.applyFloorViewState({ immediate });
  }

  setCriticFloor(floorNum) {
    const fl = Number(floorNum) === 2 && this.floorCount >= 2 ? 2 : 1;
    this.criticFloor = fl;
    if (this.renderMode === 'critic-mask') {
      this.applyRenderMode('critic-mask');
    }
  }

  applyFloorViewState({ immediate = false } = {}) {
    if (!this.floorGroups[1] || !this.floorGroups[2]) return;

    const isCritic = this.renderMode === 'critic-mask';
    if (isCritic) {
      this.floorGroups[1].container.visible = this.criticFloor === 1;
      this.floorGroups[2].container.visible = this.criticFloor === 2 && this.floorCount >= 2;
      this.floorGroups[2].container.position.y = 0;
      if (this.splitGuidesGroup) this.splitGuidesGroup.visible = false;
      return;
    }

    const isMulti = this.floorCount >= 2;
    const showF1 = !isMulti || this.floorView !== '2';
    const showF2 = isMulti && this.floorView !== '1';
    this.floorGroups[1].container.visible = showF1;
    this.floorGroups[2].container.visible = showF2;

    this._splitTargetY = isMulti && this.floorView === 'split' ? SPLIT_OFFSET_Y : 0;
    if (immediate) {
      this._splitCurrentY = this._splitTargetY;
      this.floorGroups[2].container.position.y = this._splitCurrentY;
    }

    if (this.splitGuidesGroup) {
      this.splitGuidesGroup.visible = isMulti && this.floorView === 'split';
    }

    // Update ceiling visibility cleanly per floorView
    this._applyCeilingVisibility();
    this.setUnderlayMode(this.underlayMode);
  }

  /**
   * Smoothly animates Floor 2 vertical offset during Split transitions.
   */
  update(dt) {
    if (!this.floorGroups[2] || this.renderMode === 'critic-mask') return;
    const diff = this._splitTargetY - this._splitCurrentY;
    if (Math.abs(diff) < 0.002) {
      if (this._splitCurrentY !== this._splitTargetY) {
        this._splitCurrentY = this._splitTargetY;
        this.floorGroups[2].container.position.y = this._splitCurrentY;
      }
      return;
    }
    const alpha = Math.min(1, Math.max(0.01, dt) * 10);
    this._splitCurrentY += diff * alpha;
    this.floorGroups[2].container.position.y = this._splitCurrentY;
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

  _applyCeilingVisibility() {
    const isCritic = this.renderMode === 'critic-mask';
    if (this.floorCount >= 2) {
      if (this.floorGroups[1]?.ceiling) this.floorGroups[1].ceiling.visible = false;
      if (this.floorGroups[2]?.ceiling) {
        // In F2 cutaway focus or Split diagram, keep roof open unless user explicitly turned Ceiling/Roof ON
        this.floorGroups[2].ceiling.visible = isCritic ? false : this.ceilingVisible;
      }
    } else {
      if (this.floorGroups[1]?.ceiling) {
        this.floorGroups[1].ceiling.visible = isCritic ? false : this.ceilingVisible;
      }
    }
  }

  setCeilingVisible(visible) {
    this.ceilingVisible = Boolean(visible);
    this._applyCeilingVisibility();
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

    const m1 = this.underlayMeshes[1];
    const m2 = this.underlayMeshes[2];
    if (m1) m1.visible = false;
    if (m2) m2.visible = false;

    if (this.renderMode === 'critic-mask' || normalized === 'none') return;

    const applyTex = (mesh, level, { transparentPaper = false } = {}) => {
      if (!mesh) return false;
      const bank = this.underlayTextures[level] || {};
      const useTransparent = transparentPaper && Boolean(bank.cadTransparent);

      let tex = null;
      if (normalized === 'cad') {
        tex = useTransparent ? bank.cadTransparent : bank.cad;
      } else {
        tex = bank.colored || (level === 2 ? (useTransparent ? bank.cadTransparent : bank.cad) : null);
      }

      if (!tex) return false;

      const isTransparentTex = tex === bank.cadTransparent;
      mesh.material.map = tex;
      mesh.material.transparent = isTransparentTex;
      mesh.material.alphaTest = isTransparentTex ? 0.02 : 0;
      mesh.material.depthWrite = !isTransparentTex;
      mesh.renderOrder = isTransparentTex ? 3 : 1;
      mesh.material.needsUpdate = true;
      mesh.visible = true;
      return true;
    };

    if (this.floorCount >= 2) {
      if (this.floorView === '1') {
        applyTex(m1, 1, { transparentPaper: false });
      } else if (this.floorView === '2') {
        applyTex(m2, 2, { transparentPaper: false });
      } else {
        // Both ('all') and Exploded ('split'): show CAD on BOTH floors simultaneously —
        // full Floor 1 CAD at y = 0.004m + transparent-paper Floor 2 CAD at y = 3.504m (lifting with F2 in Split)
        applyTex(m1, 1, { transparentPaper: false });
        applyTex(m2, 2, { transparentPaper: true });
      }
    } else {
      applyTex(m1, 1, { transparentPaper: false });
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
      if (isCritic && mesh.userData.floor !== this.criticFloor) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      if (Array.isArray(mesh.userData.materialKeys) && !isCritic) {
        mesh.material = mesh.userData.materialKeys.map((k) =>
          this.materialLib.getMaterial(k, mode, mesh.userData.criticRole)
        );
      } else {
        mesh.material = this.materialLib.getMaterial(
          mesh.userData.materialKey,
          mode,
          mesh.userData.criticRole
        );
      }
    }

    for (const bar of this.criticOnlyMeshes) {
      bar.visible = isCritic && bar.userData.floor === this.criticFloor;
    }

    for (const edge of this.sketchEdges) {
      edge.visible = isSketch;
    }

    for (const lvl of [1, 2]) {
      const fg = this.floorGroups[lvl];
      if (!fg) continue;
      fg.lintels.visible = !isCritic;
      fg.railings.visible = !isCritic;
      fg.pergolas.visible = !isCritic;
      fg.slabs.visible = !isCritic;
    }

    if (this.groups.ground) {
      this.groups.ground.visible = isCritic ? false : this.groundVisible;
    }

    this.applyFloorViewState({ immediate: true });
    this._applyCeilingVisibility();
    this.setUnderlayMode(this.underlayMode);
  }
}
