import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const WALK_EYE_HEIGHT = 1.65;
const MAX_POV_PITCH = THREE.MathUtils.degToRad(85);
const MIN_FP_SPEED = 1.0;
const MAX_FP_SPEED = 35.0;

export class CameraController {
  constructor(domElement, {
    onCameraChange,
    onPointerLockChange,
    onSpeedChange,
    getGroundHeight,
  } = {}) {
    this.domElement = domElement;
    this.onCameraChange = onCameraChange || (() => {});
    this.onPointerLockChange = onPointerLockChange || (() => {});
    this.onSpeedChange = onSpeedChange || (() => {});
    this.getGroundHeight = getGroundHeight || (() => 0);

    this.viewMode = 'perspective'; // 'perspective' | 'ortho-bev'
    this.navMode = 'orbit';        // 'orbit' | 'walk' (First Person)
    this.fpSubmode = 'walk';       // 'walk' (gravity ON) | 'fly' (free 3D flight)
    this.fpSpeed = 4.0;            // m/s (adjustable via mouse wheel 1..35 m/s)
    this.pointerLocked = false;
    this.measureMode = false;

    this.worldBounds = { minX: -10, maxX: 10, minZ: -7.5, maxZ: 7.5 };
    this.viewportWidth = domElement.clientWidth || window.innerWidth;
    this.viewportHeight = domElement.clientHeight || window.innerHeight;

    // Perspective Camera (extended far=4500m for real-world terrain, OSM context & atmospheric sky dome)
    this.perspCamera = new THREE.PerspectiveCamera(
      48,
      this.viewportWidth / Math.max(1, this.viewportHeight),
      0.15,
      4500
    );
    this.perspCamera.position.set(-12, 11, 13);

    // Exact Top-Down Orthographic Camera (up = -Z North so X=+East, Top=-Z North)
    this.orthoCamera = new THREE.OrthographicCamera(-10, 10, 7.5, -7.5, 0.1, 120);
    this.orthoCamera.up.set(0, 0, -1);
    this.orthoCamera.position.set(0, 35, 0);
    this.orthoCamera.lookAt(0, 0, 0);

    // OrbitControls attached to perspective camera
    this.orbit = new OrbitControls(this.perspCamera, domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    // Allow full ±85° vertical look range so middle-button POV rotation hands back cleanly with zero snap
    this.orbit.minPolarAngle = 0.08;
    this.orbit.maxPolarAngle = Math.PI - 0.08;
    this.orbit.minDistance = 0.8;
    this.orbit.maxDistance = 420.0;
    // Free middle mouse button exclusively for in-place POV look-around
    this.orbit.mouseButtons.MIDDLE = null;
    this.orbit.target.set(0, 1.0, 0);
    this.orbit.update();

    // First-Person & Middle-Button POV look-around state (yaw around Y, pitch around local X)
    this.walkYaw = 0;
    this.walkPitch = 0;
    this._draggingWalk = false;
    this._dragMovedPx = 0;
    this._draggingPov = false;
    this._povYaw = 0;
    this._povPitch = 0;
    this._povTargetDist = 10;
    this._lastMouseX = 0;
    this._lastMouseY = 0;
    this._lastHoverX = null;
    this._lastHoverY = null;

    // Keyboard movement state
    this.keys = new Set();

    // Smooth camera transition tween
    this._tween = null;

    this._bindEvents();
  }

  get activeCamera() {
    return this.viewMode === 'ortho-bev' ? this.orthoCamera : this.perspCamera;
  }

  setGroundHeightSampler(fn) {
    this.getGroundHeight = typeof fn === 'function' ? fn : () => 0;
  }

  setWorldBounds(wb) {
    if (!wb) return;
    this.worldBounds = {
      minX: Number(wb.minX),
      maxX: Number(wb.maxX),
      minZ: Number(wb.minZ),
      maxZ: Number(wb.maxZ),
    };
    this.updateOrthoFrustum();
  }

  resize(width, height) {
    this.viewportWidth = Math.max(1, width);
    this.viewportHeight = Math.max(1, height);

    this.perspCamera.aspect = this.viewportWidth / this.viewportHeight;
    this.perspCamera.updateProjectionMatrix();

    this.updateOrthoFrustum();
  }

  updateOrthoFrustum() {
    const wb = this.worldBounds;
    const planW = Math.max(0.5, wb.maxX - wb.minX);
    const planH = Math.max(0.5, wb.maxZ - wb.minZ);
    const cx = (wb.minX + wb.maxX) * 0.5;
    const cz = (wb.minZ + wb.maxZ) * 0.5;

    const planAspect = planW / planH;
    const viewAspect = this.viewportWidth / Math.max(1, this.viewportHeight);

    let halfW = planW * 0.5;
    let halfH = planH * 0.5;

    if (Math.abs(viewAspect - planAspect) > 0.015) {
      if (viewAspect > planAspect) {
        halfW = halfH * viewAspect;
      } else {
        halfH = halfW / viewAspect;
      }
    }

    this.orthoCamera.left = -halfW;
    this.orthoCamera.right = halfW;
    this.orthoCamera.top = halfH;
    this.orthoCamera.bottom = -halfH;
    this.orthoCamera.up.set(0, 0, -1);
    this.orthoCamera.position.set(cx, 35, cz);
    this.orthoCamera.lookAt(cx, 0, cz);
    this.orthoCamera.updateProjectionMatrix();
    this.orthoCamera.updateMatrixWorld(true);
  }

  setViewMode(mode) {
    const normalized = mode === 'ortho-bev' ? 'ortho-bev' : 'perspective';
    this.viewMode = normalized;
    this._tween = null;
    this._resetHoverLook();

    if (normalized === 'ortho-bev') {
      this._exitPointerLock();
      this.orbit.enabled = false;
      this.updateOrthoFrustum();
    } else {
      this.orbit.enabled = this.navMode === 'orbit';
      this.perspCamera.updateProjectionMatrix();
      this.perspCamera.updateMatrixWorld(true);
    }
    this.onCameraChange();
  }

  setFpSubmode(submode) {
    const normalized = submode === 'fly' ? 'fly' : 'walk';
    this.fpSubmode = normalized;
    if (this.navMode === 'walk' && normalized === 'walk' && this.viewMode === 'perspective') {
      const groundY = this.getGroundHeight(this.perspCamera.position.x, this.perspCamera.position.z);
      this.perspCamera.position.y = groundY + WALK_EYE_HEIGHT;
      this._applyWalkOrientation();
    }
    this.onCameraChange();
  }

  setFpSpeed(speed) {
    const clamped = THREE.MathUtils.clamp(Number(speed) || 4.0, MIN_FP_SPEED, MAX_FP_SPEED);
    this.fpSpeed = Number(clamped.toFixed(2));
    this.onSpeedChange(this.fpSpeed);
  }

  setNavMode(mode, { submode } = {}) {
    let normalizedNav = 'orbit';
    let targetSub = submode || this.fpSubmode;

    if (mode === 'fp-fly') {
      normalizedNav = 'walk';
      targetSub = 'fly';
    } else if (mode === 'fp-walk' || mode === 'walk') {
      normalizedNav = 'walk';
      targetSub = submode || (mode === 'fp-walk' ? 'walk' : this.fpSubmode);
    }

    const wasAlreadyFp = this.navMode === 'walk' && this.viewMode === 'perspective';
    this.navMode = normalizedNav;
    this.fpSubmode = targetSub === 'fly' ? 'fly' : 'walk';
    this._tween = null;
    this._resetHoverLook();

    if (this.viewMode === 'ortho-bev') {
      this.viewMode = 'perspective';
    }

    if (normalizedNav === 'walk') {
      this.orbit.enabled = false;
      const dir = new THREE.Vector3();
      this.perspCamera.getWorldDirection(dir);

      if (this.fpSubmode === 'walk') {
        const wb = this.worldBounds;
        const pos = this.perspCamera.position;
        const isFarAbove =
          pos.y > 4.5 &&
          (pos.x < wb.minX - 2 || pos.x > wb.maxX + 2 || pos.z < wb.minZ - 2 || pos.z > wb.maxZ + 2);

        if (!wasAlreadyFp && isFarAbove) {
          const t = this.orbit.target;
          const clampedX = THREE.MathUtils.clamp(t.x, wb.minX + 1, wb.maxX - 1);
          const clampedZ = THREE.MathUtils.clamp(t.z, wb.minZ + 1, wb.maxZ - 1);
          const groundY = this.getGroundHeight(clampedX, clampedZ);
          this.perspCamera.position.set(clampedX, groundY + WALK_EYE_HEIGHT, clampedZ);
        } else {
          const groundY = this.getGroundHeight(pos.x, pos.z);
          this.perspCamera.position.y = groundY + WALK_EYE_HEIGHT;
        }
      }

      this.walkYaw = Math.atan2(-dir.x, -dir.z);
      this.walkPitch = THREE.MathUtils.clamp(
        Math.asin(THREE.MathUtils.clamp(dir.y, -0.996, 0.996)),
        -MAX_POV_PITCH,
        MAX_POV_PITCH
      );
      this._applyWalkOrientation();
    } else {
      this._exitPointerLock();
      const dir = new THREE.Vector3();
      this.perspCamera.getWorldDirection(dir);
      this.orbit.target.copy(this.perspCamera.position).addScaledVector(dir, 6.0);
      this.orbit.target.y = Math.max(0.2, Math.min(25.0, this.orbit.target.y));
      this.orbit.enabled = true;
      const prevDamp = this.orbit.enableDamping;
      this.orbit.enableDamping = false;
      this.orbit.update();
      this.orbit.enableDamping = prevDamp;
    }

    this.onCameraChange();
  }

  setMeasureMode(active) {
    this.measureMode = Boolean(active);
    if (this.measureMode) {
      this._exitPointerLock();
      this._resetHoverLook();
      this._draggingWalk = false;
    }
  }

  _resetHoverLook() {
    this._lastHoverX = null;
    this._lastHoverY = null;
  }

  _exitPointerLock() {
    if (document.pointerLockElement === this.domElement) {
      try {
        document.exitPointerLock?.();
      } catch (_) {}
    }
  }

  requestPointerLock() {
    if (this.navMode !== 'walk' || this.viewMode !== 'perspective') return;
    if (document.pointerLockElement === this.domElement) return;
    try {
      const res = this.domElement.requestPointerLock?.();
      if (res && typeof res.catch === 'function') {
        res.catch(() => {});
      }
    } catch (_) {}
  }

  _applyWalkOrientation() {
    const euler = new THREE.Euler(this.walkPitch, this.walkYaw, 0, 'YXZ');
    this.perspCamera.quaternion.setFromEuler(euler);
    this.perspCamera.updateMatrixWorld(true);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.perspCamera.quaternion);
    this.orbit.target.copy(this.perspCamera.position).addScaledVector(forward, 5.0);
  }

