import * as THREE from 'three';

/**
 * Physically-based Rayleigh + Mie Atmospheric Scattering Sky Dome
 * Inspired by jeantimex/geospatial & @takram/three-atmosphere.
 *
 * Driven directly by the viewer's NOAA astronomical sun direction vector (`worldDir` & `altitudeDeg`):
 *  - Crisp Mediterranean cobalt zenith -> luminous horizon airmass scattering
 *  - Henyey-Greenstein Mie solar aureole & limb-darkened sun disk
 *  - Natural golden-hour / civil & nautical twilight extinction
 *  - High-altitude sunlit wispy cirrus layer
 *  - Procedural pinpoint night starfield when sun drops below -2.5°
 *  - Computes matching horizon aerial-perspective fog color for terrain blending
 */

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDirection;

void main() {
  vWorldDirection = normalize(position);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uSunDirection;
uniform float uSunAltitudeDeg;
uniform float uTurbidity;
uniform float uCloudOpacity;
uniform float uExposure;

varying vec3 vWorldDirection;

const float PI = 3.14159265359;
// Physical sea-level Rayleigh scattering coefficients (m^-1 scaled)
const vec3 BETA_R = vec3(5.8e-6, 13.5e-6, 33.1e-6);
const vec3 BETA_M = vec3(21e-6);

// Kasten-Young optical airmass approximation (smooth near horizon)
float opticalAirmass(float cosZenith) {
  float z = clamp(cosZenith, 0.0, 1.0);
  float zenDeg = acos(z) * 57.2957795;
  return 1.0 / (z + 0.15 * pow(max(93.885 - zenDeg, 0.6), -1.253));
}

// Rayleigh phase function
float phaseRayleigh(float cosTheta) {
  return (3.0 / (16.0 * PI)) * (1.0 + cosTheta * cosTheta);
}

// Cornette-Shanks / Henyey-Greenstein Mie phase function
float phaseMie(float cosTheta, float g) {
  float g2 = g * g;
  float num = 3.0 * (1.0 - g2) * (1.0 + cosTheta * cosTheta);
  float denom = 8.0 * PI * (2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4), 1.5);
  return num / denom;
}

