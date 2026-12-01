import * as THREE from 'three';

/**
 * Generates a realistic procedural sky-to-ground equirectangular environment texture
 * and compiles it via PMREMGenerator for physical reflections & ambient bounce.
 */
function buildProceduralSkyEnv(renderer) {
  const width = 512;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Vertical sky + horizon + warm limestone ground gradient
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0.0, '#4f82bd');   // deep azure zenith
  grad.addColorStop(0.28, '#8bb8e0');  // mid sky
  grad.addColorStop(0.47, '#e8eff5');  // bright horizon mist
  grad.addColorStop(0.50, '#f5f1e8');  // horizon warm glow
  grad.addColorStop(0.55, '#cfc5b4');  // warm architectural ground bounce
  grad.addColorStop(1.0, '#8c8375');   // nadir

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Soft sun disk glow in sky for glass specular highlights
  const sunGrad = ctx.createRadialGradient(width * 0.32, height * 0.28, 2, width * 0.32, height * 0.28, 65);
  sunGrad.addColorStop(0.0, 'rgba(255, 252, 240, 0.95)');
  sunGrad.addColorStop(0.3, 'rgba(255, 244, 218, 0.45)');
  sunGrad.addColorStop(1.0, 'rgba(255, 244, 218, 0.0)');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, 0, width, height);

  const eqTex = new THREE.CanvasTexture(canvas);
  eqTex.mapping = THREE.EquirectangularReflectionMapping;
  eqTex.colorSpace = THREE.SRGBColorSpace;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromEquirectangular(eqTex);

  eqTex.dispose();
  pmrem.dispose();

  return envRT.texture;
}

export class LightingSystem {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;

    this.enabled = true;
    this.shadowsEnabled = true;
    this.interiorLightsEnabled = true;
    this.sunTime = 10.5;       // 6.5 .. 18.5
    this.sunAzimuth = 135;     // degrees
    this.renderMode = 'realistic';

    this.envTexture = buildProceduralSkyEnv(renderer);
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.65;

    // Sky & fog defaults (smooth linear horizon blend so yard melts cleanly into sky)
    this.realisticBg = new THREE.Color(0xdbe6f0);
    this.sketchBg = new THREE.Color(0xf5f6f8);
    this.criticBg = new THREE.Color(0xffffff);
    this.realisticFog = new THREE.Fog(0xdbe6f0, 36, 118);

    this.root = new THREE.Group();
    this.root.name = 'lightingRoot';
    this.scene.add(this.root);

    // Primary Sun Directional Light
    this.sunLight = new THREE.DirectionalLight(0xfff8eb, 2.2);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.025;
    this.sunLight.shadow.camera.near = 1.0;
    this.sunLight.shadow.camera.far = 90.0;
    this.root.add(this.sunLight);
    this.root.add(this.sunLight.target);

    // Hemisphere Sky/Ground Ambient Bounce
    this.hemiLight = new THREE.HemisphereLight(0xd9ebff, 0xcabca6, 0.85);
    this.root.add(this.hemiLight);

    // Soft Opposite Cool Fill Light (no shadows, adds crisp facade depth)
    this.fillLight = new THREE.DirectionalLight(0xcfe0f5, 0.42);
    this.fillLight.position.set(-18, 12, -14);
    this.root.add(this.fillLight);

    // Flat Ambient used when user switches Lighting OFF in realistic mode
    this.flatAmbient = new THREE.AmbientLight(0xffffff, 1.45);
    this.flatAmbient.visible = false;
    this.root.add(this.flatAmbient);

    // Interior warm room lights container
    this.interiorGroup = new THREE.Group();
    this.interiorGroup.name = 'interiorLights';
    this.root.add(this.interiorGroup);