  setCameraImmediate(pos, target) {
    this._tween = null;
    if (this.viewMode === 'ortho-bev') {
      this.setViewMode('perspective');
    }

    const p = Array.isArray(pos) ? new THREE.Vector3(pos[0], pos[1], pos[2]) : pos.clone();
    const t = Array.isArray(target) ? new THREE.Vector3(target[0], target[1], target[2]) : target.clone();

    this.perspCamera.position.copy(p);
    this.orbit.target.copy(t);

    if (this.navMode === 'walk') {
      const dir = t.clone().sub(p).normalize();
      this.walkYaw = Math.atan2(-dir.x, -dir.z);
      this.walkPitch = THREE.MathUtils.clamp(
        Math.asin(THREE.MathUtils.clamp(dir.y, -0.996, 0.996)),
        -MAX_POV_PITCH,
        MAX_POV_PITCH
      );
      this._applyWalkOrientation();
    } else {
      this.perspCamera.lookAt(t);
      const prevDamp = this.orbit.enableDamping;
      this.orbit.enableDamping = false;
      this.orbit.update();
      this.orbit.enableDamping = prevDamp;
    }

    this.perspCamera.updateMatrixWorld(true);
    this.onCameraChange();
  }

  animateTo(pos, target, durationMs = 480) {
    if (this.viewMode === 'ortho-bev') {
      this.setViewMode('perspective');
    }

    const startPos = this.perspCamera.position.clone();
    const startTarget =
      this.navMode === 'walk'
        ? this.perspCamera.position.clone().addScaledVector(this.perspCamera.getWorldDirection(new THREE.Vector3()), 4)
        : this.orbit.target.clone();

    const endPos = new THREE.Vector3(pos[0], pos[1], pos[2]);
    const endTarget = new THREE.Vector3(target[0], target[1], target[2]);

    this._tween = {
      startPos,
      startTarget,
      endPos,
      endTarget,
      startTime: performance.now(),
      durationMs,
    };
  }

