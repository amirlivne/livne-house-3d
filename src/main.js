import * as THREE from 'three';
import { FALLBACK_HOUSE_PLAN } from './fallbackPlan.js';
import { MaterialLibrary } from './materials.js';
import { LightingSystem } from './lighting.js';
import { HouseBuilder } from './houseBuilder.js';
import { FurnitureBuilder } from './furnitureBuilder.js';
import { WorldManager } from './world/worldManager.js';
import { MeasureTool } from './measureTool.js';
import { CameraController } from './controls.js';
import { BEVMinimap } from './minimap.js';
import { HudController } from './ui.js';
import { normalizeRelativeBasePath, resolveSnapshotAssetCandidates } from './planAssets.js';
import {
  dayOfYearToIsoDate,
  formatHoursHHMM,
  formatIsoDate,
  parseIsoDate,
  parseTimeToHours,
} from './solar.js';

const BOOKMARKS_STORAGE_KEY = 'livne_house_3d_bookmarks_v1';
const GMAPS_KEY_STORAGE_KEY = 'livne_house_3d_gmaps_key';

function getTodayIsoDate() {
  const now = new Date();
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function pointInPolygonXZ(x, z, poly) {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1];
    const xj = poly[j][0], zj = poly[j][1];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

const PLAN_ALIASES = {
  v4: 'v1-base-floor1',
  option4: 'v1-base-floor1',
  v5: 'v5-option5',
  option5: 'v5-option5',
  v6: 'v6-option6',
  option6: 'v6-option6',
};

class LivneHouseApp {
  constructor() {
    this.canvas = document.getElementById('scene-canvas');
    this.params = new URLSearchParams(window.location.search);

    const savedGmapsKey = this._readInitialGmapsKey();

    this.state = {
      currentPlanId: null,
      currentPlanLabel: 'First Floor',
      currentPlanBasePath: './plans',
      floorCount: 1,
      floorView: 'all',
      minimapFloor: 1,
      viewMode: 'perspective',
      renderMode: 'realistic',
      navMode: 'orbit',
      fpSubmode: 'walk',
      fpSpeed: 4.0,
      pointerLocked: false,
      measureMode: false,
      measurementCount: 0,
      opacity: 1.0,
      planUnderlay: 'none',
      hasColoredUnderlay: true,
      furnitureVisible: true,
      ceilingVisible: false,
      ceilingManualOverride: false,
      doorsOpen: true,
      worldMode: 'real-world',
      parcelVisible: true,
      fenceVisible: true,
      neighborsVisible: true,
      shedPickMode: false,
      shedPreset: 'nw',
      hasGmapsKey: Boolean(savedGmapsKey),
      googleTilesStatus: '',
      lightingEnabled: true,
      shadowsEnabled: true,
      interiorLightsEnabled: true,
      sunDate: getTodayIsoDate(),
      sunTime: 10.5,
      hudVisible: !(this.params.get('critic') === '1' || this.params.get('hud') === '0'),
      planLoadedFromServer: false,
    };

    this._gmapsKey = savedGmapsKey;
    this._worldInitialized = false;
    this.planData = null;
    this.registry = { defaultPlan: null, plans: [] };
    this.customPlans = [];
    this.bookmarks = this._loadBookmarksFromStorage();

    this._initRenderer();
    this._initModules();
    this._exposeApi();

    this._lastFrameTime = performance.now();
    this._animate = this._animate.bind(this);
    requestAnimationFrame(this._animate);

    this.ready = this._bootstrap();
    window.__HOUSE_APP__.ready = this.ready;
  }

  _readInitialGmapsKey() {
    const fromUrl = (this.params.get('gmapsKey') || '').trim();
    if (fromUrl) {
      try {
        window.localStorage?.setItem(GMAPS_KEY_STORAGE_KEY, fromUrl);
      } catch (_) {}
      return fromUrl;
    }
    try {
      return (window.localStorage?.getItem(GMAPS_KEY_STORAGE_KEY) || '').trim();
    } catch (_) {
      return '';
    }
  }

  _initRenderer() {
    this.scene = new THREE.Scene();

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  _initModules() {
    this.materialLib = new MaterialLibrary();
    this.lighting = new LightingSystem(this.scene, this.renderer);
    this.lighting.setWorldMode(this.state.worldMode);
    this.lighting.setSunDate(this.state.sunDate);
    this.lighting.setSunTime(this.state.sunTime);

    this.houseBuilder = new HouseBuilder(this.scene, this.materialLib, this.renderer);
    this.houseBuilder.setGroundVisible(this.state.worldMode === 'lawn');

    this.furnitureBuilder = new FurnitureBuilder(this.materialLib);

    this.cameraCtrl = new CameraController(this.canvas, {
      onCameraChange: () => this.renderOnce(),
      onPointerLockChange: (locked) => {
        this.state.pointerLocked = Boolean(locked);
        this.hud?.syncState(this.state);
      },
      onSpeedChange: (speed) => {
        this.state.fpSpeed = speed;
        this.hud?.showToast(`Move speed: ${speed.toFixed(1)} m/s`, 1100);
      },
      getGroundHeight: (x, z, footY) => this._sampleWalkSurfaceHeight(x, z, footY),
    });

    this.worldManager = new WorldManager(this.scene, this.renderer, this.cameraCtrl.perspCamera);
    this.worldManager.onStatusChange((status) => {
      this.state.googleTilesStatus = status?.message || '';
      this.hud?.syncState(this.state);
    });

    this.measureTool = new MeasureTool({
      scene: this.scene,
      canvas: this.canvas,
      labelsContainer: document.getElementById('measure-labels-layer'),
      getActiveCamera: () => this.cameraCtrl.activeCamera,
      getPickTargets: () => this._getMeasurePickTargets(),
      onStateChange: (mState) => {
        this.state.measureMode = mState.active;
        this.state.measurementCount = mState.count;
        this.cameraCtrl.setMeasureMode(mState.active);
        this.hud?.syncState(this.state);
        this.renderOnce();
      },
    });

    this.minimap = new BEVMinimap(
      document.getElementById('minimap-canvas'),
      document.getElementById('minimap-coords'),
      {
        onSelectWorldPoint: (wx, wz, floorElev) => {
          this.cameraCtrl.focusWorldPoint(wx, wz, floorElev);
          this.hud.setActivePreset(null);
        },
      }
    );

    this.hud = new HudController(this);
    if (this._gmapsKey && this.hud.els.inputGmapsKey) {
      this.hud.els.inputGmapsKey.value = this._gmapsKey;
    }
    this.hud.setHudVisible(this.state.hudVisible);
    this.hud.syncState(this.state);

    this._initShedPickEvents();
    window.addEventListener('resize', () => this._handleResize());
  }

  _initShedPickEvents() {
    this._shedPickDown = null;
    this._shedRaycaster = new THREE.Raycaster();
    this._shedGroundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.state.shedPickMode || e.button !== 0) return;
      this._shedPickDown = { x: e.clientX, y: e.clientY };
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (!this.state.shedPickMode || !this._shedPickDown || e.button !== 0) return;
      const distPx = Math.hypot(e.clientX - this._shedPickDown.x, e.clientY - this._shedPickDown.y);
      this._shedPickDown = null;
      if (distPx >= 5) return; // Dragged camera — do not place shed

      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      this._shedRaycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.cameraCtrl.activeCamera);
      const hit = new THREE.Vector3();
      if (this._shedRaycaster.ray.intersectPlane(this._shedGroundPlane, hit)) {
        const st = this.setShedConfig({ visible: true, x: hit.x, z: hit.z });
        this.setShedPickMode(false);
        if (st) {
          this.hud?.showToast(`Shed placed at (${st.x.toFixed(1)}m, ${st.z.toFixed(1)}m)`, 1600);
        }
      }
    });
  }

  _handleResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.cameraCtrl.resize(w, h);
    this.minimap.resize();
    this.renderOnce();
  }

  _loadBookmarksFromStorage() {
    try {
      const raw = window.localStorage?.getItem(BOOKMARKS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  _saveBookmarksToStorage() {
    try {
      window.localStorage?.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(this.bookmarks));
    } catch (_) {
      // Ignore storage quota errors in private mode
    }
  }

  async _fetchJsonFirstOk(candidates) {
    const cacheBust = `?v=${Date.now()}`;
    for (const url of candidates) {
      try {
        const res = await fetch(url + cacheBust, { cache: 'no-store' });
        if (res.ok) {
          return { json: await res.json(), url };
        }
      } catch (_) {
        // Try next candidate
      }
    }
    return null;
  }

  async _fetchPlanRegistry() {
    const hit = await this._fetchJsonFirstOk(['./plans/index.json', './public/plans/index.json']);
    if (hit?.json && Array.isArray(hit.json.plans) && hit.json.plans.length > 0) {
      const normalizedPlans = hit.json.plans.map((entry) => ({
        id: String(entry.id),
        label: entry.label || entry.id,
        date: entry.date || '',
        description: entry.description || '',
        path: normalizeRelativeBasePath(entry.path || `./plans/${entry.id}`),
      }));
      return {
        defaultPlan: hit.json.defaultPlan || normalizedPlans[0].id,
        plans: normalizedPlans,
      };
    }

    return {
      defaultPlan: 'v1-base-floor1',
      plans: [
        {
          id: 'v1-base-floor1',
          label: 'v1 — Base First Floor',
          date: '',
          description: 'Default plan snapshot',
          path: './plans',
        },
      ],
    };
  }

  _parseCamQueryParam() {
    const camStr = this.params.get('cam');
    if (!camStr) return null;
    const nums = camStr.split(',').map((s) => Number(s.trim()));
    if (nums.length !== 6 || nums.some((n) => !Number.isFinite(n))) return null;
    return {
      pos: [nums[0], nums[1], nums[2]],
      target: [nums[3], nums[4], nums[5]],
    };
  }

  /**
   * Restores the complete visualization state from URL query parameters on load.
   */
  _applyUrlStateParams() {
    const p = this.params;

    const world = p.get('world');
    if (world === 'real-world' || world === 'google-3d-tiles' || world === 'lawn') {
      this.setWorldMode(world);
    }

    const parcel = p.get('parcel');
    if (parcel === '0' || parcel === '1') {
      this.setParcelOverlayVisible(parcel === '1');
    }

    const fence = p.get('fence');
    if (fence === '0' || fence === '1') {
      this.setFenceVisible(fence === '1');
    }

    const neighbors = p.get('neighbors');
    if (neighbors === '0' || neighbors === '1') {
      this.setNeighborsVisible(neighbors === '1');
    }

    const shedCfgStr = p.get('shedCfg');
    if (shedCfgStr) {
      const nums = shedCfgStr.split(',').map((s) => Number(s.trim()));
      if (nums.length >= 6 && nums.slice(0, 6).every((n) => Number.isFinite(n))) {
        this.setShedConfig({
          x: nums[0],
          z: nums[1],
          width: nums[2],
          depth: nums[3],
          height: nums[4],
          rotDeg: nums[5],
        });
      }
    }

    const shedParam = p.get('shed');
    if (shedParam === '0' || shedParam === '1') {
      this.setShedVisible(shedParam === '1');
    }

    const furn = p.get('furn');
    if (furn === '0' || furn === '1') {
      this.setFurnitureVisible(furn === '1');
    }

    const floorParam = p.get('floor');
    if (floorParam) {
      const fKey = floorParam.trim().toLowerCase();
      if (['all', 'both', '1', '2', 'split'].includes(fKey)) {
        this.setFloorView(fKey === 'both' ? 'all' : fKey, { immediate: true });
      }
    }

    const style = p.get('style');
    if (style === 'realistic' || style === 'sketch') {
      this.setRenderMode(style);
    }

    const op = p.get('op');
    if (op !== null && op !== '') {
      const opNum = Number(op);
      if (Number.isFinite(opNum)) {
        const frac = opNum > 1 ? opNum / 100 : opNum;
        this.setOpacity(frac);
      }
    }

    const underlay = p.get('underlay');
    if (underlay === 'cad' || underlay === 'colored' || underlay === 'none') {
      this.setPlanUnderlay(underlay);
    }

    const doors = p.get('doors');
    if (doors === '0' || doors === '1') {
      this.setDoorsOpen(doors === '1');
    }

    const light = p.get('light');
    if (light === '0' || light === '1') {
      this.setLightingEnabled(light === '1');
    }

    const shadows = p.get('shadows');
    if (shadows === '0' || shadows === '1') {
      this.setShadowsEnabled(shadows === '1');
    }

    const intLights = p.get('int');
    if (intLights === '0' || intLights === '1') {
      this.setInteriorLightsEnabled(intLights === '1');
    }

    const dateParam = p.get('date');
    if (dateParam && /^\d{4}-\d{1,2}-\d{1,2}$/.test(dateParam.trim())) {
      this.setSunDate(dateParam.trim());
    }

    const timeParam = p.get('time');
    if (timeParam !== null && timeParam !== '') {
      const parsedHours = parseTimeToHours(timeParam);
      if (parsedHours !== null) {
        this.setSunTime(parsedHours);
      }
    }

    const nav = p.get('nav');
    if (nav === 'orbit' || nav === 'walk' || nav === 'fp-walk' || nav === 'fp-fly') {
      this.setNavigationMode(nav);
    }

    const ceil = p.get('ceil');
    if (ceil === '0' || ceil === '1') {
      this.setCeilingVisible(ceil === '1');
    }

    const camOverride = this._parseCamQueryParam();
    if (camOverride) {
      this.setCamera(camOverride.pos, camOverride.target);
    }

    const view = p.get('view');
    if (view === 'perspective' || view === 'ortho-bev') {
      this.setViewMode(view);
    }
  }

  _syncLightingAndWorld() {
    this.lighting.setWorldMode(this.state.worldMode);
    this.lighting.applyState();
    this.houseBuilder.setGroundVisible(this.state.worldMode === 'lawn');

    this.worldManager.setWorldMode(this.state.worldMode);
    this.worldManager.setParcelOverlayVisible(this.state.parcelVisible);
    this.worldManager.setFenceVisible?.(this.state.fenceVisible);
    this.worldManager.setNeighborsVisible?.(this.state.neighborsVisible);
    this.worldManager.setUnderlayActive?.(this.state.planUnderlay !== 'none');
    this.worldManager.setOpacity?.(this.state.opacity);
    this.worldManager.setRenderStyle(this.state.renderMode);
    this.worldManager.updateSun(this.lighting.getSolarInfo());

    // Restore crisp studio lawn fog & background when in Lawn mode (or when Lighting is OFF)
    if (this.state.worldMode === 'lawn' || (!this.state.lightingEnabled && this.state.renderMode === 'realistic')) {
      this.lighting.applyState();
    }
  }

  async _bootstrap() {
    this.registry = await this._fetchPlanRegistry();

    const requestedRaw = this.params.get('plan');
    const requestedPlanId = this._resolvePlanAlias(requestedRaw);
    const targetPlanId = requestedPlanId || this.registry.defaultPlan || this.registry.plans[0]?.id;

    await this.loadPlan(targetPlanId, { preserveCamera: false, updateUrl: false });

    this._applyUrlStateParams();

    if (this._gmapsKey && this.state.worldMode === 'google-3d-tiles') {
      await this.worldManager.setGoogleMapsApiKey(this._gmapsKey);
    }

    this.renderOnce();
    await new Promise((r) => requestAnimationFrame(() => r()));
    this.renderOnce();
    return this.getState();
  }

  async reloadPlan() {
    this.registry = await this._fetchPlanRegistry();
    const id = this.state.currentPlanId || this.registry.defaultPlan;
    return this.loadPlan(id, { preserveCamera: false, updateUrl: false });
  }

  _resolvePlanAlias(planId) {
    if (!planId || typeof planId !== 'string') return planId;
    const key = planId.trim().toLowerCase();
    return PLAN_ALIASES[key] || planId.trim();
  }

  async loadPlan(planId, { preserveCamera = true, updateUrl = true } = {}) {
    const resolvedId = this._resolvePlanAlias(planId);
    const prevPos = this.cameraCtrl.perspCamera.position.clone();
    const prevTarget = this.cameraCtrl.orbit.target.clone();
    const prevViewMode = this.state.viewMode;

    const bookmark = this.bookmarks.find((b) => b.id === resolvedId);
    if (bookmark) {
      await this._applyLoadedPlan(bookmark.planData, {
        id: bookmark.id,
        label: bookmark.label,
        basePath: bookmark.basePath || this.state.currentPlanBasePath,
        fromServer: true,
        preserveCamera: false,
      });
      if (bookmark.cameraPos && bookmark.cameraTarget) {
        this.setCamera(bookmark.cameraPos, bookmark.cameraTarget);
      }
      return this.getState();
    }

    const custom = this.customPlans.find((c) => c.id === resolvedId);
    if (custom) {
      await this._applyLoadedPlan(custom.planData, {
        id: custom.id,
        label: custom.label,
        basePath: custom.basePath || this.state.currentPlanBasePath,
        fromServer: true,
        preserveCamera,
        prevPos,
        prevTarget,
        prevViewMode,
      });
      return this.getState();
    }

    let entry = this.registry.plans.find((p) => p.id === resolvedId);
    if (!entry && this.registry.plans.length > 0) {
      entry = this.registry.plans.find((p) => p.id === this.registry.defaultPlan) || this.registry.plans[0];
    }

    const basePath = normalizeRelativeBasePath(entry?.path || './plans');
    const jsonCandidates = resolveSnapshotAssetCandidates(basePath, 'house-plan.json');
    if (basePath !== './plans') {
      jsonCandidates.push('./plans/house-plan.json', './public/plans/house-plan.json');
    }

    const fetched = await this._fetchJsonFirstOk(jsonCandidates);
    let data = FALLBACK_HOUSE_PLAN;
    let fromServer = false;
    let resolvedBasePath = basePath;

    if (fetched?.json && Array.isArray(fetched.json.walls) && fetched.json.walls.length > 0) {
      data = fetched.json;
      fromServer = true;
      const dir = fetched.url.replace(/\/[^/]+$/, '');
      resolvedBasePath = dir.startsWith('./public/plans') ? `./plans${dir.slice('./public/plans'.length)}` : dir;
    }

    await this._applyLoadedPlan(data, {
      id: entry?.id || 'v1-base-floor1',
      label: entry?.label || entry?.id || 'First Floor',
      basePath: resolvedBasePath,
      fromServer,
      preserveCamera,
      prevPos,
      prevTarget,
      prevViewMode,
    });

    if (updateUrl && entry?.id && window.history?.replaceState) {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('plan', entry.id);
      window.history.replaceState(null, '', nextUrl.toString());
    }

    return this.getState();
  }

  async loadCustomPlanJson(planJson, name = 'Custom Plan') {
    const id = `custom-${Date.now()}`;
    const entry = {
      id,
      label: `Custom: ${name}`,
      date: new Date().toISOString().slice(0, 10),
      basePath: this.state.currentPlanBasePath,
      planData: planJson,
    };
    this.customPlans.push(entry);
    return this.loadPlan(id, { preserveCamera: true, updateUrl: false });
  }

  saveBookmark(label) {
    const id = `bm-${Date.now()}`;
    const { pos, target } = this._getCurrentCameraPoseVectors();
    const entry = {
      id,
      label,
      date: new Date().toISOString().slice(0, 10),
      basePath: this.state.currentPlanBasePath,
      cameraPos: pos.map((v) => Number(v.toFixed(3))),
      cameraTarget: target.map((v) => Number(v.toFixed(3))),
      planData: this.planData,
    };
    this.bookmarks.push(entry);
    this._saveBookmarksToStorage();
    this.hud.populateSnapshots(this.registry.plans, this.state.currentPlanId, this.bookmarks, this.customPlans);
    return entry;
  }

  exportCurrentPlanJson() {
    if (!this.planData) return;
    const blob = new Blob([JSON.stringify(this.planData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${this.state.currentPlanId || 'house-plan'}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  getCurrentPlanId() {
    return this.state.currentPlanId;
  }

  getCurrentPlanLabel() {
    return this.state.currentPlanLabel;
  }

  getAvailablePlans() {
    return this.registry.plans.map((p) => ({ ...p }));
  }

  getSiteInfo() {
    return this.worldManager.getSiteInfo();
  }

  _getCurrentCameraPoseVectors() {
    const p = this.cameraCtrl.perspCamera.position;
    let t = this.cameraCtrl.orbit.target;
    if (this.state.navMode === 'walk') {
      const dir = new THREE.Vector3();
      this.cameraCtrl.perspCamera.getWorldDirection(dir);
      t = p.clone().addScaledVector(dir, 5.0);
    }
    return {
      pos: [p.x, p.y, p.z],
      target: [t.x, t.y, t.z],
    };
  }

  /**
   * Builds a complete shareable URL encoding the exact visualization state:
   * plan, cam (3 decimals), nav, view, style, op, underlay, ceil, doors, furn, world, parcel, light, shadows, int, date, time.
   */
  getShareUrl() {
    const url = new URL(window.location.href);
    url.search = '';

    const isRegistered = this.registry.plans.some((p) => p.id === this.state.currentPlanId);
    const planId = isRegistered && this.state.currentPlanId ? this.state.currentPlanId : this.registry.defaultPlan;
    if (planId) {
      url.searchParams.set('plan', planId);
    }

    const { pos, target } = this._getCurrentCameraPoseVectors();
    const camVal = [...pos, ...target].map((v) => v.toFixed(3)).join(',');
    url.searchParams.set('cam', camVal);
    const navParam =
      this.state.navMode === 'walk'
        ? this.state.fpSubmode === 'fly'
          ? 'fp-fly'
          : 'fp-walk'
        : 'orbit';
    url.searchParams.set('nav', navParam);
    url.searchParams.set('view', this.state.viewMode);
    url.searchParams.set('style', this.state.renderMode === 'sketch' ? 'sketch' : 'realistic');
    url.searchParams.set('op', String(Math.round(this.state.opacity * 100)));
    url.searchParams.set('underlay', this.state.planUnderlay);
    url.searchParams.set('ceil', this.state.ceilingVisible ? '1' : '0');
    url.searchParams.set('doors', this.state.doorsOpen ? '1' : '0');
    url.searchParams.set('furn', this.state.furnitureVisible ? '1' : '0');
    if (this.state.floorCount >= 2 || this.state.floorView !== 'all') {
      url.searchParams.set('floor', this.state.floorView);
    }
    url.searchParams.set('world', this.state.worldMode);
    url.searchParams.set('parcel', this.state.parcelVisible ? '1' : '0');
    url.searchParams.set('fence', this.state.fenceVisible ? '1' : '0');
    url.searchParams.set('neighbors', this.state.neighborsVisible ? '1' : '0');
    const shed = this.getShedState();
    if (shed?.visible) {
      url.searchParams.set('shed', '1');
      url.searchParams.set(
        'shedCfg',
        [
          Number(shed.x).toFixed(2),
          Number(shed.z).toFixed(2),
          Number(shed.width).toFixed(2),
          Number(shed.depth).toFixed(2),
          Number(shed.height).toFixed(2),
          Math.round(Number(shed.rotDeg) || 0),
        ].join(',')
      );
    }
    url.searchParams.set('light', this.state.lightingEnabled ? '1' : '0');
    url.searchParams.set('shadows', this.state.shadowsEnabled ? '1' : '0');
    url.searchParams.set('int', this.state.interiorLightsEnabled ? '1' : '0');
    url.searchParams.set('date', this.state.sunDate);
    url.searchParams.set('time', formatHoursHHMM(this.state.sunTime));

    return url.toString();
  }

  async _applyLoadedPlan(data, {
    id,
    label,
    basePath,
    fromServer,
    preserveCamera,
    prevPos,
    prevTarget,
    prevViewMode,
  }) {
    this.planData = data;
    this.state.currentPlanId = id;
    this.state.currentPlanLabel = label;
    this.state.currentPlanBasePath = basePath;
    this.state.planLoadedFromServer = fromServer;

    const wb = data?.meta?.planImage?.worldBounds;
    if (wb) {
      this.cameraCtrl.setWorldBounds(wb);
    }

    this.lighting.configureForPlan(data);
    this.houseBuilder.build(data);
    this.state.floorCount = this.houseBuilder.floorCount;
    this.state.hasColoredUnderlay = this.houseBuilder.hasColoredUnderlay();
    if (this.state.floorCount < 2) {
      this.state.floorView = 'all';
      this.state.minimapFloor = 1;
    }

    this.furnitureBuilder.attachFloorGroups(
      this.houseBuilder.groups.furniture,
      this.houseBuilder.groups.furnitureFloor2
    );
    this.furnitureBuilder.build(data);
    this.furnitureBuilder.setVisible(this.state.furnitureVisible);

    // Initialize shared fixed site world (./world/) ONCE so switching plan snapshots
    // preserves the terrain, OSM context, GovMap plot boundary, and 1.5m vine border fence cleanly.
    if (!this._worldInitialized) {
      await this.worldManager.init(this.scene, this.renderer, this.cameraCtrl.perspCamera, data, basePath);
      this._worldInitialized = true;
    }

    this.minimap.setPlanData(data, basePath);
    this.minimap.setActiveFloor(this.state.minimapFloor);
    this.minimap.setSolarInfo(this.lighting.getSolarInfo());

    const presets =
      Array.isArray(data.cameraPresets) && data.cameraPresets.length > 0
        ? data.cameraPresets
        : FALLBACK_HOUSE_PLAN.cameraPresets;

    this.hud.populatePresets(presets);
    this.hud.populateSnapshots(this.registry.plans, id, this.bookmarks, this.customPlans);

    const ceilH = (data?.meta?.ceilingHeight ?? 3.0).toFixed(1);
    const siteLabel = data?.meta?.site?.locationLabel || 'Gush 19959 · Helka 297 · Lot 4';
    const floorTag = this.state.floorCount >= 2 ? `${this.state.floorCount} Floors` : `${ceilH}m`;
    const subtitle = fromServer
      ? `${siteLabel} · ${floorTag}`
      : `First Floor · ${ceilH}m Ceiling (Mock Preview)`;
    this.hud.setPlanSubtitle(subtitle);

    const texStatus = await this.houseBuilder.loadPlanTextures(data, basePath);
    this.state.hasColoredUnderlay = Boolean(texStatus.colored) || this.houseBuilder.hasColoredUnderlay();
    if (this.state.planUnderlay === 'colored' && !this.state.hasColoredUnderlay) {
      this.state.planUnderlay = 'cad';
    }

    if (preserveCamera && prevPos && prevTarget) {
      if (prevViewMode === 'ortho-bev') {
        this.setViewMode('ortho-bev');
      } else {
        this.cameraCtrl.setCameraImmediate(prevPos, prevTarget);
      }
    } else {
      const defaultPreset = presets.find((p) => p.id === 'overview') || presets[0];
      if (defaultPreset) {
        this.goToPreset(defaultPreset.id, { animate: false });
      }
    }

    this.setOpacity(this.state.opacity);
    this.houseBuilder.setFloorView(this.state.floorView, { immediate: true });
    this.houseBuilder.applyRenderMode(this.state.renderMode);
    this.furnitureBuilder.applyRenderMode(this.state.renderMode);
    this.setPlanUnderlay(this.state.planUnderlay);
    this._syncLightingAndWorld();
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  // --- Public Control Methods (used by HUD & window.__HOUSE_APP__) ---

  setViewMode(mode) {
    const normalized = mode === 'ortho-bev' ? 'ortho-bev' : 'perspective';
    this.state.viewMode = normalized;
    this.cameraCtrl.setViewMode(normalized);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setRenderMode(mode) {
    const normalized =
      mode === 'sketch' || mode === 'critic-mask' ? mode : 'realistic';
    this.state.renderMode = normalized;
    this.lighting.setRenderMode(normalized);
    this.houseBuilder.applyRenderMode(normalized);
    this.furnitureBuilder.applyRenderMode(normalized);
    this.measureTool.setRenderMode(normalized);
    this._syncLightingAndWorld();
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setOpacity(value) {
    const clamped = Math.min(1, Math.max(0, Number(value)));
    this.state.opacity = clamped;
    this.materialLib.setOpacity(clamped);
    this.worldManager?.setOpacity?.(clamped);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setPlanUnderlay(mode) {
    let normalized = mode === 'cad' || mode === 'colored' ? mode : 'none';
    if (normalized === 'colored' && this.planData && !this.state.hasColoredUnderlay) {
      normalized = 'cad';
    }
    this.state.planUnderlay = normalized;
    this.houseBuilder.setUnderlayMode(normalized);
    this.worldManager?.setUnderlayActive?.(normalized !== 'none');
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setFurnitureVisible(visible) {
    this.state.furnitureVisible = Boolean(visible);
    this.furnitureBuilder.setVisible(this.state.furnitureVisible);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setFloorView(mode, { immediate = true } = {}) {
    const allowed = ['all', '1', '2', 'split'];
    const raw = String(mode ?? 'all').trim().toLowerCase();
    const key = raw === 'both' ? 'all' : raw;
    const normalized = this.state.floorCount >= 2 && allowed.includes(key) ? key : 'all';
    this.state.floorView = normalized;
    this.houseBuilder.setFloorView(normalized, { immediate });

    if (this.state.floorCount >= 2) {
      if (normalized === '2') {
        this.state.minimapFloor = 2;
        this.minimap.setActiveFloor(2);
        if (this.state.navMode === 'walk' && this.state.fpSubmode === 'walk') {
          this.cameraCtrl.setWalkFloorElevation(this.houseBuilder.floorElevations[2] ?? 3.5);
        }
      } else if (normalized === '1') {
        this.state.minimapFloor = 1;
        this.minimap.setActiveFloor(1);
        if (this.state.navMode === 'walk' && this.state.fpSubmode === 'walk') {
          this.cameraCtrl.setWalkFloorElevation(0);
        }
      }
    }

    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setMinimapFloor(floorNum) {
    const fl = Number(floorNum) === 2 && this.state.floorCount >= 2 ? 2 : 1;
    this.state.minimapFloor = fl;
    this.minimap.setActiveFloor(fl);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setCriticFloor(floorNum) {
    const fl = Number(floorNum) === 2 && this.state.floorCount >= 2 ? 2 : 1;
    this.houseBuilder.setCriticFloor(fl);
    this.renderOnce();
  }

  setCeilingVisible(visible) {
    this.state.ceilingVisible = Boolean(visible);
    this.state.ceilingManualOverride = true;
    this.houseBuilder.setCeilingVisible(this.state.ceilingVisible);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setDoorsOpen(open) {
    this.state.doorsOpen = Boolean(open);
    this.houseBuilder.setDoorsOpen(this.state.doorsOpen);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setWorldMode(mode) {
    const normalized =
      mode === 'google-3d-tiles' || mode === 'lawn' ? mode : 'real-world';
    this.state.worldMode = normalized;
    this._syncLightingAndWorld();
    if (normalized === 'google-3d-tiles' && this._gmapsKey) {
      this.worldManager.setGoogleMapsApiKey(this._gmapsKey);
    }
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setParcelOverlayVisible(visible) {
    this.state.parcelVisible = Boolean(visible);
    this.worldManager.setParcelOverlayVisible(this.state.parcelVisible);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setFenceVisible(visible) {
    this.state.fenceVisible = Boolean(visible);
    this.worldManager.setFenceVisible?.(this.state.fenceVisible);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setNeighborsVisible(visible) {
    this.state.neighborsVisible = Boolean(visible);
    this.worldManager.setNeighborsVisible?.(this.state.neighborsVisible);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setShedVisible(visible) {
    const next = Boolean(visible);
    if (!next && this.state.shedPickMode) {
      this.state.shedPickMode = false;
      this.canvas.classList.toggle('measure-cursor', Boolean(this.state.measureMode));
    }
    const st = this.worldManager.setShedVisible?.(next);
    this.hud.syncState(this.state);
    this.renderOnce();
    return st || this.getShedState();
  }

  setShedConfig(partialConfig) {
    if (partialConfig && ('x' in partialConfig || 'z' in partialConfig || 'rotDeg' in partialConfig)) {
      this.state.shedPreset = null;
    }
    const st = this.worldManager.setShedConfig?.(partialConfig);
    this.hud.syncState(this.state);
    this.renderOnce();
    return st || this.getShedState();
  }

  setShedPreset(presetId) {
    this.state.shedPreset = String(presetId || '').toLowerCase() || null;
    const st = this.worldManager.setShedPreset?.(presetId);
    this.hud.syncState(this.state);
    this.renderOnce();
    return st || this.getShedState();
  }

  setShedPickMode(active) {
    const next = Boolean(active);
    if (next) {
      if (this.state.measureMode) {
        this.setMeasureMode(false);
      }
      if (!this.getShedState()?.visible) {
        this.worldManager.setShedVisible?.(true);
      }
    }
    this.state.shedPickMode = next;
    this._shedPickDown = null;
    this.canvas.classList.toggle('measure-cursor', next || Boolean(this.state.measureMode));
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  getShedState() {
    return (
      this.worldManager?.getShedState?.() || {
        visible: false,
        x: -9.9,
        z: -8.0,
        width: 3.0,
        depth: 2.0,
        height: 2.05,
        rotDeg: 0,
        areaSqm: 6.0,
        permitExempt: true,
      }
    );
  }

  async setGoogleMapsApiKey(key) {
    const clean = typeof key === 'string' ? key.trim() : '';
    this._gmapsKey = clean;
    this.state.hasGmapsKey = Boolean(clean);
    try {
      if (clean) {
        window.localStorage?.setItem(GMAPS_KEY_STORAGE_KEY, clean);
      } else {
        window.localStorage?.removeItem(GMAPS_KEY_STORAGE_KEY);
      }
    } catch (_) {}
    await this.worldManager.setGoogleMapsApiKey(clean);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setLightingEnabled(enabled) {
    this.state.lightingEnabled = Boolean(enabled);
    this.lighting.setEnabled(this.state.lightingEnabled);
    this._syncLightingAndWorld();
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setShadowsEnabled(enabled) {
    this.state.shadowsEnabled = Boolean(enabled);
    this.lighting.setShadowsEnabled(this.state.shadowsEnabled);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setInteriorLightsEnabled(enabled) {
    this.state.interiorLightsEnabled = Boolean(enabled);
    this.lighting.setInteriorLightsEnabled(this.state.interiorLightsEnabled);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setSunDate(isoDateOrDoy) {
    let iso;
    if (typeof isoDateOrDoy === 'number' && Number.isFinite(isoDateOrDoy)) {
      const { year } = parseIsoDate(this.state.sunDate);
      iso = dayOfYearToIsoDate(isoDateOrDoy, year);
    } else {
      const parsed = parseIsoDate(isoDateOrDoy);
      iso = formatIsoDate(parsed.year, parsed.month, parsed.day);
    }
    this.state.sunDate = iso;
    this.lighting.setSunDate(iso);
    this._syncLightingAndWorld();
    this.minimap.setSolarInfo(this.lighting.getSolarInfo());
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setSunTime(hourOrHHMM) {
    const parsed = parseTimeToHours(hourOrHHMM);
    if (parsed === null) return;
    this.state.sunTime = parsed;
    this.lighting.setSunTime(parsed);
    this._syncLightingAndWorld();
    this.minimap.setSolarInfo(this.lighting.getSolarInfo());
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  getSolarInfo() {
    return this.lighting.getSolarInfo();
  }

  /**
   * Walkable surface elevation sampler for First Person Walk mode:
   *  - Smoothly steps up/down 20-step interior & exterior staircases when within reachable step height
   *  - Supports walking across accessible Floor 2 rooms, balcony, and roof terrace (respecting void cutouts!)
   *  - Falls back to Ground Floor / DEM terrain outside.
   */
  _sampleWalkSurfaceHeight(x, z, currentFootY = 0) {
    const footY = Number.isFinite(currentFootY) ? currentFootY : 0;

    // 1. Check reachable stair steps (interior & exterior staircases — skip when Floor 1 is isolated-hidden in F2 mode)
    if (this.state.floorView !== '2') {
      const stairs = this.planData?.stairs || [];
      let bestStepElev = null;
      for (const stair of stairs) {
        const steps = stair.steps || [];
        for (const step of steps) {
          if (!Array.isArray(step.polygon) || step.polygon.length < 3) continue;
          const elev = Number(step.elevation ?? 0);
          // Prevent teleporting through cantilevered upper flights when walking underneath
          if (elev - footY > 0.95 || footY - elev > 1.25) continue;
          if (pointInPolygonXZ(x, z, step.polygon)) {
            if (bestStepElev === null || elev > bestStepElev) {
              bestStepElev = elev;
            }
          }
        }
      }
      if (bestStepElev !== null) {
        return bestStepElev;
      }
    }

    // 2. Check accessible Floor 2 slabs when user is at Floor 2 height (or stepping off top stairs)
    if (this.state.floorCount >= 2 && this.state.floorView !== '1' && footY >= 2.55) {
      const upperSlabs = this.planData?.floorSlab?.upperSlabs || [];
      for (const slab of upperSlabs) {
        if (slab.kind === 'roof_inaccessible') continue;
        if (!pointInPolygonXZ(x, z, slab.polygon)) continue;
        let inHole = false;
        if (Array.isArray(slab.holes)) {
          for (const hole of slab.holes) {
            if (pointInPolygonXZ(x, z, hole)) {
              inHole = true;
              break;
            }
          }
        }
        if (!inHole) {
          return Number(slab.elevation ?? this.houseBuilder.floorElevations[2] ?? 3.5);
        }
      }
    }

    // 3. Default Floor 1 / terrain elevation
    return this._sampleGroundHeight(x, z);
  }

  _sampleGroundHeight(x, z) {
    // Keep indoor house & Helka 297 parcel pad dead-level at y = 0.0
    if (x >= -12.5 && x <= 13.5 && z >= -10.5 && z <= 10.5) {
      return 0.0;
    }
    if (this.state.worldMode === 'lawn') {
      return 0.0;
    }
    const dem = this.worldManager?.terrainDem;
    if (!dem || !Array.isArray(dem.heights) || !dem.gridCols || !dem.gridRows) {
      return 0.0;
    }
    const cols = dem.gridCols;
    const rows = dem.gridRows;
    const widthM = dem.widthMeters || 1300;
    const depthM = dem.depthMeters || 1300;
    const u = THREE.MathUtils.clamp((x / widthM + 0.5) * (cols - 1), 0, cols - 1);
    const v = THREE.MathUtils.clamp((z / depthM + 0.5) * (rows - 1), 0, rows - 1);
    const c0 = Math.floor(u);
    const r0 = Math.floor(v);
    const c1 = Math.min(cols - 1, c0 + 1);
    const r1 = Math.min(rows - 1, r0 + 1);
    const fu = u - c0;
    const fv = v - r0;
    const h00 = dem.heights[r0 * cols + c0] ?? 0;
    const h10 = dem.heights[r0 * cols + c1] ?? 0;
    const h01 = dem.heights[r1 * cols + c0] ?? 0;
    const h11 = dem.heights[r1 * cols + c1] ?? 0;
    const h0 = h00 + (h10 - h00) * fu;
    const h1 = h01 + (h11 - h01) * fu;
    return h0 + (h1 - h0) * fv;
  }

  setNavigationMode(mode) {
    let navMode = 'orbit';
    let fpSubmode = this.state.fpSubmode;

    if (mode === 'fp-fly') {
      navMode = 'walk';
      fpSubmode = 'fly';
    } else if (mode === 'fp-walk' || mode === 'walk') {
      navMode = 'walk';
      fpSubmode = mode === 'fp-walk' ? 'walk' : this.state.fpSubmode;
    }

    this.state.navMode = navMode;
    this.state.fpSubmode = fpSubmode;
    this.state.viewMode = 'perspective';
    this.cameraCtrl.setNavMode(mode, { submode: fpSubmode });

    if (navMode === 'walk' && fpSubmode === 'walk' && !this.state.ceilingManualOverride) {
      this.state.ceilingVisible = true;
      this.houseBuilder.setCeilingVisible(true);
    }

    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setFpSubmode(submode) {
    const normalized = submode === 'fly' ? 'fly' : 'walk';
    this.state.fpSubmode = normalized;
    this.cameraCtrl.setFpSubmode(normalized);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  requestPointerLock() {
    this.cameraCtrl.requestPointerLock();
  }

  _getMeasurePickTargets() {
    const targets = [];
    if (!this.houseBuilder?.root) return targets;
    const visit = (obj) => {
      if (!obj.visible) return;
      if (obj.isMesh && obj.geometry && obj.material) {
        targets.push(obj);
      }
      if (obj.children) {
        for (const child of obj.children) visit(child);
      }
    };
    visit(this.houseBuilder.root);
    return targets;
  }

  setMeasureMode(active) {
    const next = Boolean(active);
    if (next && this.state.shedPickMode) {
      this.state.shedPickMode = false;
      this._shedPickDown = null;
    }
    this.state.measureMode = next;
    this.cameraCtrl.setMeasureMode(next);
    this.measureTool.setActive(next);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  addMeasurement(p1, p2) {
    const rec = this.measureTool.addMeasurement(p1, p2);
    this.renderOnce();
    return rec;
  }

  clearMeasurements() {
    this.measureTool.clearMeasurements();
    this.renderOnce();
  }

  getMeasurements() {
    return this.measureTool.getMeasurements();
  }

  getMeasureBannerState() {
    return this.measureTool.getBannerState();
  }

  cancelOrExitMeasure() {
    this.measureTool.cancelOrExit();
    this.renderOnce();
  }

  deleteLastMeasurement() {
    this.measureTool.deleteLastMeasurement();
    this.renderOnce();
  }

  goToPreset(id, { animate = false } = {}) {
    const presets = this.planData?.cameraPresets || [];
    const preset = presets.find((p) => p.id === id);
    if (!preset) return false;

    this.hud.setActivePreset(preset.id);

    if (!this.state.ceilingManualOverride) {
      const topRoofH =
        this.state.floorCount >= 2
          ? (this.houseBuilder.floorElevations[2] ?? 3.5) + (this.houseBuilder.floorHeights[2] ?? 3.0)
          : (this.planData?.meta?.ceilingHeight ?? 3.0);
      const isExteriorId = ['overview', 'bev', 'patio', 'courtyard', 'terrace'].some((k) =>
        String(preset.id || '').toLowerCase().includes(k)
      );
      const isInterior =
        !isExteriorId &&
        Array.isArray(preset.pos) &&
        preset.pos[1] < topRoofH - 0.15 &&
        Math.abs(preset.pos[0]) < 11.5 &&
        Math.abs(preset.pos[2]) < 9.5;
      this.state.ceilingVisible = isInterior;
      this.houseBuilder.setCeilingVisible(isInterior);
    }

    if (animate) {
      this.state.viewMode = 'perspective';
      this.cameraCtrl.animateTo(preset.pos, preset.target, 480);
    } else {
      this.state.viewMode = 'perspective';
      this.cameraCtrl.setCameraImmediate(preset.pos, preset.target);
    }

    this.hud.syncState(this.state);
    this.renderOnce();
    return true;
  }

  setCamera(pos, target) {
    this.state.viewMode = 'perspective';
    this.cameraCtrl.setCameraImmediate(pos, target);
    this.hud.setActivePreset(null);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setHudVisible(visible) {
    this.state.hudVisible = Boolean(visible);
    this.hud.setHudVisible(this.state.hudVisible);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setMinimapVisible(visible) {
    this.hud.setMinimapVisible(Boolean(visible));
    this.renderOnce();
  }

  getState() {
    const pose = this.cameraCtrl.getMinimapPose();
    const { pos, target } = this._getCurrentCameraPoseVectors();
    const activePos =
      this.state.viewMode === 'ortho-bev'
        ? [
            this.cameraCtrl.activeCamera.position.x,
            this.cameraCtrl.activeCamera.position.y,
            this.cameraCtrl.activeCamera.position.z,
          ]
        : pos;

    return {
      ...this.state,
      cameraPos: activePos.map((v) => Number(v.toFixed(3))),
      cameraTarget: target.map((v) => Number(v.toFixed(3))),
      minimapPose: pose,
      solarInfo: this.getSolarInfo(),
      siteInfo: this.getSiteInfo(),
      shed: this.getShedState(),
      worldBounds: this.planData?.meta?.planImage?.worldBounds || null,
      wallCount: this.planData?.walls?.length || 0,
      roomCount: this.planData?.rooms?.length || 0,
      stairCount: this.planData?.stairs?.length || 0,
      furnitureCount: this.planData?.furniture?.length || 0,
      presets: (this.planData?.cameraPresets || []).map((p) => p.id),
      availablePlans: this.getAvailablePlans(),
    };
  }

  renderOnce() {
    this.worldManager.update(this.cameraCtrl.activeCamera);
    this.renderer.render(this.scene, this.cameraCtrl.activeCamera);
    this.measureTool?.updateLabels();
    this.minimap.render(this.cameraCtrl.getMinimapPose(), this.lighting.getSolarInfo());
  }

  _animate(now) {
    requestAnimationFrame(this._animate);
    const dt = (now - this._lastFrameTime) * 0.001;
    this._lastFrameTime = now;

    this.cameraCtrl.update(dt);
    this.houseBuilder.update(dt);

    // Auto-sync BEV minimap floor when walking/flying across Floor 1 <-> Floor 2
    if (this.state.floorCount >= 2 && this.state.navMode === 'walk') {
      const camY = this.cameraCtrl.perspCamera.position.y;
      if (camY > 3.1 && this.state.minimapFloor !== 2) {
        this.state.minimapFloor = 2;
        this.minimap.setActiveFloor(2);
        this.hud.syncState(this.state);
      } else if (camY < 2.6 && this.state.minimapFloor !== 1 && this.state.floorView !== '2') {
        this.state.minimapFloor = 1;
        this.minimap.setActiveFloor(1);
        this.hud.syncState(this.state);
      }
    }

    this.renderOnce();
  }

  _exposeApi() {
    window.__HOUSE_APP__ = {
      ready: null,
      loadPlan: (id, opts) => this.loadPlan(id, opts),
      getCurrentPlanId: () => this.getCurrentPlanId(),
      getAvailablePlans: () => this.getAvailablePlans(),
      getShareUrl: () => this.getShareUrl(),
      getSiteInfo: () => this.getSiteInfo(),
      loadCustomPlanJson: (json, label) => this.loadCustomPlanJson(json, label),
      setViewMode: (mode) => this.setViewMode(mode),
      setRenderMode: (mode) => this.setRenderMode(mode),
      setOpacity: (val) => this.setOpacity(val),
      setPlanUnderlay: (mode) => this.setPlanUnderlay(mode),
      setFloorView: (mode) => this.setFloorView(mode, { immediate: true }),
      setMinimapFloor: (fl) => this.setMinimapFloor(fl),
      setCriticFloor: (fl) => this.setCriticFloor(fl),
      setFurnitureVisible: (val) => this.setFurnitureVisible(val),
      setCeilingVisible: (val) => this.setCeilingVisible(val),
      setDoorsOpen: (val) => this.setDoorsOpen(val),
      setWorldMode: (mode) => this.setWorldMode(mode),
      setParcelOverlayVisible: (val) => this.setParcelOverlayVisible(val),
      setFenceVisible: (val) => this.setFenceVisible(val),
      setNeighborsVisible: (val) => this.setNeighborsVisible(val),
      setShedVisible: (val) => this.setShedVisible(val),
      setShedConfig: (cfg) => this.setShedConfig(cfg),
      setShedPreset: (id) => this.setShedPreset(id),
      setShedPickMode: (val) => this.setShedPickMode(val),
      getShedState: () => this.getShedState(),
      setGoogleMapsApiKey: (key) => this.setGoogleMapsApiKey(key),
      setLightingEnabled: (val) => this.setLightingEnabled(val),
      setShadowsEnabled: (val) => this.setShadowsEnabled(val),
      setInteriorLightsEnabled: (val) => this.setInteriorLightsEnabled(val),
      setSunDate: (isoDate) => this.setSunDate(isoDate),
      setSunTime: (hour) => this.setSunTime(hour),
      getSolarInfo: () => this.getSolarInfo(),
      setNavigationMode: (mode) => this.setNavigationMode(mode),
      setFpSubmode: (submode) => this.setFpSubmode(submode),
      setFpSpeed: (speed) => this.cameraCtrl.setFpSpeed(speed),
      setMeasureMode: (val) => this.setMeasureMode(val),
      addMeasurement: (p1, p2) => this.addMeasurement(p1, p2),
      clearMeasurements: () => this.clearMeasurements(),
      getMeasurements: () => this.getMeasurements(),
      goToPreset: (id) => this.goToPreset(id, { animate: false }),
      setCamera: (pos, target) => this.setCamera(pos, target),
      setHudVisible: (val) => this.setHudVisible(val),
      setMinimapVisible: (val) => this.setMinimapVisible(val),
      reloadPlan: () => this.reloadPlan(),
      getState: () => this.getState(),
    };
  }
}

new LivneHouseApp();
