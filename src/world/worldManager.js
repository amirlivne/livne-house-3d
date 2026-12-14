import * as THREE from 'three';
import { AtmosphericSky } from './atmosphere.js';
import { VineBorderFence } from './vineFence.js';
import { NeighborHouses } from './neighborHouses.js';
import { PropertyPathways } from './pathways.js';
import { ShedBuilder, SHED_PRESETS, SHED_LIMITS } from './shedBuilder.js';

export { SHED_PRESETS, SHED_LIMITS };

/**
 * Resolves subpath-safe candidate URLs for shared site-wide world assets under ./world/.
 * Works cleanly under local serve.py (/world/*), Vite (public/world/*), GitHub Pages
 * subpaths (https://<user>.github.io/<repo>/world/*), and plain static root servers.
 */
function resolveSharedWorldCandidates(filename, customWorldBase = null) {
  const clean = String(filename || '').replace(/^\.?\/*/, '');
  const list = [];
  if (customWorldBase) {
    const base = String(customWorldBase).replace(/\/+$/, '');
    list.push(`${base}/${clean}`);
  }
  const relPrimary = `./world/${clean}`;
  if (typeof window !== 'undefined' && window.location?.href) {
    try {
      list.push(new URL(relPrimary, window.location.href).href);
      list.push(new URL(`./public/world/${clean}`, window.location.href).href);
      return [...new Set(list)];
    } catch (_) {
      // Fall back to plain relative strings
    }
  }
  list.push(relPrimary, `./public/world/${clean}`);
  return [...new Set(list)];
}

const WGS84_A = 6378137.0;
const WGS84_F = 1.0 / 298.257223563;
const WGS84_E2 = 2.0 * WGS84_F - WGS84_F * WGS84_F;
const DEG2RAD = Math.PI / 180.0;

/**
 * Converts WGS84 geodetic (latDeg, lonDeg, ellipsoidalHeightM) to WGS84 ECEF meters.
 */
export function wgs84ToECEF(latDeg, lonDeg, heightEllipM = 0) {
  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);
  const N = WGS84_A / Math.sqrt(1.0 - WGS84_E2 * sinLat * sinLat);
  return new THREE.Vector3(
    (N + heightEllipM) * cosLat * cosLon,
    (N + heightEllipM) * cosLat * sinLon,
    (N * (1.0 - WGS84_E2) + heightEllipM) * sinLat
  );
}

/**
 * Computes the exact 4x4 transform matrix mapping WGS84 ECEF coordinates into
 * Livne House local Three.js coordinates (+X plan-Right, +Y Up, +Z plan-Down),
 * anchored at GovMap Gush 19959 / Helka 297 / Migrash 4.
 *
 * Matches jeantimex/geospatial's WGS84 ECEF <-> Local ENU frame with our exact
 * heading rotation (`alpha = -northAngleDeg`, true bearing of plan-Up `-Z`).
 */
export function computeEcefToHouseMatrix(anchor, elevationOffsetM = 0) {
  const latDeg = anchor?.lat ?? 32.96720389;
  const lonDeg = anchor?.lon ?? 35.09612136;
  const ellipH =
    (Number.isFinite(anchor?.ellipsoidalHeightM)
      ? anchor.ellipsoidalHeightM
      : (anchor?.elevationM ?? 18.74) + (anchor?.geoidUndulationM ?? 19.2)) + elevationOffsetM;
  const northAngleDeg = Number.isFinite(anchor?.northAngleDeg) ? anchor.northAngleDeg : -16.1749;
  const alpha = -northAngleDeg * DEG2RAD; // True bearing of plan-Up (-Z) CW from North

  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);

  const originECEF = wgs84ToECEF(latDeg, lonDeg, ellipH);

  // Local ENU unit vectors expressed in WGS84 ECEF
  const east = new THREE.Vector3(-sinLon, cosLon, 0).normalize();
  const north = new THREE.Vector3(-sinLat * cosLon, -sinLat * sinLon, cosLat).normalize();
  const up = new THREE.Vector3(cosLat * cosLon, cosLat * sinLon, sinLat).normalize();

  // House local basis (+X, +Y, +Z) in ECEF:
  //   E = x * cos(a) - z * sin(a)
  //   N = -x * sin(a) - z * cos(a)
  //   U = y
  const cosA = Math.cos(alpha);
  const sinA = Math.sin(alpha);
  const axisX = new THREE.Vector3()
    .addScaledVector(east, cosA)
    .addScaledVector(north, -sinA)
    .normalize();
  const axisY = up.clone();
  const axisZ = new THREE.Vector3()
    .addScaledVector(east, -sinA)
    .addScaledVector(north, -cosA)
    .normalize();

  const houseToEcef = new THREE.Matrix4().makeBasis(axisX, axisY, axisZ);
  houseToEcef.setPosition(originECEF);
  return houseToEcef.invert();
}

/**
 * Builds an extruded building polygon mesh from 2D [x, z] points.
 */