  focusWorldPoint(wx, wz) {
    if (this.viewMode === 'ortho-bev') {
      this.setViewMode('perspective');
    }

    if (this.navMode === 'walk') {
      const dir = new THREE.Vector3();
      this.perspCamera.getWorldDirection(dir);
      const groundY = this.getGroundHeight(wx, wz);
      const targetY = this.fpSubmode === 'fly' ? Math.max(groundY + 1.65, this.perspCamera.position.y) : groundY + WALK_EYE_HEIGHT;
      const nextPos = [wx, targetY, wz];
      const nextTarget = [wx + dir.x * 4, targetY + dir.y * 4, wz + dir.z * 4];
      this.animateTo(nextPos, nextTarget, 320);
    } else {
      const offset = this.perspCamera.position.clone().sub(this.orbit.target);
      const dist = offset.length();
      if (dist > 28) offset.multiplyScalar(18 / dist);
      const nextTarget = [wx, 1.0, wz];
      const nextPos = [wx + offset.x, Math.max(1.8, 1.0 + offset.y), wz + offset.z];
      this.animateTo(nextPos, nextTarget, 360);
    }
  }

  getMinimapPose() {
    const cam = this.activeCamera;
    const pos = cam.position;
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);

    let horizX = dir.x;
    let horizZ = dir.z;
    const hLen = Math.hypot(horizX, horizZ);

