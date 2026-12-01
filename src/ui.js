/**
 * HUD Controller binding all architectural viewer controls, plan snapshot switcher,
 * presets, sliders, and keyboard shortcuts cleanly to the app controller.
 */
export class HudController {
  constructor(app) {
    this.app = app;

    this.els = {
      hudRoot: document.getElementById('hud-root'),
      statusBadge: document.getElementById('plan-status-badge'),
      presetBar: document.getElementById('preset-bar'),
      btnNavOrbit: document.getElementById('btn-nav-orbit'),
      btnNavWalk: document.getElementById('btn-nav-walk'),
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

      chkCeiling: document.getElementById('chk-ceiling'),
      chkDoorsOpen: document.getElementById('chk-doors-open'),
      chkOrthoBev: document.getElementById('chk-ortho-bev'),

      chkLighting: document.getElementById('chk-lighting'),
      lightingBody: document.getElementById('lighting-controls-body'),
      sliderSunTime: document.getElementById('slider-sun-time'),
      sunTimeValue: document.getElementById('sun-time-value'),
      sliderSunAzimuth: document.getElementById('slider-sun-azimuth'),
      sunAzimuthValue: document.getElementById('sun-azimuth-value'),
      chkShadows: document.getElementById('chk-shadows'),
      chkInteriorLights: document.getElementById('chk-interior-lights'),

      controlsHint: document.getElementById('controls-hint'),
      walkReticle: document.getElementById('walk-reticle'),
      hudToast: document.getElementById('hud-toast'),

      minimapCard: document.getElementById('minimap-card'),
      minimapBody: document.getElementById('minimap-body'),
      btnMinimapSize: document.getElementById('btn-minimap-size'),
      btnMinimapCollapse: document.getElementById('btn-minimap-collapse'),
    };

    this._presetButtons = new Map();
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

  _formatPresetPillLabel(preset) {
    if (preset.shortName) return preset.shortName;
    const shortMap = {
      overview: 'Overview',
      bev: 'BEV',
      living: 'Living',
      kitchen: 'Kitchen',
      master: 'Master',
      mamad: 'Mamad',
      bedroom1: 'Bedroom 1',
      patio: 'West Patio',
      entry: 'Entry',
      courtyard: 'Courtyard',
    };
    if (preset.id && shortMap[preset.id]) return shortMap[preset.id];
    const name = String(preset.name || preset.id || '');
    return name.replace(/\s*\([^)]*\)\s*/g, '').trim();
  }

  populatePresets(presets) {
    const bar = this.els.presetBar;
    bar.innerHTML = '';
    this._presetButtons.clear();

    for (const preset of presets || []) {
      const btn = document.createElement('button');
      btn.className = 'preset-btn';
      btn.textContent = this._formatPresetPillLabel(preset);
      btn.title = preset.name || preset.id;
      btn.dataset.presetId = preset.id;
      btn.addEventListener('click', () => {
        this.app.goToPreset(preset.id, { animate: true });
      });
      bar.appendChild(btn);
      this._presetButtons.set(preset.id, btn);
    }
  }

  setActivePreset(presetId) {
    for (const [id, btn] of this._presetButtons.entries()) {
      btn.classList.toggle('active', id === presetId);
    }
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
    // Nav Mode
    this.els.btnNavOrbit.classList.toggle('active', state.navMode === 'orbit');
    this.els.btnNavWalk.classList.toggle('active', state.navMode === 'walk');
    this.els.walkReticle.classList.toggle(
      'visible',
      state.navMode === 'walk' && state.viewMode === 'perspective' && state.hudVisible
    );

    if (state.navMode === 'walk') {
      this.els.controlsHint.innerHTML =
        '<b>Walk:</b> WASD / Arrows move · Drag to look · Double-click lock pointer · Shift faster';
    } else {
      this.els.controlsHint.innerHTML =
        '<b>Orbit:</b> Drag rotate · Right-drag pan · Scroll zoom · WASD move';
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
    this.els.btnPlanCad.classList.toggle('active', state.planUnderlay === 'cad');
    this.els.btnPlanColored.classList.toggle('active', state.planUnderlay === 'colored');
    this.els.btnPlanNone.classList.toggle('active', state.planUnderlay === 'none');

    // Structure toggles
    this.els.chkCeiling.checked = Boolean(state.ceilingVisible);
    this.els.chkDoorsOpen.checked = Boolean(state.doorsOpen);
    this.els.chkOrthoBev.checked = state.viewMode === 'ortho-bev';

    // Lighting
    this.els.chkLighting.checked = Boolean(state.lightingEnabled);
    this.els.lightingBody.classList.toggle(
      'disabled',
      !state.lightingEnabled || state.renderMode !== 'realistic'
    );
    this.els.sliderSunTime.value = String(state.sunTime);
    const hrs = Math.floor(state.sunTime);
    const mins = Math.round((state.sunTime - hrs) * 60);
    this.els.sunTimeValue.textContent = `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
    this.els.sliderSunAzimuth.value = String(Math.round(state.sunAzimuth));
    this.els.sunAzimuthValue.textContent = `${Math.round(state.sunAzimuth)}°`;
    this.els.chkShadows.checked = Boolean(state.shadowsEnabled);
    this.els.chkInteriorLights.checked = Boolean(state.interiorLightsEnabled);
  }

  _bindEvents() {
    this.els.btnNavOrbit.addEventListener('click', () => this.app.setNavigationMode('orbit'));
    this.els.btnNavWalk.addEventListener('click', () => this.app.setNavigationMode('walk'));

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
        this.showToast('Share link copied to clipboard');
      } catch (_) {
        this.showToast('Share URL ready in address bar');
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
      // Automatically show CAD plan underlay if currently off so X-Ray comparison is instant!
      if (this.app.state.planUnderlay === 'none') {
        this.app.setPlanUnderlay('cad');
      }
    });
    this.els.btnSolid.addEventListener('click', () => this.app.setOpacity(1.0));

    this.els.btnPlanCad.addEventListener('click', () => this.app.setPlanUnderlay('cad'));
    this.els.btnPlanColored.addEventListener('click', () => this.app.setPlanUnderlay('colored'));
    this.els.btnPlanNone.addEventListener('click', () => this.app.setPlanUnderlay('none'));

    this.els.chkCeiling.addEventListener('change', (e) => this.app.setCeilingVisible(e.target.checked));
    this.els.chkDoorsOpen.addEventListener('change', (e) => this.app.setDoorsOpen(e.target.checked));
    this.els.chkOrthoBev.addEventListener('change', (e) =>
      this.app.setViewMode(e.target.checked ? 'ortho-bev' : 'perspective')
    );

    this.els.chkLighting.addEventListener('change', (e) => this.app.setLightingEnabled(e.target.checked));
    this.els.sliderSunTime.addEventListener('input', (e) => this.app.setSunTime(Number(e.target.value)));
    this.els.sliderSunAzimuth.addEventListener('input', (e) => this.app.setSunAzimuth(Number(e.target.value)));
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
      if (e.code === 'Digit1') this.app.setNavigationMode('orbit');
      if (e.code === 'Digit2') this.app.setNavigationMode('walk');
      if (e.code === 'KeyH') this.els.controlPanel.classList.toggle('collapsed');
      if (e.code === 'KeyX') {
        const next = this.app.state.opacity > 0.5 ? 0.35 : 1.0;
        this.app.setOpacity(next);
      }
      if (e.code === 'KeyC') {
        this.app.setCeilingVisible(!this.app.state.ceilingVisible);
      }
    });
  }
}
