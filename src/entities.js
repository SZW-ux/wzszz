import * as THREE from 'three';
import { partTexture, faceTexture, ballTexture } from './textures.js';

const SKIN = 0xf2c79a;
const SHOE = 0x1d1f26;
const HAIR = 0x241a12;
const CHARGE_SEGMENTS = 8;
const CHARGE_SEGMENT_STEP = 0.5;
const CHARGE_OFFSET_X = 1.95;

const materialCache = new Map();

function material(color, variant = 'solid') {
  const key = `${color}|${variant}`;
  if (!materialCache.has(key)) {
    materialCache.set(key, new THREE.MeshLambertMaterial({ map: partTexture(color, variant) }));
  }
  return materialCache.get(key);
}

function addBox(parent, w, h, d, mat, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

// 关节挂在 Group 上，肢体网格从关节向下延伸，转动起来才像真的抬腿甩臂
function limb(group, { w, h, d, mat, x, y }) {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, 0);
  const mesh = addBox(pivot, w, h, d, mat, 0, -h / 2, 0);
  group.add(pivot);
  return { pivot, mesh };
}

function faceMaterial() {
  const key = `face|${SKIN}|${HAIR}`;
  if (!materialCache.has(key)) {
    materialCache.set(key, new THREE.MeshLambertMaterial({ map: faceTexture(SKIN, HAIR) }));
  }
  return materialCache.get(key);
}

function buildPlayerMesh(team, isGoalkeeper) {
  const group = new THREE.Group();
  const isRed = team === 'red';
  const shirt = isRed ? (isGoalkeeper ? 0x2fae5a : 0xf0453a) : (isGoalkeeper ? 0xe8b21c : 0x3f8cf0);
  const shorts = isGoalkeeper ? 0x1d2230 : 0x232a38;
  const socks = isRed ? 0xe23c30 : 0x2f6fe0;
  const sockColor = 0xf4f6f0;

  const legH = 0.78;

  // 腿 + 球鞋
  const leftLeg = limb(group, { w: 0.34, h: legH, d: 0.34, mat: material(sockColor), x: -0.23, y: legH });
  const rightLeg = limb(group, { w: 0.34, h: legH, d: 0.34, mat: material(sockColor), x: 0.23, y: legH });
  for (const leg of [leftLeg, rightLeg]) {
    addBox(leg.pivot, 0.36, 0.16, 0.36, material(socks), 0, -0.1, 0);
    addBox(leg.pivot, 0.38, 0.18, 0.54, material(SHOE), 0, -legH + 0.09, -0.08);
  }

  // 短裤 + 球衣（胸前一道白条）
  addBox(group, 0.88, 0.42, 0.72, material(shorts), 0, 1.0, 0);

  const shirtVariant = isGoalkeeper ? 'keeper' : 'band';
  addBox(group, 0.96, 0.64, 0.74, material(shirt, shirtVariant), 0, 1.52, 0);
  addBox(group, 0.98, 0.1, 0.76, material(shirt), 0, 1.24, 0);

  // 手臂：短袖 + 露出的手臂 + 门将手套
  const armH = 0.62;
  const leftArm = limb(group, { w: 0.26, h: armH, d: 0.26, mat: material(shirt, 'sleeve'), x: -0.6, y: 1.78 });
  const rightArm = limb(group, { w: 0.26, h: armH, d: 0.26, mat: material(shirt, 'sleeve'), x: 0.6, y: 1.78 });
  // 肩头短袖，避免手臂从球衣里"长"出来
  addBox(group, 0.3, 0.34, 0.46, material(shirt, shirtVariant), -0.53, 1.7, 0);
  addBox(group, 0.3, 0.34, 0.46, material(shirt, shirtVariant), 0.53, 1.7, 0);
  if (isGoalkeeper) {
    addBox(leftArm.pivot, 0.38, 0.28, 0.38, material(0xf7f7f2), 0, -armH - 0.1, 0);
    addBox(rightArm.pivot, 0.38, 0.28, 0.38, material(0xf7f7f2), 0, -armH - 0.1, 0);
  }

  // 大头：四个侧面都画上像素脸（FC 年代的角色永远正对镜头），顶面是头发
  const headMats = [
    faceMaterial(),
    faceMaterial(),
    material(HAIR),
    material(SKIN, 'skin'),
    faceMaterial(),
    faceMaterial(),
  ];
  const head = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.0, 1.0), headMats);
  head.position.set(0, 2.3, 0);
  group.add(head);
  addBox(group, 0.26, 0.14, 0.26, material(HAIR), 0, 2.84, 0);

  // 整体放大一点，让像素小人在场上更醒目
  group.scale.setScalar(1.1);

  return { group, leftLeg: leftLeg.pivot, rightLeg: rightLeg.pivot, leftArm: leftArm.pivot, rightArm: rightArm.pivot };
}

