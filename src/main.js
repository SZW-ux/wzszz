import * as THREE from 'three';
import { createWorld, FIELD } from './world.js';
import { Player, Ball } from './entities.js';
import { createInput } from './input.js';
import { updateAI, kickBall, resetAI, startTackle } from './ai.js';
import { initAudio, sfx, toggleMute } from './audio.js';

const app = document.getElementById('app');
const hud = document.getElementById('hud');
const toastEl = document.getElementById('toast');
const flashEl = document.getElementById('flash');
const startScreen = document.getElementById('start-screen');
const resultScreen = document.getElementById('result-screen');
const resultTitle = document.getElementById('result-title');
const resultText = document.getElementById('result-text');
const goalTextEl = document.getElementById('goal-text');

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x102008);

// FC 热血足球式视角：正交斜俯视，屏幕横向 = 球场长边，球门在左右两侧
const VIEW_SIZE = 33;
const CAM_ELEVATION = THREE.MathUtils.degToRad(36);
const CAM_DISTANCE = 140;

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 400);

// 窗口越窄，镜头越要退远，保证整条球场 + 两侧球门始终在画面里
function updateFrustum() {
  const aspect = window.innerWidth / window.innerHeight;
  const needView = (FIELD.halfLength * 2 + FIELD.goalDepth * 2 + 9) / aspect;
  const view = Math.max(VIEW_SIZE, needView);
  const halfWidth = (view * aspect) / 2;
  camera.left = -halfWidth;
  camera.right = halfWidth;
  camera.top = view / 2;
  camera.bottom = -view / 2;
  camera.updateProjectionMatrix();
}
updateFrustum();

const camBase = new THREE.Vector3(
  Math.cos(CAM_ELEVATION) * CAM_DISTANCE,
  Math.sin(CAM_ELEVATION) * CAM_DISTANCE,
  0
);
camera.position.copy(camBase);
camera.lookAt(0, 0, 0);

// 全分辨率渲染：几何与线条保持锐利，只有贴图仍是像素风
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NoToneMapping;

function resizeRenderer() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
}
resizeRenderer();
app.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0xffffff, 0.62));
const sun = new THREE.DirectionalLight(0xfff4dc, 0.95);
sun.position.set(26, 46, -18);
sun.castShadow = true;
sun.shadow.mapSize.set(1536, 1536);
sun.shadow.camera.left = -34;
sun.shadow.camera.right = 34;
sun.shadow.camera.top = 46;
sun.shadow.camera.bottom = -46;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 160;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.03;
scene.add(sun);
const fillLight = new THREE.DirectionalLight(0xdfe9ff, 0.24);
fillLight.position.set(-20, 24, -30);
scene.add(fillLight);

createWorld(scene);

const players = [];
const redFormation = [
  [0, -9, false, 'ST'],
  [-7, 10, false, 'DF'],
  [7, 10, false, 'DF'],
  [0, 0, false, 'MF'],
  [0, FIELD.halfLength - 1, true, 'GK'],
];
const blueFormation = [
  [0, 9, false, 'ST'],
  [-7, -10, false, 'DF'],
  [7, -10, false, 'DF'],
  [0, 0, false, 'MF'],
  [0, -(FIELD.halfLength - 1), true, 'GK'],
];

redFormation.forEach(([x, z, isGoalkeeper, role], index) => {
  players.push(new Player({ team: 'red', isHuman: index === 0, index, isGoalkeeper, role, scene }));
});
blueFormation.forEach(([x, z, isGoalkeeper, role], index) => {
  players.push(new Player({ team: 'blue', isHuman: false, index, isGoalkeeper, role, scene }));
});

// 阴影：地面接收、实体投射；透明物（球网、标记）不参与投影
scene.traverse((obj) => {
  if (!obj.isMesh) return;
  const mat = obj.material;
  const transparent = Array.isArray(mat) ? mat.some((m) => m.transparent) : mat.transparent;
  obj.castShadow = !transparent;
  obj.receiveShadow = !transparent;
});

let human = players[0];
const ball = new Ball(scene);
const input = createInput();

let state = 'ready';
let elapsed = 0;
let toastTimer = 0;
let humanCallTimer = 0;
let restartState = null;
const clock = new THREE.Clock();

// 镜头：轻微跟随 + 击球/进球时的屏幕震动
let shakeTime = 0;
let shakeStrength = 0;
let followX = 0;
let followZ = 0;

function addShake(strength, duration = 0.24) {
  shakeStrength = Math.max(shakeStrength, strength);
  shakeTime = Math.max(shakeTime, duration);
}

function triggerFlash() {
  if (!flashEl) return;
  flashEl.classList.remove('on');
  void flashEl.offsetWidth;
  flashEl.classList.add('on');
}

const CHARGE_KEYS = { KeyJ: 'pass', KeyK: 'shoot', Space: 'shoot', KeyU: 'loftpass', KeyI: 'loftshot' };
const CHARGE_MAX = 1.1;
let chargeKey = null;
let chargeTime = 0;

// 蓄力时把人脚下的 3D 蓄力条点亮
function applyChargeVisual(active, progress, type) {
  human.charge.active = active;
  human.charge.progress = progress;
  human.charge.type = type;
}

function resetCharge() {
  chargeKey = null;
  chargeTime = 0;
  applyChargeVisual(false, 0, 'pass');
}

function showToast(text, duration = 1400) {
  toastEl.textContent = text;
  toastEl.classList.remove('hidden');
  toastTimer = duration;
}

function setControlled(player, aim = null) {
  if (player === human) {
    if (aim) human.aim.copy(aim);
    return;
  }
  if (human) {
    human.tackleTimer = 0;
    human.calling = false;
    human.charge.active = false;
    human.aimArrow.visible = false;
  }
  for (const item of players) item.isHuman = false;
  player.isHuman = true;
  human = player;
  // 刚接手时默认瞄准对方球门，一拨方向键就会被移动方向覆盖
  if (aim) human.aim.copy(aim);
  else human.aim.set(0, human.team === 'red' ? -1 : 1);
  humanCallTimer = 0;
  human.calling = false;
  resetCharge();
}

