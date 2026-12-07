import * as THREE from 'three';
import { partTexture, headTextures, ballTexture } from './textures.js';
import { FIELD } from './world.js';
import { applyToonShader, addOutline, createTrailMaterial } from './shaders.js';

const SHOE = 0x1d1f26;
// 足球半径：球员肩高约 1.7，直径 0.6 大约是半个身宽，看着比人小一圈
export const BALL_RADIUS = 0.3;

// 每名球员一套外观：肤色、发色、发型、体型全错开，斜俯视下也能一眼认出谁是谁
const LOOKS = [
  { skin: 0xf2c79a, hair: 0x241a12, style: 'bowl', build: 1.02 },
  { skin: 0xd9a273, hair: 0xb9863c, style: 'crop', build: 0.95 },
  { skin: 0xf7d3ae, hair: 0x14100c, style: 'part', build: 1.06 },
  { skin: 0xc98b5a, hair: 0xb5431e, style: 'buzz', build: 0.98 },
  { skin: 0xe9bd92, hair: 0xe6d6a8, style: 'curly', build: 1.04 },
  { skin: 0x8d5524, hair: 0x120f0c, style: 'fade', build: 0.96 },
  { skin: 0xf1c27d, hair: 0x6b4226, style: 'long', build: 1.08 },
  { skin: 0xffdbac, hair: 0xdcdcdc, style: 'mohawk', build: 0.93 },
  { skin: 0xb07c52, hair: 0x312217, style: 'pony', build: 1.0 },
  { skin: 0xecd0a8, hair: 0x8a5324, style: 'wave', build: 0.97 },
  { skin: 0xdeb887, hair: 0x1a120a, style: 'buzz', build: 1.05 },
];
const CHARGE_SEGMENTS = 8;
const CHARGE_SEGMENT_STEP = 0.5;
const CHARGE_OFFSET_X = 1.95;

const materialCache = new Map();
// 足球滚动用的临时轴，避免每帧新建 Vector3
const _rollAxis = new THREE.Vector3();

function material(color, variant = 'solid', number = null) {
  const key = `${color}|${variant}|${number === null ? '' : number}`;
  if (!materialCache.has(key)) {
    materialCache.set(key, applyToonShader(new THREE.MeshLambertMaterial({ map: partTexture(color, variant, number) })));
  }
  return materialCache.get(key);
}

// 给方块体的一面数组换上带号码的材质：BoxGeometry 面序 +x/-x/+y/-y/+z/-z。
// 斜俯视能看到球衣正面和 +x 侧面，所以这两面都印号；顶面保持纯色。
function jerseyMaterials(shirt, variant, number) {
  const plain = material(shirt, variant);
  const numbered = material(shirt, variant, number);
  return [numbered, numbered, plain, plain, numbered, numbered];
}