    if (hLen < 1e-3) {
      horizX = 0;
      horizZ = -1;
    } else {
      horizX /= hLen;
      horizZ /= hLen;
    }

    const vFovRad = THREE.MathUtils.degToRad(this.perspCamera.fov);
    const hFovRad = 2 * Math.atan(Math.tan(vFovRad * 0.5) * this.perspCamera.aspect);

    return {
      x: pos.x,
      z: pos.z,
      y: pos.y,
      dirX: horizX,
      dirZ: horizZ,
      hFovRad,
      isOrtho: this.viewMode === 'ortho-bev',
      targetX: this.orbit.target.x,
      targetZ: this.orbit.target.z,
      navMode: this.navMode,
      fpSubmode: this.fpSubmode,
    };
  }

  update(dt) {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));

    // 1. Active smooth preset tween
    if (this._tween) {
      const elapsed = performance.now() - this._tween.startTime;
      const t = Math.min(1, elapsed / this._tween.durationMs);
      const ease = 1 - Math.pow(1 - t, 3);

      const curPos = new THREE.Vector3().lerpVectors(this._tween.startPos, this._tween.endPos, ease);
      const curTarget = new THREE.Vector3().lerpVectors(this._tween.startTarget, this._tween.endTarget, ease);

      this.perspCamera.position.copy(curPos);
      this.orbit.target.copy(curTarget);

      if (this.navMode === 'walk') {
        const d = curTarget.clone().sub(curPos).normalize();
        this.walkYaw = Math.atan2(-d.x, -d.z);
        this.walkPitch = THREE.MathUtils.clamp(
          Math.asin(THREE.MathUtils.clamp(d.y, -0.996, 0.996)),
          -MAX_POV_PITCH,
          MAX_POV_PITCH
        );
        this._applyWalkOrientation();
      } else {
        this.orbit.update();
      }

      if (t >= 1) {
        this._tween = null;
      }
      return;
    }

    // 2. Keyboard WASD / Arrows (+ E/Space/Q/C vertical in Fly mode)
    if (this.viewMode === 'perspective' && this.keys.size > 0) {
      let moveF = 0;
      let moveR = 0;
      let moveUp = 0;

      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveF += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveF -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveR += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveR -= 1;

      const isFly = this.navMode === 'walk' && this.fpSubmode === 'fly';
      if (isFly) {
        if (this.keys.has('KeyE') || this.keys.has('Space')) moveUp += 1;
        if (this.keys.has('KeyQ') || this.keys.has('KeyC')) moveUp -= 1;
      }

      if (moveF !== 0 || moveR !== 0 || moveUp !== 0) {
        const isShift = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
        const isAlt = this.keys.has('AltLeft') || this.keys.has('AltRight');
        const speedMult = isShift ? 2.5 : isAlt ? 0.35 : 1.0;

        if (isFly) {
          // True 3D Blender-style flight along exact 3D look vector + camera right + world vertical
          const forward3D = new THREE.Vector3();
          this.perspCamera.getWorldDirection(forward3D).normalize();
          const right = new THREE.Vector3().crossVectors(forward3D, THREE.Object3D.DEFAULT_UP);
          if (right.lengthSq() < 1e-6) {
            right.set(1, 0, 0);
          } else {
            right.normalize();
          }

          const moveVec = new THREE.Vector3()
            .addScaledVector(forward3D, moveF)
            .addScaledVector(right, moveR);
          moveVec.y += moveUp;

          if (moveVec.lengthSq() > 1e-6) {
            moveVec.normalize().multiplyScalar(this.fpSpeed * speedMult * safeDt);
            this.perspCamera.position.add(moveVec);
            const groundY = this.getGroundHeight(this.perspCamera.position.x, this.perspCamera.position.z);
            this.perspCamera.position.y = Math.max(groundY + 0.45, this.perspCamera.position.y);
            this._applyWalkOrientation();
          }
        } else {
          // Horizontal XZ movement (Orbit pan OR First-Person Walk with gravity ON)
          const forwardXZ = new THREE.Vector3();
          this.perspCamera.getWorldDirection(forwardXZ);
          forwardXZ.y = 0;
          if (forwardXZ.lengthSq() < 1e-6) {
            forwardXZ.set(0, 0, -1);
          } else {
            forwardXZ.normalize();
          }
          const right = new THREE.Vector3().crossVectors(forwardXZ, THREE.Object3D.DEFAULT_UP).normalize();

          const baseSpeed = this.navMode === 'walk' ? this.fpSpeed : 6.0;
          const delta = new THREE.Vector3()
            .addScaledVector(forwardXZ, moveF)
            .addScaledVector(right, moveR)
            .normalize()
            .multiplyScalar(baseSpeed * speedMult * safeDt);

          this.perspCamera.position.add(delta);
          if (this.navMode === 'orbit') {
            this.orbit.target.add(delta);
          } else {
            const groundY = this.getGroundHeight(this.perspCamera.position.x, this.perspCamera.position.z);
            this.perspCamera.position.y = groundY + WALK_EYE_HEIGHT;
            this._applyWalkOrientation();
          }
        }
      }
    }

    // 3. Orbit damping update (paused while middle-drag POV look is active)
    if (this.viewMode === 'perspective' && this.navMode === 'orbit' && !this._draggingPov) {
      this.orbit.update();
    }
  }

  _beginPovDrag(clientX, clientY) {
    this._tween = null;
    this._draggingPov = true;
    this._lastMouseX = clientX;
    this._lastMouseY = clientY;

    const dir = new THREE.Vector3();
    this.perspCamera.getWorldDirection(dir);
    this._povYaw = Math.atan2(-dir.x, -dir.z);
    this._povPitch = THREE.MathUtils.clamp(
      Math.asin(THREE.MathUtils.clamp(dir.y, -0.996, 0.996)),
      -MAX_POV_PITCH,
      MAX_POV_PITCH
    );

    if (this.navMode === 'orbit') {
      this._povTargetDist = Math.max(0.5, this.perspCamera.position.distanceTo(this.orbit.target));
      this.orbit.enabled = false;
    } else {
      this.walkYaw = this._povYaw;
      this.walkPitch = this._povPitch;
    }
  }

  _updatePovDrag(dx, dy) {
    const sensitivity = 0.0042;
    this._povYaw -= dx * sensitivity;
    this._povPitch = THREE.MathUtils.clamp(
      this._povPitch - dy * sensitivity,
      -MAX_POV_PITCH,
      MAX_POV_PITCH
    );

    const euler = new THREE.Euler(this._povPitch, this._povYaw, 0, 'YXZ');
    this.perspCamera.quaternion.setFromEuler(euler);
    this.perspCamera.updateMatrixWorld(true);

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.perspCamera.quaternion);
    if (this.navMode === 'orbit') {
      this.orbit.target.copy(this.perspCamera.position).addScaledVector(forward, this._povTargetDist);
    } else {
      this.walkYaw = this._povYaw;
      this.walkPitch = this._povPitch;
      this.orbit.target.copy(this.perspCamera.position).addScaledVector(forward, 5.0);
    }

    this.onCameraChange();
  }

  _endPovDrag() {
    if (!this._draggingPov) return;
    this._draggingPov = false;

    if (this.navMode === 'orbit' && this.viewMode === 'perspective') {
      this.orbit.enabled = true;
      const prevDamp = this.orbit.enableDamping;
      this.orbit.enableDamping = false;
      this.orbit.update();
      this.orbit.enableDamping = prevDamp;
    }

    this.onCameraChange();
  }

  _bindEvents() {
    this.orbit.addEventListener('start', () => {
      this._tween = null;
    });

    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === this.domElement;
      this.pointerLocked = locked;
      this._resetHoverLook();
      this.onPointerLockChange(locked);
    });

    this.domElement.addEventListener('pointerleave', () => {
      this._resetHoverLook();
    });

    this.domElement.addEventListener('mouseleave', () => {
      this._resetHoverLook();
    });

    // Block Chrome native middle-click auto-scroll icon on pointerdown/mousedown/auxclick
    this.domElement.addEventListener('pointerdown', (e) => {
      if (e.button === 1) {
        e.preventDefault();
      }
    });

    this.domElement.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
      }
    });

    // Mouse wheel in First Person adjusts Blender-style Walk/Fly speed smoothly (1..35 m/s)
    this.domElement.addEventListener(
      'wheel',
      (e) => {
        if (this.navMode !== 'walk' || this.viewMode !== 'perspective') return;
        e.preventDefault();
        if (e.deltaY === 0) return;
        const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
        this.setFpSpeed(this.fpSpeed * factor);
      },
      { passive: false }
    );

    this.domElement.addEventListener('mousedown', (e) => {
      if (this.viewMode !== 'perspective') return;

      if (e.button === 1) {
        e.preventDefault();
        this._beginPovDrag(e.clientX, e.clientY);
        return;
      }

      if (this.navMode === 'walk' && e.button === 0 && !this.measureMode) {
        this._tween = null;
        this._draggingWalk = true;
        this._dragMovedPx = 0;
        this._lastMouseX = e.clientX;
        this._lastMouseY = e.clientY;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 1 || this._draggingPov) {
        this._endPovDrag();
      }
      if (e.button === 0) {
        const wasQuickClickOnCanvas =
          !this.measureMode &&
          this._draggingWalk &&
          this._dragMovedPx < 5 &&
          this.navMode === 'walk' &&
          this.viewMode === 'perspective' &&
          e.target === this.domElement;
        this._draggingWalk = false;
        if (wasQuickClickOnCanvas) {
          this.requestPointerLock();
        }
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (this.viewMode !== 'perspective') return;

      if (this._draggingPov) {
        this._resetHoverLook();
        let dx = e.clientX - this._lastMouseX;
        let dy = e.clientY - this._lastMouseY;
        if (dx === 0 && dy === 0 && (e.movementX || e.movementY)) {
          dx = e.movementX;
          dy = e.movementY;
        }
        this._lastMouseX = e.clientX;
        this._lastMouseY = e.clientY;
        this._updatePovDrag(dx, dy);
        return;
      }

      if (this.navMode !== 'walk') return;

      const isLocked = document.pointerLockElement === this.domElement;
      if (isLocked) {
        this._resetHoverLook();
        const dx = e.movementX || 0;
        const dy = e.movementY || 0;
        if (dx === 0 && dy === 0) return;
        const sensitivity = 0.0024;
        this.walkYaw -= dx * sensitivity;
        this.walkPitch = THREE.MathUtils.clamp(this.walkPitch - dy * sensitivity, -MAX_POV_PITCH, MAX_POV_PITCH);
        this._applyWalkOrientation();
        this.onCameraChange();
        return;
      }

      if (this._draggingWalk) {
        this._resetHoverLook();
        let dx = e.clientX - this._lastMouseX;
        let dy = e.clientY - this._lastMouseY;
        if (dx === 0 && dy === 0 && (e.movementX || e.movementY)) {
          dx = e.movementX;
          dy = e.movementY;
        }
        this._lastMouseX = e.clientX;
        this._lastMouseY = e.clientY;
        this._dragMovedPx += Math.hypot(dx, dy);

        const sensitivity = 0.0042;
        this.walkYaw -= dx * sensitivity;
        this.walkPitch = THREE.MathUtils.clamp(this.walkPitch - dy * sensitivity, -MAX_POV_PITCH, MAX_POV_PITCH);
        this._applyWalkOrientation();
        this.onCameraChange();
        return;
      }

      // Buttonless free-look whenever cursor moves over the 3D canvas (paused during Measure mode & HUD hover)
      if (this.measureMode || e.target !== this.domElement) {
        this._resetHoverLook();
        return;
      }

      if (this._lastHoverX === null || this._lastHoverY === null) {
        this._lastHoverX = e.clientX;
        this._lastHoverY = e.clientY;
        return;
      }

      const dx = e.clientX - this._lastHoverX;
      const dy = e.clientY - this._lastHoverY;
      this._lastHoverX = e.clientX;
      this._lastHoverY = e.clientY;
      if (dx === 0 && dy === 0) return;

      const hoverSensitivity = 0.0038;
      this.walkYaw -= dx * hoverSensitivity;
      this.walkPitch = THREE.MathUtils.clamp(this.walkPitch - dy * hoverSensitivity, -MAX_POV_PITCH, MAX_POV_PITCH);
      this._applyWalkOrientation();
      this.onCameraChange();
    });

    window.addEventListener('keydown', (e) => {
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

      const navKeys = [
        'KeyW',
        'KeyA',
        'KeyS',
        'KeyD',
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'ShiftLeft',
        'ShiftRight',
        'AltLeft',
        'AltRight',
      ];
      const flyKeys = ['KeyE', 'KeyQ', 'KeyC', 'Space'];

      if (navKeys.includes(e.code)) {
        if (e.code.startsWith('Arrow')) {
          e.preventDefault();
        }
        this._tween = null;
        this.keys.add(e.code);
      } else if (this.navMode === 'walk' && this.fpSubmode === 'fly' && flyKeys.includes(e.code)) {
        if (e.code === 'Space') {
          e.preventDefault();
        }
        this._tween = null;
        this.keys.add(e.code);
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this._draggingWalk = false;
      this._resetHoverLook();
      this._endPovDrag();
    });
  }
}
