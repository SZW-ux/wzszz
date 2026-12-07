import * as THREE from 'three';

// 天气系统：四种球场天气，全部数值都做平滑过渡，不会突然闪一下。
// 雨雪粒子挂在 GPU 上，用时间取模循环下落，并跟随镜头注视点移动。
// 物理不受天气影响（保持手感一致），只改变天空、雾、光照、草地和可见粒子。

const TRANSITION = 2.6; // 天气过渡秒数

const DEFS = {
  sunny: {
    label: '晴天',
    sky: 0x9fc6e8, fog: 0x9fc6e8, fogNear: 190, fogFar: 350,
    hemiSky: 0xcfe6ff, hemiGround: 0x3f6b2a, hemi: 0.42,
    ambient: 0.48, sunColor: 0xfff4dc, sun: 1.0, fillColor: 0xdfe9ff, fill: 0.16,
    wet: 0, snow: 0, rainAlpha: 0, snowAlpha: 0,
  },
  cloudy: {
    label: '多云',
    sky: 0x9ba9b4, fog: 0x9ba9b4, fogNear: 160, fogFar: 310,
    hemiSky: 0xbccbd6, hemiGround: 0x3a5a33, hemi: 0.6,
    ambient: 0.58, sunColor: 0xd9e0e6, sun: 0.46, fillColor: 0xc9d6e2, fill: 0.22,
    wet: 0.12, snow: 0, rainAlpha: 0, snowAlpha: 0,
  },
  rain: {
    label: '下雨',
    sky: 0x6d7f8a, fog: 0x73858f, fogNear: 110, fogFar: 265,
    hemiSky: 0xa2b2bf, hemiGround: 0x2d4a2c, hemi: 0.5,
    ambient: 0.44, sunColor: 0xb9c7d1, sun: 0.24, fillColor: 0xb6cad8, fill: 0.3,
    wet: 0.85, snow: 0, rainAlpha: 0.62, snowAlpha: 0,
  },
  snow: {
    label: '下雪',
    sky: 0xb9c8d3, fog: 0xc4d2da, fogNear: 95, fogFar: 240,
    hemiSky: 0xeaf2f8, hemiGround: 0x6b7966, hemi: 0.72,
    ambient: 0.7, sunColor: 0xf2f6ff, sun: 0.56, fillColor: 0xe4edf6, fill: 0.24,
    wet: 0.1, snow: 1, rainAlpha: 0, snowAlpha: 0.9,
  },
};

function prepare(def) {
  return {
    ...def,
    skyColor: new THREE.Color(def.sky),
    fogColor: new THREE.Color(def.fog),
    hemiSkyColor: new THREE.Color(def.hemiSky),
    hemiGroundColor: new THREE.Color(def.hemiGround),
    sunColorObj: new THREE.Color(def.sunColor),
    fillColorObj: new THREE.Color(def.fillColor),
  };
}

export const WEATHERS = Object.fromEntries(
  Object.entries(DEFS).map(([id, def]) => [id, prepare(def)])
);
export const WEATHER_IDS = Object.keys(WEATHERS);
export const weatherLabel = (id) => WEATHERS[id]?.label ?? '晴天';

// 随机换一种天气，避免连续两次相同
export function randomWeatherId(current) {
  const choices = WEATHER_IDS.filter((id) => id !== current);
  return choices[Math.floor(Math.random() * choices.length)];
}

const PARTICLES = {
  rain: { count: 2200, areaX: 170, areaZ: 170, height: 28, speed: 27, sway: 0.35, size: 22, color: 0xd4e6ff },
  snow: { count: 1300, areaX: 170, areaZ: 170, height: 28, speed: 3.6, sway: 2.1, size: 8, color: 0xffffff },
};

