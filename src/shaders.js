import * as THREE from 'three';

// 全场景共用的时间 uniform，草皮风吹动画靠它推进
export const grassUniforms = { uGrassTime: { value: 0 } };

export function updateShaderTime(time) {
  grassUniforms.uGrassTime.value = time;
}

// 草皮着色器：保留 Lambert 的光照和阴影，只在贴图颜色上叠一层流动的风纹。
// 用局部坐标做波纹，所以球场旋转后方向依旧稳定。
export function applyGrassShader(material) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGrassTime = grassUniforms.uGrassTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGrassUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGrassUv = position.xy;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uGrassTime;\nvarying vec2 vGrassUv;'
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float wind = sin(vGrassUv.x * 0.42 + vGrassUv.y * 0.16 - uGrassTime * 1.45);
        float ripple = sin(vGrassUv.y * 0.72 - vGrassUv.x * 0.24 + uGrassTime * 0.95);
        float shade = 0.935 + wind * 0.05 + ripple * 0.025;
        diffuseColor.rgb *= shade;`
      );
  };
  material.needsUpdate = true;
  return material;
}

// 卡通边缘光：在 Lambert 最终颜色上按视线与法线夹角补一圈亮边。
// 依然是真实受光的材质，阴影和贴图都不丢。
export function applyToonShader(material, rimColor = 0xfff1b8, strength = 0.34) {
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
        uniform float uRimStrength;`
      )
      .replace(
        '#include <dithering_fragment>',
        `float facing = clamp(dot(normalize(vToonNormal), normalize(vToonView)), 0.0, 1.0);
        float rim = pow(1.0 - facing, 2.4);
        gl_FragColor.rgb += uRimColor * rim * uRimStrength;
        #include <dithering_fragment>`
      );
    shader.uniforms.uRimColor = { value: color };
    shader.uniforms.uRimStrength = { value: strength };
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