    this.updateSun();
    this.applyState();
  }

  /**
   * Fits shadow frustum tightly around the house world bounds & spawns warm interior room lights.
   */
  configureForPlan(planData) {
    const wb = planData?.meta?.planImage?.worldBounds || {
      minX: -12,
      maxX: 12,
      minZ: -10,
      maxZ: 10,
    };
    const cx = (wb.minX + wb.maxX) * 0.5;
    const cz = (wb.minZ + wb.maxZ) * 0.5;
    const halfSpan = Math.max(wb.maxX - wb.minX, wb.maxZ - wb.minZ) * 0.65 + 4.0;

    this.sunCenter = new THREE.Vector3(cx, 0, cz);
    this.sunLight.target.position.copy(this.sunCenter);

    const sc = this.sunLight.shadow.camera;
    sc.left = -halfSpan;
    sc.right = halfSpan;
    sc.top = halfSpan;
    sc.bottom = -halfSpan;
    sc.near = 2.0;
    sc.far = halfSpan * 4.5 + 30.0;
    sc.updateProjectionMatrix();

    // Rebuild warm interior lights from room centers
    while (this.interiorGroup.children.length > 0) {
      this.interiorGroup.remove(this.interiorGroup.children[0]);
    }

    const ceilingY = (planData?.meta?.ceilingHeight ?? 3.0) - 0.35;
    const rooms = (planData?.rooms || []).filter((r) => {
      const mat = r.floorMaterial || '';
      return mat !== 'stone_patio' && mat !== 'grass' && Array.isArray(r.center);
    });

    // Pick up to 6 largest indoor rooms so lighting stays balanced & 60fps
    const sorted = [...rooms].sort((a, b) => (b.areaSqm || 0) - (a.areaSqm || 0)).slice(0, 6);
    for (const room of sorted) {
      const [rx, rz] = room.center;
      const pt = new THREE.PointLight(0xffefd6, 2.4, 11.0, 1.8);
      pt.position.set(rx, ceilingY, rz);
      pt.castShadow = false;
      this.interiorGroup.add(pt);
    }

    this.updateSun();
    this.applyState();
  }

  setSunTime(hour) {
    this.sunTime = Math.min(18.5, Math.max(6.5, Number(hour)));
    this.updateSun();
  }

  setSunAzimuth(degrees) {
    this.sunAzimuth = ((Number(degrees) % 360) + 360) % 360;
    this.updateSun();
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.applyState();
  }

  setShadowsEnabled(enabled) {
    this.shadowsEnabled = Boolean(enabled);
    this.applyState();
  }

  setInteriorLightsEnabled(enabled) {
    this.interiorLightsEnabled = Boolean(enabled);
    this.applyState();
  }

  setRenderMode(mode) {
    this.renderMode = mode;
    this.applyState();
  }

  updateSun() {
    // Map time 6.0..19.0 to solar elevation curve (peak ~66° at 12:30)
    const normalized = (this.sunTime - 6.0) / 13.0; // 0..1
    const sinElev = Math.max(0.14, Math.sin(normalized * Math.PI));
    const elevationRad = Math.asin(Math.min(0.92, sinElev * 0.92));
    const azimuthRad = THREE.MathUtils.degToRad(this.sunAzimuth);

    const dist = 34;
    const horiz = dist * Math.cos(elevationRad);
    const center = this.sunCenter || new THREE.Vector3(0, 0, 0);

    const sx = center.x + horiz * Math.sin(azimuthRad);
    const sy = dist * Math.sin(elevationRad);
    const sz = center.z + horiz * Math.cos(azimuthRad);

    this.sunLight.position.set(sx, sy, sz);
    this.fillLight.position.set(center.x - horiz * 0.7 * Math.sin(azimuthRad), Math.max(10, sy * 0.6), center.z - horiz * 0.7 * Math.cos(azimuthRad));

    // Warm golden color at low sun, crisp daylight at noon
    const warmth = Math.max(0, 1 - (sinElev - 0.14) / 0.55);
    const sunColor = new THREE.Color().setRGB(
      1.0,
      THREE.MathUtils.lerp(0.975, 0.82, warmth),
      THREE.MathUtils.lerp(0.935, 0.64, warmth)
    );
    this.sunLight.color.copy(sunColor);
    this.sunLight.intensity = THREE.MathUtils.lerp(2.35, 1.55, warmth);

    // Subtle sky tint adaptation
    this.realisticBg.setRGB(
      THREE.MathUtils.lerp(0.84, 0.91, warmth),
      THREE.MathUtils.lerp(0.89, 0.85, warmth),
      THREE.MathUtils.lerp(0.94, 0.80, warmth)
    );
    this.realisticFog.color.copy(this.realisticBg);

    if (this.renderMode === 'realistic') {
      this.scene.background = this.realisticBg;
    }
  }

  applyState() {
    if (this.renderMode === 'critic-mask') {
      this.scene.background = this.criticBg;
      this.scene.fog = null;
      this.scene.environment = null;
      this.renderer.shadowMap.enabled = false;
      this.renderer.toneMapping = THREE.NoToneMapping;
      this.sunLight.visible = false;
      this.hemiLight.visible = false;
      this.fillLight.visible = false;
      this.flatAmbient.visible = false;
      this.interiorGroup.visible = false;
      return;
    }

    if (this.renderMode === 'sketch') {
      this.scene.background = this.sketchBg;
      this.scene.fog = null;
      this.scene.environment = null;
      this.renderer.shadowMap.enabled = false;
      this.renderer.toneMapping = THREE.NoToneMapping;
      this.sunLight.visible = false;
      this.hemiLight.visible = false;
      this.fillLight.visible = false;
      this.flatAmbient.visible = false;
      this.interiorGroup.visible = false;
      return;
    }

    // Realistic mode
    this.scene.background = this.realisticBg;
    this.scene.fog = this.realisticFog;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;

    if (this.enabled) {
      this.scene.environment = this.envTexture;
      this.scene.environmentIntensity = 0.65;
      this.sunLight.visible = true;
      this.sunLight.castShadow = this.shadowsEnabled;
      this.hemiLight.visible = true;
      this.fillLight.visible = true;
      this.flatAmbient.visible = false;
      this.interiorGroup.visible = this.interiorLightsEnabled;
      this.renderer.shadowMap.enabled = this.shadowsEnabled;
    } else {
      // Lighting Off in Realistic Mode -> clean unshadowed even illumination
      this.scene.environment = null;
      this.sunLight.visible = false;
      this.sunLight.castShadow = false;
      this.hemiLight.visible = false;
      this.fillLight.visible = false;
      this.flatAmbient.visible = true;
      this.interiorGroup.visible = false;
      this.renderer.shadowMap.enabled = false;
    }
  }
}
