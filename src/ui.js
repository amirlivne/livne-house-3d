import {
  dateToDayOfYear,
  dayOfYearToIsoDate,
  formatIsoDate,
  formatShortDate,
  formatHoursHHMM,
  parseIsoDate,
} from './solar.js';

/**
 * HUD Controller binding all architectural viewer controls, plan snapshot switcher,
 * scrollable real-location Date & Time solar controls, and keyboard shortcuts.
 */
export class HudController {
  constructor(app) {
    this.app = app;

    this.els = {
      hudRoot: document.getElementById('hud-root'),
      statusBadge: document.getElementById('plan-status-badge'),
      floorTopbar: document.getElementById('floor-topbar'),
      btnTopFloor1: document.getElementById('btn-top-floor-1'),
      btnTopFloor2: document.getElementById('btn-top-floor-2'),
      btnTopFloorAll: document.getElementById('btn-top-floor-all'),
      btnTopFloorSplit: document.getElementById('btn-top-floor-split'),
      btnNavOrbit: document.getElementById('btn-nav-orbit'),
      btnNavWalk: document.getElementById('btn-nav-walk'),
      fpSubmodeGroup: document.getElementById('fp-submode-group'),
      btnFpWalk: document.getElementById('btn-fp-walk'),
      btnFpFly: document.getElementById('btn-fp-fly'),
      btnMeasure: document.getElementById('btn-measure'),
      btnResetView: document.getElementById('btn-reset-view'),
      btnTogglePanel: document.getElementById('btn-toggle-panel'),
      controlPanel: document.getElementById('control-panel'),

      selectPlanSnapshot: document.getElementById('select-plan-snapshot'),
      snapshotDateLabel: document.getElementById('snapshot-date-label'),
      btnOpenNewTab: document.getElementById('btn-open-new-tab'),
      btnCopyShare: document.getElementById('btn-copy-share'),
      btnLoadCustomJson: document.getElementById('btn-load-custom-json'),
      inputCustomJson: document.getElementById('input-custom-json'),
      btnSaveBookmark: document.getElementById('btn-save-bookmark'),
      btnExportJson: document.getElementById('btn-export-json'),

      btnModeRealistic: document.getElementById('btn-mode-realistic'),
      btnModeSketch: document.getElementById('btn-mode-sketch'),

      sliderOpacity: document.getElementById('slider-opacity'),
      opacityValue: document.getElementById('opacity-value'),
      btnXray: document.getElementById('btn-xray-toggle'),
      btnSolid: document.getElementById('btn-solid-toggle'),

      btnPlanCad: document.getElementById('btn-plan-cad'),
      btnPlanColored: document.getElementById('btn-plan-colored'),
      btnPlanNone: document.getElementById('btn-plan-none'),

      floorFocusSection: document.getElementById('floor-focus-section'),
      floorFocusReadout: document.getElementById('floor-focus-readout'),
      btnFloorAll: document.getElementById('btn-floor-all'),
      btnFloor1: document.getElementById('btn-floor-1'),
      btnFloor2: document.getElementById('btn-floor-2'),
      btnFloorSplit: document.getElementById('btn-floor-split'),
      labelCeilingToggle: document.getElementById('label-ceiling-toggle'),

      chkFurniture: document.getElementById('chk-furniture'),
      chkCeiling: document.getElementById('chk-ceiling'),
      chkDoorsOpen: document.getElementById('chk-doors-open'),
      chkOrthoBev: document.getElementById('chk-ortho-bev'),

      worldStatusLabel: document.getElementById('world-status-label'),
      btnWorldReal: document.getElementById('btn-world-real'),
      btnWorldTiles: document.getElementById('btn-world-tiles'),
      btnWorldLawn: document.getElementById('btn-world-lawn'),
      chkParcel: document.getElementById('chk-parcel'),
      chkFence: document.getElementById('chk-fence'),
      chkNeighbors: document.getElementById('chk-neighbors'),
      chkShed: document.getElementById('chk-shed'),
      shedControls: document.getElementById('shed-controls'),
      shedPresetButtons: Array.from(document.querySelectorAll('.shed-preset-btn')),
      btnShedPick: document.getElementById('btn-shed-pick'),
      btnShedRotate: document.getElementById('btn-shed-rotate'),
      sliderShedWidth: document.getElementById('slider-shed-width'),
      shedWidthValue: document.getElementById('shed-width-value'),
      sliderShedDepth: document.getElementById('slider-shed-depth'),
      shedDepthValue: document.getElementById('shed-depth-value'),
      sliderShedHeight: document.getElementById('slider-shed-height'),
      shedHeightValue: document.getElementById('shed-height-value'),
      sliderShedX: document.getElementById('slider-shed-x'),
      shedXValue: document.getElementById('shed-x-value'),
      sliderShedZ: document.getElementById('slider-shed-z'),
      shedZValue: document.getElementById('shed-z-value'),
      shedPermitReadout: document.getElementById('shed-permit-readout'),
      shedPickBanner: document.getElementById('shed-pick-banner'),
      btnShedPickCancel: document.getElementById('btn-shed-pick-cancel'),
      gmapsKeyRow: document.getElementById('gmaps-key-row'),
      inputGmapsKey: document.getElementById('input-gmaps-key'),
      btnApplyGmapsKey: document.getElementById('btn-apply-gmaps-key'),
      gmapsStatusHint: document.getElementById('gmaps-status-hint'),

      chkLighting: document.getElementById('chk-lighting'),
      lightingBody: document.getElementById('lighting-controls-body'),
      sunDateControl: document.getElementById('sun-date-control'),
      sliderSunDate: document.getElementById('slider-sun-date'),
      sunDateValue: document.getElementById('sun-date-value'),
      seasonButtons: Array.from(document.querySelectorAll('.season-btn')),
      sunTimeControl: document.getElementById('sun-time-control'),
      sliderSunTime: document.getElementById('slider-sun-time'),
      sunTimeValue: document.getElementById('sun-time-value'),
      solarTelemetry: document.getElementById('solar-telemetry'),
      chkShadows: document.getElementById('chk-shadows'),
      chkInteriorLights: document.getElementById('chk-interior-lights'),

      controlsHint: document.getElementById('controls-hint'),
      walkReticle: document.getElementById('walk-reticle'),
      fpHudBanner: document.getElementById('fp-hud-banner'),
      measureHudBanner: document.getElementById('measure-hud-banner'),
      measureHudText: document.getElementById('measure-hud-text'),
      btnMeasureClear: document.getElementById('btn-measure-clear'),
      btnMeasureDone: document.getElementById('btn-measure-done'),
      hudToast: document.getElementById('hud-toast'),

      minimapCard: document.getElementById('minimap-card'),
      minimapBody: document.getElementById('minimap-body'),
      minimapFloorToggle: document.getElementById('minimap-floor-toggle'),
      btnMmF1: document.getElementById('btn-mm-f1'),
      btnMmF2: document.getElementById('btn-mm-f2'),
      btnMinimapSize: document.getElementById('btn-minimap-size'),
      btnMinimapCollapse: document.getElementById('btn-minimap-collapse'),
    };

    this._toastTimer = null;
    this._bindEvents();
  }