// Fast 2D hash & smooth value noise for subtle high-altitude cirrus & starfield
float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float hash31(vec3 p) {
  p = fract(p * vec3(443.8975, 397.2973, 491.1871));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * noise2D(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

vec3 computeSkyRadiance(vec3 viewDir, vec3 sunDir) {
  float viewY = viewDir.y;
  float sunY = sunDir.y;

  // Clamp view above horizon for optical depth integration
  float cosViewZenith = max(viewY, 0.002);
  float viewAir = opticalAirmass(cosViewZenith);

  // Sun optical airmass (smoothly transitions through twilight)
  float sunAir = opticalAirmass(max(sunY + 0.025, 0.0));

  // Optical depth along view & sun paths (scale heights ~8km Rayleigh, ~1.2km Mie)
  float hr = 8000.0;
  float hm = 1200.0 * uTurbidity;

  vec3 tauSun = BETA_R * (hr * sunAir) + BETA_M * (hm * min(sunAir, 24.0) * 1.11);
  vec3 tauView = BETA_R * (hr * viewAir) + BETA_M * (hm * min(viewAir, 26.0) * 1.11);

  vec3 sunTransmittance = exp(-tauSun);
  vec3 viewTransmittance = exp(-tauView);

  float cosTheta = dot(viewDir, sunDir);
  float pR = phaseRayleigh(cosTheta);
  float pM = phaseMie(cosTheta, 0.78);

  // Single-scattering radiance approximation
  float daylightFactor = smoothstep(-8.0, 4.0, uSunAltitudeDeg);
  float sunIntensity = 22.0 * daylightFactor;

  vec3 scatterR = BETA_R * hr * pR;
  vec3 scatterM = BETA_M * hm * pM * 0.55;

  // In-scattering weighted by path extinction difference
  vec3 inScatter = (scatterR + scatterM) / (BETA_R * hr + BETA_M * hm + vec3(1e-5));
  vec3 skyDay = sunIntensity * sunTransmittance * (1.0 - viewTransmittance) * (inScatter * 6.2 + vec3(0.14, 0.24, 0.42) * 0.35);

  // Multi-scattering sky dome lift so zenith stays vibrant blue & shadows never crush
  float highSun = smoothstep(-2.0, 22.0, uSunAltitudeDeg);
  vec3 zenithTint = mix(vec3(0.06, 0.10, 0.22), vec3(0.16, 0.38, 0.76), highSun);
  vec3 horizonTint = mix(vec3(0.52, 0.26, 0.16), vec3(0.68, 0.80, 0.94), highSun);
  float horizonGlow = pow(1.0 - clamp(viewY, 0.0, 1.0), 3.2);
  skyDay += mix(zenithTint, horizonTint, horizonGlow) * (0.48 * daylightFactor);

  // Warm twilight belt near horizon around sun azimuth (-10° .. +8°)
  float twilightMask = smoothstep(-11.0, -1.5, uSunAltitudeDeg) * (1.0 - smoothstep(2.0, 14.0, uSunAltitudeDeg));
  float sunAzAlignment = pow(max(dot(normalize(vec3(viewDir.x, 0.0, viewDir.z)), normalize(vec3(sunDir.x, 0.0, sunDir.z))), 0.0), 2.5);
  float belt = exp(-abs(viewY) * 7.5);
  vec3 twilightGlow = mix(vec3(0.55, 0.22, 0.32), vec3(1.0, 0.48, 0.18), sunAzAlignment) * belt * twilightMask * 1.15;

  // Deep clear Mediterranean night sky
  float nightMask = 1.0 - smoothstep(-9.0, 0.5, uSunAltitudeDeg);
  vec3 nightZenith = vec3(0.012, 0.020, 0.045);
  vec3 nightHorizon = vec3(0.032, 0.048, 0.088);
  vec3 nightSky = mix(nightZenith, nightHorizon, pow(1.0 - clamp(viewY, 0.0, 1.0), 2.6)) * nightMask;

  vec3 color = skyDay + twilightGlow + nightSky;

  // Subtle sunlit high-altitude cirrus clouds above horizon
  if (viewY > 0.015 && uCloudOpacity > 0.001) {
    vec2 cloudUV = viewDir.xz / (viewY + 0.18) * 1.35;
    float c1 = fbm(cloudUV + vec2(2.3, -1.1));
    float c2 = fbm(cloudUV * 2.1 - vec2(4.1, 3.2));
    float cloudDensity = smoothstep(0.46, 0.80, c1 * 0.68 + c2 * 0.32);
    float horizonFade = smoothstep(0.015, 0.22, viewY);
    cloudDensity *= horizonFade * uCloudOpacity;

    vec3 cloudDayColor = mix(vec3(1.0, 0.62, 0.38), vec3(0.98, 0.99, 1.0), highSun);
    vec3 cloudNightColor = vec3(0.06, 0.08, 0.14);
    vec3 cloudColor = mix(cloudNightColor, cloudDayColor, daylightFactor);
    color = mix(color, cloudColor, cloudDensity * 0.42);
  }

  // Crisp solar disk + corona when sun is above horizon
  if (uSunAltitudeDeg > -0.6 && viewY > -0.02) {
    float sunVis = smoothstep(-0.6, 1.2, uSunAltitudeDeg);
    float sunDisk = smoothstep(0.99972, 0.99993, cosTheta);
    float sunHalo = pow(max(cosTheta, 0.0), 140.0) * 0.45;
    vec3 sunColor = mix(vec3(1.0, 0.45, 0.18), vec3(1.0, 0.97, 0.90), smoothstep(0.0, 18.0, uSunAltitudeDeg));
    color += sunColor * (sunDisk * 14.0 + sunHalo) * sunVis * smoothstep(-0.02, 0.01, viewY);
  }

  // Pinpoint night starfield
  if (nightMask > 0.02 && viewY > 0.03) {
    vec3 starGrid = floor(viewDir * 240.0);
    float rnd = hash31(starGrid);
    if (rnd > 0.9945) {
      vec3 cellCenter = normalize(starGrid + 0.5);
      float angDist = length(viewDir - cellCenter) * 240.0;
      float star = smoothstep(0.28, 0.02, angDist);
      float mag = mix(0.35, 1.0, fract(rnd * 173.1));
      vec3 starTint = mix(vec3(0.80, 0.88, 1.0), vec3(1.0, 0.94, 0.82), fract(rnd * 91.7));
      color += starTint * star * mag * nightMask * smoothstep(0.03, 0.25, viewY) * 1.15;
    }
  }

  // Smooth ground hemisphere blend below horizon (matches distant terrain fog)
  if (viewY < 0.0) {
    float below = clamp(-viewY * 6.0, 0.0, 1.0);
    vec3 groundDay = mix(vec3(0.36, 0.30, 0.26), vec3(0.45, 0.50, 0.44), highSun);
    vec3 groundNight = vec3(0.02, 0.026, 0.040);
    vec3 groundCol = mix(groundNight, groundDay, daylightFactor);
    color = mix(color, groundCol, smoothstep(0.0, 1.0, below));
  }

  // Filmic soft shoulder so sky never clips harshly
  color *= uExposure;
  color = color / (1.0 + color * 0.32);
  return max(color, vec3(0.0));
}

void main() {
  vec3 dir = normalize(vWorldDirection);
  vec3 sunDir = normalize(uSunDirection);
  vec3 col = computeSkyRadiance(dir, sunDir);
  gl_FragColor = vec4(col, 1.0);
}
`;

export class AtmosphericSky {
  constructor(scene) {
    this.scene = scene;
    this.visible = true;
    this.renderStyle = 'realistic';

    this.uniforms = {
      uSunDirection: { value: new THREE.Vector3(0.4, 0.7, 0.5).normalize() },
      uSunAltitudeDeg: { value: 45.0 },
      uTurbidity: { value: 1.85 },
      uCloudOpacity: { value: 0.55 },
      uExposure: { value: 1.05 },
    };

    const geo = new THREE.SphereGeometry(2800, 48, 32);
    this.material = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'atmosphericSkyDome';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
    this.scene.add(this.mesh);

    this._horizonFogColor = new THREE.Color(0xc8dcf0);
  }

  /**
   * Updates the sky dome uniforms and computes matching aerial-perspective horizon fog color.
   */
  updateSun(solarInfo) {
    if (!solarInfo) return;
    const alt = Number.isFinite(solarInfo.altitudeDeg) ? solarInfo.altitudeDeg : 35;
    const wd = solarInfo.worldDir || { x: 0.4, y: 0.7, z: 0.5 };

    this.uniforms.uSunDirection.value.set(wd.x, wd.y, wd.z).normalize();
    this.uniforms.uSunAltitudeDeg.value = alt;

    // Matching aerial perspective horizon fog color across day / golden hour / twilight / night
    const dayFog = new THREE.Color(0xc7dcf0);
    const goldenFog = new THREE.Color(0xe6bfa0);
    const twilightFog = new THREE.Color(0x3a4263);
    const nightFog = new THREE.Color(0x101726);

    if (alt > 0) {
      const t = THREE.MathUtils.clamp((alt - 1.5) / 22, 0, 1);
      this._horizonFogColor.copy(goldenFog).lerp(dayFog, t);
    } else if (alt > -8) {
      const t = THREE.MathUtils.clamp(-alt / 8, 0, 1);
      this._horizonFogColor.copy(goldenFog).lerp(twilightFog, Math.min(1, t * 1.1));
      if (t > 0.55) {
        this._horizonFogColor.lerp(nightFog, (t - 0.55) / 0.45);
      }
    } else {
      this._horizonFogColor.copy(nightFog);
    }
  }

  /**
   * Keeps the sky dome centered on the active camera so parallax is infinite.
   */
  followCamera(camera) {
    if (!camera || !this.mesh.visible) return;
    this.mesh.position.copy(camera.position);
  }

  getHorizonFogColor() {
    return this._horizonFogColor;
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    this._syncVisibility();
  }

  setRenderStyle(style) {
    this.renderStyle = style || 'realistic';
    this._syncVisibility();
  }

  _syncVisibility() {
    this.mesh.visible = this.visible && this.renderStyle === 'realistic';
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
