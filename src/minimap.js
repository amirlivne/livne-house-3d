import { resolveSnapshotAssetCandidates } from './planAssets.js';

/**
 * Interactive Floor-Aware 2D Bird's-Eye-View (BEV) Minimap HUD.
 * Renders the calibrated floor plan image (F1 or F2) + crisp vector wall overlay,
 * live camera viewpoint dot + directional FOV cone, True-North compass, live sun marker,
 * and floor-aware click-to-focus navigation.
 */
export class BEVMinimap {
  constructor(canvas, coordsEl, { onSelectWorldPoint } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.coordsEl = coordsEl;
    this.onSelectWorldPoint = onSelectWorldPoint || (() => {});

    this.planData = null;
    this.worldBounds = { minX: -10, maxX: 10, minZ: -7.5, maxZ: 7.5 };
    this.floorCount = 1;
    this.activeFloor = 1;
    this.floorElevations = { 1: 0.0, 2: 3.5 };

    this.bgImages = { 1: null, 2: null };
    this.bgLoaded = { 1: false, 2: false };

    // Fitted draw rect inside CSS pixels
    this._drawRect = { x: 0, y: 0, w: 200, h: 150 };
    this._lastPose = null;
    this._solarInfo = null;

    this._bindEvents();
    this.resize();
  }

  setSolarInfo(solarInfo) {
    this._solarInfo = solarInfo || null;
    if (this._lastPose) {
      this.render(this._lastPose, this._solarInfo);
    }
  }

  setActiveFloor(floorNum) {
    const fl = Number(floorNum) === 2 && this.floorCount >= 2 ? 2 : 1;
    if (this.activeFloor === fl) return;
    this.activeFloor = fl;
    if (this._lastPose) {
      this.render(this._lastPose, this._solarInfo);
    }
  }

  getActiveFloor() {
    return this.activeFloor;
  }

  setPlanData(planData, planBasePath = './plans') {
    this.planData = planData;
    const wb = planData?.meta?.planImage?.worldBounds;
    if (wb) {
      this.worldBounds = {
        minX: Number(wb.minX),
        maxX: Number(wb.maxX),
        minZ: Number(wb.minZ),
        maxZ: Number(wb.maxZ),
      };
    }

    const floors = Array.isArray(planData?.meta?.floors) ? planData.meta.floors : [];
    this.floorCount = floors.length >= 2 ? floors.length : 1;
    this.floorElevations = { 1: 0.0, 2: 3.5 };
    if (this.floorCount < 2) {
      this.activeFloor = 1;
    }

    let f1Url = planData?.meta?.planImage?.coloredUrl || planData?.meta?.planImage?.cadUrl;
    let f2Url = null;
    for (const fm of floors) {
      const lvl = Number(fm.level ?? (fm.id === 'floor2' ? 2 : 1));
      if (Number.isFinite(fm.elevation)) this.floorElevations[lvl] = Number(fm.elevation);
      if (lvl === 1) f1Url = fm.coloredUrl || fm.planColoredUrl || fm.cadUrl || fm.planCadUrl || f1Url;
      if (lvl === 2) {
        f2Url =
          fm.coloredUrl ||
          fm.planColoredUrl ||
          fm.cadUrl ||
          fm.planCadUrl ||
          planData?.meta?.planImage?.cadF2Url ||
          null;
      }
    }

    this._loadBackgroundImage(1, f1Url, planBasePath);
    if (f2Url) {
      this._loadBackgroundImage(2, f2Url, planBasePath);
    } else {
      this.bgImages[2] = null;
      this.bgLoaded[2] = false;
    }
    this.resize();
  }

  _loadBackgroundImage(level, url, planBasePath = './plans') {
    this.bgLoaded[level] = false;
    this.bgImages[level] = null;
    const candidates = resolveSnapshotAssetCandidates(planBasePath, url);
    if (candidates.length === 0) return;

    const tryIndex = (idx) => {
      if (idx >= candidates.length) return;
      const candidate = candidates[idx];
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        this.bgImages[level] = img;
        this.bgLoaded[level] = true;
        if (this._lastPose) this.render(this._lastPose);
      };
      img.onerror = () => tryIndex(idx + 1);
      const sep = candidate.includes('?') ? '&' : '?';
      img.src = /^(data:|blob:)/i.test(candidate) ? candidate : `${candidate}${sep}v=${Date.now()}`;
    };

    tryIndex(0);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(120, Math.round(rect.width || 232));
    const cssH = Math.max(100, Math.round(rect.height || 174));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this._cssW = cssW;
    this._cssH = cssH;

    const wb = this.worldBounds;
    const planW = Math.max(0.5, wb.maxX - wb.minX);
    const planH = Math.max(0.5, wb.maxZ - wb.minZ);
    const pad = 6;
    const availW = cssW - pad * 2;
    const availH = cssH - pad * 2;
    const scale = Math.min(availW / planW, availH / planH);