function autoSelectCarrier() {
  const owner = ball.lastTouchPlayer;
  if (!owner || owner.team !== 'red' || owner.isGoalkeeper || owner === human) return;
  if (ball.y < 1.6 && owner.pos.distanceTo(ball.pos) < 2.4 && ball.vel.length() < 22) {
    setControlled(owner);
  }
}

function switchPlayer(step) {
  const squad = players.filter((player) => player.team === 'red' && !player.isGoalkeeper);
  if (squad.length === 0) return;
  const current = squad.indexOf(human);
  const next = squad[(current + step + squad.length) % squad.length];
  if (next === human) return;
  setControlled(next);
  const roleNames = { ST: '前锋', MF: '中场', DF: '后卫', GK: '门将' };
  showToast(`切换控制：${roleNames[next.role] || next.role}`, 900);
}

function resetMatch() {
  redFormation.forEach(([x, z], index) => players[index].setPosition(x, z));
  blueFormation.forEach(([x, z], index) => players[5 + index].setPosition(x, z));
  ball.holder = null;
  ball.reset();
  resetAI();
  for (const player of players) {
    player.tackleTimer = 0;
    player.tackleCooldown = 0;
    player.calling = false;
    player.dribbling = false;
    player.hasBall = false;
    player.kickFlash.visible = false;
    player.possessionRing.visible = false;
    player.pendingKick = null;
    player.charge.active = false;
    player.charge.progress = 0;
    player.chargeBar.visible = false;
    player.holdingBall = false;
    player.diveTimer = 0;
    player.diveCooldown = 0;
    player.releaseTimer = 0;
    player.catchCooldown = 0;
    player.aim.set(0, player.team === 'red' ? -1 : 1);
    player.aimArrow.visible = false;
    player.emote = null;
  }
  setControlled(players[0]);
  resetCharge();
  input.clearReleases();
  restartState = null;
  winnerIsOwnGoal = false;
  ogPlayer = null;
  shakeTime = 0;
  followX = 0;
  followZ = 0;
  state = 'playing';
  startScreen.classList.add('hidden');
  resultScreen.classList.add('hidden');
  hud.classList.remove('hidden');
  sfx('whistle');
  showToast('开球！先进球者获胜', 1800);
}

// 进球瞬间：先停一拍慢慢庆祝，再弹结算面板
let celebrateTimer = 0;
let winnerTeam = 'red';
let winnerIsOwnGoal = false;
let ogPlayer = null;

function playerLabel(player) {
  if (!player) return '防守球员';
  return `${player.team === 'red' ? '红队' : '蓝队'} ${player.index + 1} 号`;
}

function startCelebration(winner, ownGoalBy = null) {
  winnerTeam = winner;
  winnerIsOwnGoal = Boolean(ownGoalBy);
  ogPlayer = ownGoalBy || null;
  state = 'celebrate';
  celebrateTimer = 2.2;
  resetCharge();
  addShake(0.9, 0.55);
  sfx('goal');
  triggerFlash();

  // 进球方举双手庆祝，乌龙的人抱头懊恼；大家站定，不再带着惯性滑步
  for (const player of players) {
    player.vel.set(0, 0);
    player.emote = player.team === winner ? 'cheer' : null;
  }
  if (ogPlayer) ogPlayer.emote = 'dejected';

  if (goalTextEl) {
    goalTextEl.innerHTML = winnerIsOwnGoal
      ? 'OWN GOAL!<span class="goal-sub">乌龙球</span>'
      : 'GOAL!';
    goalTextEl.classList.remove('hidden', 'goal-red', 'goal-blue', 'goal-own');
    goalTextEl.classList.add(winner === 'red' ? 'goal-red' : 'goal-blue');
    if (winnerIsOwnGoal) goalTextEl.classList.add('goal-own');
  }
  if (winnerIsOwnGoal) {
    showToast(`${playerLabel(ogPlayer)} 自摆乌龙，${winner === 'red' ? '红队' : '蓝队'}获胜`, 2400);
  }
}

function endMatch(winner) {
  winnerTeam = winner;
  state = 'finished';
  resetCharge();
  hud.classList.add('hidden');
  resultScreen.classList.remove('hidden');
  if (goalTextEl) goalTextEl.classList.add('hidden');
  const winnerLabel = winner === 'red' ? '红队' : '蓝队';
  resultTitle.textContent = `${winnerLabel}获胜`;
  if (winnerIsOwnGoal) {
    resultText.textContent = `金球制胜！${playerLabel(ogPlayer)} 自摆乌龙，${winnerLabel}收下大礼。`;
  } else {
    resultText.textContent = `金球制胜！${winnerLabel}进球，比赛结束。`;
  }
}

document.getElementById('start-button').addEventListener('click', () => {
  initAudio();
  sfx('ui');
  resetMatch();
});
document.getElementById('restart-button').addEventListener('click', () => {
  initAudio();
  sfx('ui');
  resetMatch();
});

// ===== 出球方向：完全由移动方向决定 =====
// 没有输入时沿用最后一次移动方向，所以站着不动也能保持朝向
function aimDirection() {
  const aim = human.aim.lengthSq() > 0.001 ? human.aim.clone() : human.facing.clone();
  if (aim.lengthSq() < 0.001) aim.set(0, human.team === 'red' ? -1 : 1);
  return aim.normalize();
}

