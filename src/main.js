import * as THREE from 'three';
import { FALLBACK_HOUSE_PLAN } from './fallbackPlan.js';
import { MaterialLibrary } from './materials.js';
import { LightingSystem } from './lighting.js';
import { HouseBuilder } from './houseBuilder.js';
import { CameraController } from './controls.js';
import { BEVMinimap } from './minimap.js';
import { HudController } from './ui.js';
import { normalizeRelativeBasePath, resolveSnapshotAssetCandidates } from './planAssets.js';

const BOOKMARKS_STORAGE_KEY = 'livne_house_3d_bookmarks_v1';

class LivneHouseApp {
  constructor() {
    this.canvas = document.getElementById('scene-canvas');
    this.params = new URLSearchParams(window.location.search);

    this.state = {
      currentPlanId: null,
      currentPlanLabel: 'First Floor',
      currentPlanBasePath: './plans',
      viewMode: 'perspective',
      renderMode: 'realistic',
      navMode: 'orbit',
      opacity: 1.0,
      planUnderlay: 'none',
      ceilingVisible: false,
      ceilingManualOverride: false,
      doorsOpen: true,
      lightingEnabled: true,
      shadowsEnabled: true,
      interiorLightsEnabled: true,
      sunTime: 10.5,
      sunAzimuth: 135,
      hudVisible: !(this.params.get('critic') === '1' || this.params.get('hud') === '0'),
      planLoadedFromServer: false,
    };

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
    this.houseBuilder = new HouseBuilder(this.scene, this.materialLib, this.renderer);

    this.cameraCtrl = new CameraController(this.canvas, {
      onCameraChange: () => this.renderOnce(),
    });

    this.minimap = new BEVMinimap(
      document.getElementById('minimap-canvas'),
      document.getElementById('minimap-coords'),
      {
        onSelectWorldPoint: (wx, wz) => {
          this.cameraCtrl.focusWorldPoint(wx, wz);
          this.hud.setActivePreset(null);
        },
      }
    );

    this.hud = new HudController(this);
    this.hud.setHudVisible(this.state.hudVisible);
    this.hud.syncState(this.state);

    window.addEventListener('resize', () => this._handleResize());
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

  /**
   * Loads the versioned plan snapshot registry from ./plans/index.json
   */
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

  async _bootstrap() {
    this.registry = await this._fetchPlanRegistry();

    const requestedPlanId = this.params.get('plan');
    const targetPlanId = requestedPlanId || this.registry.defaultPlan || this.registry.plans[0]?.id;

    await this.loadPlan(targetPlanId, { preserveCamera: false, updateUrl: false });

    // Apply ?cam=px,py,pz,tx,ty,tz if present in shared link
    const camOverride = this._parseCamQueryParam();
    if (camOverride) {
      this.setCamera(camOverride.pos, camOverride.target);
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

  /**
   * Loads a plan snapshot by ID (from index.json, custom JSON, or saved bookmark).
   * Preserves current camera pose & rendering settings when switching snapshots in-place.
   */
  async loadPlan(planId, { preserveCamera = true, updateUrl = true } = {}) {
    const prevPos = this.cameraCtrl.perspCamera.position.clone();
    const prevTarget = this.cameraCtrl.orbit.target.clone();
    const prevViewMode = this.state.viewMode;

    // 1. Check Saved Bookmarks first
    const bookmark = this.bookmarks.find((b) => b.id === planId);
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

    // 2. Check Custom Loaded JSON plans
    const custom = this.customPlans.find((c) => c.id === planId);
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

    // 3. Look up registered snapshot in index.json
    let entry = this.registry.plans.find((p) => p.id === planId);
    if (!entry && this.registry.plans.length > 0) {
      entry = this.registry.plans.find((p) => p.id === this.registry.defaultPlan) || this.registry.plans[0];
    }

    const basePath = normalizeRelativeBasePath(entry?.path || './plans');
    const jsonCandidates = resolveSnapshotAssetCandidates(basePath, 'house-plan.json');
    // Also fallback to legacy ./plans/house-plan.json if snapshot folder not yet populated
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
      // Derive actual folder base path from the fetched house-plan.json URL (keeps ./plans/... clean)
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
      nextUrl.searchParams.delete('cam');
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
    const camPos = [
      Number(this.cameraCtrl.perspCamera.position.x.toFixed(3)),
      Number(this.cameraCtrl.perspCamera.position.y.toFixed(3)),
      Number(this.cameraCtrl.perspCamera.position.z.toFixed(3)),
    ];
    const camTarget = [
      Number(this.cameraCtrl.orbit.target.x.toFixed(3)),
      Number(this.cameraCtrl.orbit.target.y.toFixed(3)),
      Number(this.cameraCtrl.orbit.target.z.toFixed(3)),
    ];

    const entry = {
      id,
      label,
      date: new Date().toISOString().slice(0, 10),
      basePath: this.state.currentPlanBasePath,
      cameraPos: camPos,
      cameraTarget: camTarget,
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

  getShareUrl() {
    const url = new URL(window.location.href);
    const isRegistered = this.registry.plans.some((p) => p.id === this.state.currentPlanId);
    if (isRegistered && this.state.currentPlanId) {
      url.searchParams.set('plan', this.state.currentPlanId);
    }
    const p = this.cameraCtrl.perspCamera.position;
    const t = this.cameraCtrl.orbit.target;
    const camVal = [p.x, p.y, p.z, t.x, t.y, t.z].map((v) => v.toFixed(2)).join(',');
    url.searchParams.set('cam', camVal);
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
    this.minimap.setPlanData(data, basePath);

    const presets =
      Array.isArray(data.cameraPresets) && data.cameraPresets.length > 0
        ? data.cameraPresets
        : FALLBACK_HOUSE_PLAN.cameraPresets;

    this.hud.populatePresets(presets);
    this.hud.populateSnapshots(this.registry.plans, id, this.bookmarks, this.customPlans);

    const ceilH = (data?.meta?.ceilingHeight ?? 3.0).toFixed(1);
    const subtitle = fromServer
      ? `${label} · ${ceilH}m · ${data.walls.length} Walls`
      : `First Floor · ${ceilH}m Ceiling (Mock Preview)`;
    this.hud.setPlanSubtitle(subtitle);

    await this.houseBuilder.loadPlanTextures(data, basePath);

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
    this.setRenderMode(this.state.renderMode);
    this.setPlanUnderlay(this.state.planUnderlay);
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
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setOpacity(value) {
    const clamped = Math.min(1, Math.max(0, Number(value)));
    this.state.opacity = clamped;
    this.materialLib.setOpacity(clamped);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setPlanUnderlay(mode) {
    const normalized = mode === 'cad' || mode === 'colored' ? mode : 'none';
    this.state.planUnderlay = normalized;
    this.houseBuilder.setUnderlayMode(normalized);
    this.hud.syncState(this.state);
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

  setLightingEnabled(enabled) {
    this.state.lightingEnabled = Boolean(enabled);
    this.lighting.setEnabled(this.state.lightingEnabled);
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

  setSunTime(hour) {
    this.state.sunTime = Math.min(18.5, Math.max(6.5, Number(hour)));
    this.lighting.setSunTime(this.state.sunTime);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setSunAzimuth(degrees) {
    this.state.sunAzimuth = ((Number(degrees) % 360) + 360) % 360;
    this.lighting.setSunAzimuth(this.state.sunAzimuth);
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setNavigationMode(mode) {
    const normalized = mode === 'walk' ? 'walk' : 'orbit';
    this.state.navMode = normalized;
    this.state.viewMode = 'perspective';
    this.cameraCtrl.setNavMode(normalized);

    if (normalized === 'walk' && !this.state.ceilingManualOverride) {
      this.state.ceilingVisible = true;
      this.houseBuilder.setCeilingVisible(true);
    }

    this.hud.syncState(this.state);
    this.renderOnce();
  }

  goToPreset(id, { animate = false } = {}) {
    const presets = this.planData?.cameraPresets || [];
    const preset = presets.find((p) => p.id === id);
    if (!preset) return false;

    this.hud.setActivePreset(preset.id);

    if (!this.state.ceilingManualOverride) {
      const ceilingH = this.planData?.meta?.ceilingHeight ?? 3.0;
      const isInterior = Array.isArray(preset.pos) && preset.pos[1] < ceilingH - 0.1;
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
    return {
      ...this.state,
      cameraPos: [
        Number(this.cameraCtrl.activeCamera.position.x.toFixed(3)),
        Number(this.cameraCtrl.activeCamera.position.y.toFixed(3)),
        Number(this.cameraCtrl.activeCamera.position.z.toFixed(3)),
      ],
      cameraTarget: [
        Number(this.cameraCtrl.orbit.target.x.toFixed(3)),
        Number(this.cameraCtrl.orbit.target.y.toFixed(3)),
        Number(this.cameraCtrl.orbit.target.z.toFixed(3)),
      ],
      minimapPose: pose,
      worldBounds: this.planData?.meta?.planImage?.worldBounds || null,
      wallCount: this.planData?.walls?.length || 0,
      roomCount: this.planData?.rooms?.length || 0,
      stairCount: this.planData?.stairs?.length || 0,
      presets: (this.planData?.cameraPresets || []).map((p) => p.id),
      availablePlans: this.getAvailablePlans(),
    };
  }

  renderOnce() {
    this.renderer.render(this.scene, this.cameraCtrl.activeCamera);
    this.minimap.render(this.cameraCtrl.getMinimapPose());
  }

  _animate(now) {
    requestAnimationFrame(this._animate);
    const dt = (now - this._lastFrameTime) * 0.001;
    this._lastFrameTime = now;

    this.cameraCtrl.update(dt);
    this.renderOnce();
  }

  _exposeApi() {
    window.__HOUSE_APP__ = {
      ready: null,
      loadPlan: (id, opts) => this.loadPlan(id, opts),
      getCurrentPlanId: () => this.getCurrentPlanId(),
      getAvailablePlans: () => this.getAvailablePlans(),
      getShareUrl: () => this.getShareUrl(),
      loadCustomPlanJson: (json, label) => this.loadCustomPlanJson(json, label),
      setViewMode: (mode) => this.setViewMode(mode),
      setRenderMode: (mode) => this.setRenderMode(mode),
      setOpacity: (val) => this.setOpacity(val),
      setPlanUnderlay: (mode) => this.setPlanUnderlay(mode),
      setCeilingVisible: (val) => this.setCeilingVisible(val),
      setDoorsOpen: (val) => this.setDoorsOpen(val),
      setLightingEnabled: (val) => this.setLightingEnabled(val),
      setShadowsEnabled: (val) => this.setShadowsEnabled(val),
      setInteriorLightsEnabled: (val) => this.setInteriorLightsEnabled(val),
      setSunTime: (hour) => this.setSunTime(hour),
      setSunAzimuth: (deg) => this.setSunAzimuth(deg),
      setNavigationMode: (mode) => this.setNavigationMode(mode),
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
