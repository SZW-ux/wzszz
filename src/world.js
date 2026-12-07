import * as THREE from 'three';
import { applyGrassShader } from './shaders.js';
import { pitchTexture, surroundTexture, netTexture, partTexture } from './textures.js';

// 11 人制场地：按标准 105×68 的比例缩放，保留街机可玩性
export const FIELD = {
  halfWidth: 27,        // 宽 54
  halfLength: 42,       // 长 84（长宽比约 1.55，接近标准 105/68）
  goalHalfWidth: 3.6,   // 球门宽 7.2
  goalDepth: 2.4,
  goalHeight: 2.6,
  penaltyDepth: 13,     // 罚球区深
  penaltyHalfWidth: 16, // 罚球区半宽
  goalAreaDepth: 4.5,   // 球门区深
  goalAreaHalfWidth: 8, // 球门区半宽
  penaltySpot: 8.5,     // 点球点距球门线
  centerRadius: 7,      // 中圈半径
  cornerRadius: 0.85,   // 角球弧半径
  arcRadius: 7,         // 罚球弧半径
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

// 露天球场：不要贴着边线的看台和高广告墙，只用低矮围栏和远处树木勾出边界。
// 摄像机在 +x 一侧，所以近侧只放矮灌木，远处才放树，避免挡住球场。
function buildOpenSurrounds(scene, hw, hl) {
  const fenceX = hw + 9;
  const fenceZ = hl + 9;
  const postColor = 0x6b7a5f;
  const railColor = 0xe8eee4;
  const postStep = 8;

  // 稀疏的围栏立柱 + 两道细横杆：看得出边界，但不把场地围死
  for (let z = -fenceZ; z <= fenceZ; z += postStep) {
    scene.add(box(0.16, 1.05, 0.16, postColor, -fenceX, 0.52, z));
    scene.add(box(0.16, 1.05, 0.16, postColor, fenceX, 0.52, z));
  }
  for (let x = -fenceX; x <= fenceX; x += postStep) {
    scene.add(box(0.16, 1.05, 0.16, postColor, x, 0.52, -fenceZ));
    scene.add(box(0.16, 1.05, 0.16, postColor, x, 0.52, fenceZ));
  }
  for (const side of [-1, 1]) {
    scene.add(box(0.09, 0.09, fenceZ * 2, railColor, side * fenceX, 0.95, 0));
    scene.add(box(fenceX * 2, 0.09, 0.09, railColor, 0, 0.95, side * fenceZ));
  }

  const treeTrunk = 0x5a3d24;
  const treeColors = [0x2e6b32, 0x39773a, 0x245b29];
  const addTree = (x, z, scale) => {
    const color = treeColors[Math.abs(Math.round(x + z)) % treeColors.length];
    scene.add(box(0.5 * scale, 2.1 * scale, 0.5 * scale, treeTrunk, x, 1.05 * scale, z));
    scene.add(box(2.5 * scale, 1.9 * scale, 2.5 * scale, color, x, 2.7 * scale, z));
    scene.add(box(1.7 * scale, 1.3 * scale, 1.7 * scale, color, x, 3.8 * scale, z));
  };
  const addBush = (x, z) => {
    scene.add(box(1.8, 0.8, 2.2, 0x3f7a36, x, 0.4, z));
  };

  // 远端（-x）和两条底线外侧的树：错落排布，留出大片天空和草地
  for (let i = 0; i < 14; i++) {
    const row = Math.floor(i / 5);
    addTree(-hw - 20 - row * 11, -hl - 14 + (i % 5) * 13, 0.85 + (i % 3) * 0.16);
  }
  for (let i = 0; i < 9; i++) {
    const x = -hw - 6 + i * 8;
    addTree(x, hl + 19, 0.8 + (i % 3) * 0.14);
    addTree(x, -hl - 19, 0.8 + ((i + 1) % 3) * 0.14);
  }
  // 近侧（摄像机方向）只放矮灌木，既有层次又不遮球场
  for (let i = 0; i < 11; i++) {
    addBush(hw + 17, -hl + i * ((hl * 2) / 10));
  }

  // 几片淡淡的云，强化了"露天"而不是室内球场的空间感
  const cloudMaterial = { transparent: true, opacity: 0.78, depthWrite: false };
  for (let i = 0; i < 6; i++) {
    const x = -74 - i * 15;
    const z = -58 + i * 23;
    scene.add(box(15, 0.7, 3.2, 0xffffff, x, 25, z, cloudMaterial));
    scene.add(box(9, 0.7, 2.8, 0xffffff, x - 3, 26, z + 1.4, cloudMaterial));
  }
}

function buildCornerFlag(scene, x, z) {
  const pole = box(0.14, 1.7, 0.14, 0xf4f8ef, x, 0.85, z);
  scene.add(pole);
  const flag = box(0.66, 0.5, 0.1, 0xf5d33a, x + Math.sign(x) * 0.36, 1.45, z);
  scene.add(flag);
}

export function createWorld(scene) {
  const { halfWidth: hw, halfLength: hl, goalHalfWidth: gw } = FIELD;

  // 露天球场：大片场外草地一直铺到远处，再用雾融进天空，不再被看台墙截断
  const outerSizeX = hw * 2 + 240;
  const outerSizeZ = hl * 2 + 240;
  const surround = surroundTexture.clone();
  surround.wrapS = THREE.RepeatWrapping;
  surround.wrapT = THREE.RepeatWrapping;
  surround.repeat.set(outerSizeX / 7, outerSizeZ / 7);
  surround.needsUpdate = true;
  const outer = new THREE.Mesh(
    new THREE.PlaneGeometry(outerSizeX, outerSizeZ),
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
  const stripeCount = 13;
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
    new THREE.RingGeometry(FIELD.centerRadius - 0.25, FIELD.centerRadius, 96),
    new THREE.MeshBasicMaterial({ color: 0xf4f8ef, side: THREE.DoubleSide })
  );
  centerCircle.rotation.x = -Math.PI / 2;
  centerCircle.position.y = 0.04;
  scene.add(centerCircle);

  const dot = (x, z, r = 0.3) => {
    const spot = new THREE.Mesh(
      new THREE.CircleGeometry(r, 20),
      new THREE.MeshBasicMaterial({ color: 0xf4f8ef })
    );
    spot.rotation.x = -Math.PI / 2;
    spot.position.set(x, 0.045, z);
    scene.add(spot);
  };
  dot(0, 0);

  // 地面圆弧：逐点连成线，用来画罚球弧和角球弧
  const arc = (cx, cz, r, a0, a1) => {
    const pts = [];
    const steps = 22;
    for (let i = 0; i <= steps; i++) {
      const a = a0 + ((a1 - a0) * i) / steps;
      pts.push(new THREE.Vector3(cx + Math.cos(a) * r, 0.04, cz + Math.sin(a) * r));
    }
    scene.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0xf4f8ef })
      )
    );
  };

  // 罚球区 / 球门区 / 点球点 / 罚球弧（11 人制）
  for (const sign of [-1, 1]) {
    const pd = FIELD.penaltyDepth;
    const pw = FIELD.penaltyHalfWidth;
    const boxZ = sign * (hl - pd / 2);
    scene.add(line(0.18, pd, -pw, boxZ));
    scene.add(line(0.18, pd, pw, boxZ));
    scene.add(line(pw * 2, 0.18, 0, sign * (hl - pd)));

    const ad = FIELD.goalAreaDepth;
    const aw = FIELD.goalAreaHalfWidth;
    const areaZ = sign * (hl - ad / 2);
    scene.add(line(0.16, ad, -aw, areaZ));
    scene.add(line(0.16, ad, aw, areaZ));
    scene.add(line(aw * 2, 0.16, 0, sign * (hl - ad)));

    // 点球点
    const spotZ = sign * (hl - FIELD.penaltySpot);
    dot(0, spotZ, 0.28);

    // 罚球弧：以点球点为圆心，只画罚球区外的一段
    const r = FIELD.arcRadius;
    const off = pd - FIELD.penaltySpot;
    const amax = Math.acos(THREE.MathUtils.clamp(off / r, -1, 1));
    if (sign > 0) arc(0, spotZ, r, Math.PI - amax, Math.PI + amax);
    else arc(0, spotZ, r, -amax, amax);

    buildGoal(scene, sign * hl, sign);
  }

  // 角球弧
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cx = sx * hw;
      const cz = sz * hl;
      const r = FIELD.cornerRadius;
      const base = sx > 0 ? (sz > 0 ? Math.PI : Math.PI / 2) : sz > 0 ? (3 * Math.PI) / 2 : 0;
      arc(cx, cz, r, base, base + Math.PI / 2);
    }
  }

  // 远处草地淡入天空；球场本体离摄像机约 140，雾从 190 之后才生效
  scene.fog = new THREE.Fog(0x9fc6e8, 190, 350);
  buildOpenSurrounds(scene, hw, hl);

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