  showToast(message, durationMs = 2200) {
    if (!this.els.hudToast) return;
    this.els.hudToast.textContent = message;
    this.els.hudToast.classList.add('visible');
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.els.hudToast.classList.remove('visible');
    }, durationMs);
  }

  populateSnapshots(plans, currentId, bookmarks = [], customPlans = []) {
    const sel = this.els.selectPlanSnapshot;
    if (!sel) return;
    sel.innerHTML = '';

    const addOption = (parent, item) => {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = item.label || item.id;
      parent.appendChild(opt);
    };

    if (plans.length > 0) {
      const grp = document.createElement('optgroup');
      grp.label = 'Plan Snapshots';
      plans.forEach((p) => addOption(grp, p));
      sel.appendChild(grp);
    }

    if (customPlans.length > 0) {
      const grp = document.createElement('optgroup');
      grp.label = 'Loaded Custom JSON';
      customPlans.forEach((p) => addOption(grp, p));
      sel.appendChild(grp);
    }

    if (bookmarks.length > 0) {
      const grp = document.createElement('optgroup');
      grp.label = 'Saved Bookmarks';
      bookmarks.forEach((b) => addOption(grp, b));
      sel.appendChild(grp);
    }

    if (currentId) {
      sel.value = currentId;
    }

    const active = [...plans, ...customPlans, ...bookmarks].find((p) => p.id === currentId);
    if (this.els.snapshotDateLabel) {
      this.els.snapshotDateLabel.textContent = active?.date || '';
    }
  }

  populatePresets(_presets) {
    // Top per-room preset pill bar intentionally removed for an uncluttered viewport;
    // programmatic presets remain available via window.__HOUSE_APP__.goToPreset(id).
  }

  setActivePreset(_presetId) {
    // No-op when preset bar is hidden.
  }

  setPlanSubtitle(text) {
    if (this.els.statusBadge) {
      this.els.statusBadge.textContent = text;
    }
  }

  setHudVisible(visible) {
    this.els.hudRoot.classList.toggle('hud-hidden', !visible);
  }

  setMinimapVisible(visible) {
    this.els.minimapCard.classList.toggle('hidden', !visible);
  }

  syncState(state) {
    // Nav Mode & First Person Walk/Fly sub-mode
    const isFp = state.navMode === 'walk';
    this.els.btnNavOrbit.classList.toggle('active', !isFp);
    this.els.btnNavWalk.classList.toggle('active', isFp);
    this.els.fpSubmodeGroup?.classList.toggle('hidden', !isFp);
    this.els.btnFpWalk?.classList.toggle('active', state.fpSubmode !== 'fly');
    this.els.btnFpFly?.classList.toggle('active', state.fpSubmode === 'fly');

    const showFpOverlay = isFp && state.viewMode === 'perspective' && state.hudVisible && !state.measureMode;
    this.els.walkReticle.classList.toggle('visible', showFpOverlay);
    this.els.walkReticle.classList.toggle('locked', showFpOverlay && Boolean(state.pointerLocked));

    // Measure tool HUD state
    const mBanner = this.app.getMeasureBannerState ? this.app.getMeasureBannerState() : { active: false, count: 0 };
    this.els.btnMeasure?.classList.toggle('measure-active', Boolean(mBanner.active));
    const showMeasureBanner = Boolean(state.hudVisible && (mBanner.active || mBanner.count > 0));

    if (this.els.measureHudBanner) {
      this.els.measureHudBanner.classList.toggle('hidden', !showMeasureBanner);
      if (this.els.measureHudText) {
        if (mBanner.active && mBanner.hasPending) {
          const dist = Number(mBanner.liveDistanceM || 0);
          const axisHint = mBanner.snapAxis ? ` [${mBanner.snapAxis}]` : '';
          this.els.measureHudText.textContent = `Click Point 2 · Live: ${dist.toFixed(2)} m (${Math.round(dist * 100)} cm)${axisHint}`;
        } else if (mBanner.active) {
          this.els.measureHudText.textContent = 'Measure · Click Point 1 (Shift locks axis · Esc exit)';
        } else {
          this.els.measureHudText.textContent = `${mBanner.count} measurement${mBanner.count === 1 ? '' : 's'}`;
        }
      }
      this.els.btnMeasureClear?.classList.toggle('hidden', mBanner.count === 0);
      if (this.els.btnMeasureDone) {
        this.els.btnMeasureDone.classList.toggle('hidden', !mBanner.active);
      }
    }

    if (this.els.fpHudBanner) {
      const showShedPickBanner = Boolean(state.hudVisible && state.shedPickMode);
      this.els.shedPickBanner?.classList.toggle('hidden', !showShedPickBanner);
      this.els.fpHudBanner.classList.toggle('hidden', !showFpOverlay || showMeasureBanner || showShedPickBanner);
      this.els.fpHudBanner.classList.toggle('locked', Boolean(state.pointerLocked));
      const modeTag = state.fpSubmode === 'fly' ? 'Fly (E/Q vert)' : 'Walk';
      if (state.pointerLocked) {
        this.els.fpHudBanner.textContent = `${modeTag} · Move mouse to look · Arrows/WASD move · Tab Walk/Fly · Scroll speed · Esc cursor`;
      } else {
        this.els.fpHudBanner.textContent = `${modeTag} · Click canvas to look · Arrows/WASD move · Tab Walk/Fly · Scroll speed`;
      }
    }

    if (isFp) {
      if (state.fpSubmode === 'fly') {
        this.els.controlsHint.innerHTML =
          '<b>Fly:</b> Click look · Arrows/WASD 3D fly · E/Space up · Q/C down · Tab Walk · Scroll speed';
      } else {
        this.els.controlsHint.innerHTML =
          '<b>Walk:</b> Click look · Arrows/WASD move · Tab Fly · Scroll speed · Shift boost';
      }
    } else {
      this.els.controlsHint.innerHTML =
        '<b>Orbit:</b> Drag rotate · Right-drag pan · Middle-drag POV · Scroll zoom · WASD move';
    }

    // Render Mode
    this.els.btnModeRealistic.classList.toggle('active', state.renderMode === 'realistic');
    this.els.btnModeSketch.classList.toggle('active', state.renderMode === 'sketch');

    // Opacity
    const pct = Math.round(state.opacity * 100);
    this.els.sliderOpacity.value = String(pct);
    this.els.opacityValue.textContent = `${pct}%`;
    this.els.btnXray.classList.toggle('active', pct <= 45 && pct >= 20);
    this.els.btnSolid.classList.toggle('active', pct >= 99);

    // Plan Underlay
    const hasColored = state.hasColoredUnderlay !== false;
    this.els.btnPlanCad.classList.toggle('active', state.planUnderlay === 'cad');
    this.els.btnPlanColored.classList.toggle('active', state.planUnderlay === 'colored' && hasColored);
    this.els.btnPlanColored.disabled = !hasColored;
    this.els.btnPlanColored.classList.toggle('disabled', !hasColored);
    this.els.btnPlanColored.title = hasColored
      ? 'Show colored presentation floor plan underlay'
      : 'Colored plan underlay is not available for this snapshot (use CAD)';
    this.els.btnPlanNone.classList.toggle('active', state.planUnderlay === 'none');

    // Multi-Floor Focus Controls (auto-hidden on 1-floor plans like v4)
    const isMultiFloor = (state.floorCount || 1) >= 2;
    this.els.floorTopbar?.classList.toggle('hidden', !isMultiFloor);
    this.els.floorFocusSection?.classList.toggle('hidden', !isMultiFloor);
    this.els.minimapFloorToggle?.classList.toggle('hidden', !isMultiFloor);

    if (isMultiFloor) {
      const fv = state.floorView || 'all';
      this.els.btnTopFloor1?.classList.toggle('active', fv === '1');
      this.els.btnTopFloor2?.classList.toggle('active', fv === '2');
      this.els.btnTopFloorAll?.classList.toggle('active', fv === 'all');
      this.els.btnTopFloorSplit?.classList.toggle('active', fv === 'split');

      this.els.btnFloorAll?.classList.toggle('active', fv === 'all');
      this.els.btnFloor1?.classList.toggle('active', fv === '1');
      this.els.btnFloor2?.classList.toggle('active', fv === '2');
      this.els.btnFloorSplit?.classList.toggle('active', fv === 'split');
      if (this.els.floorFocusReadout) {
        const labels = { all: 'Both (2F)', '1': 'Floor 1', '2': 'Floor 2', split: 'Split' };
        this.els.floorFocusReadout.textContent = labels[fv] || 'Both (2F)';
      }
      const mmFl = state.minimapFloor === 2 ? 2 : 1;
      this.els.btnMmF1?.classList.toggle('active', mmFl === 1);
      this.els.btnMmF2?.classList.toggle('active', mmFl === 2);
      if (this.els.labelCeilingToggle) {
        this.els.labelCeilingToggle.textContent = 'Floor 2 Roof Slab';
      }
    } else if (this.els.labelCeilingToggle) {
      this.els.labelCeilingToggle.textContent = 'Ceiling Slab (3.0m)';
    }

    // Structure toggles
    if (this.els.chkFurniture) this.els.chkFurniture.checked = Boolean(state.furnitureVisible);
    this.els.chkCeiling.checked = Boolean(state.ceilingVisible);
    this.els.chkDoorsOpen.checked = Boolean(state.doorsOpen);
    this.els.chkOrthoBev.checked = state.viewMode === 'ortho-bev';

    // World Environment controls
    this.els.btnWorldReal?.classList.toggle('active', state.worldMode === 'real-world');
    this.els.btnWorldTiles?.classList.toggle('active', state.worldMode === 'google-3d-tiles');
    this.els.btnWorldLawn?.classList.toggle('active', state.worldMode === 'lawn');
    if (this.els.chkParcel) this.els.chkParcel.checked = Boolean(state.parcelVisible);
    if (this.els.chkFence) this.els.chkFence.checked = Boolean(state.fenceVisible);
    if (this.els.chkNeighbors) this.els.chkNeighbors.checked = Boolean(state.neighborsVisible);

    // Garden Shed / Workshop controls
    const shed = this.app.getShedState ? this.app.getShedState() : null;
    const shedVisible = Boolean(shed?.visible);
    if (this.els.chkShed) this.els.chkShed.checked = shedVisible;
    this.els.shedControls?.classList.toggle('hidden', !shedVisible);
    if (shed) {
      if (this.els.sliderShedWidth) this.els.sliderShedWidth.value = String(shed.width);
      if (this.els.shedWidthValue) this.els.shedWidthValue.textContent = `${Number(shed.width).toFixed(1)} m`;
      if (this.els.sliderShedDepth) this.els.sliderShedDepth.value = String(shed.depth);
      if (this.els.shedDepthValue) this.els.shedDepthValue.textContent = `${Number(shed.depth).toFixed(1)} m`;
      if (this.els.sliderShedHeight) this.els.sliderShedHeight.value = String(shed.height);
      if (this.els.shedHeightValue) this.els.shedHeightValue.textContent = `${Number(shed.height).toFixed(2)} m`;
      if (this.els.sliderShedX) this.els.sliderShedX.value = String(shed.x);
      if (this.els.shedXValue) this.els.shedXValue.textContent = `${Number(shed.x).toFixed(1)} m`;
      if (this.els.sliderShedZ) this.els.sliderShedZ.value = String(shed.z);
      if (this.els.shedZValue) this.els.shedZValue.textContent = `${Number(shed.z).toFixed(1)} m`;
      if (this.els.btnShedRotate) {
        const deg = ((Math.round(Number(shed.rotDeg) || 0) % 360) + 360) % 360;
        this.els.btnShedRotate.textContent = `Rotate 90° (${deg}°)`;
      }
      if (this.els.btnShedPick) {
        this.els.btnShedPick.classList.toggle('pick-active', Boolean(state.shedPickMode));
        this.els.btnShedPick.textContent = state.shedPickMode ? 'Picking…' : 'Pick Spot';
      }
      for (const btn of this.els.shedPresetButtons) {
        btn.classList.toggle('active', state.shedPreset === btn.dataset.preset);
      }
      if (this.els.shedPermitReadout) {
        const areaStr = Number(shed.areaSqm || shed.width * shed.depth).toFixed(1);
        const exempt = Boolean(shed.permitExempt);
        this.els.shedPermitReadout.classList.toggle('permit-ok', exempt);
        this.els.shedPermitReadout.classList.toggle('permit-needed', !exempt);
        if (exempt) {
          this.els.shedPermitReadout.textContent = `${areaStr} m² · Permit-exempt (≤6m², ≤2.05m)`;
        } else {
          const reasons = [];
          if (Number(shed.areaSqm) > 6.01) reasons.push('>6m²');
          if (Number(shed.height) > 2.06) reasons.push('>2.05m');
          this.els.shedPermitReadout.textContent = `${areaStr} m² · Needs permit (${reasons.join(', ') || '>6m²'})`;
        }
      }
    }
    if (this.els.gmapsKeyRow) {
      this.els.gmapsKeyRow.classList.toggle('hidden', state.worldMode !== 'google-3d-tiles');
    }
    if (this.els.gmapsStatusHint) {
      if (state.googleTilesStatus) {
        this.els.gmapsStatusHint.textContent = state.googleTilesStatus;
      } else if (state.hasGmapsKey) {
        this.els.gmapsStatusHint.textContent = 'Google 3D Tiles API key saved locally';
      } else {
        this.els.gmapsStatusHint.textContent = 'Stored locally in browser only · Real World fallback active';
      }
    }

    // Lighting & Astronomical Sun
    this.els.chkLighting.checked = Boolean(state.lightingEnabled);
    this.els.lightingBody.classList.toggle(
      'disabled',
      !state.lightingEnabled || state.renderMode !== 'realistic'
    );

    const solar = this.app.getSolarInfo();
    const doy = dateToDayOfYear(state.sunDate);
    if (this.els.sliderSunDate) {
      this.els.sliderSunDate.value = String(Math.min(365, Math.max(1, doy)));
    }
    if (this.els.sunDateValue) {
      this.els.sunDateValue.textContent = formatShortDate(state.sunDate);
    }

    // Highlight matching seasonal quick pill
    const now = new Date();
    const todayIso = formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const curMonthDay = state.sunDate?.slice(5) || '';
    for (const btn of this.els.seasonButtons) {
      const target = btn.dataset.date;
      const isMatch = target === 'today' ? state.sunDate === todayIso : target?.slice(5) === curMonthDay;
      btn.classList.toggle('active', isMatch);
    }

    const totalMins = Math.min(1435, Math.max(0, Math.round(state.sunTime * 60)));
    if (this.els.sliderSunTime) {
      this.els.sliderSunTime.value = String(totalMins);
    }
    if (this.els.sunTimeValue) {
      this.els.sunTimeValue.textContent = `${formatHoursHHMM(state.sunTime)} ${solar.tzLabel}`;
    }

    if (this.els.solarTelemetry) {
      const altStr = `${Math.round(solar.altitudeDeg)}°`;
      const azStr = `${Math.round(solar.azimuthDeg)}°`;
      if (solar.isDaylight) {
        this.els.solarTelemetry.textContent = `Alt ${altStr} · Az ${azStr} · ☀ ${solar.sunriseFormatted}–${solar.sunsetFormatted}`;
      } else {
        this.els.solarTelemetry.textContent = `Night (${altStr}) · ☀ ${solar.sunriseFormatted}–${solar.sunsetFormatted}`;
      }
      this.els.solarTelemetry.title = `Site: ${solar.locationLabel || `${solar.lat.toFixed(2)}°N, ${solar.lon.toFixed(2)}°E`} · North ${solar.northAngleDeg.toFixed(1)}°`;
    }

    this.els.chkShadows.checked = Boolean(state.shadowsEnabled);
    this.els.chkInteriorLights.checked = Boolean(state.interiorLightsEnabled);
  }

  _bindEvents() {
    this.els.btnNavOrbit.addEventListener('click', () => this.app.setNavigationMode('orbit'));
    this.els.btnNavWalk.addEventListener('click', () =>
      this.app.setNavigationMode(this.app.state.fpSubmode === 'fly' ? 'fp-fly' : 'fp-walk')
    );
    this.els.btnFpWalk?.addEventListener('click', () => this.app.setFpSubmode('walk'));
    this.els.btnFpFly?.addEventListener('click', () => this.app.setFpSubmode('fly'));
    this.els.btnMeasure?.addEventListener('click', () => this.app.setMeasureMode(!this.app.state.measureMode));
    this.els.btnMeasureClear?.addEventListener('click', () => this.app.clearMeasurements());
    this.els.btnMeasureDone?.addEventListener('click', () => this.app.setMeasureMode(false));
    this.els.btnResetView?.addEventListener('click', () => {
      const presets = this.app.planData?.cameraPresets || [];
      const fallbackId = presets.find((p) => p.id === 'overview')?.id || presets[0]?.id;
      if (fallbackId) {
        this.app.setNavigationMode('orbit');
        this.app.goToPreset(fallbackId, { animate: true });
      }
    });

    this.els.btnTogglePanel.addEventListener('click', () => {
      this.els.controlPanel.classList.toggle('collapsed');
    });

    // Snapshot switcher & comparison actions
    this.els.selectPlanSnapshot?.addEventListener('change', (e) => {
      const nextId = e.target.value;
      if (nextId) {
        this.app.loadPlan(nextId, { preserveCamera: true });
      }
    });

    this.els.btnOpenNewTab?.addEventListener('click', () => {
      const url = this.app.getShareUrl();
      window.open(url, '_blank', 'noopener');
    });

    this.els.btnCopyShare?.addEventListener('click', async () => {
      const url = this.app.getShareUrl();
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(url);
        } else {
          const tmp = document.createElement('textarea');
          tmp.value = url;
          document.body.appendChild(tmp);
          tmp.select();
          document.execCommand('copy');
          document.body.removeChild(tmp);
        }
        this.showToast('Copied exact view link!');
      } catch (_) {
        this.showToast('Copied exact view link!');
      }
    });

    this.els.btnLoadCustomJson?.addEventListener('click', () => {
      this.els.inputCustomJson?.click();
    });

    this.els.inputCustomJson?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed || !Array.isArray(parsed.walls)) {
          this.showToast('Invalid house-plan.json (missing walls[])');
          return;
        }
        await this.app.loadCustomPlanJson(parsed, file.name.replace(/\.json$/i, ''));
        this.showToast(`Loaded custom plan: ${file.name}`);
      } catch (err) {
        this.showToast(`Failed to parse JSON: ${err.message}`);
      } finally {
        e.target.value = '';
      }
    });

    this.els.btnSaveBookmark?.addEventListener('click', () => {
      const defaultLabel = `${this.app.getCurrentPlanLabel()} — View`;
      const label = window.prompt('Label this plan & viewpoint bookmark:', defaultLabel);
      if (!label || !label.trim()) return;
      this.app.saveBookmark(label.trim());
      this.showToast(`Saved bookmark "${label.trim()}"`);
    });

    this.els.btnExportJson?.addEventListener('click', () => {
      this.app.exportCurrentPlanJson();
      this.showToast('Exported current house-plan.json');
    });

    this.els.btnModeRealistic.addEventListener('click', () => this.app.setRenderMode('realistic'));
    this.els.btnModeSketch.addEventListener('click', () => this.app.setRenderMode('sketch'));

    this.els.sliderOpacity.addEventListener('input', (e) => {
      this.app.setOpacity(Number(e.target.value) / 100);
    });
    this.els.btnXray.addEventListener('click', () => {
      this.app.setOpacity(0.35);
      if (this.app.state.planUnderlay === 'none') {
        this.app.setPlanUnderlay('cad');
      }
    });
    this.els.btnSolid.addEventListener('click', () => this.app.setOpacity(1.0));

    this.els.btnPlanCad.addEventListener('click', () => this.app.setPlanUnderlay('cad'));
    this.els.btnPlanColored.addEventListener('click', () => {
      if (!this.els.btnPlanColored.disabled) {
        this.app.setPlanUnderlay('colored');
      }
    });
    this.els.btnPlanNone.addEventListener('click', () => this.app.setPlanUnderlay('none'));

    // Multi-Floor Focus controls (top-center pill + side-panel selector synced 1:1)
    this.els.btnTopFloor1?.addEventListener('click', () => this.app.setFloorView('1', { immediate: false }));
    this.els.btnTopFloor2?.addEventListener('click', () => this.app.setFloorView('2', { immediate: false }));
    this.els.btnTopFloorAll?.addEventListener('click', () => this.app.setFloorView('all', { immediate: false }));
    this.els.btnTopFloorSplit?.addEventListener('click', () => this.app.setFloorView('split', { immediate: false }));

    this.els.btnFloorAll?.addEventListener('click', () => this.app.setFloorView('all', { immediate: false }));
    this.els.btnFloor1?.addEventListener('click', () => this.app.setFloorView('1', { immediate: false }));
    this.els.btnFloor2?.addEventListener('click', () => this.app.setFloorView('2', { immediate: false }));
    this.els.btnFloorSplit?.addEventListener('click', () => this.app.setFloorView('split', { immediate: false }));

    this.els.btnMmF1?.addEventListener('click', () => this.app.setMinimapFloor(1));
    this.els.btnMmF2?.addEventListener('click', () => this.app.setMinimapFloor(2));

    this.els.chkFurniture?.addEventListener('change', (e) => this.app.setFurnitureVisible(e.target.checked));
    this.els.chkCeiling.addEventListener('change', (e) => this.app.setCeilingVisible(e.target.checked));
    this.els.chkDoorsOpen.addEventListener('change', (e) => this.app.setDoorsOpen(e.target.checked));
    this.els.chkOrthoBev.addEventListener('change', (e) =>
      this.app.setViewMode(e.target.checked ? 'ortho-bev' : 'perspective')
    );

    // World environment switcher & Plot Boundary toggle
    this.els.btnWorldReal?.addEventListener('click', () => this.app.setWorldMode('real-world'));
    this.els.btnWorldTiles?.addEventListener('click', () => this.app.setWorldMode('google-3d-tiles'));
    this.els.btnWorldLawn?.addEventListener('click', () => this.app.setWorldMode('lawn'));
    this.els.chkParcel?.addEventListener('change', (e) => this.app.setParcelOverlayVisible(e.target.checked));
    this.els.chkFence?.addEventListener('change', (e) => this.app.setFenceVisible(e.target.checked));
    this.els.chkNeighbors?.addEventListener('change', (e) => this.app.setNeighborsVisible(e.target.checked));

    // Garden Shed / Workshop controls
    this.els.chkShed?.addEventListener('change', (e) => this.app.setShedVisible(e.target.checked));
    for (const btn of this.els.shedPresetButtons) {
      btn.addEventListener('click', () => {
        if (btn.dataset.preset) {
          this.app.setShedPreset(btn.dataset.preset);
        }
      });
    }
    this.els.btnShedPick?.addEventListener('click', () => {
      this.app.setShedPickMode(!this.app.state.shedPickMode);
    });
    this.els.btnShedPickCancel?.addEventListener('click', () => {
      this.app.setShedPickMode(false);
    });
    this.els.btnShedRotate?.addEventListener('click', () => {
      const cur = this.app.getShedState();
      const nextRot = ((Math.round(Number(cur?.rotDeg) || 0) + 90) % 360 + 360) % 360;
      this.app.setShedConfig({ rotDeg: nextRot });
    });
    this.els.sliderShedWidth?.addEventListener('input', (e) => {
      this.app.setShedConfig({ width: Number(e.target.value) });
    });
    this.els.sliderShedDepth?.addEventListener('input', (e) => {
      this.app.setShedConfig({ depth: Number(e.target.value) });
    });
    this.els.sliderShedHeight?.addEventListener('input', (e) => {
      this.app.setShedConfig({ height: Number(e.target.value) });
    });
    this.els.sliderShedX?.addEventListener('input', (e) => {
      this.app.setShedConfig({ x: Number(e.target.value) });
    });
    this.els.sliderShedZ?.addEventListener('input', (e) => {
      this.app.setShedConfig({ z: Number(e.target.value) });
    });

    this.els.btnApplyGmapsKey?.addEventListener('click', () => {
      const key = (this.els.inputGmapsKey?.value || '').trim();
      this.app.setGoogleMapsApiKey(key);
      this.showToast(key ? 'Applied Google 3D Tiles API key' : 'Cleared Google API key (fallback active)');
    });
    this.els.inputGmapsKey?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.els.btnApplyGmapsKey?.click();
      }
    });

    this.els.chkLighting.addEventListener('change', (e) => this.app.setLightingEnabled(e.target.checked));

    // Date slider + seasonal pills + wheel scrubbing
    this.els.sliderSunDate?.addEventListener('input', (e) => {
      const { year } = parseIsoDate(this.app.state.sunDate);
      const iso = dayOfYearToIsoDate(Number(e.target.value), year);
      this.app.setSunDate(iso);
    });

    for (const btn of this.els.seasonButtons) {
      btn.addEventListener('click', () => {
        const val = btn.dataset.date;
        if (val === 'today') {
          const now = new Date();
          this.app.setSunDate(formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate()));
        } else if (val) {
          this.app.setSunDate(val);
        }
      });
    }

    this.els.sunDateControl?.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.deltaY === 0) return;
        const dir = e.deltaY < 0 ? 1 : -1;
        const step = e.shiftKey ? 7 : 1;
        const { year } = parseIsoDate(this.app.state.sunDate);
        const curDoy = dateToDayOfYear(this.app.state.sunDate);
        const nextIso = dayOfYearToIsoDate(curDoy + dir * step, year);
        this.app.setSunDate(nextIso);
      },
      { passive: false }
    );

    // Time slider + wheel scrubbing
    this.els.sliderSunTime?.addEventListener('input', (e) => {
      this.app.setSunTime(Number(e.target.value) / 60);
    });

    this.els.sunTimeControl?.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.deltaY === 0) return;
        const dir = e.deltaY < 0 ? 1 : -1;
        const stepMins = e.shiftKey ? 5 : 15;
        const curMins = Math.round(this.app.state.sunTime * 60);
        const nextMins = Math.min(1435, Math.max(0, curMins + dir * stepMins));
        this.app.setSunTime(nextMins / 60);
      },
      { passive: false }
    );

    this.els.chkShadows.addEventListener('change', (e) => this.app.setShadowsEnabled(e.target.checked));
    this.els.chkInteriorLights.addEventListener('change', (e) =>
      this.app.setInteriorLightsEnabled(e.target.checked)
    );

    // Minimap resize & collapse
    this.els.btnMinimapSize.addEventListener('click', () => {
      this.els.minimapCard.classList.toggle('expanded');
      setTimeout(() => this.app.minimap.resize(), 190);
    });
    this.els.btnMinimapCollapse.addEventListener('click', () => {
      const collapsed = this.els.minimapBody.classList.toggle('collapsed');
      this.els.btnMinimapCollapse.textContent = collapsed ? '+' : '−';
      if (!collapsed) {
        setTimeout(() => this.app.minimap.resize(), 40);
      }
    });

    // Clean keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.code === 'Escape' && this.app.state.shedPickMode) {
        e.preventDefault();
        this.app.setShedPickMode(false);
        return;
      }
      if (e.code === 'Escape' && this.app.state.measureMode) {
        e.preventDefault();
        this.app.cancelOrExitMeasure();
        return;
      }
      if ((e.code === 'Backspace' || e.code === 'Delete') && this.app.state.measureMode) {
        e.preventDefault();
        this.app.deleteLastMeasurement();
        return;
      }
      if (e.code === 'KeyM') {
        this.app.setMeasureMode(!this.app.state.measureMode);
        return;
      }
      if (e.code === 'Tab' && this.app.state.navMode === 'walk') {
        e.preventDefault();
        const nextSub = this.app.state.fpSubmode === 'fly' ? 'walk' : 'fly';
        this.app.setFpSubmode(nextSub);
        this.showToast(nextSub === 'fly' ? 'First Person: Fly Mode (Gravity OFF)' : 'First Person: Walk Mode (Gravity ON)', 1600);
        return;
      }
      if (this.app.state.floorCount >= 2) {
        if (e.code === 'Digit1') {
          this.app.setFloorView('1', { immediate: false });
          return;
        }
        if (e.code === 'Digit2') {
          this.app.setFloorView('2', { immediate: false });
          return;
        }
        if (e.code === 'Digit3') {
          this.app.setFloorView('all', { immediate: false });
          return;
        }
        if (e.code === 'Digit4') {
          this.app.setFloorView('split', { immediate: false });
          return;
        }
      } else {
        if (e.code === 'Digit1') this.app.setNavigationMode('orbit');
        if (e.code === 'Digit2') {
          this.app.setNavigationMode(this.app.state.fpSubmode === 'fly' ? 'fp-fly' : 'fp-walk');
        }
      }
      if (e.code === 'KeyH') this.els.controlPanel.classList.toggle('collapsed');
      if (e.code === 'KeyX') {
        const next = this.app.state.opacity > 0.5 ? 0.35 : 1.0;
        this.app.setOpacity(next);
      }
      if (e.code === 'KeyC' && !(this.app.state.navMode === 'walk' && this.app.state.fpSubmode === 'fly')) {
        this.app.setCeilingVisible(!this.app.state.ceilingVisible);
      }
      if (e.code === 'KeyF') {
        this.app.setFurnitureVisible(!this.app.state.furnitureVisible);
      }
      if (e.code === 'KeyR') {
        this.els.btnResetView?.click();
      }
    });
  }
}