export class Player {
  constructor({ team, isHuman = false, index = 0, isGoalkeeper = false, role = 'MF', scene }) {
    this.team = team;
    this.isHuman = isHuman;
    this.index = index;
    this.isGoalkeeper = isGoalkeeper;
    this.role = role;
    this.pos = new THREE.Vector2(0, 0);
    this.vel = new THREE.Vector2();
    this.facing = new THREE.Vector2(0, team === 'red' ? -1 : 1);
    // 出球方向（传球/射门）：由玩家的移动方向实时决定
    this.aim = new THREE.Vector2(0, team === 'red' ? -1 : 1);
    this.speed = isHuman ? 12.8 : isGoalkeeper ? 9.2 : 10.4;
    this.holdTimer = 0;
    this.radius = 0.85;
    this.kickCooldown = 0;
    this.aiTimer = 0;
    this.aiTarget = new THREE.Vector2();
    this.tackleTimer = 0;
    this.tackleCooldown = 0;
    this.tackleDir = new THREE.Vector2();
    this.calling = false;
    this.dribbling = false;
    this.hasBall = false;
    // 门将状态：飞扑、抱球、出手冷却
    this.diveTimer = 0;
    this.diveCooldown = 0;
    this.diveSpeed = 0;
    this.diveDir = new THREE.Vector2();
    this.holdingBall = false;
    this.releaseTimer = 0;
    this.catchCooldown = 0;
    this.anim = { type: 'idle', timer: 0, duration: 0, side: 1 };
    // 蓄力状态：玩家长按按键、AI 出脚前的助跑蓄力都写在这里，用于脚下的蓄力条
    this.charge = { active: false, progress: 0, type: 'pass' };
    this.pendingKick = null;
    this.scene = scene;

    const parts = buildPlayerMesh(team, isGoalkeeper);
    this.mesh = parts.group;
    this.leftLeg = parts.leftLeg;
    this.rightLeg = parts.rightLeg;
    this.leftArm = parts.leftArm;
    this.rightArm = parts.rightArm;

    // 人物脚下的像素投影
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.85, 24),
      new THREE.MeshBasicMaterial({ color: 0x0d1f09, transparent: true, opacity: 0.2, depthWrite: false })
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.02;
    scene.add(this.shadow);