// 传球对象：只从移动方向正前方的扇形里挑，越正对、越近越优先
function pickPassTarget(aim, maxDist = 30) {
  let best = null;
  let bestScore = Infinity;
  for (const mate of players) {
    if (mate.team !== 'red' || mate === human) continue;
    const dx = mate.pos.x - human.pos.x;
    const dz = mate.pos.y - human.pos.y;
    const dist = Math.hypot(dx, dz);
    if (dist < 1.4 || dist > maxDist) continue;
    const cos = (dx * aim.x + dz * aim.y) / dist;
    if (cos < 0.26) continue; // 超过约 ±75° 的不算「前方」
    let score = dist * (1.5 - cos);
    if (mate.calling) score *= 0.6; // 要球的队友优先给他
    if (mate.isGoalkeeper) score *= 1.8; // 尽量不往回传给门将
    if (score < bestScore) {
      bestScore = score;
      best = mate;
    }
  }
  return best;
}

// 射门方向同样取自移动方向；只有本来就大致对着球门时，才把落点收进门框，
// 避免「明明朝着门跑还打飞」，也保留踢向别处的自由度
function shotDirection() {
  const dir = aimDirection();
  const goalZ = human.team === 'red' ? -FIELD.halfLength : FIELD.halfLength;
  const dz = goalZ - human.pos.y;
  if (dz * dir.y > 0 && Math.abs(dir.y) > 0.2) {
    const travel = dz / dir.y;
    const crossX = human.pos.x + dir.x * travel;
    const half = FIELD.goalHalfWidth + 0.6;
    if (Math.abs(crossX) < half + 3.2) {
      const clamped = THREE.MathUtils.clamp(crossX, -half, half);
      return new THREE.Vector2(clamped - human.pos.x, dz).normalize();
    }
  }
  return dir;
}

function releaseKick(key, duration) {
  const action = CHARGE_KEYS[key];
  if (!action) return;

  const p = THREE.MathUtils.clamp((duration - 0.05) / CHARGE_MAX, 0, 1);
  const percent = Math.round(p * 100);

  // 门将抱球时：J 手抛、K 大脚开球，力度同样看蓄力
  if (human.holdingBall) {
    keeperRelease(action, p, percent);
    return;
  }

  // 定位球由玩家开球：球钉在原地，按蓄力方向与力度开出去
  if (restartState && restartState.playerTake) {
    takeRestart(action, p, percent);
    return;
  }

  const aim = aimDirection();

  if (action === 'pass') {
    const mate = pickPassTarget(aim);
    const power = 18 + p * 32;
    if (mate) {
      const lead = 0.18 + p * 0.3;
      kickBall(ball, human.pos.x, human.pos.y, mate.pos.x + mate.vel.x * lead, mate.pos.y + mate.vel.y * lead, power, 'red', human, 'pass');
      showToast(`传球 ${percent}%`, 700);
    } else {
      // 前方没有队友：顺着移动方向直塞
      const reach = 8 + p * 14;
      kickBall(ball, human.pos.x, human.pos.y, human.pos.x + aim.x * reach, human.pos.y + aim.y * reach, power, 'red', human, 'pass');
      showToast(`向前直塞 ${percent}%`, 700);
    }
    human.kickCooldown = 0.4 + p * 0.25;
  } else if (action === 'loftpass') {
    const mate = pickPassTarget(aim, 36);
    const reach = 13 + p * 16;
    const targetX = mate ? mate.pos.x + mate.vel.x * 0.5 : human.pos.x + aim.x * reach;
    const targetZ = mate ? mate.pos.y + mate.vel.y * 0.5 : human.pos.y + aim.y * reach;
    kickBall(ball, human.pos.x, human.pos.y, targetX, targetZ, 20 + p * 30, 'red', human, 'pass', 0.9);
    human.kickCooldown = 0.55 + p * 0.25;
    showToast(`高空挑传 ${percent}%`, 850);
  } else if (action === 'shoot') {
    const dir = shotDirection();
    kickBall(ball, human.pos.x, human.pos.y, human.pos.x + dir.x * 46, human.pos.y + dir.y * 46, 40 + p * 44, 'red', human, 'shoot');
    human.kickCooldown = 0.7 + p * 0.35;
    addShake(0.18 + p * 0.22, 0.2);
    showToast(`射门 ${percent}%`, 700);
  } else if (action === 'loftshot') {
    const dir = shotDirection();
    kickBall(ball, human.pos.x, human.pos.y, human.pos.x + dir.x * 46, human.pos.y + dir.y * 46, 30 + p * 40, 'red', human, 'shoot', 0.7);
    human.kickCooldown = 0.8 + p * 0.35;
    addShake(0.16 + p * 0.2, 0.2);
    showToast(`挑射 ${percent}%`, 850);
  }

  resetCharge();
}

// 门将持球后出球：J 手抛（平快），K 大脚（又高又远）
function keeperRelease(action, p, percent) {
  const keeper = human;
  const dir = aimDirection();
  const throwBall = action === 'pass' || action === 'loftpass';
  const power = throwBall ? 24 + p * 26 : 46 + p * 42;
  const loft = throwBall ? 0.3 + p * 0.25 : 0.6 + p * 0.3;
  const type = throwBall ? 'throw' : 'shoot';

  ball.holder = null;
  keeper.holdingBall = false;
  keeper.catchCooldown = 1.0;
  keeper.kickCooldown = 0.7;
  kickBall(ball, keeper.pos.x, keeper.pos.y, keeper.pos.x + dir.x * 50, keeper.pos.y + dir.y * 50, power, 'red', keeper, type, loft);
  ball.y = 1.05;
  // 手抛/大脚刚出手的球不能被对手一把抢走
  ball.shield('red', throwBall ? 1.0 : 0.7, throwBall ? 10 : 9);
  showToast(throwBall ? `手抛球 ${percent}%` : `大脚开球 ${percent}%`, 800);
  resetCharge();
  // 出球后把控制权交给最靠前的队友，避免玩家呆站在门前
  handOffKeeper();
}

function handOffKeeper() {
  const squad = players.filter((player) => player.team === 'red' && !player.isGoalkeeper);
  if (!squad.length) return;
  squad.sort((a, b) => a.pos.distanceTo(ball.pos) - b.pos.distanceTo(ball.pos));
  setControlled(squad[0]);
}