function createPrecipitation(kind) {
  const cfg = PARTICLES[kind];
  const positions = new Float32Array(cfg.count * 3);
  const seeds = new Float32Array(cfg.count);
  const scales = new Float32Array(cfg.count);
  for (let i = 0; i < cfg.count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * cfg.areaX;
    positions[i * 3 + 1] = Math.random() * cfg.height;
    positions[i * 3 + 2] = (Math.random() - 0.5) * cfg.areaZ;
    seeds[i] = Math.random();
    scales[i] = 0.72 + Math.random() * 0.62;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geometry.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));

  const uniforms = {
    uTime: { value: 0 },
    uFocus: { value: new THREE.Vector2() },
    uColor: { value: new THREE.Color(cfg.color) },
    uAlpha: { value: 0 },
    uPixelRatio: { value: 1 },
    uSpeed: { value: cfg.speed },
    uSway: { value: cfg.sway },
    uSize: { value: cfg.size },
    uHeight: { value: cfg.height },
  };

  // 雨画成短竖线，雪画成柔边圆点；都是屏幕对齐的点精灵，像素风更统一
  const fragment = kind === 'rain'
    ? `
      uniform vec3 uColor;
      uniform float uAlpha;
      void main() {
        float dx = abs(gl_PointCoord.x - 0.5);
        if (dx > 0.12) discard;
        float fade = smoothstep(0.0, 0.16, gl_PointCoord.y) * smoothstep(1.0, 0.66, gl_PointCoord.y);
        gl_FragColor = vec4(uColor, uAlpha * fade);
      }`
    : `
      uniform vec3 uColor;
      uniform float uAlpha;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float fade = smoothstep(0.5, 0.12, d);
        gl_FragColor = vec4(uColor, uAlpha * fade);
      }`;

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      uniform float uTime;
      uniform vec2 uFocus;
      uniform float uSpeed;
      uniform float uSway;
      uniform float uSize;
      uniform float uHeight;
      uniform float uPixelRatio;
      attribute float aSeed;
      attribute float aScale;
      void main() {
        vec3 p = position;
        float speed = uSpeed * (0.78 + aSeed * 0.44);
        p.y = mod(p.y - uTime * speed, uHeight);
        p.x += sin(uTime * (0.9 + aSeed * 1.6) + aSeed * 31.4) * uSway;
        p.z += cos(uTime * (0.7 + aSeed * 1.3) + aSeed * 17.7) * uSway;
        p.x += uFocus.x;
        p.z += uFocus.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = uSize * aScale * uPixelRatio;
      }`,
    fragmentShader: fragment,
    transparent: true,
    depthWrite: false,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false; // 顶点在 shader 里平移到注视点，包围盒不再代表真实位置
  points.renderOrder = 4;
  return { points, uniforms };
}

const COLOR_KEYS = ['skyColor', 'fogColor', 'hemiSkyColor', 'hemiGroundColor', 'sunColorObj', 'fillColorObj'];
const NUM_KEYS = [
  'fogNear', 'fogFar', 'hemi', 'ambient', 'sun', 'fill',
  'wet', 'snow', 'rainAlpha', 'snowAlpha',
];

function cloneState(src) {
  const out = {};
  for (const key of COLOR_KEYS) out[key] = src[key].clone();
  for (const key of NUM_KEYS) out[key] = src[key];
  return out;
}

function makeState() {
  const out = {};
  for (const key of COLOR_KEYS) out[key] = new THREE.Color();
  for (const key of NUM_KEYS) out[key] = 0;
  return out;
}

export function createWeatherSystem(scene, lights) {
  const rain = createPrecipitation('rain');
  const snow = createPrecipitation('snow');
  scene.add(rain.points, snow.points);

  const current = makeState();
  let from = cloneState(WEATHERS.sunny);
  let to = WEATHERS.sunny;
  let blend = 1;
  let currentId = 'sunny';

  const mixInto = (out, a, b, t) => {
    for (const key of COLOR_KEYS) out[key].copy(a[key]).lerp(b[key], t);
    for (const key of NUM_KEYS) out[key] = THREE.MathUtils.lerp(a[key], b[key], t);
  };

  function apply() {
    scene.background.copy(current.skyColor);
    scene.fog.color.copy(current.fogColor);
    scene.fog.near = current.fogNear;
    scene.fog.far = current.fogFar;
    lights.hemi.color.copy(current.hemiSkyColor);
    lights.hemi.groundColor.copy(current.hemiGroundColor);
    lights.hemi.intensity = current.hemi;
    lights.ambient.intensity = current.ambient;
    lights.sun.color.copy(current.sunColorObj);
    lights.sun.intensity = current.sun;
    lights.fill.color.copy(current.fillColorObj);
    lights.fill.intensity = current.fill;
    rain.uniforms.uAlpha.value = current.rainAlpha;
    snow.uniforms.uAlpha.value = current.snowAlpha;
  }

  mixInto(current, from, to, 1);
  apply();

  function setWeather(id, instant = false) {
    if (!WEATHERS[id]) return false;
    if (id === currentId && !instant) return false;
    from = cloneState(current);
    to = WEATHERS[id];
    currentId = id;
    blend = instant ? 1 : 0;
    if (instant) {
      mixInto(current, from, to, 1);
      apply();
    }
    return true;
  }

  function update(dt, focusX, focusZ, pixelRatio = 1) {
    rain.uniforms.uTime.value += dt;
    snow.uniforms.uTime.value += dt;
    rain.uniforms.uFocus.value.set(focusX, focusZ);
    snow.uniforms.uFocus.value.set(focusX, focusZ);
    rain.uniforms.uPixelRatio.value = pixelRatio;
    snow.uniforms.uPixelRatio.value = pixelRatio;
    if (blend < 1) {
      blend = Math.min(1, blend + dt / TRANSITION);
      const t = blend * blend * (3 - 2 * blend);
      mixInto(current, from, to, t);
      apply();
    }
    return { wet: current.wet, snow: current.snow };
  }

  return {
    setWeather,
    update,
    get id() { return currentId; },
    get label() { return weatherLabel(currentId); },
    get transitioning() { return blend < 1; },
  };
}
