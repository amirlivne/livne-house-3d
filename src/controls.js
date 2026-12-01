import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const WALK_EYE_HEIGHT = 1.65;
const MAX_POV_PITCH = THREE.MathUtils.degToRad(85);

export class CameraController {
  constructor(domElement, { onCameraChange } = {}) {
    this.domElement = domElement;
    this.onCameraChange = onCameraChange || (() => {});

    this.viewMode = 'perspective'; // 'perspective' | 'ortho-bev'
    this.navMode = 'orbit';        // 'orbit' | 'walk'

    this.worldBounds = { minX: -10, maxX: 10, minZ: -7.5, maxZ: 7.5 };
    this.viewportWidth = domElement.clientWidth || window.innerWidth;
    this.viewportHeight = domElement.clientHeight || window.innerHeight;

    // Perspective Camera
    this.perspCamera = new THREE.PerspectiveCamera(
      48,
      this.viewportWidth / Math.max(1, this.viewportHeight),
      0.08,
      260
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
    this.orbit.maxDistance = 68.0;
    // Free middle mouse button exclusively for in-place POV look-around
    this.orbit.mouseButtons.MIDDLE = null;
    this.orbit.target.set(0, 1.0, 0);
    this.orbit.update();

    // Walkthrough & Middle-Button POV look-around state (yaw around Y, pitch around local X)
    this.walkYaw = 0;
    this.walkPitch = 0;
    this._draggingWalk = false;
    this._draggingPov = false;
    this._povYaw = 0;
    this._povPitch = 0;
    this._povTargetDist = 10;
    this._lastMouseX = 0;
    this._lastMouseY = 0;

    // Keyboard movement state
    this.keys = new Set();

    // Smooth camera transition tween
    this._tween = null;

    this._bindEvents();
  }

  get activeCamera() {
    return this.viewMode === 'ortho-bev' ? this.orthoCamera : this.perspCamera;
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

    // If viewport matches plan-cad.png aspect ratio within 1.5%, map exact 1:1 to worldBounds.
    // Otherwise expand the slack axis so pixels remain square and the whole plan fits cleanly.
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

    if (normalized === 'ortho-bev') {
      this.orbit.enabled = false;
      this.updateOrthoFrustum();
    } else {
      this.orbit.enabled = this.navMode === 'orbit';
      this.perspCamera.updateProjectionMatrix();
      this.perspCamera.updateMatrixWorld(true);
    }
    this.onCameraChange();
  }

  setNavMode(mode) {
    const normalized = mode === 'walk' ? 'walk' : 'orbit';
    if (this.navMode === normalized && this.viewMode === 'perspective') return;

    this.navMode = normalized;
    this._tween = null;

    if (this.viewMode === 'ortho-bev') {
      this.viewMode = 'perspective';
    }

    if (normalized === 'walk') {
      this.orbit.enabled = false;
      // Place walker at current XZ (or inside house bounds if far outside) at eye height 1.65m
      const dir = new THREE.Vector3();
      this.perspCamera.getWorldDirection(dir);

      const wb = this.worldBounds;
      const pos = this.perspCamera.position;
      const isFarAway =
        pos.y > 4.5 ||
        pos.x < wb.minX - 2 ||
        pos.x > wb.maxX + 2 ||
        pos.z < wb.minZ - 2 ||
        pos.z > wb.maxZ + 2;

      if (isFarAway) {
        // Move closer to target at eye level so entering Walkthrough from exterior overview feels natural
        const t = this.orbit.target;
        const clampedX = THREE.MathUtils.clamp(t.x, wb.minX + 1, wb.maxX - 1);
        const clampedZ = THREE.MathUtils.clamp(t.z, wb.minZ + 1, wb.maxZ - 1);
        this.perspCamera.position.set(clampedX, WALK_EYE_HEIGHT, clampedZ);
      } else {
        this.perspCamera.position.y = WALK_EYE_HEIGHT;
      }

      // Preserve horizontal heading and clamp pitch cleanly
      this.walkYaw = Math.atan2(-dir.x, -dir.z);
      this.walkPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dir.y, -0.7, 0.7)), -0.35, 0.35);
      this._applyWalkOrientation();
    } else {
      if (document.pointerLockElement === this.domElement) {
        document.exitPointerLock?.();
      }
      // Sync orbit target in front of current camera
      const dir = new THREE.Vector3();
      this.perspCamera.getWorldDirection(dir);
      this.orbit.target.copy(this.perspCamera.position).addScaledVector(dir, 5.0);
      this.orbit.target.y = Math.max(0.2, Math.min(2.5, this.orbit.target.y));
      this.orbit.enabled = true;
      this.orbit.update();
    }

    this.onCameraChange();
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
      this.walkPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dir.y, -0.95, 0.95)), -1.35, 1.35);
      this._applyWalkOrientation();
    } else {
      this.perspCamera.lookAt(t);
      this.orbit.update();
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

  /**
   * Focuses/moves camera to a world (x, z) point clicked on the BEV minimap.
   */
  focusWorldPoint(wx, wz) {
    if (this.viewMode === 'ortho-bev') {
      this.setViewMode('perspective');
    }

    if (this.navMode === 'walk') {
      const dir = new THREE.Vector3();
      this.perspCamera.getWorldDirection(dir);
      const nextPos = [wx, WALK_EYE_HEIGHT, wz];
      const nextTarget = [wx + dir.x * 4, WALK_EYE_HEIGHT + dir.y * 4, wz + dir.z * 4];
      this.animateTo(nextPos, nextTarget, 320);
    } else {
      const offset = this.perspCamera.position.clone().sub(this.orbit.target);
      // Keep a comfortable oblique framing distance if currently very far or very close
      const dist = offset.length();
      if (dist > 28) offset.multiplyScalar(18 / dist);
      const nextTarget = [wx, 1.0, wz];
      const nextPos = [wx + offset.x, Math.max(1.8, 1.0 + offset.y), wz + offset.z];
      this.animateTo(nextPos, nextTarget, 360);
    }
  }

  /**
   * Returns camera ground position, horizontal look direction, and horizontal FOV (rad) for the BEV minimap.
   */
  getMinimapPose() {
    const cam = this.activeCamera;
    const pos = cam.position;
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);

    let horizX = dir.x;
    let horizZ = dir.z;
    const hLen = Math.hypot(horizX, horizZ);

    if (hLen < 1e-3) {
      // Looking straight down: use camera up vector mapped to north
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
    };
  }

  update(dt) {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));

    // 1. Handle active smooth preset tween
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
        this.walkPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(d.y, -0.95, 0.95)), -1.35, 1.35);
        this._applyWalkOrientation();
      } else {
        this.orbit.update();
      }

      if (t >= 1) {
        this._tween = null;
      }
      return;
    }

    // 2. Keyboard WASD / Arrows movement (works in both Orbit and Walkthrough!)
    if (this.viewMode === 'perspective' && this.keys.size > 0) {
      const forward = new THREE.Vector3();
      this.perspCamera.getWorldDirection(forward);
      forward.y = 0;
      if (forward.lengthSq() < 1e-6) {
        forward.set(0, 0, -1);
      } else {
        forward.normalize();
      }
      const right = new THREE.Vector3().crossVectors(forward, THREE.Object3D.DEFAULT_UP).normalize();

      let moveF = 0;
      let moveR = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveF += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveF -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveR += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveR -= 1;

      if (moveF !== 0 || moveR !== 0) {
        const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 2.4 : 1.0;
        const baseSpeed = this.navMode === 'walk' ? 3.2 : 6.0;
        const delta = new THREE.Vector3()
          .addScaledVector(forward, moveF)
          .addScaledVector(right, moveR)
          .normalize()
          .multiplyScalar(baseSpeed * sprint * safeDt);

        this.perspCamera.position.add(delta);
        if (this.navMode === 'orbit') {
          this.orbit.target.add(delta);
        } else {
          this.perspCamera.position.y = WALK_EYE_HEIGHT;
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
      // Sync OrbitControls internal spherical cleanly without damping drift/snap
      const prevDamp = this.orbit.enableDamping;
      this.orbit.enableDamping = false;
      this.orbit.update();
      this.orbit.enableDamping = prevDamp;
    }

    this.onCameraChange();
  }

  _bindEvents() {
    // Cancel tween when user interacts manually
    this.orbit.addEventListener('start', () => {
      this._tween = null;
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

    this.domElement.addEventListener('mousedown', (e) => {
      if (this.viewMode !== 'perspective') return;

      if (e.button === 1) {
        e.preventDefault();
        this._beginPovDrag(e.clientX, e.clientY);
        return;
      }

      if (this.navMode === 'walk' && e.button === 0) {
        this._tween = null;
        this._draggingWalk = true;
        this._lastMouseX = e.clientX;
        this._lastMouseY = e.clientY;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 1 || this._draggingPov) {
        this._endPovDrag();
      }
      if (e.button === 0 || !this._draggingPov) {
        this._draggingWalk = false;
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (this.viewMode !== 'perspective') return;

      if (this._draggingPov) {
        const dx = e.clientX - this._lastMouseX;
        const dy = e.clientY - this._lastMouseY;
        this._lastMouseX = e.clientX;
        this._lastMouseY = e.clientY;
        this._updatePovDrag(dx, dy);
        return;
      }

      if (this.navMode !== 'walk') return;

      const isLocked = document.pointerLockElement === this.domElement;
      if (!isLocked && !this._draggingWalk) return;

      const dx = isLocked ? e.movementX : e.clientX - this._lastMouseX;
      const dy = isLocked ? e.movementY : e.clientY - this._lastMouseY;
      this._lastMouseX = e.clientX;
      this._lastMouseY = e.clientY;

      const sensitivity = isLocked ? 0.0022 : 0.0042;
      this.walkYaw -= dx * sensitivity;
      this.walkPitch = THREE.MathUtils.clamp(this.walkPitch - dy * sensitivity, -MAX_POV_PITCH, MAX_POV_PITCH);
      this._applyWalkOrientation();
      this.onCameraChange();
    });

    // Optional double-click pointer lock in Walkthrough mode
    this.domElement.addEventListener('dblclick', () => {
      if (this.navMode === 'walk' && this.viewMode === 'perspective') {
        if (document.pointerLockElement === this.domElement) {
          document.exitPointerLock?.();
        } else {
          this.domElement.requestPointerLock?.();
        }
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (
        ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(
          e.code
        )
      ) {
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
      this._endPovDrag();
    });
  }
}