// 定位球开球：方向来自玩家瞄准，力度来自蓄力条
function takeRestart(action, p, percent) {
  const { type, taker } = restartState;
  const dir = aimDirection();
  const originX = ball.pos.x;
  const originZ = ball.pos.y;
  const reach = 52;
  const lofted = action === 'loftpass' || action === 'loftshot';
  let power;
  let loft;
  let type2;
  if (type === 'corner') {
    // 角球：轻按短传做短角球，长按直接吊入禁区
    power = action === 'pass' ? 26 + p * 18 : 36 + p * 30;
    loft = action === 'pass' ? 0.3 + p * 0.2 : 0.78 + p * 0.18;
    type2 = action === 'pass' ? 'pass' : lofted ? 'pass' : 'shoot';
  } else {
    power = 26 + p * 28;
    loft = 0.25 + p * 0.35;
    type2 = 'throw';
  }

  ball.frozen = false;
  kickBall(ball, originX, originZ, originX + dir.x * reach, originZ + dir.y * reach, power, 'red', taker, type2, loft);
  if (taker) taker.kickCooldown = 0.7;
  human.kickCooldown = Math.max(human.kickCooldown, 0.45);
  restartState = null;
  resetCharge();
  showToast(`${type === 'corner' ? '角球' : '界外球'}开出 ${percent}%`, 800);
}

function updateCharge(dt, canCharge) {
  // 先处理松键：正在蓄力就按蓄力时长出脚，快速点击也能直接出球
  for (const key of Object.keys(CHARGE_KEYS)) {
    const duration = input.consumeRelease(key);
    if (duration <= 0) continue;
    if (!canCharge) continue;
    if (chargeKey === key) {
      releaseKick(key, Math.max(chargeTime, duration));
    } else if (!chargeKey) {
      releaseKick(key, duration);
    }
  }

  // 丢球或按键丢失时取消蓄力
  if (chargeKey && (!canCharge || !input.isDown(chargeKey))) {
    resetCharge();
  }

  if (!chargeKey && canCharge) {
    for (const key of Object.keys(CHARGE_KEYS)) {
      if (input.isDown(key)) {
        chargeKey = key;
        chargeTime = 0;
        break;
      }
    }
  }

  if (chargeKey) {
    chargeTime = Math.min(chargeTime + dt, CHARGE_MAX);
    applyChargeVisual(true, Math.min(1, chargeTime / CHARGE_MAX), CHARGE_KEYS[chargeKey]);
    // 蓄力时放慢脚步，站稳再出脚
    human.vel.multiplyScalar(1 - Math.min(1, dt * 3));
    // 球稳在脚前（朝当前瞄准方向），配合脚下蓄力条与贴地箭头；定位球钉住时不动
    if (!human.holdingBall && !ball.frozen && human.pos.distanceTo(ball.pos) < 2.8 && ball.y < 1.6) {
      const t = Math.min(1, dt * 8);
      ball.pos.x += (human.pos.x + human.aim.x * 1.55 - ball.pos.x) * t;
      ball.pos.y += (human.pos.y + human.aim.y * 1.55 - ball.pos.y) * t;
      ball.vel.set(0, 0);
      ball.y = ball.radius;
      ball.vy = 0;
    }
  } else {
    applyChargeVisual(false, 0, 'pass');
  }
}

function updateHuman(dt) {
  if (human.tackleTimer > 0) {
    human.vel.copy(human.tackleDir).multiplyScalar(human.speed * 1.55);
    return;
  }

  // 屏幕左右 = 世界 z 轴（球门在左右两侧），屏幕上下 = 世界 x 轴
  let mx = (input.isDown('KeyS') ? 1 : 0) - (input.isDown('KeyW') ? 1 : 0);
  let mz = (input.isDown('KeyA') ? 1 : 0) - (input.isDown('KeyD') ? 1 : 0);
  const length = Math.hypot(mx, mz);
  if (length > 0) {
    mx /= length;
    mz /= length;
    // 传球/射门方向 = 移动方向；手感上就是「往哪跑，球就往哪去」
    human.aim.set(mx, mz);
  } else if (!ball.frozen && !human.holdingBall && human.vel.lengthSq() > 1) {
    human.aim.copy(human.vel).normalize();
  }

  // 门将抱住球：只能小步移动调整出球角度，长按 J 手抛 / K 大脚
  if (human.holdingBall) {
    if (length > 0) human.facing.copy(human.aim);
    const speed = human.speed * 0.6;
    human.vel.lerp(new THREE.Vector2(mx * speed, mz * speed), Math.min(1, dt * 9));
    updateCharge(dt, true);
    return;
  }

  const sprint = input.isDown('ShiftLeft') || input.isDown('ShiftRight');
  const speed = human.speed * (sprint ? 1.3 : 1);
  const desired = new THREE.Vector2(mx * speed, mz * speed);
  human.vel.lerp(desired, Math.min(1, dt * 9));

  if (input.consume('KeyL') && human.tackleCooldown <= 0) {
    const opponents = players.filter((player) => player.team === 'blue');
    opponents.sort((a, b) => a.pos.distanceTo(human.pos) - b.pos.distanceTo(human.pos));
    const target = opponents[0];
    const targetX = target ? target.pos.x : ball.pos.x;
    const targetZ = target ? target.pos.y : ball.pos.y;
    if (startTackle(human, targetX, targetZ)) showToast('铲球！', 600);
  }

  const nearBall = human.pos.distanceTo(ball.pos) < 2.3;
  const groundBall = ball.y < 1.6;
  // 带球：把球稳稳护在脚前，随移动方向滚动（定位球未开出时不能带球）
  if (nearBall && groundBall && !ball.frozen && human.kickCooldown <= 0 && human.tackleTimer <= 0 && ball.vel.length() < 20) {
    const speed = human.vel.length();
    if (speed > 1) {
      ball.pos.x = human.pos.x + (human.vel.x / speed) * 1.35;
      ball.pos.y = human.pos.y + (human.vel.y / speed) * 1.35;
      ball.vel.set(human.vel.x * 0.96, human.vel.y * 0.96);
      ball.y = ball.radius;
      ball.vy = 0;
      ball.lastTouchTeam = 'red';
      ball.lastTouchPlayer = human;
      human.dribbling = true;
    }
  }
  if (nearBall && groundBall) human.dribbling = true;
  if (!nearBall && input.consume('KeyJ')) {
    humanCallTimer = 1.4;
    human.calling = true;
    showToast('要球！', 700);
  }
  if (nearBall && human.calling) {
    humanCallTimer = 0;
    human.calling = false;
  }
  // 传球 / 射门长按蓄力，松开按力度出脚（判定范围稍宽，避免带球时误取消）
  const chargeReach = restartState && restartState.playerTake ? 3.8 : 2.8;
  const canCharge =
    human.pos.distanceTo(ball.pos) < chargeReach && groundBall && human.kickCooldown <= 0 && human.tackleTimer <= 0;
  updateCharge(dt, canCharge);
}