    // 玩家头顶的黄色光标
    this.marker = new THREE.Group();
    const markerMaterial = new THREE.MeshBasicMaterial({ color: 0xffe13d });
    this.markerMaterial = markerMaterial;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.12, 4, 10), markerMaterial);
    ring.rotation.x = Math.PI / 2;
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.62, 4), markerMaterial);
    arrow.rotation.x = Math.PI;
    arrow.position.y = 0.56;
    this.marker.add(ring, arrow);
    this.marker.position.y = 3.2;
    this.marker.visible = isHuman;
    this.mesh.add(this.marker);

    this.callMarker = new THREE.Group();
    const callMaterial = new THREE.MeshBasicMaterial({ color: 0x7fe8ff });
    const stem = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.42, 0.12), callMaterial);
    stem.position.y = 0.3;
    const dot = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.22), callMaterial);
    dot.position.y = 0.66;
    this.callMarker.add(stem, dot);
    this.callMarker.position.y = 2.9;
    this.callMarker.visible = false;
    this.mesh.add(this.callMarker);

    // 持球光圈：像素方块环 + 淡淡的光晕，跟随脚下位置
    this.possessionRing = new THREE.Group();
    const ringColor = team === 'red' ? 0xffe13d : 0x7fe8ff;
    this.ringMaterial = new THREE.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const blockGeometry = new THREE.BoxGeometry(0.3, 0.1, 0.42);
    for (let i = 0; i < 12; i += 1) {
      const angle = (i / 12) * Math.PI * 2;
      const block = new THREE.Mesh(blockGeometry, this.ringMaterial);
      block.position.set(Math.cos(angle) * 1.25, 0.07, Math.sin(angle) * 1.25);
      block.rotation.y = -angle;
      this.possessionRing.add(block);
    }
    this.ringGlowMaterial = new THREE.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const glow = new THREE.Mesh(new THREE.CircleGeometry(1.25, 28), this.ringGlowMaterial);
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.03;
    this.possessionRing.add(glow);
    this.possessionRing.visible = false;
    scene.add(this.possessionRing);

    // 射门击球瞬间的方块火花
    this.kickFlash = new THREE.Group();
    this.flashMaterial = new THREE.MeshBasicMaterial({
      color: 0xfff4a8,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const flashGeometry = new THREE.BoxGeometry(0.2, 0.2, 0.2);
    for (let i = 0; i < 5; i += 1) {
      const angle = (i / 5) * Math.PI * 2;
      const spark = new THREE.Mesh(flashGeometry, this.flashMaterial);
      spark.position.set(Math.cos(angle) * 0.62, 0.28 + (i % 2) * 0.4, Math.sin(angle) * 0.62);
      this.kickFlash.add(spark);
    }
    this.kickFlash.visible = false;
    scene.add(this.kickFlash);

    // 脚下蓄力条：横放在球员靠镜头一侧，屏幕上看就是脚前的一条像素格
    this.chargeSegments = [];
    this.chargeBar = new THREE.Group();
    this.chargeBar.rotation.y = Math.PI / 2;
    const chargeBack = new THREE.Mesh(
      new THREE.BoxGeometry(CHARGE_SEGMENTS * CHARGE_SEGMENT_STEP + 0.24, 0.06, 0.7),
      new THREE.MeshBasicMaterial({ color: 0x0d1410, transparent: true, opacity: 0.72, depthWrite: false })
    );
    chargeBack.position.y = 0.03;
    this.chargeBar.add(chargeBack);
    const segmentGeometry = new THREE.BoxGeometry(0.4, 0.14, 0.56);
    for (let i = 0; i < CHARGE_SEGMENTS; i += 1) {
      const segmentMaterial = new THREE.MeshBasicMaterial({
        color: 0x2a3a26,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      });
      const segment = new THREE.Mesh(segmentGeometry, segmentMaterial);
      segment.position.set((i - (CHARGE_SEGMENTS - 1) / 2) * CHARGE_SEGMENT_STEP, 0.09, 0);
      this.chargeBar.add(segment);
      this.chargeSegments.push({ mesh: segment, material: segmentMaterial });
    }
    this.chargeBar.visible = false;
    scene.add(this.chargeBar);

    // 贴地瞄准箭头：蓄力时指出这一脚会往哪去（方向 = 移动方向）
    this.aimArrow = new THREE.Group();
    this.aimArrowMaterial = new THREE.MeshBasicMaterial({
      color: 0xfff05a,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });
    const arrowOutlineMaterial = new THREE.MeshBasicMaterial({
      color: 0x14200f,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });
    const outlineShaft = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.04, 2.78), arrowOutlineMaterial);
    outlineShaft.position.set(0, -0.02, -3.2);
    const outlineHead = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.04, 1.42), arrowOutlineMaterial);
    outlineHead.rotation.y = Math.PI / 4;
    outlineHead.position.set(0, -0.02, -4.85);
    this.aimArrow.add(outlineShaft, outlineHead);

    const arrowShaft = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.05, 2.6), this.aimArrowMaterial);
    arrowShaft.position.z = -3.2;
    const arrowHead = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.05, 1.12), this.aimArrowMaterial);
    arrowHead.rotation.y = Math.PI / 4;
    arrowHead.position.z = -4.85;
    this.aimArrow.add(arrowShaft, arrowHead);
    this.aimArrow.visible = false;
    scene.add(this.aimArrow);

    scene.add(this.mesh);
  }

  setPosition(x, z) {
    this.pos.set(x, z);
    this.vel.set(0, 0);
    this.mesh.position.set(x, 0, z);
  }

  playAnimation(type, duration, side = 1) {
    this.anim.type = type;
    this.anim.duration = duration;
    this.anim.timer = duration;
    this.anim.side = side;
  }

  update(dt, time) {
    this.pos.addScaledVector(this.vel, dt);
    if (this.vel.lengthSq() > 0.1) {
      this.facing.copy(this.vel).normalize();
    }
    this.mesh.rotation.y = Math.atan2(-this.facing.x, -this.facing.y);

    if (this.anim.timer > 0) this.anim.timer -= dt;
    let active = this.anim.timer > 0 ? this.anim.type : 'idle';
    // 抱球时持续保持抱球姿态；门将无其他动作时进入守门准备姿态
    if (this.holdingBall) active = 'hold';
    else if (active === 'idle' && this.isGoalkeeper) active = 'ready';
    const loopPose = active === 'idle' || active === 'ready' || active === 'hold';
    const phase = loopPose ? 0 : 1 - this.anim.timer / this.anim.duration;
    const pulse = Math.sin(phase * Math.PI);
    let bodyX = 0;

    const swing = Math.min(this.vel.length() / this.speed, 1) * Math.sin(time * 13) * 0.5;
    let bodyY = 0;
    let bodyRoll = 0;
    let leftLeg = swing;
    let rightLeg = -swing;
    let leftArm = -swing * 0.8;
    let rightArm = swing * 0.8;
    let leftArmRoll = 0;
    let rightArmRoll = 0;

    if (this.dribbling && active === 'idle') {
      // 带球：重心压低，两脚快速交替轻触球，身体随节奏小幅摆动
      const tap = Math.sin(time * 12);
      bodyY = -0.05 + Math.abs(tap) * 0.05;
      bodyRoll = Math.sin(time * 6) * 0.09 - this.facing.x * 0.04;
      leftLeg = -0.55 * Math.max(0, tap);
      rightLeg = -0.55 * Math.max(0, -tap);
      leftArm = 0.3 * tap;
      rightArm = -0.3 * tap;
    }

    if (active === 'pass') {
      rightLeg = -1.2 * pulse;
      leftLeg = 0.35 * pulse;
      leftArm = 0.4 * pulse;
      rightArm = -0.6 * pulse;
      bodyRoll = -0.12 * pulse;
    } else if (active === 'shoot') {
      // 射门：抬腿后摆蓄力 → 快速前摆击球 → 随势送腿收势
      const ease = (t) => t * t * (3 - 2 * t);
      const blend = THREE.MathUtils.lerp;
      if (phase < 0.3) {
        const t = ease(phase / 0.3);
        rightLeg = blend(0, 1.1, t);
        leftLeg = blend(0, -0.25, t);
        bodyRoll = blend(0, 0.18, t);
        bodyY = -0.05 * t;
        leftArm = blend(0, -0.45, t);
        rightArm = blend(0, 0.55, t);
      } else if (phase < 0.58) {
        const t = ease((phase - 0.3) / 0.28);
        rightLeg = blend(1.1, -1.9, t);
        leftLeg = blend(-0.25, 0.7, t);
        bodyRoll = blend(0.18, -0.4, t);
        bodyY = blend(-0.05, -0.15, t);
        leftArm = blend(-0.45, 1, t);
        rightArm = blend(0.55, -1.1, t);
      } else {
        const t = ease((phase - 0.58) / 0.42);
        rightLeg = blend(-1.9, -0.55, t);
        leftLeg = blend(0.7, 0.1, t);
        bodyRoll = blend(-0.4, 0, t);
        bodyY = blend(-0.15, 0, t);
        leftArm = blend(1, 0, t);
        rightArm = blend(-1.1, 0, t);
      }
    } else if (active === 'header') {
      // 头球：起跳、张臂、身体后仰顶球
      bodyY = 0.9 * pulse;
      bodyRoll = this.anim.side * 0.16 * pulse;
      leftArm = -1.1 * pulse;
      rightArm = 1.1 * pulse;
      leftArmRoll = -0.35 * pulse;
      rightArmRoll = 0.35 * pulse;
      leftLeg = -0.35 * pulse;
      rightLeg = 0.35 * pulse;
    } else if (active === 'save') {
      bodyRoll = this.anim.side * 1.25 * pulse;
      bodyY = -0.5 * pulse;
      leftArmRoll = 0.9 * pulse;
      rightArmRoll = -0.9 * pulse;
      leftLeg = 0.5 * pulse;
      rightLeg = -0.5 * pulse;
    } else if (active === 'dive') {
      // 飞扑：蹬地蓄力 → 横身腾空 → 落地缓冲
      const side = this.anim.side;
      const blend = THREE.MathUtils.lerp;
      const ease = (t) => t * t * (3 - 2 * t);
      if (phase < 0.2) {
        const t = ease(phase / 0.2);
        bodyY = blend(0, -0.32, t);
        bodyRoll = side * 0.26 * t;
        leftLeg = blend(0, 0.7, t);
        rightLeg = blend(0, -0.7, t);
        leftArm = blend(0, -0.6, t);
        rightArm = blend(0, -0.6, t);
        leftArmRoll = blend(0, 0.3, t);
        rightArmRoll = blend(0, -0.3, t);
      } else if (phase < 0.62) {
        const t = ease((phase - 0.2) / 0.42);
        bodyY = blend(-0.32, 0.5, t);
        bodyRoll = side * blend(0.26, 1.5, t);
        bodyX = side * 0.55 * t;
        leftLeg = blend(0.7, 0.3, t);
        rightLeg = blend(-0.7, -0.2, t);
        leftArm = -1.15;
        rightArm = -1.15;
        leftArmRoll = side > 0 ? -0.55 : 1.35;
        rightArmRoll = side > 0 ? -1.35 : 0.55;
      } else {
        const t = ease((phase - 0.62) / 0.38);
        bodyY = blend(0.5, 0, t);
        bodyRoll = side * blend(1.5, 0, t);
        bodyX = side * blend(0.55, 0, t);
        leftArm = blend(-1.15, 0, t);
        rightArm = blend(-1.15, 0, t);
        leftArmRoll = blend(side > 0 ? -0.55 : 1.35, 0, t);
        rightArmRoll = blend(side > 0 ? -1.35 : 0.55, 0, t);
      }
    } else if (active === 'catch') {
      // 抱球瞬间：重心下沉、双臂前伸合拢把球抱住
      const t = pulse;
      bodyY = -0.12 - 0.2 * t;
      bodyRoll = -this.anim.side * 0.1 * t;
      leftArm = 1.1 + 0.4 * t;
      rightArm = 1.1 + 0.4 * t;
      leftArmRoll = 0.4;
      rightArmRoll = -0.4;
      leftLeg = 0.3 * t;
      rightLeg = -0.3 * t;
    } else if (active === 'hold') {
      // 抱球站立：球抱在胸前，身体轻微起伏
      bodyY = -0.1 + Math.sin(time * 3) * 0.035;
      leftArm = 1.5;
      rightArm = 1.5;
      leftArmRoll = 0.34;
      rightArmRoll = -0.34;
      leftLeg = 0.14;
      rightLeg = -0.14;
    } else if (active === 'punch') {
      // 单拳托出：手臂上抬向外把球打出
      const t = pulse;
      rightArm = 2.3 * t;
      leftArm = 0.8 * t;
      rightArmRoll = -0.45 * t;
      leftArmRoll = 0.25 * t;
      bodyY = 0.22 * t;
      bodyRoll = -this.anim.side * 0.18 * t;
      leftLeg = -0.25 * t;
      rightLeg = 0.25 * t;
    } else if (active === 'throw') {
      // 手抛球：收臂后摆蓄力 → 甩臂出手
      if (phase < 0.4) {
        const t = phase / 0.4;
        rightArm = -1.05 * t;
        leftArm = 1 * t;
        bodyRoll = 0.14 * t;
        bodyY = -0.06 * t;
      } else {
        const t = (phase - 0.4) / 0.6;
        rightArm = THREE.MathUtils.lerp(-1.05, 2.05, t);
        leftArm = THREE.MathUtils.lerp(1, 0.5, t);
        bodyRoll = THREE.MathUtils.lerp(0.14, -0.14, t);
        bodyY = THREE.MathUtils.lerp(-0.06, 0, t);
      }
    } else if (active === 'smother') {
      // 出击扑脚下球：低身下扑把球按住
      const t = pulse;
      bodyY = -0.5 * t;
      bodyRoll = this.anim.side * 0.7 * t;
      leftArm = 1.25 * t;
      rightArm = 1.25 * t;
      leftArmRoll = 0.5 * t;
      rightArmRoll = -0.5 * t;
      leftLeg = 0.6 * t;
      rightLeg = -0.6 * t;
    } else if (active === 'ready') {
      // 门将准备姿态：屈膝、张臂、随球小幅晃动
      bodyY = -0.15 + Math.sin(time * 2.4) * 0.03;
      bodyRoll = Math.sin(time * 1.7) * 0.06;
      leftArm = 0.38;
      rightArm = 0.38;
      leftArmRoll = 0.58 + Math.sin(time * 2.2) * 0.07;
      rightArmRoll = -0.58 - Math.sin(time * 2.2) * 0.07;
      leftLeg = 0.24;
      rightLeg = -0.24;
    }

    if (this.tackleTimer > 0) {
      bodyRoll = this.tackleDir.x >= 0 ? 0.9 : -0.9;
      bodyY = -0.38;
      leftLeg = -0.9;
      rightLeg = 0.9;
      leftArm = -1;
      rightArm = -1;
    }

    this.mesh.position.set(this.pos.x + bodyX, bodyY, this.pos.y);
    this.mesh.rotation.z = bodyRoll;
    // 肢体改为关节挂载，旋转方向与旧的中心旋转相反，这里统一取反
    this.leftLeg.rotation.x = -leftLeg;
    this.rightLeg.rotation.x = -rightLeg;
    this.leftArm.rotation.x = -leftArm;
    this.rightArm.rotation.x = -rightArm;
    this.leftArm.rotation.z = -leftArmRoll;
    this.rightArm.rotation.z = -rightArmRoll;

    this.shadow.position.set(this.pos.x + bodyX, 0.02, this.pos.y);
    const lift = Math.max(0, bodyY);
    this.shadow.scale.setScalar(1 + lift * 0.32);
    this.shadow.material.opacity = 0.34 - lift * 0.1;

    this.marker.visible = this.isHuman;
    if (this.marker.visible) {
      this.marker.position.y = 3.2 + Math.sin(time * (this.calling ? 9 : 5)) * 0.12;
      this.marker.rotation.y += dt * 2;
      this.markerMaterial.color.setHex(this.calling ? 0x7fe8ff : 0xffe13d);
    }

    this.callMarker.visible = !this.isHuman && this.calling;
    if (this.callMarker.visible) {
      this.callMarker.position.y = 2.9 + Math.sin(time * 8) * 0.1;
    }

    this.possessionRing.visible = this.hasBall && this.tackleTimer <= 0;
    if (this.possessionRing.visible) {
      this.possessionRing.position.set(this.pos.x, 0, this.pos.y);
      this.possessionRing.rotation.y = time * 0.9;
      const ringPulse = Math.sin(time * 7);
      this.possessionRing.scale.setScalar(0.94 + ringPulse * 0.08);
      this.ringMaterial.opacity = 0.76 + ringPulse * 0.16;
      this.ringGlowMaterial.opacity = 0.13 + ringPulse * 0.05;
    }

    this.kickFlash.visible = active === 'shoot' && phase >= 0.29 && phase < 0.52;
    if (this.kickFlash.visible) {
      const burst = (phase - 0.29) / 0.23;
      this.kickFlash.position.set(
        this.pos.x + this.facing.x * 1.25,
        0.32,
        this.pos.y + this.facing.y * 1.25
      );
      this.kickFlash.rotation.y = time * 9;
      this.kickFlash.scale.setScalar(0.6 + burst * 1.1);
      this.flashMaterial.opacity = 0.9 * (1 - burst);
    }

    // 脚下蓄力条：横放在靠镜头这一侧，不会被身体挡住
    this.chargeBar.visible = this.charge.active;
    if (this.charge.active) {
      const progress = THREE.MathUtils.clamp(this.charge.progress, 0, 1);
      this.chargeBar.position.set(this.pos.x + CHARGE_OFFSET_X, 0, this.pos.y);
      const filled = Math.max(1, Math.ceil(progress * CHARGE_SEGMENTS - 0.001));
      const color = progress < 0.5 ? 0x6ee06e : progress < 0.85 ? 0xf0c419 : 0xff5b4d;
      const blink = progress >= 0.99 ? 0.55 + Math.abs(Math.sin(time * 14)) * 0.45 : 1;
      for (let i = 0; i < CHARGE_SEGMENTS; i += 1) {
        const segment = this.chargeSegments[i];
        const on = i < filled;
        segment.material.color.setHex(on ? color : 0x2a3a26);
        segment.material.opacity = on ? 0.92 * blink : 0.2;
      }
    }

    // 贴地瞄准箭头：只在玩家蓄力时出现，指向当前移动方向
    this.aimArrow.visible = this.isHuman && this.charge.active && this.aim.lengthSq() > 0.001;
    if (this.aimArrow.visible) {
      const progress = THREE.MathUtils.clamp(this.charge.progress, 0, 1);
      this.aimArrow.position.set(this.pos.x, 0.08, this.pos.y);
      this.aimArrow.rotation.y = Math.atan2(-this.aim.x, -this.aim.y);
      // 力量越大，箭头探得越远
      this.aimArrow.scale.set(1, 1, 0.86 + progress * 0.26);
      this.aimArrowMaterial.opacity = 0.5 + progress * 0.35;
      const arrowColor =
        this.charge.type === 'shoot'
          ? progress > 0.85 ? 0xff5b4d : 0xffa63d
          : this.charge.type === 'pass'
            ? 0x8fd8ff
            : 0xffe066;
      this.aimArrowMaterial.color.setHex(arrowColor);
    }

    if (this.kickCooldown > 0) this.kickCooldown -= dt;
    if (this.tackleTimer > 0) this.tackleTimer -= dt;
    if (this.tackleCooldown > 0) this.tackleCooldown -= dt;
    if (this.holdTimer > 0) this.holdTimer -= dt;
    if (this.diveTimer > 0) this.diveTimer -= dt;
    if (this.diveCooldown > 0) this.diveCooldown -= dt;
    if (this.releaseTimer > 0) this.releaseTimer -= dt;
    if (this.catchCooldown > 0) this.catchCooldown -= dt;
  }
}

