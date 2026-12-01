import * as THREE from 'three';
import { FALLBACK_HOUSE_PLAN } from './fallbackPlan.js';
import { MaterialLibrary } from './materials.js';
import { LightingSystem } from './lighting.js';
import { HouseBuilder } from './houseBuilder.js';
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

function getTodayIsoDate() {
  const now = new Date();
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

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
      sunDate: getTodayIsoDate(),
      sunTime: 10.5,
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
    this.lighting.setSunDate(this.state.sunDate);
    this.lighting.setSunTime(this.state.sunTime);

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

  /**
   * Restores the complete visualization state from URL query parameters on load.
   */
  _applyUrlStateParams() {
    const p = this.params;

    const style = p.get('style');
    if (style === 'realistic' || style === 'sketch') {
      this.setRenderMode(style);
    }

    const op = p.get('op');
    if (op !== null && op !== '') {
      const opNum = Number(op);
      if (Number.isFinite(opNum)) {
        // Accept either 0..100 integer percent or 0..1 fraction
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

    // Apply nav mode before cam and explicit ceil so custom camera & ceiling flags win cleanly
    const nav = p.get('nav');
    if (nav === 'orbit' || nav === 'walk') {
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

  async _bootstrap() {
    this.registry = await this._fetchPlanRegistry();

    const requestedPlanId = this.params.get('plan');
    const targetPlanId = requestedPlanId || this.registry.defaultPlan || this.registry.plans[0]?.id;

    await this.loadPlan(targetPlanId, { preserveCamera: false, updateUrl: false });

    // Restore all shareable URL parameters (cam, nav, view, style, op, underlay, ceil, doors, light, shadows, int, date, time)
    this._applyUrlStateParams();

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
   * plan, cam (3 decimals), nav, view, style, op, underlay, ceil, doors, light, shadows, int, date, time.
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
    url.searchParams.set('nav', this.state.navMode);
    url.searchParams.set('view', this.state.viewMode);
    url.searchParams.set('style', this.state.renderMode === 'sketch' ? 'sketch' : 'realistic');
    url.searchParams.set('op', String(Math.round(this.state.opacity * 100)));
    url.searchParams.set('underlay', this.state.planUnderlay);
    url.searchParams.set('ceil', this.state.ceilingVisible ? '1' : '0');
    url.searchParams.set('doors', this.state.doorsOpen ? '1' : '0');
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
    this.minimap.setPlanData(data, basePath);
    this.minimap.setSolarInfo(this.lighting.getSolarInfo());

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
    this.minimap.setSolarInfo(this.lighting.getSolarInfo());
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  setSunTime(hourOrHHMM) {
    const parsed = parseTimeToHours(hourOrHHMM);
    if (parsed === null) return;
    this.state.sunTime = parsed;
    this.lighting.setSunTime(parsed);
    this.minimap.setSolarInfo(this.lighting.getSolarInfo());
    this.hud.syncState(this.state);
    this.renderOnce();
  }

  getSolarInfo() {
    return this.lighting.getSolarInfo();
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
    this.minimap.render(this.cameraCtrl.getMinimapPose(), this.lighting.getSolarInfo());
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
      setSunDate: (isoDate) => this.setSunDate(isoDate),
      setSunTime: (hour) => this.setSunTime(hour),
      getSolarInfo: () => this.getSolarInfo(),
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