function handleBallContact() {
  if (ball.y > 1.6 || ball.holder || ball.frozen) return;
  const ax = ball.prevPos.x;
  const az = ball.prevPos.y;
  const abx = ball.pos.x - ax;
  const abz = ball.pos.y - az;
  const segLengthSq = abx * abx + abz * abz;
  for (const player of players) {
    // 门将刚手抛/大脚开出的球还在保护期内，对方碰不到，抢不了
    if (ball.shieldedFrom(player)) continue;
    // 刚出脚的人有一小段「收脚」，不会被自己踢出的球反弹回来
    if (ball.lastTouchPlayer === player && player.kickCooldown > 0) continue;
    const px = player.pos.x;
    const pz = player.pos.y;
    // 扫掠判定：取球这一帧运动线段上离球员最近的点，快球也不会穿过身体
    const t =
      segLengthSq > 1e-6
        ? THREE.MathUtils.clamp(((px - ax) * abx + (pz - az) * abz) / segLengthSq, 0, 1)
        : 0;
    const cx = ax + abx * t;
    const cz = az + abz * t;
    const dx = cx - px;
    const dz = cz - pz;
    const distance = Math.hypot(dx, dz);
    // 门将多一截手臂的覆盖：飞扑时伸得更远，站桩时也能用身体挡
    const armReach = player.isGoalkeeper ? (player.diveTimer > 0 ? 0.45 : 0.15) : 0;
    const minDistance = player.radius + ball.radius + armReach;
    if (distance < minDistance && distance > 0.001) {
      // 刚停下来的球先贴在脚下，不要马上又被身体撞开
      if (player.trapHoldTimer > 0) continue;
      // 门将：慢球/扑救路线上的球直接抱住，大力射门则单拳托出
      if (player.isGoalkeeper && player.kickCooldown <= 0 && player.tackleTimer <= 0 && player.catchCooldown <= 0) {
        const speed = ball.vel.length();
        const lunging = player.diveTimer > 0 || player.vel.length() > 5;
        if (speed < 17 || lunging) {
          keeperCatch(player, lunging && speed < 17 ? 'smother' : 'catch');
          if (player.team === 'blue') showToast(lunging ? '门将扑住脚下球！' : '门将抱球！', 800);
          continue;
        }
        keeperParry(player);
        if (player.team === 'blue') showToast('门将托出！', 800);
        continue;
      }
      const nx = dx / distance;
      const nz = dz / distance;
      const incoming = ball.vel.length();
      // 来球是不是朝自己飞过来（带球时球在脚前是往外走的，不会误判成接球）
      const approach = -(ball.vel.x * nx + ball.vel.y * nz);

      // 停球：中等力度以下的来球，抬脚把球卸在脚前，而不是硬弹开
      if (
        approach > 3 &&
        incoming > 5 &&
        incoming < 44 &&
        player.trapCooldown <= 0 &&
        player.tackleTimer <= 0 &&
        player.kickCooldown <= 0
      ) {
        player.trapCooldown = 0.5;
        player.trapHoldTimer = 0.55;
        player.playAnimation('trap', 0.34, Math.sign(dx) || 1);
        ball.pos.x = px + nx * 1.15;
        ball.pos.y = pz + nz * 1.15;
        ball.prevPos.copy(ball.pos);
        // 卸掉大部分来球速度，只留一点点前窜，接着就能带球
        ball.vel.set(player.vel.x * 0.5 + nx * 1.8, player.vel.y * 0.5 + nz * 1.8);
        ball.vy = 0;
        ball.y = ball.radius;
        ball.clearShield();
        ball.lastTouchTeam = player.team;
        ball.lastTouchPlayer = player;
        player.dribbling = true;
        sfx('trap');
        if (player.isHuman) showToast('停球', 450);
        continue;
      }

      // 轻触：慢球滚到脚边，脚内侧一拨把球接住
      if (approach > 0.4 && incoming < 5 && player.trapCooldown <= 0 && !player.dribbling && player.kickCooldown <= 0) {
        player.trapCooldown = 0.35;
        player.playAnimation('touch', 0.2);
        sfx('touch');
      }

      ball.pos.x = px + nx * minDistance;
      ball.pos.y = pz + nz * minDistance;
      ball.prevPos.copy(ball.pos);
      const push = Math.max(4.5, player.vel.length() * 1.25);
      ball.vel.set(nx * push + player.vel.x * 0.35, nz * push + player.vel.y * 0.35);
      if (ball.vel.length() > 60) ball.vel.setLength(60);
      ball.vy = Math.max(ball.vy, 1.2);
      ball.clearShield();
      ball.lastTouchTeam = player.team;
      ball.lastTouchPlayer = player;
    }
  }
}

