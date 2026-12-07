import * as THREE from 'three';
import { applyGrassShader, applyCrowdShader, grassUniforms } from './shaders.js';
import { pitchTexture, surroundTexture, netTexture, partTexture, crowdTexture } from './textures.js';

// 标准 11 人制场地：105×68 米，球门 7.32×2.44 米
export const FIELD = {
  halfWidth: 34,         // 宽 68
  halfLength: 52.5,      // 长 105
  goalHalfWidth: 5,      // 球门宽 10（侧斜俯视下按街机比例放大，场地仍为标准 105×68）
  goalDepth: 2.6,
  goalHeight: 3.2,       // 球门高 3.2
  penaltyDepth: 16.5,    // 罚球区深 16.5
  penaltyHalfWidth: 20.16, // 罚球区半宽 20.16
  goalAreaDepth: 5.5,    // 球门区深 5.5
  goalAreaHalfWidth: 9.16, // 球门区半宽 9.16
  penaltySpot: 11,       // 点球点距球门线 11
  centerRadius: 9.15,    // 中圈半径 9.15
  cornerRadius: 1,       // 角球弧半径 1
  arcRadius: 9.15,       // 罚球弧半径 9.15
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
  // 门框画得比真实门柱粗一些：斜俯视下球门只有侧面，太细会看不清
  const postWidth = 0.58;
  const backZ = z + sign * gd;

  // 门内暗色地面：斜俯视时这一块阴影能让球门立刻"认出"是门
  const mouth = new THREE.Mesh(
    new THREE.PlaneGeometry(gw * 2 + postWidth, gd + postWidth),
    new THREE.MeshBasicMaterial({ color: 0x102e0b })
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
    opacity: 0.72,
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

  // 门线加粗，让球门在整块场地里更醒目
  scene.add(line(gw * 2 + 0.9, 0.34, 0, z));
}

// 带观众的看台球场：远端高看台 + 近端低看台 + 两端看台，四面都有人。
// 摄像机在 +x 上方，所以近端看台退得更远、层数更少，不会挡住球场。
// 观众用 InstancedMesh 做成真实的像素小人，部分会起立挥手，不再是远处一片模糊的点。
const CROWD_SHIRTS = [
  0xc9412f, 0x2f6fc0, 0xe0b53a, 0x2f8a53, 0xdcdcd4,
  0x8a3fa0, 0xe08c3a, 0x34495e, 0xf2f2ec, 0x1f7a8c,
];
const CROWD_SKINS = [0xd9b48c, 0xc39a72, 0xedd3b3, 0x8d5a3c];

let crowdBody = null;
let crowdHead = null;
const cheering = [];
const crowdDummy = new THREE.Object3D();

function buildStadium(scene, hw, hl) {
  const seats = [];
  const step = 2.6;
  const rise = 0.82;

  // 一侧看台：axis 决定看台沿 x 还是 z 延伸，sign 指向远离球场的方向
  const addStand = (axis, sign, near, rows, from, to, baseY) => {
    const length = to - from;
    const mid = (from + to) / 2;
    for (let r = 0; r < rows; r++) {
      const distance = near + r * step;
      const y = baseY + r * rise;
      // 阶梯看台底座，越往后越高
      if (axis === 'x') {
        scene.add(box(step + 0.4, y + 0.4, length, 0x1d2635, sign * distance, (y + 0.4) / 2 - 0.2, mid));
      } else {
        scene.add(box(length, y + 0.4, step + 0.4, 0x1d2635, mid, (y + 0.4) / 2 - 0.2, sign * distance));
      }
      // 每个座位放一名观众，横向间隔 1.1 米，密的像满场
      const count = Math.max(1, Math.floor(length / 1.1));
      for (let i = 0; i < count; i++) {
        const along = from + (i + 0.5) * (length / count) + (Math.random() - 0.5) * 0.3;
        const across = distance + (Math.random() - 0.5) * 0.4;
        const seat = axis === 'x'
          ? { x: sign * across, y, z: along }
          : { x: along, y, z: sign * across };
        seats.push(seat);
      }
    }
  };

  // 屏幕上方（-x）：四层高看台；屏幕下方（+x）：三层低看台，退到 11 米外
  addStand('x', -1, hw + 5.5, 4, -hl - 7, hl + 7, 0.55);
  addStand('x', 1, hw + 11, 3, -hl - 5, hl + 5, 0.4);
  // 两端球门后各三层看台
  addStand('z', -1, hl + 5.5, 3, -hw - 5, hw + 5, 0.5);
  addStand('z', 1, hl + 5.5, 3, -hw - 5, hw + 5, 0.5);

  const total = seats.length;
  crowdBody = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.6, 0.78, 0.6),
    applyCrowdShader(new THREE.MeshLambertMaterial({ color: 0xffffff }), false),
    total
  );
  crowdHead = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.42, 0.42, 0.42),
    applyCrowdShader(new THREE.MeshLambertMaterial({ color: 0xffffff }), true),
    total
  );
  const shirtColor = new THREE.Color();
  const skinColor = new THREE.Color();
  for (let i = 0; i < total; i++) {
    const seat = seats[i];
    crowdDummy.position.set(seat.x, seat.y + 0.39, seat.z);
    crowdDummy.scale.setScalar(1);
    crowdDummy.updateMatrix();
    crowdBody.setMatrixAt(i, crowdDummy.matrix);
    shirtColor.setHex(CROWD_SHIRTS[Math.floor(Math.random() * CROWD_SHIRTS.length)]);
    crowdBody.setColorAt(i, shirtColor);

    crowdDummy.position.y = seat.y + 0.99;
    crowdDummy.updateMatrix();
    crowdHead.setMatrixAt(i, crowdDummy.matrix);
    skinColor.setHex(CROWD_SKINS[Math.floor(Math.random() * CROWD_SKINS.length)]);
    crowdHead.setColorAt(i, skinColor);

    // 约 18% 的观众站起挥手，每帧只更新这些人，开销很小
    if (Math.random() < 0.18) {
      cheering.push({
        index: i,
        x: seat.x,
        y: seat.y,
        z: seat.z,
        phase: Math.random() * Math.PI * 2,
        speed: 2.4 + Math.random() * 2.6,
      });
    }
  }
  crowdBody.instanceMatrix.needsUpdate = true;
  crowdHead.instanceMatrix.needsUpdate = true;
  scene.add(crowdBody, crowdHead);

  // 看台深处再铺一层人群贴图，填补立体小人之间的空隙，远看像坐满了一样
  const backMap = crowdTexture.clone();
  backMap.wrapS = THREE.RepeatWrapping;
  backMap.wrapT = THREE.RepeatWrapping;
  backMap.repeat.set((hl * 2 + 14) / 6, 1);
  backMap.needsUpdate = true;
  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(hl * 2 + 14, 3.4),
    new THREE.MeshLambertMaterial({ map: backMap })
  );
  backdrop.rotation.y = Math.PI / 2;
  backdrop.position.set(-hw - 15.6, 3.4, 0);
  scene.add(backdrop);

  // 远端顶棚，给高看台一个"主场"轮廓
  scene.add(box(5.5, 0.35, hl * 2 + 18, 0x2b394b, -hw - 10, 5.6, 0));
  scene.add(box(0.3, 1.1, hl * 2 + 18, 0x3c4d63, -hw - 13, 5.05, 0));

  // 看台前的低广告牌：短段拼接，颜色交替，不挡球场
  const adColors = [0xc9412f, 0x2f6fc0, 0xe0b53a, 0x2f8a53, 0xdcdcd4, 0x8a3fa0];
  const segments = 12;
  for (const sign of [-1, 1]) {
    const x = sign === -1 ? -hw - 4.2 : hw + 9.7;
    for (let i = 0; i < segments; i++) {
      const z = -hl - 4 + ((i + 0.5) * (hl * 2 + 8)) / segments;
      scene.add(box(0.35, 1.25, (hl * 2 + 8) / segments - 0.4, adColors[i % adColors.length], x, 0.63, z));
    }
  }
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const x = -hw - 4 + ((i + 0.5) * (hw * 2 + 8)) / 8;
      scene.add(box((hw * 2 + 8) / 8 - 0.4, 1.25, 0.35, adColors[(i + 2) % adColors.length], x, 0.63, sign * (hl + 4.2)));
    }
  }

  // 少量淡云：保留白天户外的空间感
  const cloudMaterial = { transparent: true, opacity: 0.72, depthWrite: false };
  for (let i = 0; i < 5; i++) {
    const x = -82 - i * 15;
    const z = -58 + i * 25;
    scene.add(box(15, 0.7, 3.2, 0xffffff, x, 26, z, cloudMaterial));
    scene.add(box(9, 0.7, 2.8, 0xffffff, x - 3, 27, z + 1.4, cloudMaterial));
  }
}

