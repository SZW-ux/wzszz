import * as THREE from 'three';
import { applyGrassShader } from './shaders.js';
import { pitchTexture, surroundTexture, netTexture, partTexture, crowdTexture } from './textures.js';

export const FIELD = {
  halfWidth: 20,
  halfLength: 26,
  goalHalfWidth: 6,
  goalDepth: 2.8,
  goalHeight: 3.1,
};

function box(width, height, depth, color, x, y, z, materialOptions = {}) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depth),
    new THREE.MeshLambertMaterial({ color, ...materialOptions })
  );
  mesh.position.set(x, y, z);
  return mesh;
}

// 白色场地线：贴地的薄片
function line(width, depth, x, z) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, 0.04, depth),
    new THREE.MeshBasicMaterial({ color: 0xf4f8ef })
  );
  mesh.position.set(x, 0.035, z);
  return mesh;
}

function buildGoal(scene, z, sign) {
  const { goalHalfWidth: gw, goalHeight: gh, goalDepth: gd } = FIELD;
  const frameColor = 0xf8fbf4;
  const postWidth = 0.38;
  const backZ = z + sign * gd;

  // 门内暗色地面：斜俯视时这一块阴影能让球门立刻"认出"是门
  const mouth = new THREE.Mesh(
    new THREE.PlaneGeometry(gw * 2 + postWidth, gd + postWidth),
    new THREE.MeshBasicMaterial({ color: 0x1b3a16 })
  );
  mouth.rotation.x = -Math.PI / 2;
  mouth.position.set(0, 0.022, z + (sign * gd) / 2);
  scene.add(mouth);

  // 前门柱 + 横梁
  scene.add(box(postWidth, gh, postWidth, frameColor, -gw, gh / 2, z));
  scene.add(box(postWidth, gh, postWidth, frameColor, gw, gh / 2, z));
  scene.add(box(gw * 2 + postWidth, postWidth, postWidth, frameColor, 0, gh, z));
  // 后门柱 + 横梁，让侧面看过去是一个有深度的门框
  scene.add(box(postWidth, gh, postWidth, frameColor, -gw, gh / 2, backZ));
  scene.add(box(postWidth, gh, postWidth, frameColor, gw, gh / 2, backZ));
  scene.add(box(gw * 2 + postWidth, postWidth, postWidth, frameColor, 0, gh, backZ));
  // 四根顶杆，把前后横梁连成笼子
  for (const side of [-1, 1]) {
    scene.add(box(postWidth, postWidth * 0.8, gd, frameColor, side * gw, gh, z + (sign * gd) / 2));
  }

  const netMap = netTexture.clone();
  netMap.wrapS = THREE.RepeatWrapping;
  netMap.wrapT = THREE.RepeatWrapping;
  netMap.repeat.set(16, 6);
  netMap.needsUpdate = true;
  const netMaterial = new THREE.MeshBasicMaterial({
    map: netMap,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    opacity: 0.55,
  });
  const back = new THREE.Mesh(new THREE.PlaneGeometry(gw * 2, gh), netMaterial);
  back.position.set(0, gh / 2, backZ);
  scene.add(back);

  for (const side of [-1, 1]) {
    const sideNet = new THREE.Mesh(new THREE.PlaneGeometry(gd, gh), netMaterial);
    sideNet.rotation.y = Math.PI / 2;
    sideNet.position.set(side * gw, gh / 2, z + (sign * gd) / 2);
    scene.add(sideNet);
  }

  const top = new THREE.Mesh(new THREE.PlaneGeometry(gw * 2, gd), netMaterial);
  top.rotation.x = -Math.PI / 2;
  top.position.set(0, gh, z + (sign * gd) / 2);
  scene.add(top);

  // 门线加粗
  scene.add(line(gw * 2 + 0.5, 0.22, 0, z));
}

// 远端看台 + 近端矮树篱：把画面上下留白填满，球场一下子有了"赛场"感
function buildStands(scene, hw, hl) {
  const length = hl * 2 + 20;

  const crowdMap = crowdTexture.clone();
  crowdMap.wrapS = THREE.RepeatWrapping;
  crowdMap.wrapT = THREE.RepeatWrapping;
  crowdMap.repeat.set(length / 5.5, 1);
  crowdMap.needsUpdate = true;
  const crowd = new THREE.Mesh(
    new THREE.BoxGeometry(0.7, 3.2, length),
    new THREE.MeshLambertMaterial({ map: crowdMap })
  );
  crowd.position.set(-hw - 2.6, 1.6, 0);
  scene.add(crowd);

  // 看台顶盖，给个厚度与阴影边
  scene.add(box(2.4, 0.3, length, 0x24313f, -hw - 3.2, 3.34, 0));
  scene.add(box(0.5, 0.26, length, 0xdfe6ef, -hw - 2.2, 3.22, 0));

  // 近端边线广告牌：短段拼接，颜色交替，一眼就是老式球场
  const adColors = [0xc9412f, 0x2f6fc0, 0xe0b53a, 0x2f8a53, 0xdcdcd4, 0x8a3fa0];
  const seg = 7;
  const count = Math.floor(length / seg);
  for (let i = 0; i < count; i++) {
    const z = -length / 2 + seg / 2 + i * seg;
    scene.add(box(0.5, 1.45, seg - 0.5, adColors[i % adColors.length], hw + 2.6, 0.72, z));
  }
  scene.add(box(0.7, 0.16, length, 0xf2f5f0, hw + 2.6, 1.52, 0));
  scene.add(box(0.9, 0.22, length, 0x11220e, hw + 2.6, 0.11, 0));
}