// 门将把球抱在手里，红队门将交给玩家手抛/开大脚，蓝队门将由 AI 出球
function keeperCatch(keeper, animType = 'catch') {
  keeper.holdingBall = true;
  keeper.holdTimer = 0;
  keeper.releaseTimer = 0.9 + Math.random() * 0.5;
  keeper.kickCooldown = 0.6;
  keeper.playAnimation(animType, animType === 'smother' ? 0.5 : 0.45, Math.sign(keeper.pos.x - ball.pos.x) || 1);
  ball.holder = keeper;
  ball.frozen = false;
  ball.clearShield();
  ball.vel.set(0, 0);
  ball.vy = 0;
  ball.y = 1.15;
  ball.lastTouchTeam = keeper.team;
  ball.lastTouchPlayer = keeper;
  sfx('catch');

  if (keeper.team === 'red') {
    // 红队门将抱球 → 立刻交给玩家，J 手抛、K 大脚，蓄力决定力度
    keeper.holdingBall = true;
    setControlled(keeper);
    showToast('门将抱球 · J 手抛 / K 大脚，长按蓄力', 2200);
  }
}

// 门将把大力射门单拳托出：球被挡向边线，速度明显衰减
function keeperParry(keeper) {
  const side = Math.sign(ball.pos.x - keeper.pos.x) || 1;
  const pushZ = keeper.team === 'red' ? -1 : 1;
  const nx = side * 0.85;
  const nz = pushZ * 0.55;
  const length = Math.hypot(nx, nz) || 1;
  ball.pos.set(keeper.pos.x + (nx / length) * 1.4, keeper.pos.y + (nz / length) * 1.4);
  ball.vel.set((nx / length) * 21, (nz / length) * 21);
  ball.vy = 3.5;
  ball.y = Math.max(ball.y, 1);
  ball.lastTouchTeam = keeper.team;
  ball.lastTouchPlayer = keeper;
  keeper.playAnimation('punch', 0.45, Math.sign(side));
  keeper.kickCooldown = 0.5;
  sfx('parry');
  addShake(0.22, 0.18);
}

function handleAerialBall() {
  if (ball.holder || ball.frozen) return;
  if (ball.y <= 1.6 || ball.y > 4.6) return;
  let best = null;
  let bestDistance = Infinity;
  for (const player of players) {
    if (ball.shieldedFrom(player)) continue;
    const distance = player.pos.distanceTo(ball.pos);
    const reach = player.isGoalkeeper ? 2.6 : 2.0;
    if (distance < reach && distance < bestDistance) {
      bestDistance = distance;
      best = player;
    }
  }
  // 争顶：附近的其他人跟着起跳干扰，足球落下时场上一片起跳
  let jumpers = 0;
  for (const player of players) {
    if (player === best || jumpers >= 2) continue;
    if (ball.shieldedFrom(player)) continue;
    if (player.jumpTimer > 0 || player.jumpCooldown > 0) continue;
    if (player.anim.timer > 0 || player.tackleTimer > 0) continue;
    const gap = player.pos.distanceTo(ball.pos);
    const reach = player.isGoalkeeper ? 3.4 : 3.2;
    if (gap < reach && gap > 1.2) {
      player.startJump(0.5 + Math.random() * 0.14, 0.44);
      player.jumpCooldown = 1.1;
      player.playAnimation('jump', 0.44);
      jumpers += 1;
    }
  }

  if (!best || best.anim.timer > 0 || best.kickCooldown > 0) return;

  if (best.isGoalkeeper) {
    // 门将处理高球：大力来球单拳托出，抛物线/传中球跳起抱住
    const speed = ball.vel.length();
    if (speed > 22) {
      best.playAnimation('punch', 0.45, Math.sign(ball.pos.x - best.pos.x) || 1);
      best.startJump(0.3, 0.4);
      const side = Math.sign(ball.pos.x - best.pos.x) || 1;
      const pushZ = best.team === 'red' ? -1 : 1;
      ball.vel.set(side * 17, pushZ * 13);
      ball.vy = 2.5;
      ball.y = Math.max(ball.y, 2);
      ball.lastTouchTeam = best.team;
      ball.lastTouchPlayer = best;
      best.kickCooldown = 0.5;
      sfx('parry');
      if (best.team === 'blue') showToast('门将托出横梁！', 850);
      return;
    }
    // 高球跳起来摘，低平球站着抱
    if (ball.y > 1.9) best.startJump(0.42, 0.42);
    keeperCatch(best, 'catch');
    if (best.team === 'blue') showToast('门将摘球！', 800);
    return;
  }

  // 头球：顶向对方球门
  best.playAnimation('header', 0.45, Math.sign(ball.pos.x - best.pos.x) || 1);
  const dir = best.team === 'red' ? -1 : 1;
  const aimX = THREE.MathUtils.clamp(best.pos.x * 0.35, -5, 5);
  const aimZ = dir * FIELD.halfLength;
  const dx = aimX - ball.pos.x;
  const dz = aimZ - ball.pos.y;
  const length = Math.hypot(dx, dz) || 1;
  ball.vel.set((dx / length) * 18, (dz / length) * 18);
  ball.vy = 4.5;
  ball.y = Math.max(ball.y, 1.7);
  ball.lastTouchTeam = best.team;
  ball.lastTouchPlayer = best;
  best.kickCooldown = 0.35;
  sfx('header');
  if (best.isHuman) showToast('头球！', 700);
}

function handleTackles() {
  if (ball.y > 1.6 || ball.holder || ball.frozen) return;
  for (const player of players) {
    if (player.tackleTimer <= 0) continue;
    // 门将刚开出的球有保护期，铲不到
    if (ball.shieldedFrom(player)) continue;
    if (player.pos.distanceTo(ball.pos) < 2) {
      ball.lastTouchTeam = player.team;
      ball.lastTouchPlayer = player;
      ball.vel.set(player.tackleDir.x * 15, player.tackleDir.y * 15);
      player.tackleTimer = 0;
    }
  }
}

// 门将抱着球时，对方球员不能贴上来掏球：把人挡在手臂范围之外
const KEEPER_HOLD_RADIUS = 2.6;

