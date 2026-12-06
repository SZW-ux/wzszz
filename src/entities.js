import * as THREE from 'three';
import { ballTexture } from './textures.js';

const SKIN = 0xe0ac74;
const SHORTS = 0x222222;
const CHARGE_SEGMENTS = 8;
const CHARGE_SEGMENT_STEP = 0.62;
const CHARGE_OFFSET_Z = 2.55;

function part(width, height, depth, color, x, y, z) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depth),
    new THREE.MeshLambertMaterial({ color })
  );
  mesh.position.set(x, y, z);
  return mesh;
}

function buildPlayerMesh(team, isGoalkeeper) {
  const group = new THREE.Group();
  const shirt = team === 'red' ? (isGoalkeeper ? 0x932f2a : 0xd8483f) : (isGoalkeeper ? 0x2b4d8c : 0x3f7fd8);
  const socks = shirt;

  const leftLeg = part(0.36, 0.95, 0.36, socks, -0.26, 0.48, 0);
  const rightLeg = part(0.36, 0.95, 0.36, socks, 0.26, 0.48, 0);
  group.add(leftLeg, rightLeg);

  group.add(part(1.25, 0.5, 0.85, SHORTS, 0, 1.15, 0));
  group.add(part(1.35, 1.15, 0.9, shirt, 0, 1.95, 0));

  const stripe = part(1.37, 0.16, 0.92, 0xffffff, 0, 2.15, 0);
  group.add(stripe);

  const leftArm = part(0.32, 1.05, 0.32, shirt, -0.83, 1.95, 0);
  const rightArm = part(0.32, 1.05, 0.32, shirt, 0.83, 1.95, 0);
  group.add(leftArm, rightArm);

  group.add(part(0.85, 0.85, 0.85, SKIN, 0, 2.92, 0));
  group.add(part(0.92, 0.22, 0.92, 0x3a2a1c, 0, 3.4, 0));

  return { group, leftLeg, rightLeg, leftArm, rightArm };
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

    this.marker = new THREE.Group();
    const markerMaterial = new THREE.MeshBasicMaterial({ color: 0xffd83d });
    this.markerMaterial = markerMaterial;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.14, 4, 12), markerMaterial);
    ring.rotation.x = Math.PI / 2;
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.8, 4), markerMaterial);
    arrow.rotation.x = Math.PI;
    arrow.position.y = 0.75;
    this.marker.add(ring, arrow);
    this.marker.position.y = 4.3;
    this.marker.visible = isHuman;
    this.mesh.add(this.marker);

    this.callMarker = new THREE.Group();
    const callMaterial = new THREE.MeshBasicMaterial({ color: 0x7fe8ff });
    const stem = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.5, 0.12), callMaterial);
    stem.position.y = 0.35;
    const dot = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.22), callMaterial);
    dot.position.y = 0.75;
    this.callMarker.add(stem, dot);
    this.callMarker.position.y = 3.9;
    this.callMarker.visible = false;
    this.mesh.add(this.callMarker);

    // 持球光圈：像素方块环 + 淡淡的光晕，跟随脚下位置
    this.possessionRing = new THREE.Group();
    const ringColor = team === 'red' ? 0xffd83d : 0x7fe8ff;
    this.ringMaterial = new THREE.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const blockGeometry = new THREE.BoxGeometry(0.34, 0.1, 0.46);
    for (let i = 0; i < 12; i += 1) {
      const angle = (i / 12) * Math.PI * 2;
      const block = new THREE.Mesh(blockGeometry, this.ringMaterial);
      block.position.set(Math.cos(angle) * 1.2, 0.07, Math.sin(angle) * 1.2);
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
    const glow = new THREE.Mesh(new THREE.CircleGeometry(1.2, 12), this.ringGlowMaterial);
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.03;
    this.possessionRing.add(glow);
    this.possessionRing.visible = false;
    scene.add(this.possessionRing);

    // 射门击球瞬间的方块火花
    this.kickFlash = new THREE.Group();
    this.flashMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const flashGeometry = new THREE.BoxGeometry(0.22, 0.22, 0.22);
    for (let i = 0; i < 5; i += 1) {
      const angle = (i / 5) * Math.PI * 2;
      const spark = new THREE.Mesh(flashGeometry, this.flashMaterial);
      spark.position.set(Math.cos(angle) * 0.7, 0.3 + (i % 2) * 0.45, Math.sin(angle) * 0.7);
      this.kickFlash.add(spark);
    }
    this.kickFlash.visible = false;
    scene.add(this.kickFlash);

    // 脚下蓄力条：像素方块拼成的进度条，平放在球员身前的地面上
    this.chargeSegments = [];
    this.chargeBar = new THREE.Group();
    const chargeBack = new THREE.Mesh(
      new THREE.BoxGeometry(CHARGE_SEGMENTS * CHARGE_SEGMENT_STEP + 0.3, 0.08, 0.72),
      new THREE.MeshBasicMaterial({ color: 0x0d1410, transparent: true, opacity: 0.7, depthWrite: false })
    );
    chargeBack.position.y = 0.04;
    this.chargeBar.add(chargeBack);
    const segmentGeometry = new THREE.BoxGeometry(0.46, 0.16, 0.56);
    for (let i = 0; i < CHARGE_SEGMENTS; i += 1) {
      const material = new THREE.MeshBasicMaterial({
        color: 0x2a3a26,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
      });
      const segment = new THREE.Mesh(segmentGeometry, material);
      segment.position.set((i - (CHARGE_SEGMENTS - 1) / 2) * CHARGE_SEGMENT_STEP, 0.1, 0);
      this.chargeBar.add(segment);
      this.chargeSegments.push({ mesh: segment, material });
    }
    this.chargeBar.visible = false;
    scene.add(this.chargeBar);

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
    const active = this.anim.timer > 0 ? this.anim.type : 'idle';
    const phase = active === 'idle' ? 0 : 1 - this.anim.timer / this.anim.duration;
    const pulse = Math.sin(phase * Math.PI);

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
      bodyY = -0.06 + Math.abs(tap) * 0.05;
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
    }

    if (this.tackleTimer > 0) {
      bodyRoll = this.tackleDir.x >= 0 ? 0.9 : -0.9;
      bodyY = -0.38;
      leftLeg = -0.9;
      rightLeg = 0.9;
      leftArm = -1;
      rightArm = -1;
    }

    this.mesh.position.set(this.pos.x, bodyY, this.pos.y);
    this.mesh.rotation.z = bodyRoll;
    this.leftLeg.rotation.x = leftLeg;
    this.rightLeg.rotation.x = rightLeg;
    this.leftArm.rotation.x = leftArm;
    this.rightArm.rotation.x = rightArm;
    this.leftArm.rotation.z = leftArmRoll;
    this.rightArm.rotation.z = rightArmRoll;

    this.marker.visible = this.isHuman;
    if (this.marker.visible) {
      this.marker.position.y = 4.3 + Math.sin(time * (this.calling ? 9 : 5)) * 0.15;
      this.marker.rotation.y += dt * 2;
      this.markerMaterial.color.setHex(this.calling ? 0x7fe8ff : 0xffd83d);
    }

    this.callMarker.visible = !this.isHuman && this.calling;
    if (this.callMarker.visible) {
      this.callMarker.position.y = 3.9 + Math.sin(time * 8) * 0.12;
    }

    this.possessionRing.visible = this.hasBall && this.tackleTimer <= 0;
    if (this.possessionRing.visible) {
      this.possessionRing.position.set(this.pos.x, 0, this.pos.y);
      this.possessionRing.rotation.y = time * 0.9;
      const pulse = Math.sin(time * 7);
      this.possessionRing.scale.setScalar(0.94 + pulse * 0.08);
      this.ringMaterial.opacity = 0.76 + pulse * 0.16;
      this.ringGlowMaterial.opacity = 0.13 + pulse * 0.05;
    }

    this.kickFlash.visible = active === 'shoot' && phase >= 0.29 && phase < 0.52;
    if (this.kickFlash.visible) {
      const burst = (phase - 0.29) / 0.23;
      this.kickFlash.position.set(
        this.pos.x + this.facing.x * 1.35,
        0.35,
        this.pos.y + this.facing.y * 1.35
      );
      this.kickFlash.rotation.y = time * 9;
      this.kickFlash.scale.setScalar(0.6 + burst * 1.1);
      this.flashMaterial.opacity = 0.9 * (1 - burst);
    }

    // 脚下蓄力条：进度条排在球员与镜头之间，避免被身体挡住
    this.chargeBar.visible = this.charge.active;
    if (this.charge.active) {
      const progress = THREE.MathUtils.clamp(this.charge.progress, 0, 1);
      this.chargeBar.position.set(this.pos.x, 0, this.pos.y + CHARGE_OFFSET_Z);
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

    if (this.kickCooldown > 0) this.kickCooldown -= dt;
    if (this.tackleTimer > 0) this.tackleTimer -= dt;
    if (this.tackleCooldown > 0) this.tackleCooldown -= dt;
    if (this.holdTimer > 0) this.holdTimer -= dt;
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

    this.mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 0.9, 0.9),
      new THREE.MeshLambertMaterial({ map: ballTexture })
    );
    this.mesh.position.set(0, this.y, 0);
    scene.add(this.mesh);

    // 高空球地面投影，方便判断球的落点
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.55, 12),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false })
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
    this.mesh.position.set(0, this.y, 0);
    this.mesh.rotation.set(0, 0, 0);
  }

  update(dt) {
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
    this.shadow.material.opacity = Math.max(0.08, 0.28 - height * 0.05);
  }
}