    const drawW = planW * scale;
    const drawH = planH * scale;
    this._drawRect = {
      x: (cssW - drawW) * 0.5,
      y: (cssH - drawH) * 0.5,
      w: drawW,
      h: drawH,
      scale,
    };

    if (this._lastPose) {
      this.render(this._lastPose);
    }
  }

  worldToCanvas(wx, wz) {
    const wb = this.worldBounds;
    const r = this._drawRect;
    const u = (wx - wb.minX) / Math.max(1e-4, wb.maxX - wb.minX);
    const v = (wz - wb.minZ) / Math.max(1e-4, wb.maxZ - wb.minZ);
    return {
      px: r.x + u * r.w,
      py: r.y + v * r.h,
    };
  }

  canvasToWorld(px, py) {
    const wb = this.worldBounds;
    const r = this._drawRect;
    const u = Math.min(1.05, Math.max(-0.05, (px - r.x) / Math.max(1e-4, r.w)));
    const v = Math.min(1.05, Math.max(-0.05, (py - r.y) / Math.max(1e-4, r.h)));
    return {
      wx: wb.minX + u * (wb.maxX - wb.minX),
      wz: wb.minZ + v * (wb.maxZ - wb.minZ),
    };
  }

  render(pose, solarInfo = this._solarInfo) {
    this._lastPose = pose;
    if (solarInfo) this._solarInfo = solarInfo;
    const ctx = this.ctx;
    const w = this._cssW || 232;
    const h = this._cssH || 174;
    const r = this._drawRect;
    const fl = this.activeFloor;

    // 1. Clean paper background
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f4f4f1';
    ctx.fillRect(0, 0, w, h);

    // 2. Calibrated 2D floor plan underlay image for active floor
    const activeImg = this.bgLoaded[fl] ? this.bgImages[fl] : this.bgLoaded[1] ? this.bgImages[1] : null;
    if (activeImg) {
      ctx.save();
      ctx.globalAlpha = 0.88;
      ctx.drawImage(activeImg, r.x, r.y, r.w, r.h);
      ctx.restore();
    } else if (this.planData?.floorSlab?.indoorPolygons) {
      ctx.fillStyle = '#e7e5df';
      for (const poly of this.planData.floorSlab.indoorPolygons) {
        if (poly.length < 3) continue;
        ctx.beginPath();
        poly.forEach(([px, pz], idx) => {
          const pt = this.worldToCanvas(px, pz);
          if (idx === 0) ctx.moveTo(pt.px, pt.py);
          else ctx.lineTo(pt.px, pt.py);
        });
        ctx.closePath();
        ctx.fill();
      }
    }

    // 3. Crisp vector wall outlines filtered to active floor
    const walls = this.planData?.walls || [];
    ctx.save();
    for (const wall of walls) {
      const wFloor = wall.floor === 2 || wall.floor === '2' || (Number(wall.baseY) >= 2.5 && this.floorCount >= 2) ? 2 : 1;
      if (wFloor !== fl) continue;

      if (Array.isArray(wall.polygon) && wall.polygon.length >= 3) {
        ctx.fillStyle = wall.type === 'mamad' ? 'rgba(30, 41, 59, 0.85)' : 'rgba(35, 42, 52, 0.72)';
        ctx.beginPath();
        wall.polygon.forEach(([px, pz], idx) => {
          const pt = this.worldToCanvas(px, pz);
          if (idx === 0) ctx.moveTo(pt.px, pt.py);
          else ctx.lineTo(pt.px, pt.py);
        });
        ctx.closePath();
        ctx.fill();
      } else if (Array.isArray(wall.start) && Array.isArray(wall.end)) {
        const p1 = this.worldToCanvas(wall.start[0], wall.start[1]);
        const p2 = this.worldToCanvas(wall.end[0], wall.end[1]);
        ctx.strokeStyle =
          wall.type === 'railing'
            ? 'rgba(14, 165, 233, 0.85)'
            : wall.type === 'mamad'
              ? 'rgba(15, 23, 42, 0.9)'
              : 'rgba(30, 38, 48, 0.78)';
        ctx.lineWidth = Math.max(1.2, (wall.thickness || 0.15) * r.scale);
        ctx.lineCap = 'butt';
        ctx.beginPath();
        ctx.moveTo(p1.px, p1.py);
        ctx.lineTo(p2.px, p2.py);
        ctx.stroke();
      }
    }
    ctx.restore();

    if (!pose) return;

    if (this.coordsEl) {
      this.coordsEl.textContent = `${pose.x.toFixed(1)}, ${pose.z.toFixed(1)}m`;
    }

    // 4. Orbit target indicator
    if (!pose.isOrtho && pose.navMode === 'orbit') {
      const tp = this.worldToCanvas(pose.targetX, pose.targetZ);
      ctx.save();
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.55)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(tp.px, tp.py, 3.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Camera Viewpoint Dot + Directional FOV Cone
    const camPtRaw = this.worldToCanvas(pose.x, pose.z);
    const margin = 9;
    const cx = Math.min(w - margin, Math.max(margin, camPtRaw.px));
    const cy = Math.min(h - margin, Math.max(margin, camPtRaw.py));
    const isClamped = Math.hypot(cx - camPtRaw.px, cy - camPtRaw.py) > 2;

    if (!pose.isOrtho) {
      const heading = Math.atan2(pose.dirZ, pose.dirX);
      const halfFov = Math.min(Math.PI * 0.42, Math.max(0.28, (pose.hFovRad || 1.0) * 0.5));
      const coneLen = Math.min(w, h) * 0.34;

      const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, coneLen);
      grad.addColorStop(0.0, 'rgba(37, 99, 235, 0.46)');
      grad.addColorStop(0.65, 'rgba(59, 130, 246, 0.16)');
      grad.addColorStop(1.0, 'rgba(59, 130, 246, 0.0)');

      ctx.save();
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, coneLen, heading - halfFov, heading + halfFov);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(37, 99, 235, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(heading - halfFov) * coneLen * 0.72, cy + Math.sin(heading - halfFov) * coneLen * 0.72);
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(heading + halfFov) * coneLen * 0.72, cy + Math.sin(heading + halfFov) * coneLen * 0.72);
      ctx.stroke();

      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(heading) * 13, cy + Math.sin(heading) * 13);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = isClamped ? '#f59e0b' : '#2563eb';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 2.7, 0, Math.PI * 2);
    ctx.fillStyle = isClamped ? '#f59e0b' : '#2563eb';
    ctx.fill();
    ctx.restore();

    // 6. Live Sun Direction Indicator along minimap perimeter
    const solar = this._solarInfo;
    if (solar && solar.isDaylight && Number.isFinite(solar.worldBearingDeg)) {
      const bRad = (solar.worldBearingDeg * Math.PI) / 180;
      const sxDir = Math.sin(bRad);
      const syDir = -Math.cos(bRad);
      const centerX = w * 0.5;
      const centerY = h * 0.5;
      const padX = w * 0.5 - 12;
      const padY = h * 0.5 - 12;
      const tx = Math.abs(sxDir) > 1e-4 ? padX / Math.abs(sxDir) : 1e9;
      const ty = Math.abs(syDir) > 1e-4 ? padY / Math.abs(syDir) : 1e9;
      const tEdge = Math.min(tx, ty);
      const sunX = centerX + sxDir * tEdge;
      const sunY = centerY + syDir * tEdge;

      ctx.save();
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(sunX, sunY);
      ctx.lineTo(sunX - sxDir * 24, sunY - syDir * 24);
      ctx.stroke();
      ctx.setLineDash([]);

      const glow = ctx.createRadialGradient(sunX, sunY, 1, sunX, sunY, 10);
      glow.addColorStop(0, 'rgba(251, 191, 36, 0.95)');
      glow.addColorStop(0.55, 'rgba(245, 158, 11, 0.45)');
      glow.addColorStop(1, 'rgba(245, 158, 11, 0.0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(sunX, sunY, 10, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(sunX, sunY, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = '#fbbf24';
      ctx.fill();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = '#b45309';
      ctx.stroke();
      ctx.restore();
    }

    // 7. True-North Compass Rose rotated to exact site northAngleDeg
    const northDeg = Number.isFinite(solar?.northAngleDeg)
      ? solar.northAngleDeg
      : Number.isFinite(this.planData?.meta?.site?.northAngleDeg)
        ? this.planData.meta.site.northAngleDeg
        : 0;
    const compassX = w - 22;
    const compassY = 24;
    const northRad = (northDeg * Math.PI) / 180;

    ctx.save();
    ctx.translate(compassX, compassY);

    ctx.beginPath();
    ctx.arc(0, 0, 12.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
    ctx.stroke();

    ctx.save();
    ctx.rotate(northRad);
    ctx.beginPath();
    ctx.moveTo(0, -9.5);
    ctx.lineTo(2.6, 0);
    ctx.lineTo(-2.6, 0);
    ctx.closePath();
    ctx.fillStyle = '#dc2626';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, 8.5);
    ctx.lineTo(2.2, 0);
    ctx.lineTo(-2.2, 0);
    ctx.closePath();
    ctx.fillStyle = 'rgba(100, 116, 139, 0.55)';
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = '#b91c1c';
    ctx.font = '800 8px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', Math.sin(northRad) * 17, -Math.cos(northRad) * 17);
    ctx.restore();
  }

  _bindEvents() {
    const handlePointer = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const { wx, wz } = this.canvasToWorld(px, py);
      const floorElev = this.floorElevations[this.activeFloor] ?? 0;
      this.onSelectWorldPoint(wx, wz, floorElev);
    };

    this.canvas.addEventListener('click', handlePointer);
  }
}