function keepOpponentsOffKeeper() {
  const keeper = ball.holder;
  if (!keeper || !keeper.isGoalkeeper) return;
  for (const player of players) {
    if (player.team === keeper.team) continue;
    const dx = player.pos.x - keeper.pos.x;
    const dz = player.pos.y - keeper.pos.y;
    const distance = Math.hypot(dx, dz);
    if (distance >= KEEPER_HOLD_RADIUS) continue;
    const nx = distance > 0.001 ? dx / distance : 0;
    const nz = distance > 0.001 ? dz / distance : 1;
    player.pos.set(keeper.pos.x + nx * KEEPER_HOLD_RADIUS, keeper.pos.y + nz * KEEPER_HOLD_RADIUS);
  }
}

// 定位球/球门球摆好时，对方按规矩退到开球点外，不来干扰
function pushOpponentsBack(team, x, z, radius) {
  for (const player of players) {
    if (player.team === team) continue;
    const dx = player.pos.x - x;
    const dz = player.pos.y - z;
    const distance = Math.hypot(dx, dz);
    if (distance >= radius) continue;
    const nx = distance > 0.001 ? dx / distance : 0;
    const nz = distance > 0.001 ? dz / distance : -1;
    player.setPosition(x + nx * radius, z + nz * radius);
    player.vel.set(0, 0);
  }
}

// 定位球默认瞄准方向：角球吊向门前，界外球朝场内
function restartAim(type, team, x, z) {
  const goalZ = team === 'red' ? -FIELD.halfLength : FIELD.halfLength;
  const tx = 0;
  const tz = type === 'corner' ? goalZ * 0.72 : z + (goalZ - z) * 0.22;
  const dx = tx - x;
  const dz = tz - z;
  if (Math.abs(dx) + Math.abs(dz) < 0.01) return new THREE.Vector2(0, team === 'red' ? -1 : 1);
  return new THREE.Vector2(dx, dz).normalize();
}

function beginRestart(type, team, x, z) {
  resetCharge();
  input.clearReleases();
  for (const player of players) {
    player.pendingKick = null;
    player.charge.active = false;
    player.holdingBall = false;
  }
  ball.holder = null;
  ball.frozen = false;
  ball.inNet = false;
  ball.clearShield();
  ball.vel.set(0, 0);
  ball.vy = 0;
  ball.y = ball.radius;

  // 球门球：直接把球交到门将手里，红队由玩家手抛/开大脚，蓝队交给 AI
  if (type === 'goalkick') {
    const keeper = players.find((player) => player.team === team && player.isGoalkeeper);
    if (keeper) {
      keeper.setPosition(x, z);
      keeper.facing.set(0, team === 'red' ? -1 : 1);
      keeperCatch(keeper, 'catch');
      // 球门球：对方先退到门将 5 米外，不许贴着门将抢断
      pushOpponentsBack(team, keeper.pos.x, keeper.pos.y, 5.2);
      if (team === 'blue') {
        keeper.releaseTimer = 0.8 + Math.random() * 0.4;
        showToast('蓝队球门球 · 门将开球', 1200);
      }
      return;
    }
  }

  const aim = restartAim(type, team, x, z);
  ball.pos.set(x, z);
  ball.vel.set(0, 0);
  ball.y = ball.radius;
  ball.vy = 0;
  ball.lastTouchTeam = team;
  ball.mesh.position.set(x, ball.y, z);

  const candidates = players.filter((player) => player.team === team && !player.isGoalkeeper);
  candidates.sort((a, b) => a.pos.distanceTo(ball.pos) - b.pos.distanceTo(ball.pos));
  const taker = candidates[0];
  ball.lastTouchPlayer = taker || null;

  if (taker) {
    // 开球者站在球后方，球正好在脚前，可以直接蓄力
    if (type === 'throwin') {
      // 界外球：站在边线上、稍微侧开，球不会被身体挡住
      const sideX = -aim.y;
      const sideZ = aim.x;
      taker.setPosition(x - aim.x * 0.55 + sideX * 1.05, z - aim.y * 0.55 + sideZ * 1.05);
    } else {
      taker.setPosition(x - aim.x * 1.35, z - aim.y * 1.35);
    }
    taker.kickCooldown = 0;
    taker.aim.copy(aim);
    taker.facing.copy(aim);
  }

  ball.frozen = true;
  if (team === 'red' && taker) {
    setControlled(taker, aim);
    restartState = { type, team, taker, timer: 0, playerTake: true };
    const hint =
      type === 'corner' ? '长按 J 短角球 / K 传中，方向键调落点' : '长按 J 手抛 / K 长传，方向键调方向';
    showToast(`红队${type === 'corner' ? '角球' : '界外球'} · ${hint}`, 3200);
  } else {
    restartState = { type, team, taker, timer: 1.1 };
    showToast(`${type === 'throwin' ? '手抛球' : '角球'} · ${team === 'red' ? '红队' : '蓝队'}`, 1500);
  }
}

function completeRestart() {
  const { type, team, taker } = restartState;
  restartState = null;
  ball.frozen = false;
  if (!taker) return;

  const zSign = Math.sign(ball.pos.y) || (team === 'red' ? -1 : 1);

  if (type === 'throwin') {
    const mates = players.filter((player) => player.team === team && player !== taker);
    mates.sort((a, b) => a.pos.distanceTo(taker.pos) - b.pos.distanceTo(taker.pos));
    const mate = mates[0];
    const targetX = mate ? mate.pos.x : -Math.sign(ball.pos.x) * 10;
    const targetZ = mate ? mate.pos.y : ball.pos.y;
    kickBall(ball, ball.pos.x, ball.pos.y, targetX, targetZ, 26, team, taker, 'throw', 0.22);
  } else if (type === 'corner') {
    // 角球吊向门前（+zSign 方向），不是往回踢
    kickBall(ball, ball.pos.x, ball.pos.y, 0, zSign * (FIELD.halfLength - 11), 40, team, taker, 'pass', 0.8);
  } else {
    kickBall(ball, ball.pos.x, ball.pos.y, 0, -zSign * 14, 44, team, taker, 'shoot');
  }
}