// 每帧让挥手的观众起立坐下，画面一角会看到人群在动
export function updateStadium(time) {
  if (!crowdBody || !crowdHead) return;
  for (const fan of cheering) {
    const lift = Math.max(0, Math.sin(time * fan.speed + fan.phase)) * 0.42;
    crowdDummy.position.set(fan.x, fan.y + 0.39 + lift, fan.z);
    crowdDummy.scale.setScalar(1);
    crowdDummy.updateMatrix();
    crowdBody.setMatrixAt(fan.index, crowdDummy.matrix);
    crowdDummy.position.y = fan.y + 0.99 + lift;
    crowdDummy.updateMatrix();
    crowdHead.setMatrixAt(fan.index, crowdDummy.matrix);
  }
  crowdBody.instanceMatrix.needsUpdate = true;
  crowdHead.instanceMatrix.needsUpdate = true;
}

function buildCornerFlag(scene, x, z) {
  const pole = box(0.14, 1.7, 0.14, 0xf4f8ef, x, 0.85, z);
  scene.add(pole);
  const flag = box(0.66, 0.5, 0.1, 0xf5d33a, x + Math.sign(x) * 0.36, 1.45, z);
  scene.add(flag);
}

// 天气对草地的影响：湿暗/覆雪由着色器完成，割草条纹在雪天淡出
const pitchStripes = [];
export function setPitchWeather(wet, snow) {
  grassUniforms.uWet.value = wet;
  grassUniforms.uSnow.value = snow;
  for (const stripe of pitchStripes) {
    stripe.material.opacity = 0.16 * (1 - snow * 0.85);
  }
}

export function createWorld(scene) {
  const { halfWidth: hw, halfLength: hl, goalHalfWidth: gw } = FIELD;

  // 带看台的球场：场外草地铺到远处，与看台后的天空和雾自然衔接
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
  pitchStripes.length = 0;
  const stripeDepth = (hl * 2) / stripeCount;
  for (let i = 0; i < stripeCount; i += 2) {
    const stripe = new THREE.Mesh(
      new THREE.PlaneGeometry(hw * 2, stripeDepth),
      new THREE.MeshBasicMaterial({ color: 0x0b2007, transparent: true, opacity: 0.16, depthWrite: false })
    );
    stripe.rotation.x = -Math.PI / 2;
    stripe.position.set(0, 0.012, -hl + stripeDepth / 2 + i * stripeDepth);
    pitchStripes.push(stripe);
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
  buildStadium(scene, hw, hl);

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
