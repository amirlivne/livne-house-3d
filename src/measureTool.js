import * as THREE from 'three';

const GROUND_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

function formatDistanceLabel(distM, dy) {
  const mStr = `${distM.toFixed(2)} m`;
  const cmStr = `${Math.round(distM * 100)} cm`;
  const isVertical = Math.abs(dy) >= 0.15 && Math.abs(dy) >= distM * 0.9;
  return {
    primary: mStr,
    secondary: isVertical ? `ΔH ${cmStr}` : cmStr,
  };
}

/**
 * Interactive 3D Distance Measurement Tool.
 * - Click Point 1 -> Click Point 2 (only on clean clicks < 5px drag so Orbit/Pan stays seamless)
 * - Hold Shift while placing Point 2 to snap orthogonally to dominant X, Y, or Z axis
 * - Projects crisp floating HTML meter badges to 3D midpoints with individual delete buttons
 */
export class MeasureTool {
  constructor({
    scene,
    canvas,
    labelsContainer,
    getActiveCamera,
    getPickTargets,
    onStateChange,
  }) {
    this.scene = scene;
    this.canvas = canvas;
    this.labelsContainer = labelsContainer;
    this.getActiveCamera = getActiveCamera;
    this.getPickTargets = getPickTargets;
    this.onStateChange = onStateChange || (() => {});

    this.active = false;
    this.renderMode = 'realistic';
    this.pendingP1 = null; // THREE.Vector3 | null
    this.hoverPoint = null;
    this.snapAxis = null; // 'X' | 'Y' | 'Z' | null
    this.liveDistanceM = null;

    this.measurements = [];
    this._nextId = 1;

    this._raycaster = new THREE.Raycaster();
    this._downPos = null;

    this.root = new THREE.Group();
    this.root.name = 'measureToolRoot';
    this.scene.add(this.root);

    this._buildMaterialsAndHelpers();
    this._bindEvents();
  }