function checkBall() {
  if (ball.holder) return;
  const absX = Math.abs(ball.pos.x);
  const absZ = Math.abs(ball.pos.y);

  if (absZ > FIELD.halfLength + 0.3) {
    const zSign = Math.sign(ball.pos.y);
    // 真正的进球：从门框宽度内、横梁下方越过门线；从门楣上方飞过算界外
    const inGoalMouth = absX < FIELD.goalHalfWidth - 0.2 && ball.y < FIELD.goalHeight - 0.15;
    if (inGoalMouth) {
      const scoringTeam = zSign === 1 ? 'blue' : 'red';
      // 最后触球的是丢球方 → 乌龙：进球记给对面，账算在自家球员头上
      const ownGoal = ball.lastTouchTeam && ball.lastTouchTeam !== scoringTeam;
      ball.onGoal(zSign);
      startCelebration(scoringTeam, ownGoal ? ball.lastTouchPlayer : null);
      return;
    }

    const defending = zSign === 1 ? 'red' : 'blue';
    const attacking = defending === 'red' ? 'blue' : 'red';
    if (ball.lastTouchTeam === defending) {
      const cornerX = ball.pos.x >= 0 ? FIELD.halfWidth - 1.6 : -(FIELD.halfWidth - 1.6);
      beginRestart('corner', attacking, cornerX, zSign * (FIELD.halfLength - 1.6));
    } else {
      beginRestart('goalkick', defending, 0, zSign * (FIELD.halfLength - 6));
    }
    return;
  }

  if (absX > FIELD.halfWidth + 0.5) {
    const team = ball.lastTouchTeam === 'red' ? 'blue' : 'red';
    const side = Math.sign(ball.pos.x) || 1;
    const z = THREE.MathUtils.clamp(ball.pos.y, -FIELD.halfLength + 2, FIELD.halfLength - 2);
    beginRestart('throwin', team, side * (FIELD.halfWidth - 0.9), z);
  }
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;

  // 镜头轻微跟随球，形成斜俯视摇摄；击球/进球时叠加像素震动
  const targetFollowZ = THREE.MathUtils.clamp(ball.pos.y * 0.13, -1.6, 1.6);
  const targetFollowX = THREE.MathUtils.clamp(ball.pos.x * 0.12, -1.6, 1.6);
  const followLerp = Math.min(1, dt * 2.2);
  followZ += (targetFollowZ - followZ) * followLerp;
  followX += (targetFollowX - followX) * followLerp;

  let shakeX = 0;
  let shakeY = 0;
  let shakeZ = 0;
  if (shakeTime > 0) {
    shakeTime = Math.max(0, shakeTime - dt);
    const amount = shakeStrength * shakeTime;
    shakeX = (Math.random() - 0.5) * amount;
    shakeY = (Math.random() - 0.5) * amount;
    shakeZ = (Math.random() - 0.5) * amount;
    if (shakeTime <= 0) shakeStrength = 0;
  }
  camera.position.set(camBase.x + followX + shakeX, camBase.y + shakeY, camBase.z + followZ + shakeZ);

  if (state === 'playing') {
    if (input.consume('KeyM')) {
      showToast(toggleMute() ? '静音' : '音效开启', 900);
    }
    for (const player of players) {
      player.dribbling = false;
      player.hasBall = false;
    }
    const owner = ball.lastTouchPlayer;
    if (owner && ball.y < 1.6 && owner.pos.distanceTo(ball.pos) < 2.5 && ball.vel.length() < 26) {
      owner.hasBall = true;
      owner.dribbling = true;
    }
    autoSelectCarrier();
    // 玩家操控的定位球：等玩家开球；若控制权被切走，改由 AI 代开
    if (restartState && restartState.playerTake && restartState.taker !== human) {
      restartState.playerTake = false;
      restartState.timer = 0.9;
    }
    const restartPending = restartState && !restartState.playerTake;
    if (restartPending) {
      restartState.timer -= dt;
      for (const player of players) player.vel.set(0, 0);
      if (restartState.timer <= 0) completeRestart();
    } else {
      if (input.consume('Tab')) switchPlayer(1);
      updateHuman(dt);
      updateAI(players, ball, dt);

      // 定位球开球者可以站到边线/底线外一点点，像真实掷界外球那样
      const restartTaker = restartState ? restartState.taker : null;
      for (const player of players) {
        player.update(dt, elapsed);
        const pad = player === restartTaker ? -0.6 : 1;
        player.pos.x = THREE.MathUtils.clamp(player.pos.x, -FIELD.halfWidth + pad, FIELD.halfWidth - pad);
        player.pos.y = THREE.MathUtils.clamp(player.pos.y, -FIELD.halfLength + pad, FIELD.halfLength - pad);
        if (player.vel.length() > player.speed * 1.35) player.vel.setLength(player.speed * 1.35);
      }
      // 门将把球抱在手里时，对方贴不上来掏球
      keepOpponentsOffKeeper();

      ball.update(dt);
      // 定位球还没开出时球是钉住的，不参与碰撞和出界判定
      if (!ball.frozen) {
        handleBallContact();
        handleAerialBall();
        handleTackles();
        checkBall();
      }
    }

    if (humanCallTimer > 0) {
      humanCallTimer -= dt;
      if (humanCallTimer <= 0) human.calling = false;
    }
  }

  if (state === 'celebrate') {
    celebrateTimer -= dt;
    for (const player of players) {
      player.dribbling = false;
      player.hasBall = false;
      player.vel.set(0, 0);
      player.update(dt, elapsed);
    }
    ball.update(dt);
    if (celebrateTimer <= 0) endMatch(winnerTeam);
  }

  if (toastTimer > 0) {
    toastTimer -= dt * 1000;
    if (toastTimer <= 0) toastEl.classList.add('hidden');
  }

  input.endFrame();
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  updateFrustum();
  resizeRenderer();
});

animate();



