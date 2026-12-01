import { resolveSnapshotAssetCandidates } from './planAssets.js';

/**
 * Interactive 2D Bird's-Eye-View (BEV) Minimap HUD.
 * Renders the calibrated floor plan image + crisp vector wall overlay,
 * live camera viewpoint dot + directional FOV cone, and click-to-focus navigation.
 */
export class BEVMinimap {
  constructor(canvas, coordsEl, { onSelectWorldPoint } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.coordsEl = coordsEl;
    this.onSelectWorldPoint = onSelectWorldPoint || (() => {});

    this.planData = null;
    this.worldBounds = { minX: -10, maxX: 10, minZ: -7.5, maxZ: 7.5 };
    this.bgImage = null;
    this.bgLoaded = false;

    // Fitted draw rect inside CSS pixels
    this._drawRect = { x: 0, y: 0, w: 200, h: 150 };
    this._lastPose = null;

    this._bindEvents();
    this.resize();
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
    this._loadBackgroundImage(
      planData?.meta?.planImage?.coloredUrl || planData?.meta?.planImage?.cadUrl,
      planBasePath
    );
    this.resize();
  }

  _loadBackgroundImage(url, planBasePath = './plans') {
    this.bgLoaded = false;
    this.bgImage = null;
    const candidates = resolveSnapshotAssetCandidates(planBasePath, url);
    if (candidates.length === 0) return;

    const tryIndex = (idx) => {
      if (idx >= candidates.length) return;
      const candidate = candidates[idx];
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        this.bgImage = img;
        this.bgLoaded = true;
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

    // Fit plan aspect cleanly inside canvas with subtle padding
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

  render(pose) {
    this._lastPose = pose;
    const ctx = this.ctx;
    const w = this._cssW || 232;
    const h = this._cssH || 174;
    const r = this._drawRect;

    // 1. Clean paper background
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f4f4f1';
    ctx.fillRect(0, 0, w, h);

    // 2. Calibrated 2D floor plan underlay image
    if (this.bgLoaded && this.bgImage) {
      ctx.save();
      ctx.globalAlpha = 0.88;
      ctx.drawImage(this.bgImage, r.x, r.y, r.w, r.h);
      ctx.restore();
    } else if (this.planData?.floorSlab?.indoorPolygons) {
      // Clean vector indoor slab fallback while PNG loads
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

    // 3. Crisp vector wall outlines from house-plan.json
    const walls = this.planData?.walls || [];
    ctx.save();
    for (const wall of walls) {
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
        ctx.strokeStyle = wall.type === 'mamad' ? 'rgba(15, 23, 42, 0.9)' : 'rgba(30, 38, 48, 0.78)';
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

    // Update coordinate readout
    if (this.coordsEl) {
      this.coordsEl.textContent = `${pose.x.toFixed(1)}, ${pose.z.toFixed(1)}m`;
    }

    // 4. Orbit target indicator (subtle ring when in Orbit mode)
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

    // 5. Camera Viewpoint Dot + Directional FOV Cone (clamped softly near canvas border if far outside)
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

      // Subtle cone edge rays
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(heading - halfFov) * coneLen * 0.72, cy + Math.sin(heading - halfFov) * coneLen * 0.72);
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(heading + halfFov) * coneLen * 0.72, cy + Math.sin(heading + halfFov) * coneLen * 0.72);
      ctx.stroke();

      // Center heading tick
      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(heading) * 13, cy + Math.sin(heading) * 13);
      ctx.stroke();
      ctx.restore();
    }

    // Viewpoint Dot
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

    // Subtle North compass badge in top-right corner of minimap
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
    ctx.font = '600 9px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('N ↑', w - 6, 13);
    ctx.restore();
  }

  _bindEvents() {
    const handlePointer = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const { wx, wz } = this.canvasToWorld(px, py);
      this.onSelectWorldPoint(wx, wz);
    };

    this.canvas.addEventListener('click', handlePointer);
  }
}