  _buildMaterialsAndHelpers() {
    this.mats = {
      pointCommitted: new THREE.MeshBasicMaterial({
        color: 0x06b6d4,
        depthTest: false,
        transparent: true,
        opacity: 0.96,
      }),
      pointRing: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        depthTest: false,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
      }),
      pointPreview: new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        depthTest: false,
        transparent: true,
        opacity: 0.95,
      }),
      lineSolid: new THREE.LineBasicMaterial({
        color: 0x06b6d4,
        depthTest: true,
        transparent: true,
        opacity: 0.98,
      }),
      lineGhost: new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        depthTest: false,
        transparent: true,
        opacity: 0.52,
      }),
      linePreview: new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        depthTest: false,
        transparent: true,
        opacity: 0.92,
      }),
    };

    // Hover target marker (cyan dot + crisp white outer ring)
    this.hoverMarker = new THREE.Group();
    const dotGeo = new THREE.SphereGeometry(0.052, 12, 12);
    const ringGeo = new THREE.RingGeometry(0.075, 0.115, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const dotMesh = new THREE.Mesh(dotGeo, this.mats.pointPreview);
    dotMesh.renderOrder = 999;
    const ringMesh = new THREE.Mesh(ringGeo, this.mats.pointRing);
    ringMesh.position.y = 0.01;
    ringMesh.renderOrder = 998;
    this.hoverMarker.add(dotMesh, ringMesh);
    this.hoverMarker.visible = false;
    this.root.add(this.hoverMarker);

    // Live preview group (Point 1 sphere + rubber-band line)
    this.previewGroup = new THREE.Group();
    this.previewP1Sphere = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 14), this.mats.pointCommitted);
    this.previewP1Sphere.renderOrder = 999;
    const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    this.previewLine = new THREE.Line(lineGeo, this.mats.linePreview);
    this.previewLine.renderOrder = 998;
    this.previewLine.frustumCulled = false;
    this.previewGroup.add(this.previewP1Sphere, this.previewLine);
    this.previewGroup.visible = false;
    this.root.add(this.previewGroup);

    // Live preview HTML badge
    this.previewBadgeEl = document.createElement('div');
    this.previewBadgeEl.className = 'measure-badge preview hidden';
    this.labelsContainer?.appendChild(this.previewBadgeEl);
  }

  setActive(active) {
    const next = Boolean(active);
    if (this.active === next) return;
    this.active = next;
    this._downPos = null;

    if (!next) {
      this._cancelPending();
      this.hoverMarker.visible = false;
      this.hoverPoint = null;
    }

    this.canvas.classList.toggle('measure-cursor', next);
    this._emitChange();
  }

  setRenderMode(mode) {
    this.renderMode = mode;
    const hideAll = mode === 'critic-mask';
    this.root.visible = !hideAll;
    if (this.labelsContainer) {
      this.labelsContainer.classList.toggle('hidden', hideAll);
    }
  }

  _cancelPending() {
    this.pendingP1 = null;
    this.snapAxis = null;
    this.liveDistanceM = null;
    this.previewGroup.visible = false;
    this.previewBadgeEl.classList.add('hidden');
  }

  cancelOrExit() {
    if (this.pendingP1) {
      this._cancelPending();
      this._emitChange();
      return;
    }
    if (this.active) {
      this.setActive(false);
    }
  }

  deleteLastMeasurement() {
    if (this.measurements.length === 0) return false;
    const last = this.measurements[this.measurements.length - 1];
    return this.removeMeasurement(last.id);
  }

  removeMeasurement(id) {
    const idx = this.measurements.findIndex((m) => m.id === id);
    if (idx === -1) return false;
    const [removed] = this.measurements.splice(idx, 1);
    this._disposeMeasurementVisuals(removed);
    this._emitChange();
    return true;
  }

  clearMeasurements() {
    this._cancelPending();
    for (const m of this.measurements) {
      this._disposeMeasurementVisuals(m);
    }
    this.measurements = [];
    this._emitChange();
  }

  _disposeMeasurementVisuals(item) {
    if (item.group) {
      this.root.remove(item.group);
      item.group.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
      });
    }
    if (item.badgeEl && item.badgeEl.parentNode) {
      item.badgeEl.parentNode.removeChild(item.badgeEl);
    }
  }

  addMeasurement(p1Arr, p2Arr) {
    if (!Array.isArray(p1Arr) || !Array.isArray(p2Arr) || p1Arr.length < 3 || p2Arr.length < 3) {
      return null;
    }
    const v1 = new THREE.Vector3(Number(p1Arr[0]), Number(p1Arr[1]), Number(p1Arr[2]));
    const v2 = new THREE.Vector3(Number(p2Arr[0]), Number(p2Arr[1]), Number(p2Arr[2]));
    if (![v1.x, v1.y, v1.z, v2.x, v2.y, v2.z].every(Number.isFinite)) return null;

    const dx = v2.x - v1.x;
    const dy = v2.y - v1.y;
    const dz = v2.z - v1.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-4) return null;

    const id = `m_${this._nextId++}`;
    const fmt = formatDistanceLabel(dist, dy);

    // 3D visuals group
    const group = new THREE.Group();
    group.name = id;

    const sphereGeo = new THREE.SphereGeometry(0.058, 14, 14);
    const s1 = new THREE.Mesh(sphereGeo, this.mats.pointCommitted);
    s1.position.copy(v1);
    s1.renderOrder = 999;

    const s2 = new THREE.Mesh(sphereGeo.clone(), this.mats.pointCommitted);
    s2.position.copy(v2);
    s2.renderOrder = 999;

    const lineGeo = new THREE.BufferGeometry().setFromPoints([v1, v2]);
    const solidLine = new THREE.Line(lineGeo, this.mats.lineSolid);
    solidLine.renderOrder = 997;

    const ghostLine = new THREE.Line(lineGeo.clone(), this.mats.lineGhost);
    ghostLine.renderOrder = 998;

    group.add(solidLine, ghostLine, s1, s2);
    this.root.add(group);

    // Floating HTML midpoint label with individual delete button
    const badgeEl = document.createElement('div');
    badgeEl.className = 'measure-badge';
    badgeEl.dataset.measureId = id;
    badgeEl.innerHTML =
      `<span class="measure-primary">${fmt.primary}</span>` +
      `<span class="measure-secondary">${fmt.secondary}</span>` +
      `<button class="measure-del-btn" title="Delete measurement" aria-label="Delete measurement">×</button>`;

    const delBtn = badgeEl.querySelector('.measure-del-btn');
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.removeMeasurement(id);
    });
    this.labelsContainer?.appendChild(badgeEl);

    const record = {
      id,
      p1: [Number(v1.x.toFixed(4)), Number(v1.y.toFixed(4)), Number(v1.z.toFixed(4))],
      p2: [Number(v2.x.toFixed(4)), Number(v2.y.toFixed(4)), Number(v2.z.toFixed(4))],
      v1,
      v2,
      midpoint: v1.clone().add(v2).multiplyScalar(0.5),
      distanceM: Number(dist.toFixed(4)),
      dx: Number(dx.toFixed(4)),
      dy: Number(dy.toFixed(4)),
      dz: Number(dz.toFixed(4)),
      label: fmt.primary,
      group,
      badgeEl,
    };

    this.measurements.push(record);
    this.updateLabels();
    this._emitChange();

    return this._serializeRecord(record);
  }

  _serializeRecord(m) {
    return {
      id: m.id,
      p1: [...m.p1],
      p2: [...m.p2],
      distanceM: m.distanceM,
      dx: m.dx,
      dy: m.dy,
      dz: m.dz,
      label: m.label,
    };
  }

  getMeasurements() {
    return this.measurements.map((m) => this._serializeRecord(m));
  }

  getBannerState() {
    return {
      active: this.active,
      hasPending: Boolean(this.pendingP1),
      liveDistanceM: this.liveDistanceM,
      snapAxis: this.snapAxis,
      count: this.measurements.length,
    };
  }

  _emitChange() {
    this.onStateChange(this.getBannerState());
  }

  _raycastPoint(clientX, clientY) {
    const camera = this.getActiveCamera();
    if (!camera) return null;

    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this._raycaster.setFromCamera(ndc, camera);

    const targets = this.getPickTargets ? this.getPickTargets() : [];
    if (targets.length > 0) {
      const hits = this._raycaster.intersectObjects(targets, false);
      if (hits.length > 0) {
        return hits[0].point.clone();
      }
    }

    // Fallback: intersect y=0 ground/floor plane so clicking anywhere works
    const fallback = new THREE.Vector3();
    if (this._raycaster.ray.intersectPlane(GROUND_PLANE, fallback)) {
      return fallback;
    }
    return null;
  }

  _applyAxisSnap(p1, rawP2, shiftKey) {
    if (!shiftKey || !p1 || !rawP2) {
      return { point: rawP2, axis: null };
    }
    const dx = rawP2.x - p1.x;
    const dy = rawP2.y - p1.y;
    const dz = rawP2.z - p1.z;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    const az = Math.abs(dz);

    if (ay >= ax && ay >= az) {
      return { point: new THREE.Vector3(p1.x, rawP2.y, p1.z), axis: 'Y' };
    }
    if (ax >= az) {
      return { point: new THREE.Vector3(rawP2.x, p1.y, p1.z), axis: 'X' };
    }
    return { point: new THREE.Vector3(p1.x, p1.y, rawP2.z), axis: 'Z' };
  }

  _updateLivePreview(rawHit, shiftKey) {
    if (!this.active || !rawHit) {
      this.hoverMarker.visible = false;
      return;
    }

    if (!this.pendingP1) {
      this.hoverPoint = rawHit;
      this.hoverMarker.position.copy(rawHit);
      this.hoverMarker.visible = true;
      return;
    }

    const { point: snapped, axis } = this._applyAxisSnap(this.pendingP1, rawHit, shiftKey);
    this.hoverPoint = snapped;
    this.snapAxis = axis;
    this.hoverMarker.position.copy(snapped);
    this.hoverMarker.visible = true;

    const posAttr = this.previewLine.geometry.attributes.position;
    posAttr.setXYZ(0, this.pendingP1.x, this.pendingP1.y, this.pendingP1.z);
    posAttr.setXYZ(1, snapped.x, snapped.y, snapped.z);
    posAttr.needsUpdate = true;
    this.previewP1Sphere.position.copy(this.pendingP1);
    this.previewGroup.visible = true;

    const dy = snapped.y - this.pendingP1.y;
    const dist = this.pendingP1.distanceTo(snapped);
    this.liveDistanceM = dist;

    const fmt = formatDistanceLabel(dist, dy);
    const axisTag = axis ? ` <span class="measure-axis">[${axis}]</span>` : '';
    this.previewBadgeEl.innerHTML =
      `<span class="measure-primary">${fmt.primary}</span>` +
      `<span class="measure-secondary">${fmt.secondary}</span>${axisTag}`;
    this.previewBadgeEl.classList.remove('hidden');

    this.updateLabels();
    this._emitChange();
  }

  /**
   * Projects all committed measurement midpoints (and active live preview) to 2D screen pixels.
   */
  updateLabels() {
    if (this.renderMode === 'critic-mask') return;
    const camera = this.getActiveCamera();
    if (!camera) return;

    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width || window.innerWidth;
    const h = rect.height || window.innerHeight;

    const projectToScreen = (worldVec, el) => {
      const p = worldVec.clone().project(camera);
      // Behind camera or clipped out of depth frustum
      if (p.z < -1 || p.z > 1) {
        el.style.display = 'none';
        return;
      }
      const sx = (p.x * 0.5 + 0.5) * w;
      const sy = (-p.y * 0.5 + 0.5) * h;
      if (sx < -60 || sx > w + 60 || sy < -40 || sy > h + 40) {
        el.style.display = 'none';
        return;
      }
      el.style.display = 'inline-flex';
      el.style.transform = `translate(-50%, -50%) translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
    };

    for (const m of this.measurements) {
      projectToScreen(m.midpoint, m.badgeEl);
    }

    if (this.active && this.pendingP1 && this.hoverPoint) {
      const mid = this.pendingP1.clone().add(this.hoverPoint).multiplyScalar(0.5);
      projectToScreen(mid, this.previewBadgeEl);
    } else {
      this.previewBadgeEl.style.display = 'none';
    }
  }

  _bindEvents() {
    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.active || e.button !== 0 || e.target !== this.canvas) return;
      this._downPos = { x: e.clientX, y: e.clientY };
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.active) return;
      if (e.target !== this.canvas) {
        this.hoverMarker.visible = false;
        return;
      }
      const hit = this._raycastPoint(e.clientX, e.clientY);
      if (hit) {
        this._updateLivePreview(hit, e.shiftKey);
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (!this.active || !this._downPos || e.button !== 0) return;
      const down = this._downPos;
      this._downPos = null;
      if (e.target !== this.canvas) return;

      // Only commit pick on a clean click (< 5px travel) so Orbit/Pan drags stay 100% seamless!
      const travel = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (travel >= 5) return;

      const rawHit = this._raycastPoint(e.clientX, e.clientY);
      if (!rawHit) return;

      if (!this.pendingP1) {
        this.pendingP1 = rawHit;
        this.hoverPoint = rawHit.clone();
        this.liveDistanceM = 0;
        this.previewP1Sphere.position.copy(rawHit);
        const posAttr = this.previewLine.geometry.attributes.position;
        posAttr.setXYZ(0, rawHit.x, rawHit.y, rawHit.z);
        posAttr.setXYZ(1, rawHit.x, rawHit.y, rawHit.z);
        posAttr.needsUpdate = true;
        this.previewGroup.visible = true;
        this._emitChange();
      } else {
        const { point: p2 } = this._applyAxisSnap(this.pendingP1, rawHit, e.shiftKey);
        const p1 = this.pendingP1;
        this._cancelPending();
        if (p1.distanceTo(p2) >= 0.01) {
          this.addMeasurement([p1.x, p1.y, p1.z], [p2.x, p2.y, p2.z]);
        } else {
          this._emitChange();
        }
      }
    });

    this.canvas.addEventListener('mouseleave', () => {
      if (this.active) {
        this.hoverMarker.visible = false;
      }
    });
  }
}