function addBox(parent, w, h, d, mat, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  addOutline(mesh);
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

// 头的六个面：+x/-x 是两侧（共用一张侧脸贴图），+y 头顶，-y 皮肤，
// +z 后脑（模型正面是 -z，所以这里是头发），-z 才是唯一的一张脸
function headMaterials(look) {
  const key = `head|${look.skin}|${look.hair}|${look.style}`;
  if (!materialCache.has(key)) {
    const tex = headTextures(look.skin, look.hair, look.style);
    const side = applyToonShader(new THREE.MeshLambertMaterial({ map: tex.side }));
    materialCache.set(key, [
      side,
      side,
      applyToonShader(new THREE.MeshLambertMaterial({ map: tex.top })),
      material(look.skin, 'skin'),
      applyToonShader(new THREE.MeshLambertMaterial({ map: tex.back })),
      applyToonShader(new THREE.MeshLambertMaterial({ map: tex.front })),
    ]);
  }
  return materialCache.get(key);
}

function buildPlayerMesh(team, isGoalkeeper, look = LOOKS[0], number = 1, isCaptain = false) {
  const skin = look.skin;
  const hair = look.hair;
  const group = new THREE.Group();
  const isRed = team === 'red';
  const shirt = isRed ? (isGoalkeeper ? 0x2fae5a : 0xf0453a) : (isGoalkeeper ? 0xe8b21c : 0x3f8cf0);
  const shorts = isGoalkeeper ? 0x1d2230 : 0x232a38;
  const socks = isRed ? 0xe23c30 : 0x2f6fe0;
  const sockColor = 0xf4f6f0;

  const legH = 0.78;
  const thighH = 0.42;
  const shinH = legH - thighH;

  // 腿：髋关节 → 大腿 → 膝关节 → 小腿 → 踝关节 → 球鞋
  // 鞋单独挂一个关节，跑动时脚尖能勾起/蹬地，不再跟小腿刚性焊死
  const buildLeg = (x) => {
    const hip = new THREE.Group();
    hip.position.set(x, legH, 0);
    group.add(hip);
    addBox(hip, 0.36, thighH, 0.36, material(skin, 'skin'), 0, -thighH / 2, 0);
    const knee = new THREE.Group();
    knee.position.set(0, -thighH, 0);
    hip.add(knee);
    addBox(knee, 0.32, shinH, 0.32, material(sockColor), 0, -shinH / 2, 0);
    addBox(knee, 0.34, 0.14, 0.34, material(socks), 0, -0.08, 0);
    const ankle = new THREE.Group();
    ankle.position.set(0, -shinH + 0.09, 0);
    knee.add(ankle);
    addBox(ankle, 0.38, 0.18, 0.54, material(SHOE), 0, 0, -0.08);
    return { hip, knee, ankle };
  };
  const leftLeg = buildLeg(-0.23);
  const rightLeg = buildLeg(0.23);

  // 短裤 + 球衣（胸前一道白条）
  addBox(group, 0.88, 0.42, 0.72, material(shorts), 0, 1.0, 0);

  const shirtVariant = isGoalkeeper ? 'keeper' : 'band';
  // 每人一个号码，正面和两侧都印上；斜俯视下总有一面朝向镜头
  addBox(group, 0.96, 0.64, 0.74, jerseyMaterials(shirt, shirtVariant, number), 0, 1.52, 0);
  addBox(group, 0.98, 0.1, 0.76, material(shirt), 0, 1.24, 0);

  // 手臂：肩关节 → 上臂（短袖）→ 肘关节 → 前臂（露出的皮肤）
  const upperArmH = 0.34;
  const foreArmH = 0.3;
  const buildArm = (x, captain = false) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(x, 1.78, 0);
    group.add(shoulder);
    addBox(shoulder, 0.26, upperArmH, 0.26, material(shirt, 'sleeve'), 0, -upperArmH / 2, 0);
    if (captain) {
      // 队长袖标：左袖一道亮黄，一眼认出场上核心
      addBox(shoulder, 0.28, 0.09, 0.28, material(0xffd54a), 0, -upperArmH * 0.55, 0);
    }
    const elbow = new THREE.Group();
    elbow.position.set(0, -upperArmH, 0);
    shoulder.add(elbow);
    addBox(elbow, 0.24, foreArmH, 0.24, material(skin, 'skin'), 0, -foreArmH / 2, 0);
    if (isGoalkeeper) {
      addBox(elbow, 0.38, 0.28, 0.38, material(0xf7f7f2), 0, -foreArmH - 0.06, 0);
    }
    return { shoulder, elbow };
  };
  const leftArm = buildArm(-0.6, isCaptain);
  const rightArm = buildArm(0.6);
  // 肩头短袖，避免手臂从球衣里"长"出来
  addBox(group, 0.3, 0.34, 0.46, material(shirt, shirtVariant), -0.53, 1.7, 0);
  addBox(group, 0.3, 0.34, 0.46, material(shirt, shirtVariant), 0.53, 1.7, 0);

  // 大头：正面（模型 -z）只有一张脸，两侧是耳廓、后面是后脑勺、顶面是发旋
  const head = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.0, 1.0), headMaterials(look));
  addOutline(head, 1.045);
  head.position.set(0, 2.3, 0);
  group.add(head);

  // 肩部发光带：队伍色的细环，随速度和持球状态呼吸
  const bandColor = isRed ? 0xff5544 : 0x4da8ff;
  const shoulderBand = new THREE.Mesh(
    new THREE.TorusGeometry(0.6, 0.045, 6, 28),
    new THREE.MeshBasicMaterial({
      color: bandColor,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  shoulderBand.rotation.x = Math.PI / 2;
  shoulderBand.position.set(0, 1.7, 0);
  group.add(shoulderBand);

  // 体型微调：有人高大有人精瘦，宽度变化比高度小，避免看起来像变形
  const bodyWidth = 0.96 + (look.build - 1) * 0.5;
  group.scale.set(1.1 * bodyWidth, 1.1 * look.build, 1.1 * bodyWidth);

  return {
    group,
    head,
    shoulderBand,
    leftLeg: leftLeg.hip,
    rightLeg: rightLeg.hip,
    leftKnee: leftLeg.knee,
    rightKnee: rightLeg.knee,
    leftFoot: leftLeg.ankle,
    rightFoot: rightLeg.ankle,
    leftArm: leftArm.shoulder,
    rightArm: rightArm.shoulder,
    leftElbow: leftArm.elbow,
    rightElbow: rightArm.elbow,
  };
}

export class Player {
  constructor({ team, isHuman = false, index = 0, isGoalkeeper = false, role = 'MF', homeX = 0, homeZ = 0, slot = null, scene }) {
    this.team = team;
    this.isHuman = isHuman;
    this.index = index;
    this.isGoalkeeper = isGoalkeeper;
    this.role = role;
    // 阵型槽位：记录这名球员在所选阵型里的职责与前压幅度
    this.slot = slot;
    // 阵型基准位是世界坐标：红队本方球门在 +z，蓝队在 -z。
    // AI 无球时回到这里，开球也会按这里重新站位。
    this.home = new THREE.Vector2(homeX, homeZ);
    this.pos = new THREE.Vector2(0, 0);
    this.vel = new THREE.Vector2();
    this.facing = new THREE.Vector2(0, team === 'red' ? -1 : 1);
    // 出球方向（传球/射门）：由玩家的移动方向实时决定
    this.aim = new THREE.Vector2(0, team === 'red' ? -1 : 1);
    this.speed = isHuman ? 12.8 : isGoalkeeper ? 9.2 : 10.4;
    // 加速度上限：起步有半秒左右的提速过程，不像原来那样瞬间达到全速
    this.accel = isHuman ? 26 : 20;
    // 体力：冲刺掉、走动回；见底后加不动速，只能匀速跑
    this.stamina = 1;
    this.sprinting = false;
    // 门将抱球计时（主循环里累加，用头顶的圈显示剩余时间）
    this.keeperHold = 0;
    this.holdTimer = 0;
    this.radius = 0.85;
    this.kickCooldown = 0;
    this.aiTimer = 0;
    this.aiTarget = new THREE.Vector2();
    this.tackleTimer = 0;
    this.tackleCooldown = 0;
    this.tackleDir = new THREE.Vector2();
    // 同一次铲球只吹一次犯规，冷却防止多人叠在一起时连续鸣哨
    this.foulCooldown = 0;
    this.calling = false;
    // 无球跑位计划：一次前插/套边/回撤会持续 1~2 秒，不是每帧在几个点之间抖动
    this.runPlan = null;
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

    // 每名球员一套外观；两队错开取色，同队 11 人各不相同
    this.look = LOOKS[(index + (team === 'blue' ? 3 : 0)) % LOOKS.length];
    // 门将穿 1 号，其余按位置编号；每队队长戴袖标
    this.number = isGoalkeeper ? 1 : index + 1;
    const isCaptain = index === 0 && !isGoalkeeper;

    const parts = buildPlayerMesh(team, isGoalkeeper, this.look, this.number, isCaptain);
    this.mesh = parts.group;
    this.mesh.rotation.order = 'YXZ';
    this.leftLeg = parts.leftLeg;
    this.rightLeg = parts.rightLeg;
    this.leftKnee = parts.leftKnee;
    this.rightKnee = parts.rightKnee;
    this.leftFoot = parts.leftFoot;
    this.rightFoot = parts.rightFoot;
    this.leftArm = parts.leftArm;
    this.rightArm = parts.rightArm;
    this.leftElbow = parts.leftElbow;
    this.rightElbow = parts.rightElbow;
    this.head = parts.head;
    this.shoulderBand = parts.shoulderBand;

    // 姿态混合：每帧算出目标姿态再插值过去，动作切换不再硬切
    this.pose = {
      bodyX: 0,
      bodyY: 0,
      bodyRoll: 0,
      bodyYaw: 0,
      pitch: 0,
      leftLeg: 0,
      rightLeg: 0,
      leftKnee: 0,
      rightKnee: 0,
      leftArm: 0,
      rightArm: 0,
      leftArmRoll: 0,
      rightArmRoll: 0,
      leftElbow: 0,
      rightElbow: 0,
      leftFoot: 0,
      rightFoot: 0,
      // 头与肩的独立通道：带球时低头找球、争顶时抬头、摆臂时肩部跟着转
      headPitch: 0,
      headYaw: 0,
      leftShoulderYaw: 0,
      rightShoulderYaw: 0,
    };
    this.poseTarget = { ...this.pose };
    this.activeAnim = 'idle';
    this.animSwitch = 0;
    this.lastSpeed = 0;
    this.gaitLean = 0;
    this.turnLean = 0;
    // 每个人的步态相位/呼吸节奏都错开：十个球员不会齐步走、同时呼吸
    this.gaitPhase = Math.random() * Math.PI * 2;
    this.breathPhase = Math.random() * Math.PI * 2;
    // 转身时的交叉步强度：转身越急，脚下越要倒脚，不会整个人平移着转
    this.turnStep = 0;
    this.turnSide = 0;
    // 起跳：真实的滞空时间，落地还有一小段屈膝缓冲
    this.jumpTimer = 0;
    this.jumpDuration = 0;
    this.jumpPower = 0;
    this.jumpPhase = 0;
    this.jumpCooldown = 0;
    this.landTimer = 0;
    this.trapCooldown = 0;
    // 刚把球停下来的一小段时间里，球就躺在脚下，不再被身体撞开
    this.trapHoldTimer = 0;
    // 进球庆祝 / 乌龙懊恼：null | 'cheer' | 'dejected'
    this.emote = null;
    // 初始朝向与 facing 一致（模型正面是 -z），开局第一帧就不会把后脑勺对着球门
    this.yaw = team === 'red' ? 0 : Math.PI;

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

    // 门将头顶的持球倒计时圈：每过一秒缩一圈，只剩四分之一时变红
    this.holdRingMaterial = new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.holdRing = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.1, 4, 22), this.holdRingMaterial);
    this.holdRing.rotation.x = Math.PI / 2;
    this.holdRing.position.y = 3.3;
    this.holdRing.visible = false;
    this.mesh.add(this.holdRing);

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

  // 起跳：power 是滞空高度，duration 是整段空中时间
  startJump(power = 0.6, duration = 0.44) {
    this.jumpTimer = duration;
    this.jumpDuration = duration;
    this.jumpPower = power;
    this.jumpPhase = 0;
    this.landTimer = 0;
  }

  update(dt, time) {
    this.pos.addScaledVector(this.vel, dt);
    if (this.vel.lengthSq() > 0.1) {
      this.facing.copy(this.vel).normalize();
    }
    // 朝向平滑：急转时有个转身过渡，不会瞬间掉头
    const targetYaw = Math.atan2(-this.facing.x, -this.facing.y);
    let yawDiff = targetYaw - this.yaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    const yawStep = yawDiff * (1 - Math.exp(-dt * 15));
    this.yaw += yawStep;
    this.mesh.rotation.y = this.yaw + this.pose.bodyYaw;

    // 惯性：加减速让身体前压/后仰，急转弯往外侧甩，动作不再像木头人
    const speedNow = this.vel.length();
    // 肩带：跑得越快、越接近球，脉冲越亮；带球时再叠一层呼吸
    if (this.shoulderBand) {
      const rush = Math.min(speedNow / this.speed, 1);
      const beat = Math.sin(time * (3.4 + rush * 5.4) + this.index * 1.7);
      const held = this.holdingBall || this.hasBall ? 0.16 : 0;
      this.shoulderBand.material.opacity = THREE.MathUtils.clamp(0.5 + beat * 0.16 + rush * 0.24 + held, 0.18, 1);
      this.shoulderBand.scale.setScalar(1 + 0.035 * Math.sin(time * 4.2 + this.index));
    }
    const accel = (speedNow - this.lastSpeed) / Math.max(dt, 1e-4);
    this.lastSpeed = speedNow;
    const leanTarget = THREE.MathUtils.clamp(accel * 0.016, -0.2, 0.2);
    this.gaitLean += (leanTarget - this.gaitLean) * (1 - Math.exp(-dt * 7));
    const turnTarget = THREE.MathUtils.clamp((-yawStep / Math.max(dt, 1e-4)) * 0.008, -0.2, 0.2);
    this.turnLean += (turnTarget - this.turnLean) * (1 - Math.exp(-dt * 8));

    // 步态相位自己一帧帧累积，而不是用全局时间乘步频。
    // 原来 stride = time * (7.4 + move*6.2)，一加速步频就变，相位会瞬间跳到别处——
    // 腿看起来"闪一下"接不上。累积相位则永远连续，快慢只影响前进速度。
    const moveNow = Math.min(speedNow / this.speed, 1.25);
    const cadence = this.dribbling
      ? 8.5 + Math.min(speedNow / (this.speed * 0.8), 1.15) * 6.5
      : 7.4 + moveNow * 6.2;
    if (speedNow > 0.4) this.gaitPhase = (this.gaitPhase + cadence * dt) % (Math.PI * 2);

    // 急转身时倒一步：转身方向和幅度记下来，跑步姿态里据此让两腿交叉一步
    const turnRate = yawStep / Math.max(dt, 1e-4);
    const turnWant = Math.abs(turnRate) > 1.1 && speedNow > 1.5 ? Math.sign(turnRate) : 0;
    if (turnWant !== this.turnSide) {
      this.turnSide = turnWant;
      if (turnWant !== 0) this.turnStep = 1;
    }
    this.turnStep = Math.max(0, this.turnStep - dt * 2.6);

    if (this.anim.timer > 0) this.anim.timer -= dt;
    let active = this.anim.timer > 0 ? this.anim.type : 'idle';
    // 抱球时持续保持抱球姿态；门将无其他动作时进入守门准备姿态
    if (this.holdingBall) active = 'hold';
    else if (active === 'idle' && this.isGoalkeeper) active = 'ready';
    const loopPose = active === 'idle' || active === 'ready' || active === 'hold';
    const phase = loopPose ? 0 : 1 - this.anim.timer / this.anim.duration;
    const pulse = Math.sin(phase * Math.PI);
    let bodyX = 0;

    // 动作切换时给一段加速混合；同一动作内用高跟随速率，动作本身依旧干脆
    if (active !== this.activeAnim) {
      this.activeAnim = active;
      this.animSwitch = 1;
    } else if (this.animSwitch > 0) {
      this.animSwitch = Math.max(0, this.animSwitch - dt * 5);
    }

    const target = this.computePose(time, active, phase);
    // 跑动姿态是连续正弦，跟随速率太低会把摆幅削掉三成、相位还滞后半拍，
    // 看上去就是「腿在拖、手不摆」。移动时加快跟随；站着不动时慢慢过渡。
    const running = this.vel.length() > 1.2;
    const rate = loopPose ? (running ? 44 : 15) + this.animSwitch * 14 : 34 + this.animSwitch * 26;
    const k = 1 - Math.exp(-dt * rate);
    const pose = this.pose;
    for (const key in pose) pose[key] += (target[key] - pose[key]) * k;

    // 起跳滞空：抛物线高度直接叠加到身体上，影子会跟着放大变淡
    let jumpLift = 0;
    if (this.jumpTimer > 0) {
      this.jumpTimer = Math.max(0, this.jumpTimer - dt);
      this.jumpPhase = this.jumpDuration > 0 ? 1 - this.jumpTimer / this.jumpDuration : 1;
      jumpLift = this.jumpPower * Math.sin(Math.PI * this.jumpPhase);
      if (this.jumpTimer <= 0) this.landTimer = 0.16;
    }
    if (this.landTimer > 0) {
      this.landTimer = Math.max(0, this.landTimer - dt);
      // 落地缓冲：先沉后起，落地不会硬生生停在最高点的收腿姿态
      jumpLift -= 0.12 * Math.sin(Math.PI * (1 - this.landTimer / 0.16));
    }

    this.mesh.position.set(this.pos.x + pose.bodyX, pose.bodyY + jumpLift, this.pos.y);
    this.mesh.rotation.x = pose.pitch;
    this.mesh.rotation.z = pose.bodyRoll;
    // 肢体挂在关节上，旋转方向与旧的中心旋转相反，这里统一取反
    this.leftLeg.rotation.x = -pose.leftLeg;
    this.rightLeg.rotation.x = -pose.rightLeg;
    this.leftKnee.rotation.x = -pose.leftKnee;
    this.rightKnee.rotation.x = -pose.rightKnee;
    // 踝关节：正值勾脚尖、负值蹬地绷脚，跑起来鞋底会跟着步态翻
    this.leftFoot.rotation.x = pose.leftFoot;
    this.rightFoot.rotation.x = pose.rightFoot;
    this.leftArm.rotation.x = -pose.leftArm;
    this.rightArm.rotation.x = -pose.rightArm;
    this.leftArm.rotation.z = -pose.leftArmRoll;
    this.rightArm.rotation.z = -pose.rightArmRoll;
    this.leftElbow.rotation.x = pose.leftElbow;
    this.rightElbow.rotation.x = pose.rightElbow;
    this.leftArm.rotation.y = -pose.leftShoulderYaw;
    this.rightArm.rotation.y = -pose.rightShoulderYaw;
    this.head.rotation.x = -pose.headPitch;
    this.head.rotation.y = -pose.headYaw;

    this.shadow.position.set(this.pos.x + pose.bodyX, 0.02, this.pos.y);
    const lift = Math.max(0, pose.bodyY + jumpLift);
    this.shadow.scale.setScalar(1 + lift * 0.32);
    this.shadow.material.opacity = Math.max(0.1, 0.34 - lift * 0.1);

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

    // 门将抱球计时：圈越小剩得越少，最后 1 秒变红闪烁
    const holding = this.isGoalkeeper && this.holdingBall;
    this.holdRing.visible = holding;
    if (holding) {
      const left = THREE.MathUtils.clamp(1 - this.keeperHold / 4, 0, 1);
      this.holdRing.scale.setScalar(0.35 + left * 0.65);
      this.holdRing.rotation.y += dt * 1.8;
      const blink = left < 0.25 ? 0.55 + Math.abs(Math.sin(time * 16)) * 0.45 : 1;
      this.holdRingMaterial.color.setHex(left < 0.25 ? 0xff4d4d : left < 0.55 ? 0xff9f43 : 0xffe066);
      this.holdRingMaterial.opacity = 0.95 * blink;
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

    // 贴地瞄准箭头：带球时淡色常驻，提前看清出球方向；蓄力时高亮并随力量伸长
    this.aimArrow.visible =
      this.isHuman && this.aim.lengthSq() > 0.001 && (this.charge.active || this.dribbling);
    if (this.aimArrow.visible) {
      const charging = this.charge.active;
      const progress = THREE.MathUtils.clamp(this.charge.progress, 0, 1);
      this.aimArrow.position.set(this.pos.x, 0.08, this.pos.y);
      this.aimArrow.rotation.y = Math.atan2(-this.aim.x, -this.aim.y);
      // 力量越大，箭头探得越远
      this.aimArrow.scale.set(1, 1, charging ? 0.86 + progress * 0.26 : 0.72);
      this.aimArrowMaterial.opacity = charging ? 0.5 + progress * 0.35 : 0.24;
      const arrowColor = !charging
        ? 0xbfe9ff
        : this.charge.type === 'shoot'
          ? progress > 0.85 ? 0xff5b4d : 0xffa63d
          : this.charge.type === 'pass'
            ? 0x8fd8ff
            : 0xffe066;
      this.aimArrowMaterial.color.setHex(arrowColor);
    }

    if (this.kickCooldown > 0) this.kickCooldown -= dt;
    if (this.tackleTimer > 0) this.tackleTimer -= dt;
    if (this.tackleCooldown > 0) this.tackleCooldown -= dt;
    if (this.foulCooldown > 0) this.foulCooldown -= dt;
    if (this.holdTimer > 0) this.holdTimer -= dt;
    if (this.diveTimer > 0) this.diveTimer -= dt;
    if (this.diveCooldown > 0) this.diveCooldown -= dt;
    if (this.releaseTimer > 0) this.releaseTimer -= dt;
    if (this.catchCooldown > 0) this.catchCooldown -= dt;
    if (this.jumpCooldown > 0) this.jumpCooldown -= dt;
    if (this.trapCooldown > 0) this.trapCooldown -= dt;
    if (this.trapHoldTimer > 0) this.trapHoldTimer -= dt;
  }

  // 姿态目标：跑动 / 带球 / 传射 / 门将动作都在这里算好，再由 update 混合过去
  computePose(time, active, phase) {
    const p = this.poseTarget;
    p.bodyX = 0;
    p.bodyY = 0;
    p.bodyRoll = 0;
    p.bodyYaw = 0;
    p.pitch = 0;
    p.leftLeg = 0;
    p.rightLeg = 0;
    p.leftKnee = 0;
    p.rightKnee = 0;
    p.leftArm = 0;
    p.rightArm = 0;
    p.leftArmRoll = 0;
    p.rightArmRoll = 0;
    p.leftElbow = 0.32;
    p.rightElbow = 0.32;
    p.leftFoot = 0;
    p.rightFoot = 0;
    p.headPitch = 0;
    p.headYaw = 0;
    p.leftShoulderYaw = 0;
    p.rightShoulderYaw = 0;

    // 进球后的表情动作：庆祝的人举双手蹦，乌龙的人抱头低头
    if (this.emote === 'cheer') {
      const beat = Math.sin(time * 7.5);
      const hop = Math.abs(Math.sin(time * 5.4));
      // 一蹦一蹦地跳，影子会跟着放大变淡
      p.bodyY = hop * 0.5;
      p.bodyRoll = beat * 0.08;
      p.pitch = -0.18;
      // 双臂一前一后举成 V 字，靠前后甩动来表达欢呼：斜俯视下手臂才会伸出身体轮廓
      p.leftArm = -2.35 + beat * 0.4;
      p.rightArm = 2.35 + beat * 0.4;
      p.leftArmRoll = 0.35;
      p.rightArmRoll = -0.35;
      p.leftElbow = 0.14 + Math.abs(beat) * 0.16;
      p.rightElbow = 0.14 + Math.abs(beat) * 0.16;
      p.leftLeg = -0.1 + hop * 0.22;
      p.rightLeg = -0.1 + hop * 0.22;
      p.leftKnee = 0.2 + (1 - hop) * 0.4;
      p.rightKnee = 0.2 + (1 - hop) * 0.4;
      p.headPitch = -0.28;
      return p;
    }

    if (this.emote === 'dejected') {
      const sway = Math.sin(time * 3.4);
      // 蹲下去抱着头，整个人矮一截
      p.bodyY = -0.4;
      p.pitch = 0.32;
      p.bodyRoll = sway * 0.04;
      p.leftArm = -1.15;
      p.rightArm = -1.15;
      p.leftArmRoll = -0.15;
      p.rightArmRoll = 0.15;
      p.leftElbow = 2.3;
      p.rightElbow = 2.3;
      p.leftLeg = 0.35;
      p.rightLeg = 0.35;
      p.leftKnee = 0.95;
      p.rightKnee = 0.95;
      p.headPitch = 0.6 + sway * 0.05;
      return p;
    }

    const ease = (t) => t * t * (3 - 2 * t);
    const blend = THREE.MathUtils.lerp;
    const move = Math.min(this.vel.length() / this.speed, 1.25);

    if (active === 'idle') {
      if (this.dribbling) {
        // 带球：球黏在脚前，两只脚交替向前点球；速度越快触球越急、步子越大
        const pace = Math.min(this.vel.length() / (this.speed * 0.8), 1.15);
        const stride = this.gaitPhase;
        const swing = Math.sin(stride);
        const touchR = Math.max(0, swing);
        const touchL = Math.max(0, -swing);
        // 触球脚向前上方点出（负角=向前），另一只脚收回身体下方支撑
        p.rightLeg = -0.78 * touchR + 0.26 * (1 - touchR);
        p.leftLeg = -0.78 * touchL + 0.26 * (1 - touchL);
        p.rightKnee = 0.18 + 0.72 * touchR;
        p.leftKnee = 0.18 + 0.72 * touchL;
        p.rightShoulderYaw = 0.14 * swing;
        p.leftShoulderYaw = -0.14 * swing;
        // 双手放在身体两侧护球，前臂朝下，不会糊在胸前
        p.leftArm = 0.16 + swing * 0.2;
        p.rightArm = 0.16 - swing * 0.2;
        p.leftElbow = 0.58;
        p.rightElbow = 0.58;
        p.leftArmRoll = 0.28;
        p.rightArmRoll = -0.28;
        p.bodyY = -0.07 + Math.abs(swing) * 0.05;
        p.bodyRoll = swing * 0.06 + this.turnLean * 0.8;
        p.pitch = -(0.16 + 0.1 * pace) - this.gaitLean;
        // 点球那只脚勾起脚尖迎球，支撑脚脚跟微微抬起
        p.rightFoot = 0.18 * touchR;
        p.leftFoot = -0.12 * touchL;
        // 略微低头看球，不要弯成鞠躬
        p.headPitch = 0.14 + 0.06 * pace;
        p.headYaw = swing * 0.04;
      } else if (move > 0.04) {
        // 跑动：慢跑和冲刺是两种步态，步频、摆幅、前倾、摆臂都随速度变化
        const sprint = THREE.MathUtils.clamp((move - 0.5) / 0.7, 0, 1);
        const stride = this.gaitPhase;
        const swing = Math.sin(stride);
        const cos = Math.cos(stride);
        const amp = 0.7 + 0.58 * sprint;

        // 大腿：主摆仍用正弦，但叠一点二次谐波，让前摆比后摆更"甩"一点，
        // 步长不再完全对称——对称正弦是"钟摆"，稍微不对称才像人在跑
        const thighL = swing + 0.12 * Math.sin(stride * 2) * sprint;
        const thighR = -swing + 0.12 * Math.sin(stride * 2 + Math.PI) * sprint;
        p.leftLeg = thighL * amp;
        p.rightLeg = thighR * amp;

        // 膝盖：屈膝高峰不在「腿最靠后」的瞬间，而是在收腿往前甩的路上（脚后跟踢向屁股），
        // 落地前把小腿伸直。用带相位偏移的正弦算，才有蹬地—折叠—前伸的节奏
        const foldL = Math.max(0, Math.sin(stride - 0.55 * Math.PI));
        const foldR = Math.max(0, Math.sin(stride + 0.45 * Math.PI));
        p.leftKnee = 0.1 + foldL * (1.0 + 0.55 * sprint) + Math.max(0, swing) * 0.22;
        p.rightKnee = 0.1 + foldR * (1.0 + 0.55 * sprint) + Math.max(0, -swing) * 0.22;

        // 踝关节：摆起来的腿勾脚尖（避免脚尖拖地），蹬地的腿绷脚往下踩，
        // 折叠阶段再把脚跟往臀部收。这一段是"鞋底翻动"最直观的来源
        p.leftFoot = 0.5 * Math.max(0, foldL - 0.35) - 0.34 * Math.max(0, -swing);
        p.rightFoot = 0.5 * Math.max(0, foldR - 0.35) - 0.34 * Math.max(0, swing);

        // 急转身：两腿交叉倒一步，身体往转向侧压，不再整个人平移着掉头
        if (this.turnStep > 0.01) {
          const cross = this.turnStep * this.turnSide;
          p.leftLeg += cross * 0.42;
          p.rightLeg -= cross * 0.42;
          p.leftKnee += this.turnStep * 0.34;
          p.rightKnee += this.turnStep * 0.34;
          p.bodyRoll += -cross * 0.13;
          p.bodyYaw += cross * 0.16;
        }

        // 摆臂：与腿反相，前摆收紧肘、后摆甩开，幅度比原来大一半
        const armAmp = 0.8 + 0.46 * sprint;
        p.leftArm = -swing * armAmp;
        p.rightArm = swing * armAmp;
        const fwdL = Math.max(0, -p.leftArm);
        const fwdR = Math.max(0, -p.rightArm);
        // 手臂本来就短，肘部弯太多就成了「抱拳架」，改成接近直臂钟摆
        p.leftElbow = 0.16 + 0.3 * fwdL;
        p.rightElbow = 0.16 + 0.3 * fwdR;
        p.leftArmRoll = 0.3 + 0.1 * sprint;
        p.rightArmRoll = -(0.3 + 0.1 * sprint);
        // 手往前摆时略微收向身体中线，跑起来不会一直支在身体两侧
        p.leftShoulderYaw = -0.18 * fwdL;
        p.rightShoulderYaw = 0.18 * fwdR;

        // 每步一次弹跳（一个步幅两次），冲刺时起伏更明显；再叠一点左右晃动
        const bounce = Math.abs(swing);
        p.bodyY = -0.035 + bounce * (0.07 + 0.07 * sprint);
        p.bodyX = Math.sin(stride) * 0.02 * move;
        p.bodyRoll = swing * 0.07 * move + this.turnLean;
        // 骨盆跟着摆腿拧一点：跑动时同侧髋往前送，斜俯视下这个扭转最容易被看出来
        p.bodyYaw = swing * 0.1 * Math.min(move, 1);
        p.pitch = -(0.1 + 0.24 * sprint) - this.gaitLean;
        // 身体前倾、上下颠的时候头要稳住，视线才不会跟着乱点
        p.headPitch = -(0.08 + 0.15 * sprint) + bounce * 0.05;
        p.headYaw = -p.bodyYaw * 0.8 + cos * 0.04;
      } else {
        // 站立：呼吸起伏 + 重心在两脚间缓缓倒换 + 轻微晃身
        const breathe = Math.sin(time * 2.1 + this.breathPhase);
        const sway = Math.sin(time * 0.9 + this.breathPhase * 1.7);
        p.bodyY = breathe * 0.03;
        p.bodyX = sway * 0.035;
        p.bodyRoll = sway * 0.025 + this.turnLean * 0.4;
        p.leftArm = breathe * 0.07 + sway * 0.05;
        p.rightArm = -breathe * 0.07 - sway * 0.05;
        p.leftElbow = 0.3 + breathe * 0.03;
        p.rightElbow = 0.3 - breathe * 0.03;
        // 重心倒向哪侧，哪条腿略松、另一条略撑，站姿不会像立正
        p.leftKnee = 0.08 + Math.max(0, -sway) * 0.09;
        p.rightKnee = 0.08 + Math.max(0, sway) * 0.09;
        p.leftFoot = sway * 0.06;
        p.rightFoot = -sway * 0.06;
        p.pitch = -0.03;
        p.headYaw = Math.sin(time * 0.7 + this.breathPhase) * 0.14;
        p.headPitch = breathe * 0.02;
      }
    }

    if (active === 'pass') {
      // 传球：支撑脚踩定 → 摆腿推球 → 送腿跟随
      if (phase < 0.28) {
        const t = ease(phase / 0.28);
        p.rightLeg = blend(0, 0.55, t);
        p.rightKnee = blend(0.15, 1.0, t);
        p.leftKnee = blend(0.15, 0.45, t);
        p.bodyRoll = 0.09 * t;
        p.pitch = 0.05 * t;
        p.leftArm = -0.28 * t;
        p.rightArm = 0.22 * t;
        p.leftElbow = 0.45;
        p.rightElbow = 0.3 + 0.45 * t;
      } else if (phase < 0.56) {
        const t = ease((phase - 0.28) / 0.28);
        p.rightLeg = blend(0.55, -1.05, t);
        p.rightKnee = blend(1.0, 0.16, t);
        p.leftKnee = 0.45;
        p.bodyRoll = blend(0.09, -0.14, t);
        p.pitch = blend(0.05, -0.12, t);
        p.leftArm = blend(-0.28, 0.22, t);
        p.rightArm = blend(0.22, -0.3, t);
        p.leftElbow = 0.5;
        p.rightElbow = blend(0.75, 0.35, t);
      } else {
        const t = ease((phase - 0.56) / 0.44);
        p.rightLeg = blend(-1.05, 0, t);
        p.rightKnee = blend(0.16, 0.15, t);
        p.leftKnee = blend(0.45, 0.15, t);
        p.bodyRoll = blend(-0.14, 0, t);
        p.pitch = blend(-0.12, -0.03, t);
        p.leftArm = blend(0.22, 0, t);
        p.rightArm = blend(-0.3, 0, t);
        p.leftElbow = blend(0.5, 0.32, t);
        p.rightElbow = blend(0.35, 0.32, t);
      }
    } else if (active === 'shoot') {
      // 射门：引腿蓄力 → 抽射击球 → 随势送腿 → 收重心
      if (phase < 0.26) {
        const t = ease(phase / 0.26);
        p.rightLeg = blend(0, 1.25, t);
        p.rightKnee = blend(0.1, 1.15, t);
        p.leftLeg = blend(0, -0.2, t);
        p.leftKnee = blend(0.1, 0.4, t);
        p.bodyRoll = blend(0, 0.2, t);
        p.bodyY = blend(0, -0.05, t);
        p.pitch = blend(0, 0.16, t);
        p.leftArm = blend(0, 0.45, t);
        p.rightArm = blend(0, -0.55, t);
        p.leftElbow = blend(0.32, 0.7, t);
        p.rightElbow = blend(0.32, 0.55, t);
      } else if (phase < 0.46) {
        const t = ease((phase - 0.26) / 0.2);
        p.rightLeg = blend(1.25, -1.95, t);
        p.rightKnee = blend(1.15, 0.05, t);
        p.leftLeg = blend(-0.2, 0.55, t);
        p.leftKnee = 0.4;
        p.bodyRoll = blend(0.2, -0.34, t);
        p.bodyY = blend(-0.05, -0.14, t);
        p.pitch = blend(0.16, -0.22, t);
        p.leftArm = blend(0.45, -0.8, t);
        p.rightArm = blend(-0.55, 0.9, t);
        p.leftElbow = blend(0.7, 0.35, t);
        p.rightElbow = blend(0.55, 0.2, t);
      } else if (phase < 0.7) {
        const t = ease((phase - 0.46) / 0.24);
        p.rightLeg = blend(-1.95, -1.0, t);
        p.rightKnee = blend(0.05, 0.5, t);
        p.leftLeg = blend(0.55, 0.2, t);
        p.leftKnee = blend(0.4, 0.3, t);
        p.bodyRoll = blend(-0.34, -0.16, t);
        p.bodyY = blend(-0.14, -0.06, t);
        p.pitch = blend(-0.22, -0.1, t);
        p.leftArm = blend(-0.8, -0.2, t);
        p.rightArm = blend(0.9, 0.3, t);
        p.leftElbow = blend(0.35, 0.45, t);
        p.rightElbow = blend(0.2, 0.45, t);
      } else {
        const t = ease((phase - 0.7) / 0.3);
        p.rightLeg = blend(-1.0, 0, t);
        p.rightKnee = blend(0.5, 0.12, t);
        p.leftLeg = blend(0.2, 0, t);
        p.leftKnee = blend(0.3, 0.12, t);
        p.bodyRoll = blend(-0.16, 0, t);
        p.bodyY = blend(-0.06, 0, t);
        p.pitch = blend(-0.1, -0.03, t);
        p.leftArm = blend(-0.2, 0, t);
        p.rightArm = blend(0.3, 0, t);
        p.leftElbow = blend(0.45, 0.32, t);
        p.rightElbow = blend(0.45, 0.32, t);
      }
    } else if (active === 'header') {
      // 头球：蹬地起跳 → 空中收腿张臂顶球 → 落地屈膝缓冲
      if (phase < 0.3) {
        const t = ease(phase / 0.3);
        p.bodyY = 0.8 * t;
        p.leftLeg = -0.28 * t;
        p.rightLeg = -0.28 * t;
        p.leftKnee = 0.55 * t;
        p.rightKnee = 0.55 * t;
        p.leftArm = -0.95 * t;
        p.rightArm = -0.95 * t;
        p.leftArmRoll = -0.3 * t;
        p.rightArmRoll = 0.3 * t;
        p.leftElbow = 0.32 + 0.4 * t;
        p.rightElbow = 0.32 + 0.4 * t;
        p.pitch = -0.12 * t;
      } else if (phase < 0.58) {
        const t = ease((phase - 0.3) / 0.28);
        p.bodyY = blend(0.8, 0.62, t);
        p.pitch = blend(-0.12, -0.42, t);
        p.leftLeg = blend(-0.28, 0.1, t);
        p.rightLeg = blend(-0.28, -0.1, t);
        p.leftKnee = blend(0.55, 0.35, t);
        p.rightKnee = blend(0.55, 0.35, t);
        p.leftArm = blend(-0.95, -0.5, t);
        p.rightArm = blend(-0.95, 0.5, t);
        p.leftElbow = blend(0.72, 0.4, t);
        p.rightElbow = blend(0.72, 0.4, t);
      } else {
        const t = ease((phase - 0.58) / 0.42);
        p.bodyY = blend(0.62, 0, t) - 0.12 * Math.sin(t * Math.PI);
        p.pitch = blend(-0.42, -0.03, t);
        p.leftLeg = blend(0.1, 0, t);
        p.rightLeg = blend(-0.1, 0, t);
        p.leftKnee = blend(0.35, 0.12, t);
        p.rightKnee = blend(0.35, 0.12, t);
        p.leftArm = blend(-0.5, 0, t);
        p.rightArm = blend(0.5, 0, t);
        p.leftElbow = blend(0.4, 0.32, t);
        p.rightElbow = blend(0.4, 0.32, t);
      }
    } else if (active === 'jump') {
      // 起跳争顶：蹬地伸展 → 空中收腿张臂 → 落地前伸腿（高度由 jumpTimer 叠加）
      const jp = this.jumpTimer > 0 ? this.jumpPhase : phase;
      if (jp < 0.22) {
        const t = ease(jp / 0.22);
        p.leftLeg = blend(0, 0.3, t);
        p.rightLeg = blend(0, 0.3, t);
        p.leftKnee = blend(0.12, 0.02, t);
        p.rightKnee = blend(0.12, 0.02, t);
        p.leftArm = blend(0, -1.0, t);
        p.rightArm = blend(0, -1.0, t);
        p.leftElbow = 0.6;
        p.rightElbow = 0.6;
        p.pitch = -0.06;
      } else if (jp < 0.72) {
        const t = ease((jp - 0.22) / 0.5);
        p.leftLeg = blend(0.3, -0.55, t);
        p.rightLeg = blend(0.3, -0.45, t);
        p.leftKnee = blend(0.02, 1.05, t);
        p.rightKnee = blend(0.02, 0.95, t);
        p.leftArm = blend(-1.0, 0.35, t);
        p.rightArm = blend(-1.0, 0.35, t);
        p.leftArmRoll = 0.4 * t;
        p.rightArmRoll = -0.4 * t;
        p.leftElbow = 0.75;
        p.rightElbow = 0.75;
        p.pitch = blend(-0.06, -0.2, t);
        p.headPitch = -0.16;
      } else {
        const t = ease((jp - 0.72) / 0.28);
        p.leftLeg = blend(-0.55, 0.12, t);
        p.rightLeg = blend(-0.45, 0.12, t);
        p.leftKnee = blend(1.05, 0.45, t);
        p.rightKnee = blend(0.95, 0.45, t);
        p.leftArm = blend(0.35, 0, t);
        p.rightArm = blend(0.35, 0, t);
        p.leftArmRoll = blend(0.4, 0, t);
        p.rightArmRoll = blend(-0.4, 0, t);
        p.leftElbow = blend(0.75, 0.45, t);
        p.rightElbow = blend(0.75, 0.45, t);
        p.pitch = blend(-0.2, -0.05, t);
      }
    } else if (active === 'trap') {
      // 停球：抬脚迎球 → 脚背往回收把球卸在脚前 → 落脚踩定
      if (phase < 0.36) {
        const t = ease(phase / 0.36);
        // 脚抬到身前，脚背朝向来球
        p.rightLeg = blend(0, -1.2, t);
        p.rightKnee = blend(0.15, 1.5, t);
        p.leftLeg = blend(0, 0.12, t);
        p.leftKnee = blend(0.1, 0.34, t);
        p.bodyY = blend(0, -0.12, t);
        p.bodyRoll = 0.1 * t;
        p.pitch = 0.1 * t;
        p.leftArm = blend(0, 0.4, t);
        p.rightArm = blend(0, -0.3, t);
        p.leftArmRoll = 0.35 * t;
        p.rightArmRoll = -0.35 * t;
        p.leftElbow = blend(0.32, 0.75, t);
        p.rightElbow = blend(0.32, 0.7, t);
        p.headPitch = 0.3 * t;
      } else if (phase < 0.66) {
        const t = ease((phase - 0.36) / 0.3);
        // 脚往下收，把球卸在脚前
        p.rightLeg = blend(-1.2, -0.4, t);
        p.rightKnee = blend(1.5, 0.62, t);
        p.leftLeg = blend(0.12, 0.06, t);
        p.leftKnee = blend(0.34, 0.5, t);
        p.bodyY = blend(-0.12, -0.2, t);
        p.bodyRoll = blend(0.1, 0.03, t);
        p.pitch = blend(0.1, 0.04, t);
        p.leftArm = blend(0.4, 0.3, t);
        p.rightArm = blend(-0.3, -0.1, t);
        p.leftElbow = blend(0.75, 0.6, t);
        p.rightElbow = blend(0.7, 0.6, t);
        p.headPitch = blend(0.3, 0.36, t);
      } else {
        const t = ease((phase - 0.66) / 0.34);
        p.rightLeg = blend(-0.4, 0, t);
        p.rightKnee = blend(0.62, 0.14, t);
        p.leftLeg = blend(0.06, 0, t);
        p.leftKnee = blend(0.5, 0.12, t);
        p.bodyY = blend(-0.2, -0.02, t);
        p.bodyRoll = blend(0.03, 0, t);
        p.pitch = blend(0.04, -0.03, t);
        p.leftArm = blend(0.3, 0, t);
        p.rightArm = blend(-0.1, 0, t);
        p.leftArmRoll = blend(0.35, 0, t);
        p.rightArmRoll = blend(-0.35, 0, t);
        p.leftElbow = blend(0.6, 0.32, t);
        p.rightElbow = blend(0.6, 0.32, t);
        p.headPitch = blend(0.36, 0.1, t);
      }
    } else if (active === 'touch') {
      // 触球：脚内侧轻轻一点，把球拨到带球位置
      const s = Math.sin(phase * Math.PI);
      p.rightLeg = -0.55 * s;
      p.rightKnee = 0.16 + 0.3 * s;
      p.leftLeg = 0.1 * s;
      p.leftKnee = 0.14 + 0.1 * s;
      p.rightShoulderYaw = 0.18 * s;
      p.bodyY = -0.03 - 0.05 * s;
      p.pitch = -0.06 - 0.08 * s;
      p.leftArm = 0.22 * s;
      p.rightArm = 0.18 * s;
      p.leftElbow = 0.4;
      p.rightElbow = 0.4;
      p.headPitch = 0.24 * s;
    } else if (active === 'save') {
      const side = this.anim.side;
      p.bodyRoll = side * 1.25 * Math.sin(phase * Math.PI);
      p.bodyY = -0.5 * Math.sin(phase * Math.PI);
      p.pitch = -0.1 * Math.sin(phase * Math.PI);
      p.leftArmRoll = 0.9 * Math.sin(phase * Math.PI);
      p.rightArmRoll = -0.9 * Math.sin(phase * Math.PI);
      p.leftLeg = 0.5 * Math.sin(phase * Math.PI);
      p.rightLeg = -0.5 * Math.sin(phase * Math.PI);
      p.leftKnee = 0.4 * Math.sin(phase * Math.PI);
      p.rightKnee = 0.4 * Math.sin(phase * Math.PI);
    } else if (active === 'dive') {
      // 飞扑：蹬地蓄力 → 横身腾空 → 落地缓冲
      const side = this.anim.side;
      if (phase < 0.2) {
        const t = ease(phase / 0.2);
        p.bodyY = blend(0, -0.32, t);
        p.bodyRoll = side * 0.26 * t;
        p.leftLeg = blend(0, 0.7, t);
        p.rightLeg = blend(0, -0.7, t);
        p.leftKnee = 0.5 * t;
        p.rightKnee = 0.5 * t;
        p.leftArm = blend(0, -0.6, t);
        p.rightArm = blend(0, -0.6, t);
        p.leftArmRoll = blend(0, 0.3, t);
        p.rightArmRoll = blend(0, -0.3, t);
      } else if (phase < 0.62) {
        const t = ease((phase - 0.2) / 0.42);
        p.bodyY = blend(-0.32, 0.5, t);
        p.bodyRoll = side * blend(0.26, 1.5, t);
        p.bodyX = side * 0.55 * t;
        p.leftLeg = blend(0.7, 0.3, t);
        p.rightLeg = blend(-0.7, -0.2, t);
        p.leftKnee = blend(0.5, 0.15, t);
        p.rightKnee = blend(0.5, 0.15, t);
        p.leftArm = -1.15;
        p.rightArm = -1.15;
        p.leftArmRoll = side > 0 ? -0.55 : 1.35;
        p.rightArmRoll = side > 0 ? -1.35 : 0.55;
        p.leftElbow = 0.2;
        p.rightElbow = 0.2;
      } else {
        const t = ease((phase - 0.62) / 0.38);
        p.bodyY = blend(0.5, 0, t);
        p.bodyRoll = side * blend(1.5, 0, t);
        p.bodyX = side * blend(0.55, 0, t);
        p.leftLeg = blend(0.3, 0, t);
        p.rightLeg = blend(-0.2, 0, t);
        p.leftKnee = blend(0.15, 0.4, t);
        p.rightKnee = blend(0.15, 0.4, t);
        p.leftArm = blend(-1.15, 0, t);
        p.rightArm = blend(-1.15, 0, t);
        p.leftArmRoll = blend(side > 0 ? -0.55 : 1.35, 0, t);
        p.rightArmRoll = blend(side > 0 ? -1.35 : 0.55, 0, t);
        p.leftElbow = blend(0.2, 0.5, t);
        p.rightElbow = blend(0.2, 0.5, t);
      }
    } else if (active === 'catch') {
      // 抱球瞬间：屈膝下沉、双臂前伸合拢把球抱住
      const t = Math.sin(phase * Math.PI);
      p.bodyY = -0.12 - 0.2 * t;
      p.bodyRoll = -this.anim.side * 0.1 * t;
      p.leftArm = 1.1 + 0.4 * t;
      p.rightArm = 1.1 + 0.4 * t;
      p.leftArmRoll = 0.4;
      p.rightArmRoll = -0.4;
      p.leftElbow = 0.95;
      p.rightElbow = 0.95;
      p.leftLeg = 0.3 * t;
      p.rightLeg = -0.3 * t;
      p.leftKnee = 0.55 * t;
      p.rightKnee = 0.55 * t;
    } else if (active === 'hold') {
      // 抱球站立：球抱在胸前，身体随呼吸起伏
      p.bodyY = -0.1 + Math.sin(time * 3) * 0.035;
      p.leftArm = 1.5;
      p.rightArm = 1.5;
      p.leftArmRoll = 0.34;
      p.rightArmRoll = -0.34;
      p.leftElbow = 0.95;
      p.rightElbow = 0.95;
      p.leftLeg = 0.14;
      p.rightLeg = -0.14;
      p.leftKnee = 0.2;
      p.rightKnee = 0.2;
    } else if (active === 'punch') {
      // 单拳托出：手臂上抬向外把球打出
      const t = Math.sin(phase * Math.PI);
      p.rightArm = 2.3 * t;
      p.leftArm = 0.8 * t;
      p.rightArmRoll = -0.45 * t;
      p.leftArmRoll = 0.25 * t;
      p.rightElbow = 0.08;
      p.leftElbow = 0.3;
      p.bodyY = 0.22 * t;
      p.bodyRoll = -this.anim.side * 0.18 * t;
      p.pitch = 0.1 * t;
      p.leftLeg = -0.25 * t;
      p.rightLeg = 0.25 * t;
      p.leftKnee = 0.35 * t;
      p.rightKnee = 0.35 * t;
    } else if (active === 'throw') {
      // 手抛球：收臂后摆蓄力 → 甩臂出手
      if (phase < 0.4) {
        const t = ease(phase / 0.4);
        p.rightArm = -1.05 * t;
        p.leftArm = 1 * t;
        p.leftElbow = 0.3 + 0.6 * t;
        p.rightElbow = 0.3 + 0.5 * t;
        p.bodyRoll = 0.14 * t;
        p.bodyY = -0.06 * t;
        p.pitch = 0.08 * t;
        p.leftKnee = 0.2 * t;
        p.rightKnee = 0.2 * t;
      } else {
        const t = ease((phase - 0.4) / 0.6);
        p.rightArm = blend(-1.05, 2.05, t);
        p.leftArm = blend(1, 0.5, t);
        p.rightElbow = blend(0.8, 0.1, t);
        p.leftElbow = blend(0.9, 0.6, t);
        p.bodyRoll = blend(0.14, -0.14, t);
        p.bodyY = blend(-0.06, 0, t);
        p.pitch = blend(0.08, -0.12, t);
        p.leftKnee = blend(0.2, 0.1, t);
        p.rightKnee = blend(0.2, 0.1, t);
      }
    } else if (active === 'smother') {
      // 出击扑脚下球：低身下扑把球按住
      const t = Math.sin(phase * Math.PI);
      p.bodyY = -0.5 * t;
      p.bodyRoll = this.anim.side * 0.7 * t;
      p.pitch = -0.2 * t;
      p.leftArm = 1.25 * t;
      p.rightArm = 1.25 * t;
      p.leftArmRoll = 0.5 * t;
      p.rightArmRoll = -0.5 * t;
      p.leftElbow = 0.6 * t;
      p.rightElbow = 0.6 * t;
      p.leftLeg = 0.6 * t;
      p.rightLeg = -0.6 * t;
      p.leftKnee = 0.9 * t;
      p.rightKnee = 0.9 * t;
    } else if (active === 'ready') {
      // 门将准备姿态：屈膝、张臂、脚下来回小幅调整，节奏同样错开
      const t = time + this.breathPhase;
      p.bodyY = -0.16 + Math.sin(t * 2.4) * 0.03;
      p.bodyRoll = Math.sin(t * 1.7) * 0.06;
      p.leftArm = 0.38 + Math.sin(t * 1.3) * 0.05;
      p.rightArm = 0.38 - Math.sin(t * 1.3) * 0.05;
      p.leftArmRoll = 0.58 + Math.sin(t * 2.2) * 0.07;
      p.rightArmRoll = -0.58 - Math.sin(t * 2.2) * 0.07;
      p.leftElbow = 0.5 + Math.sin(t * 2.2) * 0.06;
      p.rightElbow = 0.5 - Math.sin(t * 2.2) * 0.06;
      // 两脚交替小碎步调整重心，脚尖跟着微微翘落
      const shuffle = Math.sin(t * 2.4);
      p.leftLeg = 0.24 + shuffle * 0.07;
      p.rightLeg = -0.24 - shuffle * 0.07;
      p.leftKnee = 0.34 + Math.max(0, shuffle) * 0.06;
      p.rightKnee = 0.34 + Math.max(0, -shuffle) * 0.06;
      p.leftFoot = shuffle * 0.12;
      p.rightFoot = -shuffle * 0.12;
      p.headYaw = Math.sin(t * 1.1) * 0.16;
      p.pitch = -0.1;
    }

    if (this.tackleTimer > 0) {
      // 滑铲：侧身贴地滑出去，前腿伸出、后腿收起、手臂张开保持平衡
      const side = this.tackleDir.x >= 0 ? 1 : -1;
      // 身体几乎横躺贴地，靠近球的那条腿伸出去铲，另一条腿折在臀下
      p.bodyRoll = side * 1.24;
      p.bodyY = 0.04;
      p.bodyX = this.facing.y * 0.12;
      p.pitch = -0.12;
      p.leftLeg = side > 0 ? -1.05 : 0.25;
      p.rightLeg = side > 0 ? 0.25 : -1.05;
      p.leftKnee = side > 0 ? 0.12 : 1.15;
      p.rightKnee = side > 0 ? 1.15 : 0.12;
      p.leftArm = -0.9;
      p.rightArm = -0.7;
      p.leftArmRoll = side * 0.6;
      p.rightArmRoll = side * 0.6;
      p.leftElbow = 1.1;
      p.rightElbow = 0.95;
    }

    return p;
  }
}

export class Ball {
  constructor(scene) {
    this.pos = new THREE.Vector2(0, 0);
    this.prevPos = new THREE.Vector2(0, 0);
    this.vel = new THREE.Vector2();
    this.radius = BALL_RADIUS;
    this.y = this.radius;
    this.vy = 0;
    // 上一帧高度，给横梁做扫掠碰撞（高速球一帧就能跳过整根横梁）
    this.prevY = this.radius;
    this.lastTouchTeam = null;
    this.lastTouchPlayer = null;
    // 被门将抱在手里时指向门将，跳过常规物理
    this.holder = null;
    // 定位球摆好、等玩家开球期间，球定在原地不受物理与碰撞影响
    this.frozen = false;
    // 已经钻进网窝：网兜开始兜球，球不会再从网里飞出去
    this.inNet = false;
    // 门将刚开出/手抛出的球有保护期：对方球员在这段时间、这段距离内碰不到球
    this.protectTimer = 0;
    this.protectTeam = null;
    this.protectRadius = 0;
    this.protectOrigin = new THREE.Vector2();
    // 上一帧位置，用来算滚动的转角
    this._lastX = 0;
    this._lastZ = 0;
    // 本帧落地时的冲击速度，交给主循环放落地音效；0 表示没落地
    this.bounceEvent = 0;

    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(this.radius * 2, 24, 16),
      applyToonShader(new THREE.MeshLambertMaterial({ map: ballTexture }), 0xffffff, 0.42)
    );
    addOutline(this.mesh, 1.07);
    // 球的动态赤道光带：跟着球一起滚，颜色跟随最后触球方
    this.band = new THREE.Mesh(
      new THREE.TorusGeometry(this.radius * 2 + 0.03, 0.035, 6, 32),
      new THREE.MeshBasicMaterial({
        color: 0xff5544,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.band.rotation.x = Math.PI / 2;
    this.mesh.add(this.band);
    this.bandTime = 0;
    this.mesh.position.set(0, this.y, 0);
    scene.add(this.mesh);

    // 飞行拖尾：残影球 + 速度线，拉伸和淡出都交给着色器按球速控制
    this.trail = [];
    this.trailHistory = [];
    for (let i = 0; i < 4; i++) {
      const ghost = new THREE.Mesh(
        new THREE.SphereGeometry(this.radius * 2, 16, 12),
        createTrailMaterial(0xffffff)
      );
      ghost.visible = false;
      scene.add(ghost);
      this.trail.push(ghost);
    }
    this.speedLines = [];
    for (let i = 0; i < 3; i++) {
      const line = new THREE.Mesh(
        new THREE.BoxGeometry(0.09, 0.09, 1),
        createTrailMaterial(0xffffff)
      );
      line.visible = false;
      scene.add(line);
      this.speedLines.push(line);
    }

    // 高空球地面投影，方便判断球的落点
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(this.radius * 1.15, 20),
      new THREE.MeshBasicMaterial({ color: 0x122a0d, transparent: true, opacity: 0.28, depthWrite: false })
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.set(0, 0.02, 0);
    scene.add(this.shadow);
  }

  reset() {
    this.pos.set(0, 0);
    this.vel.set(0, 0);
    this.y = this.radius;
    this.vy = 0;
    this.lastTouchTeam = null;
    this.lastTouchPlayer = null;
    this.holder = null;
    this.frozen = false;
    this.inNet = false;
    this.clearShield();
    this._lastX = 0;
    this._lastZ = 0;
    this.mesh.position.set(0, this.y, 0);
    this.mesh.rotation.set(0, 0, 0);
    this.trailHistory.length = 0;
    for (const ghost of this.trail) ghost.visible = false;
    for (const line of this.speedLines) line.visible = false;
  }

  // 飞行拖尾：记录最近几帧位置，球速够快时把残影沿速度方向拉长、渐隐
  _updateTrail() {
    const speed = this.vel.length();
    const active = speed > 11 && !this.holder && !this.frozen;
    this.trailHistory.unshift(new THREE.Vector3(this.pos.x, this.y, this.pos.y));
    if (this.trailHistory.length > 6) this.trailHistory.pop();
    const intensity = THREE.MathUtils.clamp((speed - 11) / 26, 0, 1);
    const dir = active
      ? new THREE.Vector3(this.vel.x, 0, this.vel.y).normalize()
      : new THREE.Vector3(0, 0, 1);
    const tint = this.lastTouchTeam === 'blue' ? 0x4da8ff : 0xff5544;

    for (let i = 0; i < this.trail.length; i++) {
      const ghost = this.trail[i];
      const point = this.trailHistory[i + 1];
      ghost.visible = active && Boolean(point);
      if (!ghost.visible) continue;
      ghost.position.copy(point);
      const uniforms = ghost.material.uniforms;
      uniforms.uColor.value.setHex(tint);
      uniforms.uAlpha.value = (0.42 - i * 0.085) * intensity;
      uniforms.uSpeed.value = intensity * 0.7;
      uniforms.uDir.value.copy(dir);
    }
    for (let i = 0; i < this.speedLines.length; i++) {
      const line = this.speedLines[i];
      line.visible = active && intensity > 0.12;
      if (!line.visible) continue;
      const back = 0.9 + i * 0.7;
      line.position.set(this.pos.x - dir.x * back, this.y, this.pos.y - dir.z * back);
      line.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      line.scale.set(1, 1, 1.2 + intensity * 1.8 + i * 0.35);
      const uniforms = line.material.uniforms;
      uniforms.uColor.value.setHex(tint);
      uniforms.uAlpha.value = (0.3 - i * 0.07) * intensity;
      uniforms.uSpeed.value = 0;
    }
  }

  // 门将出球保护：从出球点开始的一段距离、一段时间内，对方碰不到球
  shield(team, duration = 0.85, radius = 9) {
    this.protectTimer = duration;
    this.protectTeam = team;
    this.protectRadius = radius;
    this.protectOrigin.copy(this.pos);
  }

  clearShield() {
    this.protectTimer = 0;
    this.protectTeam = null;
    this.protectRadius = 0;
  }

  // 这名球员此刻是否被保护期挡在球外（自己队友可以正常接球）
  shieldedFrom(player) {
    if (this.protectTimer <= 0 || !this.protectTeam) return false;
    if (player.team === this.protectTeam) return false;
    return this.protectOrigin.distanceTo(this.pos) < this.protectRadius;
  }

  update(dt) {
    this.bounceEvent = 0;
    this._updateTrail();
    // 赤道光带：速度越快越亮，颜色跟随最后触球方
    if (this.band) {
      this.bandTime += dt;
      const speed = this.vel.length();
      const rush = Math.min(speed / 38, 1);
      const beat = Math.sin(this.bandTime * (4 + rush * 6));
      this.band.material.opacity = THREE.MathUtils.clamp(0.5 + beat * 0.18 + rush * 0.3, 0.2, 1);
      this.band.material.color.set(this.lastTouchTeam === 'blue' ? 0x4da8ff : 0xff5544);
      this.band.scale.setScalar(1 + 0.03 * beat);
    }
    if (this.protectTimer > 0) {
      this.protectTimer -= dt;
      if (this.protectTimer <= 0) this.clearShield();
    }
    if (this.holder) {
      // 门将抱球：球固定在双手之间，跟随门将移动
      const holder = this.holder;
      this.pos.set(holder.pos.x + holder.facing.x * 0.5, holder.pos.y + holder.facing.y * 0.5);
      this.vel.set(0, 0);
      this.vy = 0;
      this.y = 1.15;
      this.mesh.position.set(this.pos.x, this.y, this.pos.y);
      this._markRolled();
      this.shadow.position.set(holder.pos.x, 0.02, holder.pos.y);
      this.shadow.scale.setScalar(1.1);
      this.shadow.material.opacity = 0.2;
      return;
    }

    if (this.frozen) {
      // 定位球未开出：球钉在原地，只同步网格
      this.vel.set(0, 0);
      this.vy = 0;
      this.mesh.position.set(this.pos.x, this.y, this.pos.y);
      this._markRolled();
      this.shadow.position.set(this.pos.x, 0.02, this.pos.y);
      this.shadow.scale.setScalar(1);
      this.shadow.material.opacity = 0.3;
      return;
    }

    // 记录上一帧位置，供高速球做扫掠碰撞，避免穿过球员
    this.prevPos.copy(this.pos);
    this.pos.addScaledVector(this.vel, dt);
    // 空气阻力随速度平方增长：贴地滚的球只受滚动阻力，飞在空中的快球衰减更明显，
    // 一脚 70 的长传到门前会自然掉到 55 左右，而不是全程匀速。进网窝再补一道强阻尼。
    const speed = this.vel.length();
    const airborne = this.y > this.radius + 0.05;
    const decay = this.inNet ? 4.4 : airborne ? 0.18 + speed * 0.0034 : 0.72;
    this.vel.multiplyScalar(Math.exp(-decay * dt));
    if (speed < 1.2 && !airborne) this.vel.set(0, 0);

    this.prevY = this.y;
    this.vy -= 20 * dt;
    this.y += this.vy * dt;
    if (this.y < this.radius) {
      const impact = Math.abs(this.vy);
      this.y = this.radius;
      // 落地反弹：球打得越狠回弹越高，同时被地面吃掉一部分水平速度（不是无损弹跳）
      if (impact > 1.5) {
        const restitution = THREE.MathUtils.clamp(0.38 + impact * 0.012, 0.4, 0.62);
        this.vy = impact * restitution;
        this.vel.multiplyScalar(0.94);
        this.bounceEvent = impact;
      } else {
        this.vy = 0;
      }
    }

    // 球网碰撞：后网、侧网、顶网把球兜在门里
    this.constrainNet();

    this.mesh.position.set(this.pos.x, this.y, this.pos.y);
    this.roll();

    const height = Math.max(0, this.y - this.radius);
    this.shadow.position.set(this.pos.x, 0.02, this.pos.y);
    this.shadow.scale.setScalar(1 + height * 0.14);
    this.shadow.material.opacity = Math.max(0.08, 0.3 - height * 0.05);
  }

  // 滚动：用这一帧真正走过的距离算转角（弧长 = 位移），绕垂直于行进方向的水平轴转。
  // 带球时球是被直接挪到脚前的，速度是 0，所以不能只看 vel。
  roll() {
    const dx = this.pos.x - this._lastX;
    const dz = this.pos.y - this._lastZ;
    this._lastX = this.pos.x;
    this._lastZ = this.pos.y;
    const dist = Math.hypot(dx, dz);
    // 大跳变（门将抱球、定位球摆位、开球重置）不是在滚，跳过
    if (dist < 0.0008 || dist > 2) return;
    _rollAxis.set(dz, 0, -dx).normalize();
    this.mesh.rotateOnWorldAxis(_rollAxis, dist / this.radius);
  }

  _markRolled() {
    this._lastX = this.pos.x;
    this._lastZ = this.pos.y;
  }

  // 球穿过门线：保留一点余势撞上网兜，再被网吞住，不会再飞出场外
  onGoal(zSign) {
    this.inNet = true;
    this.holder = null;
    this.vel.multiplyScalar(0.5);
    this.vy *= 0.4;
    this.y = Math.max(this.y, this.radius);
    // 别卡在门线上，往网窝里送一段，斜俯视下一眼就能看出球在网里
    const inside = FIELD.halfLength + 0.95;
    if (Math.abs(this.pos.y) < inside) this.pos.y = zSign * inside;
    this.mesh.position.set(this.pos.x, this.y, this.pos.y);
    this._markRolled();
    this.shadow.position.set(this.pos.x, 0.02, this.pos.y);
  }

  // 球门笼子里的网：挡后网、侧网、顶网
  constrainNet() {
    const { halfLength: hl, goalHalfWidth: gw, goalDepth: gd, goalHeight: gh } = FIELD;
    const zAbs = Math.abs(this.pos.y);
    if (zAbs <= hl) {
      this.inNet = false;
      return;
    }
    // 只认从门框宽度内、横梁下方过去的球；从门楣上方飞过的不算进网，交给界外判定
    if (!this.inNet) {
      const inMouth = Math.abs(this.pos.x) < gw - this.radius * 0.35;
      if (!inMouth || this.y > gh - 0.1) return;
      this.inNet = true;
    }

    const r = this.radius * 0.85;
    const zSign = this.pos.y >= 0 ? 1 : -1;

    // 后网
    const backLimit = hl + gd - r;
    if (zAbs > backLimit) {
      this.pos.y = zSign * backLimit;
      // 网布吃能量：撞上去就基本黏住，只留一丝回弹，球不会又弹回场内
      if (this.vel.y * zSign > 0) this.vel.y *= -0.08;
    }

    // 两侧网
    const sideLimit = gw - r;
    if (Math.abs(this.pos.x) > sideLimit) {
      const side = Math.sign(this.pos.x) || 1;
      this.pos.x = side * sideLimit;
      if (this.vel.x * side > 0) this.vel.x *= -0.3;
    }

    // 顶网
    if (this.y > gh - r) {
      this.y = gh - r;
      if (this.vy > 0) this.vy *= -0.25;
    }
  }
}