export class Ball {
  constructor(scene) {
    this.pos = new THREE.Vector2(0, 0);
    this.vel = new THREE.Vector2();
    this.y = 0.5;
    this.vy = 0;
    this.radius = 0.5;
    this.lastTouchTeam = null;
    this.lastTouchPlayer = null;
    // 被门将抱在手里时指向门将，跳过常规物理
    this.holder = null;

    this.mesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 1.15, 1.15),
      new THREE.MeshLambertMaterial({ map: ballTexture })
    );
    this.mesh.position.set(0, this.y, 0);
    scene.add(this.mesh);

    // 高空球地面投影，方便判断球的落点
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.55, 20),
      new THREE.MeshBasicMaterial({ color: 0x122a0d, transparent: true, opacity: 0.28, depthWrite: false })
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.set(0, 0.02, 0);
    scene.add(this.shadow);
  }

  reset() {
    this.pos.set(0, 0);
    this.vel.set(0, 0);
    this.y = 0.5;
    this.vy = 0;
    this.lastTouchTeam = null;
    this.lastTouchPlayer = null;
    this.holder = null;
    this.mesh.position.set(0, this.y, 0);
    this.mesh.rotation.set(0, 0, 0);
  }

  update(dt) {
    if (this.holder) {
      // 门将抱球：球固定在双手之间，跟随门将移动
      const holder = this.holder;
      this.pos.set(holder.pos.x + holder.facing.x * 0.5, holder.pos.y + holder.facing.y * 0.5);
      this.vel.set(0, 0);
      this.vy = 0;
      this.y = 1.4;
      this.mesh.position.set(this.pos.x, this.y, this.pos.y);
      this.shadow.position.set(holder.pos.x, 0.02, holder.pos.y);
      this.shadow.scale.setScalar(1.1);
      this.shadow.material.opacity = 0.2;
      return;
    }

    this.pos.addScaledVector(this.vel, dt);
    this.vel.multiplyScalar(Math.exp(-1.35 * dt));

    this.vy -= 20 * dt;
    this.y += this.vy * dt;
    if (this.y < 0.5) {
      this.y = 0.5;
      this.vy = Math.abs(this.vy) > 1.5 ? -this.vy * 0.45 : 0;
    }

    this.mesh.position.set(this.pos.x, this.y, this.pos.y);
    this.mesh.rotation.x += this.vel.y * dt * 0.9;
    this.mesh.rotation.z -= this.vel.x * dt * 0.9;

    const height = Math.max(0, this.y - 0.5);
    this.shadow.position.set(this.pos.x, 0.02, this.pos.y);
    this.shadow.scale.setScalar(1 + height * 0.14);
    this.shadow.material.opacity = Math.max(0.08, 0.3 - height * 0.05);
  }
}