function buildCornerFlag(scene, x, z) {
  const pole = box(0.14, 1.7, 0.14, 0xf4f8ef, x, 0.85, z);
  scene.add(pole);
  const flag = box(0.66, 0.5, 0.1, 0xf5d33a, x + Math.sign(x) * 0.36, 1.45, z);
  scene.add(flag);
}

export function createWorld(scene) {
  const { halfWidth: hw, halfLength: hl, goalHalfWidth: gw } = FIELD;

  // 场外深色草地，衬出球场
  const surround = surroundTexture.clone();
  surround.wrapS = THREE.RepeatWrapping;
  surround.wrapT = THREE.RepeatWrapping;
  surround.repeat.set((hw * 2 + 90) / 7, (hl * 2 + 90) / 7);
  surround.needsUpdate = true;
  const outer = new THREE.Mesh(
    new THREE.PlaneGeometry(hw * 2 + 90, hl * 2 + 90),
    new THREE.MeshLambertMaterial({ map: surround })
  );
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = -0.06;
  scene.add(outer);

  // 球场本体：割草条纹
  const pitch = pitchTexture.clone();
  pitch.wrapS = THREE.RepeatWrapping;
  pitch.wrapT = THREE.RepeatWrapping;
  // 让贴图在 x/z 两个方向的覆盖率一致，像素不会被拉长成条
  pitch.repeat.set((hw * 2) / 6, (hl * 2) / 6);
  pitch.needsUpdate = true;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(hw * 2, hl * 2),
    applyGrassShader(new THREE.MeshLambertMaterial({ map: pitch }))
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  // 割草条纹：半透明暗色长条叠加，比用贴图重复更干净
  const stripeCount = 9;
  const stripeDepth = (hl * 2) / stripeCount;
  for (let i = 0; i < stripeCount; i += 2) {
    const stripe = new THREE.Mesh(
      new THREE.PlaneGeometry(hw * 2, stripeDepth),
      new THREE.MeshBasicMaterial({ color: 0x0b2007, transparent: true, opacity: 0.16, depthWrite: false })
    );
    stripe.rotation.x = -Math.PI / 2;
    stripe.position.set(0, 0.012, -hl + stripeDepth / 2 + i * stripeDepth);
    scene.add(stripe);
  }

  // 边线与端线
  scene.add(line(0.24, hl * 2, -hw, 0));
  scene.add(line(0.24, hl * 2, hw, 0));
  scene.add(line(hw * 2, 0.24, 0, -hl));
  scene.add(line(hw * 2, 0.24, 0, hl));

  // 中线（沿 x 方向，垂直于球门连线）
  scene.add(line(hw * 2, 0.2, 0, 0));

  const centerCircle = new THREE.Mesh(
    new THREE.RingGeometry(4.1, 4.35, 96),
    new THREE.MeshBasicMaterial({ color: 0xf4f8ef, side: THREE.DoubleSide })
  );
  centerCircle.rotation.x = -Math.PI / 2;
  centerCircle.position.y = 0.04;
  scene.add(centerCircle);

  const spot = new THREE.Mesh(
    new THREE.CircleGeometry(0.3, 20),
    new THREE.MeshBasicMaterial({ color: 0xf4f8ef })
  );
  spot.rotation.x = -Math.PI / 2;
  spot.position.set(0, 0.045, 0);
  scene.add(spot);

  // 禁区 / 小禁区
  for (const sign of [-1, 1]) {
    const boxDepth = 8;
    const boxZ = sign * (hl - boxDepth / 2);
    scene.add(line(0.18, boxDepth, -11, boxZ));
    scene.add(line(0.18, boxDepth, 11, boxZ));
    scene.add(line(22, 0.18, 0, sign * (hl - boxDepth)));

    const areaDepth = 3.2;
    const areaZ = sign * (hl - areaDepth / 2);
    scene.add(line(0.16, areaDepth, -gw, areaZ));
    scene.add(line(0.16, areaDepth, gw, areaZ));
    scene.add(line(gw * 2, 0.16, 0, sign * (hl - areaDepth)));

    buildGoal(scene, sign * hl, sign);
  }

  buildStands(scene, hw, hl);

  buildCornerFlag(scene, -hw, -hl);
  buildCornerFlag(scene, hw, -hl);
  buildCornerFlag(scene, -hw, hl);
  buildCornerFlag(scene, hw, hl);

  // 场地边缘的浅色围边，让边界更清楚
  const borderColor = 0x2a5220;
  scene.add(box(0.3, 0.16, hl * 2 + 2, borderColor, -hw - 0.55, 0.08, 0));
  scene.add(box(0.3, 0.16, hl * 2 + 2, borderColor, hw + 0.55, 0.08, 0));

  // 球员脚下统一用像素色块材质，这里预先热一下缓存
  partTexture(0xffffff);
}
