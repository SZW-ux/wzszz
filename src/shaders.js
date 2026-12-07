import * as THREE from 'three';

// 全场景共用的时间 uniform，草皮风吹动画靠它推进；uWet/uSnow 由天气系统驱动
export const grassUniforms = {
  uGrassTime: { value: 0 },
  uWet: { value: 0 },
  uSnow: { value: 0 },
};

export function updateShaderTime(time) {
  grassUniforms.uGrassTime.value = time;
}

// 草皮着色器：保留 Lambert 的光照和阴影，只在贴图颜色上叠一层流动的风纹。
// 用局部坐标做波纹，所以球场旋转后方向依旧稳定。
export function applyGrassShader(material) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGrassTime = grassUniforms.uGrassTime;
    shader.uniforms.uWet = grassUniforms.uWet;
    shader.uniforms.uSnow = grassUniforms.uSnow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGrassUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGrassUv = position.xy;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uGrassTime;\nuniform float uWet;\nuniform float uSnow;\nvarying vec2 vGrassUv;'
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float wind = sin(vGrassUv.x * 0.42 + vGrassUv.y * 0.16 - uGrassTime * 1.45);
        float ripple = sin(vGrassUv.y * 0.72 - vGrassUv.x * 0.24 + uGrassTime * 0.95);
        float shade = 0.935 + wind * 0.05 + ripple * 0.025;
        diffuseColor.rgb *= shade;
        // 雨天草地湿暗，雪天覆上一层浅白，条纹另由 setPitchWeather 减淡
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.66, 0.72, 0.76), uWet);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.81, 0.85, 0.88), uSnow * 0.74);`
      );
  };
  material.needsUpdate = true;
  return material;
}

// 卡通边缘光：在 Lambert 最终颜色上按视线与法线夹角补一圈亮边。
// 依然是真实受光的材质，阴影和贴图都不丢。
export function applyToonShader(material, rimColor = 0xfff1b8, strength = 0.34, quantize = 0.82) {
  const color = new THREE.Color(rimColor);
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vToonNormal;\nvarying vec3 vToonView;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vToonNormal = normalize(normalMatrix * normal);
        vToonView = -mvPosition.xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vToonNormal;
        varying vec3 vToonView;
        uniform vec3 uRimColor;
        uniform float uRimStrength;
        uniform float uToonQuant;`
      )
      .replace(
        '#include <dithering_fragment>',
        `// 把亮度压成 4 档，保留贴图色相，得到真正分档的卡通明暗
        float lum = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        float stepped = floor(lum * 4.0 + 0.5) / 4.0;
        stepped = max(stepped, 0.16);
        gl_FragColor.rgb *= mix(1.0, stepped / max(lum, 0.001), uToonQuant);
        float facing = clamp(dot(normalize(vToonNormal), normalize(vToonView)), 0.0, 1.0);
        float rim = pow(1.0 - facing, 2.4);
        gl_FragColor.rgb += uRimColor * rim * uRimStrength;
        #include <dithering_fragment>`
      );
    shader.uniforms.uRimColor = { value: color };
    shader.uniforms.uRimStrength = { value: strength };
    shader.uniforms.uToonQuant = { value: quantize };
  };
  material.needsUpdate = true;
  return material;
}

// 反向外壳描边：把同一几何体稍微放大、只渲染背面，就能得到一圈干净的轮廓。
// 作为子网格挂上去，关节转动时描边会自然跟着动。
export function addOutline(mesh, scale = 1.055, color = 0x0a1408) {
  const outline = new THREE.Mesh(
    mesh.geometry,
    new THREE.MeshBasicMaterial({ color, side: THREE.BackSide })
  );
  outline.scale.setScalar(scale);
  outline.castShadow = false;
  outline.receiveShadow = false;
  outline.renderOrder = -1;
  mesh.add(outline);
  return outline;
}

// 观众看台着色器：用实例座位坐标在 GPU 上推一道人浪，比每帧改几千个矩阵便宜。
// 头部材质额外做零星相机闪光：伪随机命中时把颜色混向纯白。
export function applyCrowdShader(material, isHead = false) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCrowdTime = grassUniforms.uGrassTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uCrowdTime;\nvarying vec3 vCrowdSeat;'
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 seatPos = instanceMatrix[3].xyz;
        vCrowdSeat = seatPos;
        float wave = sin(seatPos.z * 0.085 + seatPos.x * 0.035 - uCrowdTime * 2.1);
        transformed.y += smoothstep(0.55, 1.0, wave) * 0.34;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uCrowdTime;\nvarying vec3 vCrowdSeat;'
      );
    if (isHead) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `float seed = dot(vCrowdSeat.xz, vec2(12.9898, 78.233));
        float h = fract(sin(seed + floor(uCrowdTime * 4.0) * 17.13) * 43758.5453);
        float flash = smoothstep(0.995, 0.999, h) * (0.6 + 0.4 * sin(uCrowdTime * 24.0));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), flash * 0.92);
        #include <dithering_fragment>`
      );
    }
  };
  material.needsUpdate = true;
  return material;
}

// 球飞行拖尾材质：在顶点阶段把球沿速度方向拉长，片元用边缘光做渐隐。
// uSpeed 由球速实时驱动，所以慢速滚动时完全看不出异样。
export function createTrailMaterial(hex = 0xffffff) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(hex) },
      uAlpha: { value: 0 },
      uSpeed: { value: 0 },
      uDir: { value: new THREE.Vector3(0, 0, 1) },
    },
    vertexShader: `
      uniform float uSpeed;
      uniform vec3 uDir;
      varying vec3 vTrailNormal;
      varying vec3 vTrailView;
      void main() {
        vec3 p = position;
        float along = dot(p, uDir);
        p += uDir * along * uSpeed * 0.9;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vTrailNormal = normalize(normalMatrix * normal);
        vTrailView = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uAlpha;
      varying vec3 vTrailNormal;
      varying vec3 vTrailView;
      void main() {
        float fres = pow(1.0 - clamp(dot(normalize(vTrailNormal), normalize(vTrailView)), 0.0, 1.0), 1.6);
        float a = uAlpha * (0.28 + fres * 0.72);
        gl_FragColor = vec4(uColor * (0.85 + fres * 0.5), a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