function createBuildingGeometry(pointsXZ, height, skirtDepth = 2.0) {
  if (!Array.isArray(pointsXZ) || pointsXZ.length < 3) return null;
  const clean = [];
  for (const pt of pointsXZ) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const x = Number(pt[0]);
    const z = Number(pt[1]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    if (clean.length > 0) {
      const prev = clean[clean.length - 1];
      if (Math.hypot(x - prev[0], z - prev[1]) < 0.05) continue;
    }
    clean.push([x, z]);
  }
  if (clean.length >= 2) {
    const first = clean[0];
    const last = clean[clean.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.05) clean.pop();
  }
  if (clean.length < 3) return null;

  let area2 = 0;
  for (let i = 0; i < clean.length; i++) {
    const [x1, z1] = clean[i];
    const [x2, z2] = clean[(i + 1) % clean.length];
    area2 += x1 * z2 - x2 * z1;
  }
  if (Math.abs(area2) < 1.0) return null;

  const shape = new THREE.Shape();
  shape.moveTo(clean[0][0], -clean[0][1]);
  for (let i = 1; i < clean.length; i++) {
    shape.lineTo(clean[i][0], -clean[i][1]);
  }
  shape.closePath();

  const totalH = Math.max(1.5, height) + skirtDepth;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: totalH,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -skirtDepth, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a flat ribbon geometry along 3D road polyline points [[x, y, z], ...].
 */
function createRoadRibbonGeometry(points3D, width) {
  if (!Array.isArray(points3D) || points3D.length < 2) return null;
  const halfW = width * 0.5;
  const positions = [];
  const indices = [];

  for (let i = 0; i < points3D.length; i++) {
    const cur = points3D[i];
    const prev = points3D[Math.max(0, i - 1)];
    const next = points3D[Math.min(points3D.length - 1, i + 1)];
    let dx = next[0] - prev[0];
    let dz = next[2] - prev[2];
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) {
      dx = 1;
      dz = 0;
    } else {
      dx /= len;
      dz /= len;
    }
    // Perpendicular in XZ plane
    const nx = -dz * halfW;
    const nz = dx * halfW;

    positions.push(cur[0] - nx, cur[1], cur[2] - nz);
    positions.push(cur[0] + nx, cur[1], cur[2] + nz);

    if (i < points3D.length - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Unified Geospatial & World Environment Manager for Livne House 3D.
 *
 * Modes:
 *   - 'real-world' (default): Baked 3D DEM terrain + high-res aerial orthophoto +
 *     real OSM 3D neighboring villas, asphalt roads & Mediterranean trees +
 *     physically-based Rayleigh/Mie atmospheric sky dome.
 *   - 'google-3d-tiles': NASA 3d-tiles-renderer streaming Google Photorealistic 3D Tiles
 *     anchored via exact WGS84 ECEF <-> Local ENU matrix (jeantimex/geospatial style).
 *   - 'lawn': Clean minimal mode letting HouseBuilder's yard plane render distraction-free.
 */
export class WorldManager {
  constructor(scene = null, renderer = null, camera = null) {
    this.scene = scene;
    this.renderer = renderer;
    this.camera = camera;

    this.planData = null;
    this.basePath = './world';

    this.worldMode = 'real-world'; // 'real-world' | 'google-3d-tiles' | 'lawn'
    this.renderStyle = 'realistic'; // 'realistic' | 'sketch' | 'critic-mask'
    this.parcelOverlayVisible = true;
    this.fenceVisible = true;
    this.neighborsVisible = true;
    this.pathwaysVisible = true;
    this.underlayActive = false;
    this.opacity = 1.0;

    this.siteGeo = null;
    this.terrainDem = null;
    this.osmContext = null;
    this.solarInfo = null;
    this._worldAssetsLoaded = false;

    this.googleMapsApiKey = '';
    this.tilesElevationOffsetM = 0.0;
    this.tilesRenderer = null;
    this.tilesRoot = null;
    this._tilesLoadingPromise = null;
    this._tilesStatus = {
      state: 'idle', // 'idle' | 'needs-key' | 'loading' | 'ready' | 'error'
      message: '',
      attributions: '',
    };
    this._statusListeners = new Set();

    this.root = new THREE.Group();
    this.root.name = 'worldManagerRoot';

    this.realWorldGroup = new THREE.Group();
    this.realWorldGroup.name = 'realWorldGroup';
    this.terrainGroup = new THREE.Group();
    this.terrainGroup.name = 'terrainGroup';
    this.osmGroup = new THREE.Group();
    this.osmGroup.name = 'osmContextGroup';
    this.realWorldGroup.add(this.terrainGroup, this.osmGroup);

    this.tilesContainer = new THREE.Group();
    this.tilesContainer.name = 'google3DTilesGroup';

    this.parcelGroup = new THREE.Group();
    this.parcelGroup.name = 'govmapParcelOverlayGroup';

    this.vineFence = new VineBorderFence(renderer);
    this.neighborHouses = new NeighborHouses();
    this.pathways = new PropertyPathways(renderer);
    this.shedBuilder = new ShedBuilder(renderer);

    this.root.add(
      this.realWorldGroup,
      this.tilesContainer,
      this.parcelGroup,
      this.pathways.group,
      this.vineFence.group,
      this.neighborHouses.group,
      this.shedBuilder.group
    );

    this.sky = null;
    this.worldFog = new THREE.Fog(0xc7dcf0, 260, 1180);

    // Tracked materials & meshes for Sketch/Realistic switching
    this._terrainMesh = null;
    this._terrainRealisticMat = null;
    this._terrainSketchMat = null;
    this._horizonSkirtMat = null;
    this._buildingMeshes = [];
    this._buildingSketchEdges = [];
    this._roadMeshes = [];
    this._treeMeshes = [];
    this._orthoTexture = null;

    this._initialized = false;
  }

  /**
   * Initializes WorldManager, attaches to scene, and loads shared ./world/ assets once.
   * Subsequent calls (e.g. when switching plan snapshots) reuse the already-loaded fixed site world.
   */
  async init(scene, renderer, camera, planData = null, worldBasePath = null) {
    if (scene) this.scene = scene;
    if (renderer) {
      this.renderer = renderer;
      if (this.vineFence) this.vineFence.renderer = renderer;
      if (this.pathways) this.pathways.renderer = renderer;
      if (this.shedBuilder) this.shedBuilder.renderer = renderer;
    }
    if (camera) this.camera = camera;
    if (planData) this.planData = planData;

    // Optional per-plan custom world override only if explicitly declared in planData.meta.worldPath
    const explicitWorldBase =
      planData?.meta?.worldPath ||
      (typeof worldBasePath === 'string' && worldBasePath.endsWith('/world') ? worldBasePath : null);

    if (!this._initialized && this.scene) {
      this.scene.add(this.root);
      this.sky = new AtmosphericSky(this.scene);
      this._initialized = true;
    }

    if (!this._worldAssetsLoaded || explicitWorldBase) {
      await this.loadWorldAssets(explicitWorldBase);
      this._rebuildRealWorld();
      this._rebuildParcelOverlay();
      this._rebuildPathways();
      this._rebuildVineFence();
      this._rebuildNeighborHouses();
      this._worldAssetsLoaded = true;
    }

    this._applyState();

    if (this.solarInfo) {
      this.updateSun(this.solarInfo);
    }
    return this.getSiteInfo();
  }

  /**
   * Subscribe to Google 3D Tiles status / attribution updates.
   */
  onStatusChange(callback) {
    if (typeof callback === 'function') {
      this._statusListeners.add(callback);
      callback({ ...this._tilesStatus });
    }
    return () => this._statusListeners.delete(callback);
  }

  _emitStatus(patch) {
    this._tilesStatus = { ...this._tilesStatus, ...patch };
    for (const cb of this._statusListeners) {
      try {
        cb({ ...this._tilesStatus });
      } catch (_) {
        // Ignore subscriber errors
      }
    }
  }

  getTilesStatus() {
    return { ...this._tilesStatus };
  }

  async _fetchJsonWithFallback(filename, customWorldBase = null) {
    const candidates = resolveSharedWorldCandidates(filename, customWorldBase);
    for (const url of candidates) {
      try {
        const res = await fetch(url, { cache: 'no-cache' });
        if (res.ok) return await res.json();
      } catch (_) {
        // Try next candidate
      }
    }
    return null;
  }

  _loadTextureWithFallback(filename, customWorldBase = null) {
    const candidates = resolveSharedWorldCandidates(filename, customWorldBase);
    const loader = new THREE.TextureLoader();
    const maxAniso = this.renderer ? Math.min(16, this.renderer.capabilities.getMaxAnisotropy()) : 8;

    return new Promise((resolve) => {
      const tryIdx = (idx) => {
        if (idx >= candidates.length) return resolve(null);
        loader.load(
          candidates[idx],
          (tex) => {
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = maxAniso;
            tex.wrapS = THREE.ClampToEdgeWrapping;
            tex.wrapT = THREE.ClampToEdgeWrapping;
            tex.needsUpdate = true;
            resolve(tex);
          },
          undefined,
          () => tryIdx(idx + 1)
        );
      };
      tryIdx(0);
    });
  }

  async loadWorldAssets(customWorldBase = null) {
    this.basePath = customWorldBase || './world';
    const [siteGeo, terrainDem, osmContext, orthoTex] = await Promise.all([
      this._fetchJsonWithFallback('site-geo.json', customWorldBase),
      this._fetchJsonWithFallback('terrain-dem.json', customWorldBase),
      this._fetchJsonWithFallback('osm-context.json', customWorldBase),
      this._loadTextureWithFallback('satellite-ortho.jpg', customWorldBase),
    ]);

    if (siteGeo) this.siteGeo = siteGeo;
    if (terrainDem) this.terrainDem = terrainDem;
    if (osmContext) this.osmContext = osmContext;
    if (orthoTex) {
      if (this._orthoTexture) this._orthoTexture.dispose();
      this._orthoTexture = orthoTex;
    }
  }

  _clearGroup(group) {
    while (group.children.length > 0) {
      const obj = group.children[0];
      group.remove(obj);
      obj.traverse((child) => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) m.dispose();
        }
      });
    }
  }

  _rebuildRealWorld() {
    this._clearGroup(this.terrainGroup);
    this._clearGroup(this.osmGroup);
    this._terrainMesh = null;
    this._buildingMeshes = [];
    this._buildingSketchEdges = [];
    this._roadMeshes = [];
    this._treeMeshes = [];

    // 1. Real 3D DEM Elevation Terrain + Aerial Orthophoto
    const dem = this.terrainDem;
    const widthM = dem?.widthMeters ?? 1300;
    const depthM = dem?.depthMeters ?? 1300;
    const cols = dem?.gridCols ?? 2;
    const rows = dem?.gridRows ?? 2;
    const padY = dem?.padElevationY ?? -0.045;

    const terrainGeo = new THREE.PlaneGeometry(widthM, depthM, cols - 1, rows - 1);
    terrainGeo.rotateX(-Math.PI / 2);

    if (dem && Array.isArray(dem.heights) && dem.heights.length === cols * rows) {
      const pos = terrainGeo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        pos.setY(i, dem.heights[i]);
      }
      pos.needsUpdate = true;
      terrainGeo.computeVertexNormals();
    } else {
      terrainGeo.translate(0, padY, 0);
    }

    this._terrainRealisticMat = new THREE.MeshStandardMaterial({
      map: this._orthoTexture || null,
      color: this._orthoTexture ? 0xffffff : 0x9ca688,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.35,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    });

    this._terrainSketchMat = new THREE.MeshBasicMaterial({
      color: 0xeceae3,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });

    const terrainMesh = new THREE.Mesh(terrainGeo, this._terrainRealisticMat);
    terrainMesh.name = 'realWorldTerrain';
    terrainMesh.receiveShadow = true;
    terrainMesh.castShadow = false;
    this._terrainMesh = terrainMesh;
    this.terrainGroup.add(terrainMesh);

    // Subtle distant horizon skirt so terrain dissolves seamlessly into aerial perspective fog
    const skirtGeo = new THREE.RingGeometry(widthM * 0.49, 2300, 64);
    skirtGeo.rotateX(-Math.PI / 2);
    this._horizonSkirtMat = new THREE.MeshBasicMaterial({
      color: 0x8ea08d,
      fog: true,
      depthWrite: true,
    });
    const skirtMesh = new THREE.Mesh(skirtGeo, this._horizonSkirtMat);
    skirtMesh.name = 'terrainHorizonSkirt';
    skirtMesh.position.y = (dem?.minHeightY ?? -14) - 0.5;
    this.terrainGroup.add(skirtMesh);

    // 2. Real OpenStreetMap 3D Neighboring Buildings (Galilee Mediterranean palette)
    const osm = this.osmContext;
    if (osm && Array.isArray(osm.buildings)) {
      const wallTones = [0xe8e0d2, 0xdfd5c3, 0xeee8dc, 0xd8cbb8];
      const realisticWallMats = wallTones.map(
        (hex) =>
          new THREE.MeshStandardMaterial({
            color: hex,
            roughness: 0.88,
            metalness: 0.02,
          })
      );
      const flatRoofMat = new THREE.MeshStandardMaterial({
        color: 0xc8c2b7,
        roughness: 0.92,
        metalness: 0.0,
      });
      const pitchedRoofMat = new THREE.MeshStandardMaterial({
        color: 0xb05a3c, // Warm Galilee terracotta clay tiles
        roughness: 0.82,
        metalness: 0.03,
      });
      const sketchClayMat = new THREE.MeshBasicMaterial({
        color: 0xe6e4de,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      const sketchEdgeMat = new THREE.LineBasicMaterial({
        color: 0x64748b,
        transparent: true,
        opacity: 0.55,
      });

      for (const b of osm.buildings) {
        const geo = createBuildingGeometry(b.polygon, b.height, 2.2);
        if (!geo) continue;

        const wallMat = realisticWallMats[(b.tone || 0) % realisticWallMats.length];
        const mesh = new THREE.Mesh(geo, wallMat);
        mesh.position.y = b.groundY ?? 0;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData = {
          realisticMat: wallMat,
          sketchMat: sketchClayMat,
        };

        // Subtle roof cap (parapet or low-pitched terracotta hip roof)
        const box = new THREE.Box3().setFromBufferAttribute(geo.attributes.position);
        const bw = box.max.x - box.min.x;
        const bd = box.max.z - box.min.z;
        const bcx = (box.min.x + box.max.x) * 0.5;
        const bcz = (box.min.z + box.max.z) * 0.5;
        if (b.roof === 'pitched' && bw > 4 && bd > 4 && bw < 26 && bd < 26) {
          const roofH = Math.min(2.4, Math.min(bw, bd) * 0.22);
          const coneGeo = new THREE.ConeGeometry(Math.hypot(bw, bd) * 0.48, roofH, 4);
          coneGeo.rotateY(Math.PI / 4);
          const roofMesh = new THREE.Mesh(coneGeo, pitchedRoofMat);
          roofMesh.position.set(bcx, b.height + roofH * 0.5, bcz);
          roofMesh.scale.set(bw / Math.hypot(bw, bd) * 1.38, 1, bd / Math.hypot(bw, bd) * 1.38);
          roofMesh.castShadow = true;
          roofMesh.receiveShadow = true;
          roofMesh.userData = { realisticMat: pitchedRoofMat, sketchMat: sketchClayMat };
          mesh.add(roofMesh);
          this._buildingMeshes.push(roofMesh);
        } else {
          // Flat roof slight recess cap
          const capGeo = createBuildingGeometry(b.polygon, 0.22, 0.0);
          if (capGeo) {
            const capMesh = new THREE.Mesh(capGeo, flatRoofMat);
            capMesh.position.y = b.height - 0.02;
            capMesh.receiveShadow = true;
            capMesh.userData = { realisticMat: flatRoofMat, sketchMat: sketchClayMat };
            mesh.add(capMesh);
            this._buildingMeshes.push(capMesh);
          }
        }

        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 32), sketchEdgeMat);
        edges.visible = false;
        mesh.add(edges);
        this._buildingSketchEdges.push(edges);

        this._buildingMeshes.push(mesh);
        this.osmGroup.add(mesh);
      }
    }

    // 3. Real OpenStreetMap Paved Asphalt Roads (subtle terrain-hugging ribbons)
    if (osm && Array.isArray(osm.roads)) {
      const roadRealisticMat = new THREE.MeshStandardMaterial({
        color: 0x3b3f46,
        roughness: 0.94,
        metalness: 0.02,
        transparent: true,
        opacity: 0.52, // Blends naturally with high-res aerial road markings below
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const roadSketchMat = new THREE.MeshBasicMaterial({
        color: 0xd5d8de,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });

      for (const rd of osm.roads) {
        if (!rd.paved) continue;
        const geo = createRoadRibbonGeometry(rd.points, rd.width || 5.8);
        if (!geo) continue;
        const mesh = new THREE.Mesh(geo, roadRealisticMat);
        mesh.receiveShadow = true;
        mesh.userData = { realisticMat: roadRealisticMat, sketchMat: roadSketchMat };
        this._roadMeshes.push(mesh);
        this.osmGroup.add(mesh);
      }
    }

    // 4. Instanced Mediterranean Olive & Cypress Trees from OSM orchards/groves
    if (osm && Array.isArray(osm.trees) && osm.trees.length > 0) {
      const count = osm.trees.length;
      const trunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 1.0, 6);
      trunkGeo.translate(0, 0.5, 0);
      const canopyGeo = new THREE.DodecahedronGeometry(1.0, 1);

      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b5340, roughness: 0.95 });
      const canopyMat = new THREE.MeshStandardMaterial({ color: 0x5c7348, roughness: 0.88 });
      const sketchTreeMat = new THREE.MeshBasicMaterial({ color: 0xcfd6c8 });

      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
      const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, count);
      trunks.castShadow = true;
      canopies.castShadow = true;
      canopies.receiveShadow = true;

      const dummy = new THREE.Object3D();
      const tint = new THREE.Color();
      for (let i = 0; i < count; i++) {
        const [tx, ty, tz, h, r] = osm.trees[i];
        const trunkH = h * 0.42;
        dummy.position.set(tx, ty - 0.1, tz);
        dummy.scale.set(1, trunkH, 1);
        dummy.rotation.set(0, (i * 1.37) % Math.PI, 0);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tx, ty + trunkH + r * 0.65, tz);
        dummy.scale.set(r, r * 0.92, r);
        dummy.updateMatrix();
        canopies.setMatrixAt(i, dummy.matrix);

        tint.setHSL(0.24 + ((i % 7) - 3) * 0.012, 0.28, 0.34 + ((i % 5) - 2) * 0.025);
        canopies.setColorAt(i, tint);
      }
      trunks.instanceMatrix.needsUpdate = true;
      canopies.instanceMatrix.needsUpdate = true;
      if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;

      trunks.userData = { realisticMat: trunkMat, sketchMat: sketchTreeMat };
      canopies.userData = { realisticMat: canopyMat, sketchMat: sketchTreeMat };
      this._treeMeshes.push(trunks, canopies);
      this.osmGroup.add(trunks, canopies);
    }
  }

  /**
   * Builds crisp architectural boundary overlay for GovMap Gush 19959 / Helka 297 / Migrash 4
   * plus subtle adjacent cadastral parcel outlines.
   */
  _rebuildParcelOverlay() {
    this._clearGroup(this.parcelGroup);

    const parcelPts =
      this.siteGeo?.parcel?.localXZ ||
      this.planData?.meta?.site?.cadParcelPolygon || [
        [-12.0633, -9.7818],
        [12.9473, -9.7818],
        [13.0573, 10.2164],
        [-11.9363, 10.2164],
      ];

    const yLine = 0.06;
    const pts3D = parcelPts.map(([x, z]) => new THREE.Vector3(x, yLine, z));
    pts3D.push(pts3D[0].clone());

    // Crisp luminous cyan architectural perimeter line
    const lineGeo = new THREE.BufferGeometry().setFromPoints(pts3D);
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.95,
      depthTest: true,
    });
    const line = new THREE.Line(lineGeo, lineMat);
    line.renderOrder = 10;
    this.parcelGroup.add(line);

    // Subtle ground-hugging architectural border ribbon along the 4 edges (visible from high orbit!)
    const ribbonMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const ribbonPts = pts3D.map((v) => [v.x, 0.045, v.z]);
    const ribbonGeo = createRoadRibbonGeometry(ribbonPts, 0.24);
    if (ribbonGeo) {
      const ribbon = new THREE.Mesh(ribbonGeo, ribbonMat);
      ribbon.renderOrder = 9;
      this.parcelGroup.add(ribbon);
    }

    // 4 survey corner pins / beacons at NW, NE, SE, SW
    const pinGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.58, 12);
    pinGeo.translate(0, 0.29, 0);
    const capGeo = new THREE.SphereGeometry(0.15, 12, 10);
    capGeo.translate(0, 0.6, 0);
    const pinMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x0284c7,
      emissiveIntensity: 0.45,
      roughness: 0.3,
    });
    const capMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc });

    for (const [x, z] of parcelPts) {
      const pin = new THREE.Mesh(pinGeo, pinMat);
      pin.position.set(x, -0.02, z);
      const cap = new THREE.Mesh(capGeo, capMat);
      pin.add(cap);
      this.parcelGroup.add(pin);
    }

    // Very subtle neighboring GovMap cadastral lines (context for Lot 4 in Gush 19959)
    const neighbors = this.siteGeo?.neighborParcels || [];
    if (neighbors.length > 0) {
      const nbMat = new THREE.LineBasicMaterial({
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0.24,
      });
      for (const nb of neighbors) {
        if (!Array.isArray(nb.polygon) || nb.polygon.length < 3) continue;
        const nbPts = nb.polygon.map(([x, z]) => new THREE.Vector3(x, 0.05, z));
        nbPts.push(nbPts[0].clone());
        const nbGeo = new THREE.BufferGeometry().setFromPoints(nbPts);
        this.parcelGroup.add(new THREE.Line(nbGeo, nbMat));
      }
    }
  }

  /**
   * Builds shared Mediterranean flagstone walkways, double driveway apron & east street frontage
   * from public/world/site-geo.json `pathways[]`.
   */
  _rebuildPathways() {
    if (!this.pathways) return;
    this.pathways.build(this.siteGeo?.pathways || []);
    this.pathways.setVisible(this.pathwaysVisible && this.worldMode !== 'google-3d-tiles');
    this.pathways.setUnderlayActive(this.underlayActive);
    this.pathways.setOpacity(this.opacity);
    this.pathways.setRenderStyle(this.renderStyle);
  }

  /**
   * Builds the shared 1.50m x 0.30m climbing vine border fence directly from
   * public/world/site-geo.json's exact Gush 19959 · Helka 297 · Lot 4 parcel perimeter.
   */
  _rebuildVineFence() {
    if (!this.vineFence) return;
    const parcelPts =
      this.siteGeo?.parcel?.localXZ ||
      this.siteGeo?.parcel?.localPolygon ||
      this.planData?.meta?.site?.cadParcelPolygon || [
        [-12.0633, -9.7818],
        [12.9473, -9.7818],
        [13.0573, 10.2164],
        [-11.9363, 10.2164],
      ];
    const openings = this.siteGeo?.fenceOpenings || [];
    this.vineFence.build(parcelPts, openings);
    this.vineFence.setVisible(this.fenceVisible);
    this.vineFence.setOpacity(this.opacity);
    this.vineFence.setRenderStyle(this.renderStyle);
  }

  /**
   * Builds the shared generic 2-story neighbor houses on GovMap Helka 296 (North / Lot 3)
   * and Helka 298 (South / Lot 5).
   */
  _rebuildNeighborHouses() {
    if (!this.neighborHouses) return;
    this.neighborHouses.build(this.siteGeo?.neighbors || null);
    this.neighborHouses.setVisible(this.neighborsVisible);
    this.neighborHouses.setOpacity(this.opacity);
    this.neighborHouses.setRenderStyle(this.renderStyle);
  }

  /**
   * Switches between 'real-world', 'google-3d-tiles', and 'lawn'.
   */
  setWorldMode(mode) {
    if (!['real-world', 'google-3d-tiles', 'lawn'].includes(mode)) return;
    this.worldMode = mode;

    if (mode === 'google-3d-tiles') {
      if (this.googleMapsApiKey) {
        this._ensureGoogle3DTiles();
      } else {
        this._emitStatus({
          state: 'needs-key',
          message: 'Enter a Google Maps API key (Map Tiles API enabled) to stream Google Photorealistic 3D Tiles.',
          attributions: '',
        });
      }
    }

    this._applyState();
    if (this.solarInfo) this.updateSun(this.solarInfo);
  }

  /**
   * Configures the Google Maps API key for Photorealistic 3D Tiles (jeantimex/geospatial mode).
   * Stored only in runtime memory (UI persists in localStorage, never committed to Git).
   */
  async setGoogleMapsApiKey(apiKey) {
    const cleaned = typeof apiKey === 'string' ? apiKey.trim() : '';
    const changed = cleaned !== this.googleMapsApiKey;
    this.googleMapsApiKey = cleaned;

    if (!cleaned) {
      this._disposeTilesRenderer();
      this._emitStatus({
        state: 'needs-key',
        message: 'Enter a Google Maps API key (Map Tiles API enabled) to stream Google Photorealistic 3D Tiles.',
        attributions: '',
      });
      this._applyState();
      return this.getTilesStatus();
    }

    if (changed) {
      this._disposeTilesRenderer();
    }
    if (this.worldMode === 'google-3d-tiles') {
      await this._ensureGoogle3DTiles();
    }
    this._applyState();
    return this.getTilesStatus();
  }

  /**
   * Fine vertical alignment offset (meters) for Google 3D Tiles DSM height matching.
   */
  setTilesElevationOffset(offsetM) {
    const val = Number(offsetM);
    if (!Number.isFinite(val)) return;
    this.tilesElevationOffsetM = val;
    if (this.tilesRoot && this.siteGeo?.anchor) {
      const m = computeEcefToHouseMatrix(this.siteGeo.anchor, this.tilesElevationOffsetM);
      this.tilesRoot.matrixAutoUpdate = false;
      this.tilesRoot.matrix.copy(m);
      this.tilesRoot.matrixWorldNeedsUpdate = true;
    }
  }

  /**
   * Lazily imports NASA 3d-tiles-renderer (exact jeantimex/geospatial stack) and anchors
   * Google Photorealistic 3D Tiles directly at Gush 19959 / Helka 297 / Migrash 4.
   */
  async _ensureGoogle3DTiles() {
    if (!this.googleMapsApiKey) {
      this._emitStatus({
        state: 'needs-key',
        message: 'Enter a Google Maps API key (Map Tiles API enabled) to stream Google Photorealistic 3D Tiles.',
      });
      return;
    }
    if (this.tilesRenderer || this._tilesLoadingPromise) {
      return this._tilesLoadingPromise;
    }

    this._emitStatus({
      state: 'loading',
      message: 'Connecting to Google Photorealistic 3D Tiles (NASA 3d-tiles-renderer)...',
    });

    this._tilesLoadingPromise = (async () => {
      try {
        // Dynamic ESM imports pinned to external=three so they share our exact vendored Three.js instance!
        const [tilesMod, pluginsMod, dracoMod] = await Promise.all([
          import('https://esm.sh/3d-tiles-renderer@0.4.10?external=three'),
          import('https://esm.sh/3d-tiles-renderer@0.4.10/plugins?external=three'),
          import('https://esm.sh/three@0.169.0/examples/jsm/loaders/DRACOLoader.js?external=three'),
        ]);

        const { TilesRenderer } = tilesMod;
        const {
          GoogleCloudAuthPlugin,
          GLTFExtensionsPlugin,
          TileCompressionPlugin,
          UpdateOnChangePlugin,
          UnloadTilesPlugin,
          TilesFadePlugin,
        } = pluginsMod;
        const { DRACOLoader } = dracoMod;

        const tiles = new TilesRenderer();
        tiles.registerPlugin(
          new GoogleCloudAuthPlugin({
            apiToken: this.googleMapsApiKey,
            autoRefreshToken: true,
          })
        );
        const dracoLoader = new DRACOLoader();
        dracoLoader.setDecoderPath('https://www.gstatic.com/draco/v1/decoders/');
        tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader }));
        tiles.registerPlugin(new TileCompressionPlugin());
        tiles.registerPlugin(new UpdateOnChangePlugin());
        tiles.registerPlugin(new UnloadTilesPlugin());
        tiles.registerPlugin(new TilesFadePlugin());

        tiles.errorTarget = 8;
        tiles.maxDepth = 18;

        // Exact WGS84 ECEF -> House Local anchor matrix at Gush 19959 / Helka 297 / Migrash 4
        const anchor = this.siteGeo?.anchor || {
          lat: 32.96720389,
          lon: 35.09612136,
          elevationM: 18.74,
          geoidUndulationM: 19.2,
          northAngleDeg: -16.1749,
        };
        const ecefToHouse = computeEcefToHouseMatrix(anchor, this.tilesElevationOffsetM);
        tiles.group.matrixAutoUpdate = false;
        tiles.group.matrix.copy(ecefToHouse);
        tiles.group.matrixWorldNeedsUpdate = true;

        tiles.addEventListener('load-error', (ev) => {
          const msg = ev?.error?.message || 'Google 3D Tiles load error — verify Map Tiles API key & billing.';
          this._emitStatus({ state: 'error', message: msg });
        });
        tiles.addEventListener('load-tile-set', () => {
          this._emitStatus({
            state: 'ready',
            message: 'Streaming Google Photorealistic 3D Tiles at Gush 19959 · Helka 297',
          });
        });

        if (this.camera && this.renderer) {
          tiles.setCamera(this.camera);
          tiles.setResolutionFromRenderer(this.camera, this.renderer);
        }

        this.tilesRenderer = tiles;
        this.tilesRoot = tiles.group;
        this.tilesContainer.add(tiles.group);
        this._applyState();
      } catch (err) {
        this._emitStatus({
          state: 'error',
          message: `3D Tiles unavailable: ${err?.message || 'network or API key error'}`,
        });
      } finally {
        this._tilesLoadingPromise = null;
      }
    })();

    return this._tilesLoadingPromise;
  }

  _disposeTilesRenderer() {
    if (this.tilesRenderer) {
      try {
        this.tilesContainer.remove(this.tilesRenderer.group);
        this.tilesRenderer.dispose();
      } catch (_) {
        // Ignore cleanup errors
      }
      this.tilesRenderer = null;
      this.tilesRoot = null;
    }
  }

  setParcelOverlayVisible(visible) {
    this.parcelOverlayVisible = Boolean(visible);
    this._applyState();
  }

  setFenceVisible(visible) {
    this.fenceVisible = Boolean(visible);
    if (this.vineFence) {
      this.vineFence.setVisible(this.fenceVisible);
    }
    this._applyState();
  }

  isFenceVisible() {
    return this.fenceVisible;
  }

  setNeighborsVisible(visible) {
    this.neighborsVisible = Boolean(visible);
    this._applyState();
  }

  isNeighborsVisible() {
    return this.neighborsVisible;
  }

  /**
   * Notifies WorldManager whether a 2D CAD / Colored floor plan underlay is currently visible,
   * automatically hiding 3D stone walkways/aprons so the 2D paper renders 100% cleanly.
   */
  setUnderlayActive(active) {
    this.underlayActive = Boolean(active);
    if (this.pathways) {
      this.pathways.setUnderlayActive(this.underlayActive);
    }
  }

  setPathwaysVisible(visible) {
    this.pathwaysVisible = Boolean(visible);
    this._applyState();
  }

  setShedVisible(visible) {
    if (!this.shedBuilder) return null;
    this.shedBuilder.setRenderStyle(this.renderStyle);
    this.shedBuilder.setOpacity(this.opacity);
    return this.shedBuilder.setVisible(Boolean(visible));
  }

  setShedConfig(partialConfig = {}) {
    if (!this.shedBuilder) return null;
    this.shedBuilder.setRenderStyle(this.renderStyle);
    this.shedBuilder.setOpacity(this.opacity);
    return this.shedBuilder.setConfig(partialConfig);
  }

  setShedPreset(presetId) {
    if (!this.shedBuilder) return null;
    this.shedBuilder.setRenderStyle(this.renderStyle);
    this.shedBuilder.setOpacity(this.opacity);
    return this.shedBuilder.setPreset(presetId);
  }

  getShedState() {
    return this.shedBuilder ? this.shedBuilder.getState() : null;
  }

  setOpacity(opacity) {
    const val = THREE.MathUtils.clamp(Number(opacity), 0, 1);
    if (!Number.isFinite(val)) return;
    this.opacity = val;
    if (this.vineFence) {
      this.vineFence.setOpacity(val);
    }
    if (this.neighborHouses) {
      this.neighborHouses.setOpacity(val);
    }
    if (this.pathways) {
      this.pathways.setOpacity(val);
    }
    if (this.shedBuilder) {
      this.shedBuilder.setOpacity(val);
    }
  }

  setRenderStyle(style) {
    this.renderStyle = style || 'realistic';
    this._applyState();
  }

  /**
   * Syncs physically-based sky dome & aerial-perspective fog with NOAA solar position.
   */
  updateSun(solarInfo) {
    if (!solarInfo) return;
    this.solarInfo = solarInfo;

    if (this.sky) {
      this.sky.updateSun(solarInfo);
      const fogCol = this.sky.getHorizonFogColor();
      this.worldFog.color.copy(fogCol);
      if (this._horizonSkirtMat) {
        // Blend horizon skirt color gently toward sky horizon fog
        const alt = solarInfo.altitudeDeg ?? 30;
        const tDay = THREE.MathUtils.clamp((alt + 4) / 22, 0, 1);
        const dayGround = new THREE.Color(0x889982);
        const nightGround = new THREE.Color(0x101724);
        this._horizonSkirtMat.color.copy(nightGround).lerp(dayGround, tDay).lerp(fogCol, 0.35);
      }
    }

    this._applyFogAndSkyToScene();
  }

  _applyFogAndSkyToScene() {
    if (!this.scene) return;
    const useWorldSky =
      this.renderStyle === 'realistic' &&
      (this.worldMode === 'real-world' || this.worldMode === 'google-3d-tiles');

    if (this.sky) {
      this.sky.setRenderStyle(this.renderStyle);
      this.sky.setVisible(useWorldSky);
    }

    if (useWorldSky) {
      this.scene.fog = this.worldFog;
      this.scene.background = this.worldFog.color;
    }
  }

  _applyState() {
    const isCritic = this.renderStyle === 'critic-mask';
    const isSketch = this.renderStyle === 'sketch';

    this.root.visible = !isCritic;
    if (isCritic) {
      if (this.sky) this.sky.setRenderStyle('critic-mask');
      if (this.pathways) this.pathways.setRenderStyle('critic-mask');
      if (this.vineFence) this.vineFence.setRenderStyle('critic-mask');
      if (this.neighborHouses) this.neighborHouses.setRenderStyle('critic-mask');
      if (this.shedBuilder) this.shedBuilder.setRenderStyle('critic-mask');
      return;
    }

    const showRealWorld =
      this.worldMode === 'real-world' ||
      (this.worldMode === 'google-3d-tiles' && !this.tilesRenderer);
    const showTiles = this.worldMode === 'google-3d-tiles' && Boolean(this.tilesRenderer);

    this.realWorldGroup.visible = showRealWorld;
    this.tilesContainer.visible = showTiles;
    this.parcelGroup.visible = this.parcelOverlayVisible;

    // Shared Mediterranean flagstone walkways & east street frontage visible in Real World & Lawn
    // (automatically hidden in google-3d-tiles, critic-mask, and whenever 2D underlay is ON)
    if (this.pathways) {
      const showPathways = this.pathwaysVisible && this.worldMode !== 'google-3d-tiles';
      this.pathways.setVisible(showPathways);
      this.pathways.setUnderlayActive(this.underlayActive);
      this.pathways.setRenderStyle(this.renderStyle);
      this.pathways.setOpacity(this.opacity);
    }

    // Shared 1.5m vine border fence stays visible in Real World, 3D Tiles, AND Lawn modes
    if (this.vineFence) {
      this.vineFence.setVisible(this.fenceVisible);
      this.vineFence.setRenderStyle(this.renderStyle);
      this.vineFence.setOpacity(this.opacity);
    }

    // Shared generic neighbor houses (Helka 296 North & Helka 298 South) visible in Real World & Lawn;
    // automatically hidden in Google 3D Tiles (where Google provides real buildings) and critic-mask
    if (this.neighborHouses) {
      const showNeighbors = this.neighborsVisible && this.worldMode !== 'google-3d-tiles';
      this.neighborHouses.setVisible(showNeighbors);
      this.neighborHouses.setRenderStyle(this.renderStyle);
      this.neighborHouses.setOpacity(this.opacity);
    }

    // Shared parametric garden shed / workshop visible in Real World, Lawn & 3D Tiles (hidden in critic-mask)
    if (this.shedBuilder) {
      this.shedBuilder.setRenderStyle(this.renderStyle);
      this.shedBuilder.setOpacity(this.opacity);
    }

    // Swap realistic vs architectural sketch materials cleanly
    if (this._terrainMesh) {
      this._terrainMesh.material = isSketch ? this._terrainSketchMat : this._terrainRealisticMat;
    }
    for (const m of this._buildingMeshes) {
      if (m.userData?.realisticMat && m.userData?.sketchMat) {
        m.material = isSketch ? m.userData.sketchMat : m.userData.realisticMat;
      }
    }
    for (const e of this._buildingSketchEdges) {
      e.visible = isSketch;
    }
    for (const r of this._roadMeshes) {
      if (r.userData?.realisticMat && r.userData?.sketchMat) {
        r.material = isSketch ? r.userData.sketchMat : r.userData.realisticMat;
      }
    }
    for (const t of this._treeMeshes) {
      if (t.userData?.realisticMat && t.userData?.sketchMat) {
        t.material = isSketch ? t.userData.sketchMat : t.userData.realisticMat;
      }
    }

    this._applyFogAndSkyToScene();
  }

  /**
   * Called once per animation frame with the active Three.js camera.
   */
  update(camera) {
    if (camera) this.camera = camera;
    if (this.sky && this.camera) {
      this.sky.followCamera(this.camera);
    }

    if (
      this.worldMode === 'google-3d-tiles' &&
      this.renderStyle !== 'critic-mask' &&
      this.tilesRenderer &&
      this.camera &&
      this.renderer
    ) {
      this.camera.updateMatrixWorld();
      this.tilesRenderer.setCamera(this.camera);
      this.tilesRenderer.setResolutionFromRenderer(this.camera, this.renderer);
      this.tilesRenderer.update();

      const attrs = this.tilesRenderer.getAttributions?.() || [];
      const attrText = attrs.map((a) => a?.value).filter(Boolean).join(' · ');
      if (attrText && attrText !== this._tilesStatus.attributions) {
        this._emitStatus({ attributions: attrText });
      }
    }
  }

  /**
   * Returns verified GovMap cadastral metadata, WGS84/ITM anchor, alignment metrics,
   * and live world mode status.
   */
  getSiteInfo() {
    const cad = this.siteGeo?.cadastral || {};
    const anc = this.siteGeo?.anchor || {};
    const aln = this.siteGeo?.alignment || {};
    return {
      gush: cad.gush ?? 19959,
      helka: cad.helka ?? 297,
      migrash: cad.migrash ?? 4,
      label: cad.label || 'Gush 19959 · Helka 297 · Lot 4',
      hebrewLabel: cad.hebrewLabel || 'גוש 19959 · חלקה 297 · מגרש 4',
      lat: anc.lat ?? 32.96720389,
      lon: anc.lon ?? 35.09612136,
      itmE: anc.itmE ?? 209329.8,
      itmN: anc.itmN ?? 763582.7,
      elevationM: anc.elevationM ?? 18.74,
      northAngleDeg: anc.northAngleDeg ?? -16.1749,
      areaSqm: cad.shapeAreaSqm ?? 500.0,
      cornerRmseCm: aln.cornerRmseCm ?? 0.25,
      worldMode: this.worldMode,
      parcelOverlayVisible: this.parcelOverlayVisible,
      fenceVisible: this.fenceVisible,
      fenceMetrics: this.vineFence ? this.vineFence.getMetrics() : null,
      neighborsVisible: this.neighborsVisible,
      neighborSummary: this.neighborHouses ? this.neighborHouses.getSummary() : [],
      pathwaysVisible: this.pathwaysVisible,
      underlayActive: this.underlayActive,
      pathwaySummary: this.pathways ? this.pathways.getSummary() : [],
      shed: this.getShedState(),
      hasGoogleApiKey: Boolean(this.googleMapsApiKey),
      tilesStatus: this.getTilesStatus(),
      osmStats: this.osmContext?.stats || null,
    };
  }

  dispose() {
    this._disposeTilesRenderer();
    this._clearGroup(this.terrainGroup);
    this._clearGroup(this.osmGroup);
    this._clearGroup(this.parcelGroup);
    if (this.pathways) {
      this.pathways.dispose();
      this.pathways = null;
    }
    if (this.shedBuilder) {
      this.shedBuilder.dispose();
      this.shedBuilder = null;
    }
    if (this.vineFence) {
      this.vineFence.dispose();
      this.vineFence = null;
    }
    if (this.neighborHouses) {
      this.neighborHouses.dispose();
      this.neighborHouses = null;
    }
    if (this._orthoTexture) {
      this._orthoTexture.dispose();
      this._orthoTexture = null;
    }
    if (this.sky) {
      this.sky.dispose();
      this.sky = null;
    }
    if (this.scene) {
      this.scene.remove(this.root);
    }
  }
}

export default WorldManager;
