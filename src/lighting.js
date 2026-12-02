import * as THREE from 'three';
import { DEFAULT_SITE, computeSolarPosition, parseIsoDate, formatIsoDate } from './solar.js';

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

function getTodayIsoDate() {
  const now = new Date();
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export class LightingSystem {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;

    this.enabled = true;
    this.shadowsEnabled = true;
    this.interiorLightsEnabled = true;
    this.renderMode = 'realistic';
    this.worldMode = 'real-world'; // 'real-world' | 'google-3d-tiles' | 'lawn'

    this.site = { ...DEFAULT_SITE };
    this.sunDate = getTodayIsoDate();
    this.sunTime = 10.5; // local hours 0..24
    this.solarInfo = null;

    this.envTexture = buildProceduralSkyEnv(renderer);
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.65;

    // Sky & fog defaults (lawn uses near horizon fade; real-world uses far atmospheric aerial perspective)
    this.realisticBg = new THREE.Color(0xdbe6f0);
    this.sketchBg = new THREE.Color(0xf5f6f8);
    this.criticBg = new THREE.Color(0xffffff);
    this.lawnFog = new THREE.Fog(0xdbe6f0, 36, 118);
    this.worldFog = new THREE.FogExp2(0xdbe6f0, 0.00045);
    this.realisticFog = this.worldFog;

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
    this._interiorLights = [];

    this.updateSun();
    this.applyState();
  }

  /**
   * Fits shadow frustum tightly around the house world bounds, reads meta.site,
   * and spawns warm interior room lights.
   */
  configureForPlan(planData) {
    const siteMeta = planData?.meta?.site;
    this.site = {
      lat: Number.isFinite(siteMeta?.lat) ? Number(siteMeta.lat) : DEFAULT_SITE.lat,
      lon: Number.isFinite(siteMeta?.lon) ? Number(siteMeta.lon) : DEFAULT_SITE.lon,
      northAngleDeg: Number.isFinite(siteMeta?.northAngleDeg)
        ? Number(siteMeta.northAngleDeg)
        : DEFAULT_SITE.northAngleDeg,
      timezone: siteMeta?.timezone || DEFAULT_SITE.timezone,
      locationLabel: siteMeta?.locationLabel || DEFAULT_SITE.locationLabel,
    };

    const wb = planData?.meta?.planImage?.worldBounds || {
      minX: -12,
      maxX: 12,
      minZ: -10,
      maxZ: 10,
    };
    // Center shadow box on Helka 297 parcel centroid with ±42m frustum so South (298) & North (296)
    // 2-story neighbor houses cast full unclipped winter/summer shadows across our yard & house.
    const halfSpan = Math.max(42.0, Math.max(wb.maxX - wb.minX, wb.maxZ - wb.minZ) * 0.65 + 4.0);

    this.sunCenter = new THREE.Vector3(0.5, 0, 0.2);
    this.sunLight.target.position.copy(this.sunCenter);

    const sc = this.sunLight.shadow.camera;
    sc.left = -halfSpan;
    sc.right = halfSpan;
    sc.top = halfSpan;
    sc.bottom = -halfSpan;
    sc.near = 2.0;
    sc.far = 165.0;
    sc.updateProjectionMatrix();

    // Rebuild warm interior lights from room centers
    while (this.interiorGroup.children.length > 0) {
      this.interiorGroup.remove(this.interiorGroup.children[0]);
    }
    this._interiorLights = [];

    const ceilingY = (planData?.meta?.ceilingHeight ?? 3.0) - 0.35;
    const rooms = (planData?.rooms || []).filter((r) => {
      const mat = r.floorMaterial || '';
      return mat !== 'stone_patio' && mat !== 'grass' && Array.isArray(r.center);
    });

    // Pick up to 6 largest indoor rooms so lighting stays balanced & 60fps
    const sorted = [...rooms].sort((a, b) => (b.areaSqm || 0) - (a.areaSqm || 0)).slice(0, 6);
    for (const room of sorted) {
      const [rx, rz] = room.center;
      const pt = new THREE.PointLight(0xffefd6, 2.4, 12.0, 1.75);
      pt.position.set(rx, ceilingY, rz);
      pt.castShadow = false;
      this.interiorGroup.add(pt);
      this._interiorLights.push(pt);
    }

    this.updateSun();
    this.applyState();
  }

  setSunDate(isoDate) {
    const parsed = parseIsoDate(isoDate);
    this.sunDate = formatIsoDate(parsed.year, parsed.month, parsed.day);
    this.updateSun();
    this.applyState();
  }

  setSunTime(hour) {
    this.sunTime = Math.min(23.99, Math.max(0, Number(hour) || 0));
    this.updateSun();
    this.applyState();
  }

  getSolarInfo() {
    if (!this.solarInfo) this.updateSun();
    return { ...this.solarInfo, locationLabel: this.site.locationLabel };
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

  setWorldMode(mode) {
    this.worldMode = mode || 'real-world';
    this.realisticFog = this.worldMode === 'lawn' ? this.lawnFog : this.worldFog;
    this.applyState();
  }

  updateSun() {
    this.solarInfo = computeSolarPosition({
      lat: this.site.lat,
      lon: this.site.lon,
      northAngleDeg: this.site.northAngleDeg,
      timezone: this.site.timezone,
      date: this.sunDate,
      timeHours: this.sunTime,
    });

    const { altitudeDeg, worldDir } = this.solarInfo;
    const center = this.sunCenter || new THREE.Vector3(0.5, 0, 0.2);
    const dist = 68;

    // Position directional sun light accurately from astronomical worldDir
    const clampedY = Math.max(0.02, worldDir.y);
    this.sunLight.position.set(
      center.x + worldDir.x * dist,
      clampedY * dist,
      center.z + worldDir.z * dist
    );
    this.fillLight.position.set(
      center.x - worldDir.x * dist * 0.7,
      Math.max(10, clampedY * dist * 0.6),
      center.z - worldDir.z * dist * 0.7
    );

    // Smooth atmospheric color, sky, hemisphere, and interior light response across daylight/golden-hour/twilight/night
    const dayColor = new THREE.Color(0xdbe6f0);
    const goldenSky = new THREE.Color(0xe6ccb8);
    const twilightSky = new THREE.Color(0x2d3b59);
    const nightSky = new THREE.Color(0x111827);

    if (altitudeDeg > 0) {
      // Daylight (0°..90°)
      const tHigh = THREE.MathUtils.clamp((altitudeDeg - 2) / 26, 0, 1); // 0 = horizon/golden, 1 = crisp midday
      const sunFade = THREE.MathUtils.clamp(altitudeDeg / 5.0, 0, 1);

      this.sunLight.color.setRGB(
        1.0,
        THREE.MathUtils.lerp(0.72, 0.975, tHigh),
        THREE.MathUtils.lerp(0.46, 0.94, tHigh)
      );
      this.sunLight.intensity = THREE.MathUtils.lerp(0.5, 2.4, tHigh) * sunFade;

      this.realisticBg.copy(goldenSky).lerp(dayColor, tHigh);
      this.hemiLight.color.setRGB(
        THREE.MathUtils.lerp(0.95, 0.85, tHigh),
        THREE.MathUtils.lerp(0.84, 0.92, tHigh),
        THREE.MathUtils.lerp(0.76, 1.0, tHigh)
      );
      this.hemiLight.groundColor.setHex(0xcabca6);
      this.hemiLight.intensity = THREE.MathUtils.lerp(0.55, 0.88, tHigh);
      this.fillLight.intensity = THREE.MathUtils.lerp(0.18, 0.44, tHigh);
      this._targetEnvIntensity = THREE.MathUtils.lerp(0.35, 0.68, tHigh);
      this._targetInteriorIntensity = THREE.MathUtils.lerp(3.4, 2.2, tHigh);
    } else if (altitudeDeg > -8) {
      // Civil & early nautical twilight (0°..-8°)
      const tTw = THREE.MathUtils.clamp(-altitudeDeg / 8, 0, 1); // 0 = sunset, 1 = deep dusk
      this.sunLight.intensity = 0;
      this.realisticBg.copy(goldenSky).lerp(twilightSky, Math.min(1, tTw * 1.15));
      if (tTw > 0.6) {
        this.realisticBg.lerp(nightSky, (tTw - 0.6) / 0.4);
      }
      this.hemiLight.color.setHex(0x6c82b0);
      this.hemiLight.groundColor.setHex(0x2c303a);
      this.hemiLight.intensity = THREE.MathUtils.lerp(0.48, 0.28, tTw);
      this.fillLight.intensity = THREE.MathUtils.lerp(0.14, 0.05, tTw);
      this._targetEnvIntensity = THREE.MathUtils.lerp(0.28, 0.14, tTw);
      this._targetInteriorIntensity = THREE.MathUtils.lerp(3.6, 4.4, tTw);
    } else {
      // Night (<= -8°)
      this.sunLight.intensity = 0;
      this.realisticBg.copy(nightSky);
      this.hemiLight.color.setHex(0x5d76a8);
      this.hemiLight.groundColor.setHex(0x1f2430);
      this.hemiLight.intensity = 0.26;
      this.fillLight.intensity = 0.05;
      this._targetEnvIntensity = 0.12;
      this._targetInteriorIntensity = 4.6;
    }

    for (const pt of this._interiorLights) {
      pt.intensity = this._targetInteriorIntensity;
    }

    this.lawnFog.color.copy(this.realisticBg);
    this.worldFog.color.copy(this.realisticBg);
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

    const sunAboveHorizon = (this.solarInfo?.altitudeDeg ?? 30) > 0.4;

    if (this.enabled) {
      this.scene.environment = this.envTexture;
      this.scene.environmentIntensity = this._targetEnvIntensity ?? 0.65;
      this.sunLight.visible = sunAboveHorizon;
      this.sunLight.castShadow = this.shadowsEnabled && sunAboveHorizon;
      this.hemiLight.visible = true;
      this.fillLight.visible = true;
      this.flatAmbient.visible = false;
      this.interiorGroup.visible = this.interiorLightsEnabled;
      this.renderer.shadowMap.enabled = this.shadowsEnabled;
    } else {
      // Lighting Off in Realistic Mode -> clean unshadowed even illumination
      this.scene.background = new THREE.Color(0xdbe6f0);
      this.realisticFog.color.setHex(0xdbe6f0);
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
