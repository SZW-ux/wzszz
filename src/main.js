import * as THREE from 'three';
import { createWorld, FIELD, updateStadium, setPitchWeather } from './world.js';
import { createWeatherSystem, randomWeatherId, weatherLabel } from './weather.js';
import { Player, Ball } from './entities.js';
import { createInput } from './input.js';
import { updateAI, kickBall, resetAI, startTackle, separate, setKickListener } from './ai.js';
import { FORMATIONS, formationById, buildFormation, randomFormationId } from './formations.js';
import { initAudio, sfx, toggleMute } from './audio.js';
import { updateShaderTime } from './shaders.js';

const app = document.getElementById('app');
const hud = document.getElementById('hud');
const staminaEl = document.getElementById('stamina');
const staminaFill = document.getElementById('stamina-fill');
const toastEl = document.getElementById('toast');
const flashEl = document.getElementById('flash');
const startScreen = document.getElementById('start-screen');
const resultScreen = document.getElementById('result-screen');
const resultTitle = document.getElementById('result-title');
const resultText = document.getElementById('result-text');
const goalTextEl = document.getElementById('goal-text');
const scoreRedEl = document.getElementById('score-red');
const scoreBlueEl = document.getElementById('score-blue');
const clockEl = document.getElementById('match-clock');
const halfEl = document.getElementById('match-half');
const minimapEl = document.getElementById('minimap');
const minimapCanvas = document.getElementById('minimap-canvas');
const minimapCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;
const weatherEl = document.getElementById('weather-label');

const scene = new THREE.Scene();
// 露天球场：晴朗天空作为背景，和 world.js 里的雾用同一个颜色
scene.background = new THREE.Color(0x9fc6e8);

// FC 热血足球式视角：正交斜俯视，屏幕横向 = 球场长边，球门在左右两侧。
// 默认镜头跟随你控制的球员；按 C 切回能看完整球场的战术视角。
const VIEW_SIZE = 56;          // 全场视角的画面高度
const FOLLOW_VIEW_SIZE = 32;   // 跟随视角的画面高度，球员周围一块区域
const CAM_ELEVATION = THREE.MathUtils.degToRad(44);
const CAM_DISTANCE = 140;

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 400);
let cameraMode = 'full';       // 开始/结算界面先看全场，开赛后切回跟随
let viewSize = VIEW_SIZE;
let targetView = VIEW_SIZE;

// 刷新目标视野：窄屏时适当拉远，横向别窄到看不清队友
function refreshViewTarget() {
  const aspect = window.innerWidth / window.innerHeight;
  targetView = cameraMode === 'follow'
    ? Math.max(FOLLOW_VIEW_SIZE, 28 / aspect)
    : Math.max(VIEW_SIZE, (FIELD.halfLength * 2 + FIELD.goalDepth * 2 + 6) / aspect);
}
function applyFrustum(view) {
  const halfWidth = (view * (window.innerWidth / window.innerHeight)) / 2;
  camera.left = -halfWidth;
  camera.right = halfWidth;
  camera.top = view / 2;
  camera.bottom = -view / 2;
  camera.updateProjectionMatrix();
}
refreshViewTarget();
viewSize = targetView;
applyFrustum(viewSize);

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

// 户外光照：天空蓝 + 草地绿的半球光，阴影区不再死黑
const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x3f6b2a, 0.42);
scene.add(hemi);
const ambient = new THREE.AmbientLight(0xffffff, 0.48);
scene.add(ambient);
const sun = new THREE.DirectionalLight(0xfff4dc, 1.0);
sun.position.set(38, 62, -26);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -48;
sun.shadow.camera.right = 48;
sun.shadow.camera.top = 62;
sun.shadow.camera.bottom = -62;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 220;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.03;
scene.add(sun);
const fillLight = new THREE.DirectionalLight(0xdfe9ff, 0.16);
fillLight.position.set(-20, 24, -30);
scene.add(fillLight);

createWorld(scene);

// 天气：默认晴天，比赛开始后随机换；雨雪粒子与光照/雾/草地一起过渡
const weather = createWeatherSystem(scene, { hemi, ambient, sun, fill: fillLight });
let weatherTimer = 0;
let nextWeatherAt = 75;

function updateWeatherLabel() {
  if (!weatherEl) return;
  if (weatherEl.textContent !== weather.label) weatherEl.textContent = weather.label;
  if (weatherEl.dataset.weather !== weather.id) weatherEl.dataset.weather = weather.id;
}

function changeWeather(manual = false) {
  const id = randomWeatherId(weather.id);
  if (!weather.setWeather(id)) return;
  updateWeatherLabel();
  showToast(`${manual ? '切换天气' : '天气变化'} · ${weatherLabel(id)}`, 2200);
  weatherTimer = 0;
  nextWeatherAt = 68 + Math.random() * 34;
}

const players = [];
let redFormationId = '442';
let blueFormationId = '442';

// 把阵型槽位按「先外场、后门将」的顺序排成 Player 构造参数，
// players[0] 始终是玩家默认控制的红队外场球员。
function squadConfigs(team, formationId) {
  const slots = buildFormation(team, formationId);
  const goalkeeper = slots.find((slot) => slot.role === 'GK');
  const outfield = slots.filter((slot) => slot.role !== 'GK');
  return [...outfield, goalkeeper].map((slot, index) => ({
    team,
    isHuman: team === 'red' && index === 0,
    index,
    isGoalkeeper: slot.role === 'GK',
    role: slot.role,
    homeX: slot.x,
    homeZ: slot.z,
    slot,
    scene,
  }));
}

squadConfigs('red', redFormationId).forEach((config) => players.push(new Player(config)));
squadConfigs('blue', blueFormationId).forEach((config) => players.push(new Player(config)));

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

// 越位出球钩子：every kick 都经过这里。射门、界外球、定位球、门将大脚都不判越位；
// 普通传球则记录出球方与出球点，接球时据此判定接球人是否处在越位位置。
setKickListener((kickedBall, team, player, type, fromX, fromZ) => {
  offsideWatch = null;
  if (!team || !player || player.isGoalkeeper) return;
  if (type === 'shoot' || type === 'throw') return;
  // 定位球开出（开球/角球/任意球/球门球）的那一帧不判越位
  if (elapsed - restartKickAt < 0.25) return;
  const dir = team === 'red' ? -1 : 1;
  // 在出球瞬间锁定越位线：对方球员沿进攻方向的「前进值」，取倒数第二名防守球员。
  // 门将最靠后算第一，最后一个后卫算第二，所以取升序的第二大。
  const forward = (p) => p.pos.y * dir;
  const defenders = players.filter((p) => p.team !== team).map(forward).sort((a, b) => a - b);
  const line = defenders.length >= 2 ? defenders[defenders.length - 2] : defenders[0];
  offsideWatch = {
    team,
    dir,
    kicker: player,
    line: line === undefined ? -Infinity : line,
    ballForward: fromZ * dir, // 出球点相对进攻方向的位置
    expires: elapsed + 4,
  };
});

// 接球时判定越位：本队球员在对方半场、越过出球点和越位线才算越位。
// 对方先碰球（拦截/解围）或本队门将接球都不判，并结束本次监视。
function checkOffsideAtReceipt(player) {
  if (!offsideWatch) return false;
  if (elapsed > offsideWatch.expires) {
    offsideWatch = null;
    return false;
  }
  const watch = offsideWatch;
  if (player.team !== watch.team || player.isGoalkeeper) {
    offsideWatch = null;
    return false;
  }
  if (player === watch.kicker) return false; // 出球者本人不算接球
  offsideWatch = null; // 本队队友已经接手，这次越位监视到此为止
  const at = player.pos.y * watch.dir;
  if (at <= 0.5) return false; // 本方半场不越位
  if (at <= watch.ballForward + 0.4) return false; // 没越过出球点不越位
  if (at <= watch.line + 0.4) return false; // 没越过倒数第二名防守球员不越位
  // 越位成立：鸣哨，球权交给对方，在越位发生处罚任意球
  const other = player.team === 'red' ? 'blue' : 'red';
  sfx('whistle');
  addShake(0.1, 0.12);
  const x = THREE.MathUtils.clamp(player.pos.x, -FIELD.halfWidth + 2, FIELD.halfWidth - 2);
  const z = THREE.MathUtils.clamp(player.pos.y, -FIELD.halfLength + 4, FIELD.halfLength - 4);
  beginRestart('freekick', other, x, z);
  // 放在 beginRestart 之后，避免开球提示把越位提示盖掉
  showToast(`${player.team === 'red' ? '红队' : '蓝队'}越位！${other === 'red' ? '红队' : '蓝队'}任意球`, 2200);
  return true;
}

let state = 'ready';
let elapsed = 0;

// ===== 90 分钟赛制 =====
// 45 比赛分钟 = 现实 4 分钟，因此现实 1 秒推进 11.25 比赛秒
const HALF_MATCH_SECONDS = 45 * 60;
const HALF_REALTIME_SECONDS = 4 * 60;
const MATCH_TIME_SCALE = HALF_MATCH_SECONDS / HALF_REALTIME_SECONDS;
const HALFTIME_REALTIME_SECONDS = 5;
const matchState = {
  half: 1,              // 1 上半场 / 2 下半场
  clock: 0,             // 本半场已进行的比赛秒数（0 ~ 2700 + 补时）
  stoppage: 0,          // 本半场伤停补时（比赛秒）
  stoppageAnnounced: false,
  score: { red: 0, blue: 0 },
  firstKickoff: 'red',  // 上半场开球方，下半场由对方开球
};
// 下半场双方交换场地：镜头与操作方向整体镜像，游戏内的攻防逻辑不变
let sideSign = 1;
let halftimeTimer = 0;

let toastTimer = 0;
let humanCallTimer = 0;
let restartState = null;
// 11 人制越位监视：出球瞬间锁定越位线，接球时判定是否越位
let offsideWatch = null;
// 最近一次定位球开球时刻，用来豁免开球/角球/任意球的越位判定
let restartKickAt = -1;
// 任意球防守距离：按 105×68 缩到本场地比例，现实 9.15 米约等于这里 7.5 米。
// 犯规、越位、门将持球违例都按这个距离退防，并让最近两人排人墙。
const FREE_KICK_DISTANCE = 9.15;
// 门将持球计时：11 人制规则，门将持球超过 6 秒判违例
const KEEPER_HOLD_LIMIT = 6;
let keeperHoldTime = 0;
let keeperHoldOwner = null;
const clock = new THREE.Clock();

// 镜头：注视点跟随 + 击球/进球时的屏幕震动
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
const CHARGE_MAX = 0.95;
let chargeKey = null;
let chargeTime = 0;
// 无球时按住 J 要球：球到脚下后不能因为「手一直没松」自动蓄满一脚
let callChargeKey = null;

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
  // 换人时对方角色可能还按着 J，别让新接手的球员立刻误蓄力
  callChargeKey = input.isDown('KeyJ') ? 'KeyJ' : null;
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
  // 按离球远近排序：第一下 Tab 直接给最接近球的人，再按依次轮转
  const ordered = squad.slice().sort((a, b) => a.pos.distanceTo(ball.pos) - b.pos.distanceTo(ball.pos));
  const current = ordered.indexOf(human);
  const next = current < 0 ? ordered[0] : ordered[(current + step + ordered.length) % ordered.length];
  if (next === human) return;
  setControlled(next);
  const roleNames = { ST: '前锋', MF: '中场', DF: '后卫', GK: '门将' };
  showToast(`切换控制：${roleNames[next.role] || next.role}`, 900);
}

// 重新给一支球队套用所选阵型。home 是世界坐标，红队 +z 本方、蓝队 -z 本方。
function applyFormation(team, id) {
  const slots = buildFormation(team, id);
  const squad = players.filter((player) => player.team === team);
  const keeperSlot = slots.find((slot) => slot.role === 'GK');
  const outfieldSlots = slots.filter((slot) => slot.role !== 'GK');
  const keeper = squad.find((player) => player.isGoalkeeper);
  const outfield = squad.filter((player) => !player.isGoalkeeper);

  if (keeper && keeperSlot) {
    keeper.home.set(keeperSlot.x, keeperSlot.z);
    keeper.role = keeperSlot.role;
    keeper.slot = keeperSlot;
  }
  outfield.forEach((player, index) => {
    const slot = outfieldSlots[index];
    if (!slot) return;
    player.home.set(slot.x, slot.z);
    player.role = slot.role;
    player.slot = slot;
  });

  if (team === 'red') redFormationId = id;
  else blueFormationId = id;
}

// 开始 / 结算界面各有一套选择器，改任意一处都同步到另一处
function syncFormationPickers() {
  document.querySelectorAll('.formation-picker').forEach((picker) => {
    const team = picker.dataset.team;
    const value = team === 'red' ? redFormationId : blueFormationId;
    const select = picker.querySelector('.formation-select');
    if (select && select.value !== value) select.value = value;
    const desc = picker.querySelector('.formation-desc');
    if (desc) {
      desc.textContent = value === 'random'
        ? '每局随机选择一套阵型，对手更有变化。'
        : formationById(value).desc;
    }
  });
}

function initFormationPickers() {
  document.querySelectorAll('.formation-picker').forEach((picker) => {
    const team = picker.dataset.team;
    const select = picker.querySelector('.formation-select');
    if (!select) return;
    FORMATIONS.forEach((formation) => {
      const option = document.createElement('option');
      option.value = formation.id;
      option.textContent = formation.name;
      select.appendChild(option);
    });
    if (team === 'blue') {
      const option = document.createElement('option');
      option.value = 'random';
      option.textContent = '随机阵型';
      select.appendChild(option);
    }
    select.value = team === 'red' ? redFormationId : blueFormationId;
    select.addEventListener('change', () => {
      if (team === 'red') redFormationId = select.value;
      else blueFormationId = select.value;
      syncFormationPickers();
    });
  });
  syncFormationPickers();
}

// 每局开局前读取当前选择；蓝队选「随机」时在这里定下具体阵型
function readFormationSelections() {
  const redSelect = document.querySelector('.formation-picker[data-team="red"] .formation-select');
  const blueSelect = document.querySelector('.formation-picker[data-team="blue"] .formation-select');
  if (redSelect && formationById(redSelect.value).id === redSelect.value) redFormationId = redSelect.value;
  if (blueSelect) {
    blueFormationId = blueSelect.value === 'random' ? randomFormationId() : blueSelect.value;
  }
  syncFormationPickers();
}

function resetMatch() {
  readFormationSelections();
  applyFormation('red', redFormationId);
  applyFormation('blue', blueFormationId);
  for (const player of players) player.setPosition(player.home.x, player.home.y);
  ball.holder = null;
  ball.reset();
  resetAI();
  offsideWatch = null;
  restartKickAt = -1;
  keeperHoldOwner = null;
  keeperHoldTime = 0;
  for (const player of players) {
    player.tackleTimer = 0;
    player.tackleCooldown = 0;
    player.foulCooldown = 0;
    player.calling = false;
    player.runPlan = null;
    player.aiPlan = null;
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
    player.keeperHold = 0;
    player.holdRing.visible = false;
    player.stamina = 1;
    player.sprinting = false;
    player.aim.set(0, player.team === 'red' ? -1 : 1);
    player.aimArrow.visible = false;
    player.emote = null;
  }
  setControlled(players[0]);
  resetCharge();
  input.clearReleases();
  restartState = null;
  keeperHoldTime = 0;
  keeperHoldOwner = null;
  winnerIsOwnGoal = false;
  ogPlayer = null;
  // 90 分钟赛制：每局从 0:0、上半场第 1 分钟重新开始
  matchState.half = 1;
  matchState.clock = 0;
  matchState.stoppage = 0;
  matchState.stoppageAnnounced = false;
  matchState.score.red = 0;
  matchState.score.blue = 0;
  sideSign = 1;
  halftimeTimer = 0;
  updateScoreboard();
  shakeTime = 0;
  cameraMode = 'follow';
  refreshViewTarget();
  followX = human.pos.x;
  followZ = human.pos.y;
  weather.setWeather(randomWeatherId(weather.id), true);
  weatherTimer = 0;
  nextWeatherAt = 68 + Math.random() * 34;
  updateWeatherLabel();
  state = 'playing';
  startScreen.classList.add('hidden');
  resultScreen.classList.add('hidden');
  hud.classList.remove('hidden');
  if (minimapEl) minimapEl.classList.remove('hidden');
  sfx('whistle');
  // 真正的开球：双方退回本方半场、对手退出中圈，哪队开球每局随机
  const kickoffTeam = Math.random() < 0.5 ? 'red' : 'blue';
  matchState.firstKickoff = kickoffTeam;
  beginRestart('kickoff', kickoffTeam, 0, 0);
}

// 进球瞬间：先停一拍慢慢庆祝，再回到中圈由丢球方开球，比赛继续
let celebrateTimer = 0;
let winnerTeam = 'red';
let winnerIsOwnGoal = false;
let ogPlayer = null;

function playerLabel(player) {
  if (!player) return '防守球员';
  return `${player.team === 'red' ? '红队' : '蓝队'} ${player.index + 1} 号`;
}

// ===== 小地图：球场俯视图 + 双方球员 + 球 + 当前镜头范围 =====
const MAP_W = 252;
const MAP_H = 164;
const MAP_PAD = 8;

function drawMinimap() {
  if (!minimapCtx) return;
  const ctx = minimapCtx;
  const innerW = MAP_W - MAP_PAD * 2;
  const innerH = MAP_H - MAP_PAD * 2;
  // 横向是球场长边（世界 z），纵向是宽（世界 x）；按 sideSign 翻转，和小地图里的进攻方向一致
  const toX = (z) => MAP_W / 2 + (-sideSign * z / FIELD.halfLength) * (innerW / 2);
  const toY = (x) => MAP_H / 2 + (sideSign * x / FIELD.halfWidth) * (innerH / 2);

  ctx.clearRect(0, 0, MAP_W, MAP_H);
  ctx.fillStyle = '#2f6b2a';
  ctx.fillRect(MAP_PAD, MAP_PAD, innerW, innerH);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
  for (let i = 0; i < 8; i++) {
    ctx.fillRect(MAP_PAD, MAP_PAD + (i * innerH) / 8, innerW, innerH / 16);
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(MAP_PAD, MAP_PAD, innerW, innerH);
  ctx.clip();

  // 虚线框标出当前镜头看到的区域；全场视角下框会盖住整块场地，就不画了
  if (cameraMode === 'follow') {
    const halfZ = (viewSize * (window.innerWidth / window.innerHeight)) / 2;
    const halfX = viewSize / Math.sin(CAM_ELEVATION) / 2;
    const x1 = toX(followZ - halfZ);
    const x2 = toX(followZ + halfZ);
    const y1 = toY(followX - halfX);
    const y2 = toY(followX + halfX);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    ctx.setLineDash([]);
  }

  // 场地线：边界、中线、中圈、点球点、两侧禁区与球门
  ctx.strokeStyle = 'rgba(238, 246, 228, 0.86)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(MAP_PAD + 0.75, MAP_PAD + 0.75, innerW - 1.5, innerH - 1.5);
  ctx.beginPath();
  ctx.moveTo(MAP_W / 2, MAP_PAD);
  ctx.lineTo(MAP_W / 2, MAP_H - MAP_PAD);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(MAP_W / 2, MAP_H / 2, (FIELD.centerRadius / FIELD.halfWidth) * (innerH / 2), 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#eef6e4';
  ctx.fillRect(MAP_W / 2 - 1, MAP_H / 2 - 1, 2, 2);

  for (const s of [-1, 1]) {
    const xGoal = toX(s * FIELD.halfLength);
    const xPen = toX(s * (FIELD.halfLength - FIELD.penaltyDepth));
    const xBox = toX(s * (FIELD.halfLength - FIELD.goalAreaDepth));
    ctx.strokeRect(
      Math.min(xGoal, xPen), toY(-FIELD.penaltyHalfWidth),
      Math.abs(xPen - xGoal), toY(FIELD.penaltyHalfWidth) - toY(-FIELD.penaltyHalfWidth)
    );
    ctx.strokeRect(
      Math.min(xGoal, xBox), toY(-FIELD.goalAreaHalfWidth),
      Math.abs(xBox - xGoal), toY(FIELD.goalAreaHalfWidth) - toY(-FIELD.goalAreaHalfWidth)
    );
    ctx.beginPath();
    ctx.arc(toX(s * (FIELD.halfLength - FIELD.penaltySpot)), MAP_H / 2, 1.5, 0, Math.PI * 2);
    ctx.fill();
    const xNet = toX(s * (FIELD.halfLength + FIELD.goalDepth));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.fillRect(
      Math.min(xGoal, xNet), toY(-FIELD.goalHalfWidth),
      Math.max(2, Math.abs(xNet - xGoal)), toY(FIELD.goalHalfWidth) - toY(-FIELD.goalHalfWidth)
    );
    ctx.fillStyle = '#eef6e4';
  }

  // 门将画空心方块，其余球员实心圆点，你控制的球员套白圈
  for (const player of players) {
    const x = toX(player.pos.y);
    const y = toY(player.pos.x);
    const color = player.team === 'red' ? '#ef4b3f' : '#3f8cf0';
    if (player.isGoalkeeper) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 2.5, y - 2.5, 5, 5);
    } else {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    if (player === human) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 4.8, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  const bx = toX(ball.pos.y);
  const by = toY(ball.pos.x);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(bx, by, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#0a0f06';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

// 记分牌：比分、半场标识、比赛时钟（含伤停补时）
let lastClockText = '';
function updateScoreboard() {
  if (scoreRedEl && scoreRedEl.textContent !== String(matchState.score.red)) {
    scoreRedEl.textContent = matchState.score.red;
  }
  if (scoreBlueEl && scoreBlueEl.textContent !== String(matchState.score.blue)) {
    scoreBlueEl.textContent = matchState.score.blue;
  }
  const halfText = matchState.half === 1 ? '上半场' : '下半场';
  if (halfEl && halfEl.textContent !== halfText) halfEl.textContent = halfText;
  if (clockEl) {
    let text;
    if (matchState.clock <= HALF_MATCH_SECONDS) {
      const minute = Math.floor(matchState.clock / 60);
      text = `${matchState.half === 1 ? minute : 45 + minute}'`;
    } else {
      const base = matchState.half === 1 ? 45 : 90;
      const extra = Math.floor((matchState.clock - HALF_MATCH_SECONDS) / 60);
      text = `${base}+${extra}'`;
    }
    if (text !== lastClockText) {
      clockEl.textContent = text;
      lastClockText = text;
    }
  }
}

function scoreText() {
  return `${matchState.score.red} : ${matchState.score.blue}`;
}

function startCelebration(winner, ownGoalBy = null) {
  winnerTeam = winner;
  winnerIsOwnGoal = Boolean(ownGoalBy);
  ogPlayer = ownGoalBy || null;
  // 进球记在得分方名下；乌龙球同样算得分方进球
  matchState.score[winner] += 1;
  // 补时阶段进球，按半分钟补回庆祝与重新开球耗掉的时间
  if (matchState.clock > HALF_MATCH_SECONDS) matchState.stoppage += 30;
  updateScoreboard();
  state = 'celebrate';
  celebrateTimer = 2.4;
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
    showToast(`${playerLabel(ogPlayer)} 自摆乌龙 · ${winner === 'red' ? '红队' : '蓝队'}得分`, 2400);
  }
}

// 庆祝结束：丢球方在中圈开球，比赛继续，而不是直接分出胜负
function resumeAfterGoal() {
  const conceding = winnerTeam === 'red' ? 'blue' : 'red';
  for (const player of players) player.emote = null;
  if (goalTextEl) goalTextEl.classList.add('hidden');
  ball.holder = null;
  ball.reset();
  beginRestart('kickoff', conceding, 0, 0);
  state = 'playing';
  showToast(`${winnerTeam === 'red' ? '红队' : '蓝队'}进球 · ${conceding === 'red' ? '红队' : '蓝队'}中圈开球`, 1800);
}

// 半场时间（含补时）走完：上半场进休息，下半场直接终场
function endHalf() {
  resetCharge();
  sfx('whistle');
  if (matchState.half === 1) {
    state = 'halftime';
    cameraMode = 'full';
    refreshViewTarget();
    halftimeTimer = HALFTIME_REALTIME_SECONDS;
    if (goalTextEl) {
      goalTextEl.innerHTML = 'HALFTIME<span class="goal-sub">中场休息 · 双方交换场地</span>';
      goalTextEl.classList.remove('hidden', 'goal-red', 'goal-blue', 'goal-own');
    }
    showToast(`上半场结束 ${scoreText()} · 中场休息`, 2600);
  } else {
    endMatch();
  }
}

function beginSecondHalf() {
  matchState.half = 2;
  matchState.clock = 0;
  matchState.stoppage = 0;
  matchState.stoppageAnnounced = false;
  sideSign = -1; // 易边再战：镜头与操作方向镜像
  updateScoreboard();
  for (const player of players) player.stamina = Math.min(1, player.stamina + 0.45);
  if (goalTextEl) goalTextEl.classList.add('hidden');
  sfx('whistle');
  const secondKickoff = matchState.firstKickoff === 'red' ? 'blue' : 'red';
  beginRestart('kickoff', secondKickoff, 0, 0);
  cameraMode = 'follow';
  refreshViewTarget();
  followX = human.pos.x;
  followZ = human.pos.y;
  state = 'playing';
  showToast('下半场开始 · 双方交换场地', 2200);
}

function endMatch() {
  state = 'finished';
  cameraMode = 'full';
  refreshViewTarget();
  resetCharge();
  hud.classList.add('hidden');
  if (minimapEl) minimapEl.classList.add('hidden');
  resultScreen.classList.remove('hidden');
  if (goalTextEl) goalTextEl.classList.add('hidden');
  const red = matchState.score.red;
  const blue = matchState.score.blue;
  resultTitle.textContent = red > blue ? '红队获胜' : red < blue ? '蓝队获胜' : '平局';
  resultText.textContent = `全场结束 · 红队 ${red} : ${blue} 蓝队`;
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

// 传球对象：在瞄准方向的扇形里，综合「顺不顺脚、能不能向前、线路有没有人、接球人空不空」来选
function pickPassTarget(aim, maxDist = 34) {
  let best = null;
  let bestScore = -Infinity;
  const goalDir = human.team === 'red' ? -1 : 1;
  for (const mate of players) {
    if (mate.team !== human.team || mate === human) continue;
    const dx = mate.pos.x - human.pos.x;
    const dz = mate.pos.y - human.pos.y;
    const dist = Math.hypot(dx, dz);
    if (dist < 1.6 || dist > maxDist) continue;
    const cos = (dx * aim.x + dz * aim.y) / dist;
    if (cos < 0.08) continue; // 背后的一律不算

    // 传球线路上有多少防守球员挡着
    let blocked = 0;
    let pressure = 0;
    for (const opp of players) {
      if (opp.team === human.team) continue;
      const along = ((opp.pos.x - human.pos.x) * dx + (opp.pos.y - human.pos.y) * dz) / (dist * dist);
      if (along > 0.08 && along < 0.98) {
        const gap = Math.hypot(opp.pos.x - (human.pos.x + dx * along), opp.pos.y - (human.pos.y + dz * along));
        if (gap < 2) blocked += 2 - gap;
      }
      const cover = mate.pos.distanceTo(opp.pos);
      if (cover < 4.5) pressure += 4.5 - cover;
    }
    const forward = Math.max(-6, Math.min(12, dz * goalDir));
    const run = Math.max(0, Math.min(6, mate.vel.y * goalDir));
    const score =
      cos * 11 +
      forward * 0.45 +
      run * 0.55 +
      (mate.calling ? 4 : 0) -
      dist * 0.24 -
      blocked * 1.4 -
      pressure * 0.75 -
      (mate.isGoalkeeper ? 5 : 0);
    if (score > bestScore) {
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

  const p = THREE.MathUtils.clamp((duration - 0.03) / CHARGE_MAX, 0, 1);
  const percent = Math.round(p * 100);

  // 界外球是手抛：球举在头顶，双手从脑后甩出
  if (restartState && restartState.type === 'throwin' && restartState.taker === human) {
    throwInRelease(action, p, percent);
    return;
  }

  // 门将抱球时：J 手抛、K 大脚开球，力度同样看蓄力
  if (human.holdingBall) {
    keeperRelease(action, p, percent);
    return;
  }

  // 点球：单独处理，方向永远指向对方球门
  if (restartState && restartState.type === 'penalty' && restartState.taker === human) {
    takePenalty(action, p, percent);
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
    human.kickCooldown = 0.28 + p * 0.22;
  } else if (action === 'loftpass') {
    const mate = pickPassTarget(aim, 36);
    const reach = 13 + p * 16;
    const targetX = mate ? mate.pos.x + mate.vel.x * 0.5 : human.pos.x + aim.x * reach;
    const targetZ = mate ? mate.pos.y + mate.vel.y * 0.5 : human.pos.y + aim.y * reach;
    kickBall(ball, human.pos.x, human.pos.y, targetX, targetZ, 20 + p * 30, 'red', human, 'pass', 0.9);
    human.kickCooldown = 0.42 + p * 0.22;
    showToast(`高空挑传 ${percent}%`, 850);
  } else if (action === 'shoot') {
    const dir = shotDirection();
    kickBall(ball, human.pos.x, human.pos.y, human.pos.x + dir.x * 46, human.pos.y + dir.y * 46, 40 + p * 44, 'red', human, 'shoot');
    human.kickCooldown = 0.5 + p * 0.3;
    addShake(0.18 + p * 0.22, 0.2);
    showToast(`射门 ${percent}%`, 700);
  } else if (action === 'loftshot') {
    const dir = shotDirection();
    kickBall(ball, human.pos.x, human.pos.y, human.pos.x + dir.x * 46, human.pos.y + dir.y * 46, 30 + p * 40, 'red', human, 'shoot', 0.7);
    human.kickCooldown = 0.6 + p * 0.3;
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

// 界外球手抛：J 近抛、K 远抛，必须朝场内抛
function throwInRelease(action, p, percent) {
  const taker = restartState.taker;
  const side = Math.sign(taker.pos.x) || 1;
  const dir = aimDirection();
  // 规则：不能顺着边线往外抛。方向偏外或平行边线时，强行掰向场内
  if (dir.x * side > -0.15) dir.set(-side * 0.4, dir.y).normalize();

  const long = action === 'shoot' || action === 'loftshot';
  const power = long ? 30 + p * 24 : 20 + p * 18;
  const loft = long ? 0.28 + p * 0.18 : 0.22 + p * 0.14;
  const fromX = ball.pos.x;
  const fromZ = ball.pos.y;

  ball.holder = null;
  taker.holdingBall = false;
  taker.catchCooldown = 0.8;
  taker.kickCooldown = 0.6;
  kickBall(ball, fromX, fromZ, fromX + dir.x * 50, fromZ + dir.y * 50, power, 'red', taker, 'throw', loft);
  // 手抛从头顶出手，而不是贴地；刚出手的球给一小段保护期
  ball.y = 1.35;
  ball.shield('red', 1.0, 10);
  restartState = null;
  resetCharge();
  showToast(`手抛界外球 ${percent}%`, 800);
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
  } else if (type === 'kickoff') {
    // 开球：力度不用大，贴着地面把球交给队友
    power = 26 + p * 24;
    loft = 0.06 + p * 0.18;
    type2 = 'pass';
  } else if (type === 'freekick') {
    // 任意球：J 短传重整，K / I 直接射门，不再是只能传球
    power = action === 'pass' ? 28 + p * 26 : 42 + p * 34;
    loft = action === 'pass' ? 0.12 + p * 0.2 : 0.14 + p * 0.3;
    type2 = action === 'pass' ? 'pass' : 'shoot';
  } else if (type === 'goalkick') {
    // 球门球：小禁区内摆球，用脚开出去，不是抱在手里抛
    power = 34 + p * 30;
    loft = action === 'shoot' || action === 'loftshot' ? 0.42 + p * 0.26 : 0.1 + p * 0.2;
    type2 = action === 'shoot' || action === 'loftshot' ? 'shoot' : 'pass';
  } else {
    // 角球之外的定位球兜底
    power = 30 + p * 30;
    loft = 0.18 + p * 0.32;
    type2 = 'pass';
  }

  ball.frozen = false;
  restartKickAt = elapsed; // 定位球开出，豁免越位
  kickBall(ball, originX, originZ, originX + dir.x * reach, originZ + dir.y * reach, power, 'red', taker, type2, loft);
  if (taker) taker.kickCooldown = 0.7;
  human.kickCooldown = Math.max(human.kickCooldown, 0.45);
  restartState = null;
  resetCharge();
  showToast(`${restartLabel(type)}开出 ${percent}%`, 800);
}

// 点球主罚：只能朝对方球门踢，J 轻一点、K 力量更大，I 可以挑射
function takePenalty(action, p, percent) {
  const { team, taker } = restartState;
  const goalZ = team === 'red' ? -FIELD.halfLength : FIELD.halfLength;
  const aim = aimDirection();
  // 玩家如果朝后或朝边线瞄，强行掰回球门方向，避免点球踢出底线看不懂
  const towardGoal = Math.sign(goalZ - ball.pos.y);
  if (aim.y * towardGoal < 0.25) aim.set(0, towardGoal);
  else aim.normalize();
  const power = action === 'pass' ? 44 + p * 16 : 54 + p * 24;
  const loft = action === 'loftshot' ? 0.32 + p * 0.2 : 0;
  ball.frozen = false;
  restartKickAt = elapsed;
  kickBall(ball, ball.pos.x, ball.pos.y, ball.pos.x + aim.x * 46, ball.pos.y + aim.y * 46, power, team, taker, 'shoot', loft);
  if (taker) taker.kickCooldown = 1.0;
  restartState = null;
  resetCharge();
  showToast(`点球主罚 ${percent}%`, 900);
}

function updateCharge(dt, canCharge) {
  // 先处理松键：正在蓄力就按蓄力时长出脚，快速点击也能直接出球
  for (const key of Object.keys(CHARGE_KEYS)) {
    const duration = input.consumeRelease(key);
    if (duration <= 0) continue;
    // 这一按是「要球」，松手只取消标记，不出脚
    if (key === callChargeKey) {
      callChargeKey = null;
      continue;
    }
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
      if (key === callChargeKey) continue;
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

  // 屏幕左右 = 世界 z 轴（球门在左右两侧），屏幕上下 = 世界 x 轴。
  // 下半场交换场地后镜头镜像，操作方向也要跟着镜像，按 D 依然是往屏幕右侧跑。
  let mx = ((input.isDown('KeyS') ? 1 : 0) - (input.isDown('KeyW') ? 1 : 0)) * sideSign;
  let mz = ((input.isDown('KeyA') ? 1 : 0) - (input.isDown('KeyD') ? 1 : 0)) * sideSign;
  const length = Math.hypot(mx, mz);

  // 体力：冲刺时掉，走路/站着回。见底之后就加不了速，只能按普通速度跑
  const wantsSprint = (input.isDown('ShiftLeft') || input.isDown('ShiftRight')) && !human.holdingBall;
  human.sprinting = wantsSprint && length > 0 && human.stamina > 0.02;
  if (human.sprinting) human.stamina = Math.max(0, human.stamina - 0.11 * dt);
  else human.stamina = Math.min(1, human.stamina + 0.18 * dt);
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

  // 冲刺加成跟着剩余体力走：满体力 +30%，体力见底掉回普通速度
  const sprintBoost = human.sprinting ? 0.3 * Math.min(1, human.stamina * 3.2) : 0;
  const speed = human.speed * (1 + sprintBoost);
  const desired = new THREE.Vector2(mx * speed, mz * speed);
  // 加速度受限：起步要先蹬地，急停也要滑半步，不能再瞬间满速/瞬间刹住
  const maxStep = (length > 0 ? human.accel : human.accel * 1.7) * dt;
  const dvx = desired.x - human.vel.x;
  const dvz = desired.y - human.vel.y;
  const dv = Math.hypot(dvx, dvz);
  if (dv > maxStep) {
    human.vel.x += (dvx / dv) * maxStep;
    human.vel.y += (dvz / dv) * maxStep;
  } else {
    human.vel.copy(desired);
  }

  if (input.consume('KeyL') && human.tackleCooldown <= 0) {
    const opponents = players.filter((player) => player.team === 'blue');
    opponents.sort((a, b) => a.pos.distanceTo(human.pos) - b.pos.distanceTo(human.pos));
    const target = opponents[0];
    const targetX = target ? target.pos.x : ball.pos.x;
    const targetZ = target ? target.pos.y : ball.pos.y;
    if (startTackle(human, targetX, targetZ)) showToast('铲球！', 600);
  }

  const nearBall = human.pos.distanceTo(ball.pos) < 2.5;
  const groundBall = ball.y < 1.6;
  // 带球：球顺着脚走，而不是每个瞬间闪现到速度正前方。
  // 低速时贴脚、冲刺时稍微推远；转向时球划一小段弧，停下来也会被轻轻收回脚边。
  if (nearBall && groundBall && !ball.frozen && human.kickCooldown <= 0 && human.tackleTimer <= 0 && ball.vel.length() < 22) {
    const speed = human.vel.length();
    const controlDir = human.aim.clone();
    if (speed > 0.8) {
      controlDir.lerp(new THREE.Vector2(human.vel.x / speed, human.vel.y / speed), 0.72).normalize();
    }
    const reach = 1.12 + THREE.MathUtils.clamp(speed * 0.035, 0, 0.4);
    const targetX = human.pos.x + controlDir.x * reach;
    const targetY = human.pos.y + controlDir.y * reach;
    const follow = Math.min(1, dt * 13);
    ball.pos.x += (targetX - ball.pos.x) * follow;
    ball.pos.y += (targetY - ball.pos.y) * follow;
    // 除了跟着人跑，再加一点回正力：急转或急停后球不会脱脚滚走
    ball.vel.set(
      human.vel.x * 0.9 + (targetX - ball.pos.x) * 5.5,
      human.vel.y * 0.9 + (targetY - ball.pos.y) * 5.5
    );
    // 回正力再大也不能把球从脚下“弹”出去，否则下一帧就会脱控
    if (ball.vel.length() > 20) ball.vel.setLength(20);
    ball.y = ball.radius;
    ball.vy = 0;
    ball.lastTouchTeam = 'red';
    ball.lastTouchPlayer = human;
    human.dribbling = true;
  }
  if (nearBall && groundBall) human.dribbling = true;
  if (!nearBall && input.consume('KeyJ')) {
    humanCallTimer = 1.4;
    human.calling = true;
    callChargeKey = 'KeyJ';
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
      // 越位判定：来球是队友传的、且接球人处在越位位置 → 鸣哨判罚
      if (checkOffsideAtReceipt(player)) return;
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
  keeper.keeperHold = 0;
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

// 判罚犯规：地点在防守方本方禁区内就判点球，否则判直接任意球
function awardFoul(foulingTeam, victim, x, z, reason) {
  if (state !== 'playing' || restartState) return;
  const fouledTeam = foulingTeam === 'red' ? 'blue' : 'red';
  const foulingName = foulingTeam === 'red' ? '红队' : '蓝队';
  const fouledName = fouledTeam === 'red' ? '红队' : '蓝队';
  sfx('whistle');
  addShake(0.14, 0.16);

  const fx = THREE.MathUtils.clamp(x, -FIELD.halfWidth + 1, FIELD.halfWidth - 1);
  const fz = THREE.MathUtils.clamp(z, -FIELD.halfLength + 2, FIELD.halfLength - 2);
  // 犯规方的本方球门：红队 +z，蓝队 -z。在这个禁区内被犯规 → 点球。
  const ownGoalSign = foulingTeam === 'red' ? 1 : -1;
  const inOwnPenaltyArea =
    Math.abs(fx) < FIELD.penaltyHalfWidth - 0.3 &&
    fz * ownGoalSign > FIELD.halfLength - FIELD.penaltyDepth;

  if (inOwnPenaltyArea) {
    const spotZ = ownGoalSign * (FIELD.halfLength - FIELD.penaltySpot);
    beginRestart('penalty', fouledTeam, 0, spotZ);
    showToast(`${foulingName}禁区内${reason} · ${fouledName}点球`, 2600);
  } else {
    beginRestart('freekick', fouledTeam, fx, fz);
    showToast(`${foulingName}${reason} · ${fouledName}任意球`, 2400);
  }
  if (victim) victim.emote = null;
}

function handleTackles() {
  if (ball.y > 1.6 || ball.holder || ball.frozen) return;
  for (const player of players) {
    if (player.tackleTimer <= 0) continue;
    // 门将刚开出的球有保护期，铲不到
    if (ball.shieldedFrom(player)) continue;

    // 先判断有没有铲到人：背后铲球，或者压根没碰到球就撞人，都是犯规
    if (player.foulCooldown <= 0) {
      for (const opponent of players) {
        if (opponent.team === player.team) continue;
        const gap = player.pos.distanceTo(opponent.pos);
        if (gap > player.radius + opponent.radius + 0.55) continue;
        const ballToTackler = player.pos.distanceTo(ball.pos);
        const ballToVictim = opponent.pos.distanceTo(ball.pos);
        const hasBall = ballToVictim < 2.5 || ball.lastTouchPlayer === opponent;
        if (!hasBall) continue;
        const bx = player.pos.x - opponent.pos.x;
        const bz = player.pos.y - opponent.pos.y;
        const blen = Math.hypot(bx, bz) || 1;
        // 从对手身后铲：以对手的朝向为基准
        const behind = (bx * opponent.facing.x + bz * opponent.facing.y) / blen < -0.15;
        const missedBall = ballToTackler > 3.2;
        if (behind || missedBall) {
          player.foulCooldown = 2.5;
          player.tackleTimer = 0;
          player.vel.set(0, 0);
          awardFoul(player.team, opponent, opponent.pos.x, opponent.pos.y, behind ? '背后铲人' : '铲球没碰到球');
          return;
        }
      }
    }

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

// 定位球/球门球摆好时，对方按规矩退到开球点外，不来干扰。
// 任意球时门将不能一起被推走，否则会离开球门，所以这里可以跳过门将。
function pushOpponentsBack(team, x, z, radius, skipGoalkeeper = false) {
  for (const player of players) {
    if (player.team === team) continue;
    if (skipGoalkeeper && player.isGoalkeeper) continue;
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

// 任意球人墙：离球最近的两名非门将防守者站到人墙位置，其余人继续退到距离外
function setupFreeKickWall(team, x, z) {
  const goalZ = team === 'red' ? -FIELD.halfLength : FIELD.halfLength;
  const dx = -x;
  const dz = goalZ - z;
  const length = Math.hypot(dx, dz) || 1;
  const ux = dx / length;
  const uz = dz / length;
  // 人墙的横向轴：垂直于球到球门的方向
  const px = -uz;
  const pz = ux;
  const wall = players
    .filter((player) => player.team !== team && !player.isGoalkeeper)
    .sort((a, b) => a.pos.distanceTo(ball.pos) - b.pos.distanceTo(ball.pos));
  wall.slice(0, 2).forEach((player, index) => {
    const side = index === 0 ? -0.9 : 0.9;
    const wx = THREE.MathUtils.clamp(x + ux * FREE_KICK_DISTANCE + px * side, -FIELD.halfWidth + 1, FIELD.halfWidth - 1);
    const wz = THREE.MathUtils.clamp(z + uz * FREE_KICK_DISTANCE + pz * side, -FIELD.halfLength + 1, FIELD.halfLength - 1);
    player.setPosition(wx, wz);
    player.vel.set(0, 0);
    player.facing.set(ux, uz);
    player.aim.set(ux, uz);
  });
}

// 点球站位：门将站门线，防守方退出禁区，进攻方退到点球点之后，中锋主罚
function setupPenalty(team, x, z) {
  const goalZ = team === 'red' ? -FIELD.halfLength : FIELD.halfLength;
  const attackSign = Math.sign(goalZ); // 被攻击球门的方向，也是防守方的本方球门方向
  const spotZ = attackSign * (FIELD.halfLength - FIELD.penaltySpot);
  x = 0;
  z = spotZ;

  const defenders = players.filter((player) => player.team !== team);
  const keeper = defenders.find((player) => player.isGoalkeeper);
  if (keeper) {
    keeper.setPosition(0, attackSign * (FIELD.halfLength - 0.6));
    keeper.facing.set(0, -attackSign);
    keeper.aim.set(0, -attackSign);
    keeper.vel.set(0, 0);
  }
  let slot = 0;
  for (const player of defenders) {
    if (player === keeper) continue;
    const lane = (slot - 2) * 6;
    player.setPosition(
      THREE.MathUtils.clamp(lane, -FIELD.halfWidth + 2, FIELD.halfWidth - 2),
      attackSign * (FIELD.halfLength - FIELD.penaltyDepth - 2.5)
    );
    player.facing.set(0, -attackSign);
    player.aim.set(0, -attackSign);
    player.vel.set(0, 0);
    slot += 1;
  }

  const squad = players.filter((player) => player.team === team && !player.isGoalkeeper);
  squad.sort((a, b) => {
    const aForward = a.role === 'ST' ? 1 : 0;
    const bForward = b.role === 'ST' ? 1 : 0;
    if (aForward !== bForward) return bForward - aForward;
    return Math.abs(a.home.x) - Math.abs(b.home.x);
  });
  const taker = squad[0] || players.find((player) => player.team === team) || null;
  slot = 0;
  for (const player of squad) {
    if (player === taker) continue;
    const lane = (slot - 2) * 7;
    player.setPosition(
      THREE.MathUtils.clamp(lane, -FIELD.halfWidth + 2, FIELD.halfWidth - 2),
      spotZ - attackSign * 6
    );
    player.facing.set(0, attackSign);
    player.aim.set(0, attackSign);
    player.vel.set(0, 0);
    slot += 1;
  }
  return { taker, x, z };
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

// 开球站位：开球者站在球后，其余人按所选阵型回到基准位，并退出中圈
function setupKickoff(team) {
  const ownSign = team === 'red' ? 1 : -1;
  const squad = players.filter((player) => player.team === team && !player.isGoalkeeper);
  // 中锋优先开球；同位置里选最靠中间的，避免开球者站在边路
  squad.sort((a, b) => {
    const aForward = a.role === 'ST' ? 1 : 0;
    const bForward = b.role === 'ST' ? 1 : 0;
    if (aForward !== bForward) return bForward - aForward;
    return Math.abs(a.home.x) - Math.abs(b.home.x);
  });
  const taker = squad[0];
  const circle = FIELD.centerRadius + 0.7;

  for (const player of players) {
    if (player === taker) {
      player.setPosition(0, ownSign * 1.45);
      player.facing.set(0, -ownSign);
      player.yaw = Math.atan2(-player.facing.x, -player.facing.y);
      player.aim.set(0, -ownSign);
      continue;
    }
    // 阵型 home 已经是本方半场的世界坐标，开球时直接归位
    let x = player.home.x;
    let z = player.home.y;
    // 靠近中圈的前锋要退到圈外，不能贴着开球点站
    if (Math.hypot(x, z) < circle) {
      const side = x === 0 ? (player.index % 2 === 0 ? -1 : 1) : Math.sign(x);
      x = side * Math.sqrt(Math.max(1, circle * circle - z * z));
    }
    player.setPosition(x, z);
    // 全部面向对方球门，开球瞬间不会有人背对球场
    player.facing.set(0, -ownSign);
    player.yaw = Math.atan2(-player.facing.x, -player.facing.y);
  }
  return taker;
}

function restartLabel(type) {
  if (type === 'corner') return '角球';
  if (type === 'throwin') return '手抛界外球';
  if (type === 'goalkick') return '球门球';
  if (type === 'freekick') return '任意球';
  if (type === 'penalty') return '点球';
  if (type === 'kickoff') return '开球';
  return '定位球';
}

function beginRestart(type, team, x, z) {
  resetCharge();
  input.clearReleases();
  for (const player of players) {
    player.pendingKick = null;
    player.charge.active = false;
    player.holdingBall = false;
    // 哨响后取消正在进行的跑位，否则定位球摆好人还在往前冲
    player.runPlan = null;
    player.aiPlan = null;
    // 哨响后停掉所有正在进行的铲球，免得定位球摆好还有人滑出去
    player.tackleTimer = 0;
    player.foulCooldown = Math.max(player.foulCooldown, 0.5);
  }
  ball.holder = null;
  ball.frozen = false;
  ball.inNet = false;
  ball.clearShield();
  ball.vel.set(0, 0);
  ball.vy = 0;
  ball.y = ball.radius;

  // 开球：摆好中圈站位，球定在中点，等开球方把球传出去
  if (type === 'kickoff') {
    const taker = setupKickoff(team);
    ball.pos.set(0, 0);
    ball.mesh.position.set(0, ball.y, 0);
    ball.lastTouchTeam = team;
    ball.lastTouchPlayer = taker || null;
    ball.frozen = true;
    const aim = new THREE.Vector2(0, team === 'red' ? -1 : 1);
    if (taker) {
      taker.kickCooldown = 0;
      taker.aim.copy(aim);
      taker.facing.copy(aim);
    }
    if (team === 'red' && taker) {
      setControlled(taker, aim);
      restartState = { type, team, taker, timer: 0, wait: 0, playerTake: true };
      showToast(`红队开球 · 对手 ${formationById(blueFormationId).short} · 长按 J / K 开出`, 3200);
    } else {
      restartState = { type, team, taker, timer: 1.2, wait: 0, playerTake: false };
      showToast(`蓝队开球 · ${formationById(blueFormationId).short}`, 1400);
    }
    return;
  }

  let forcedTaker = null;

  // 点球：摆到点球点，门将站门线，其余人按点球规则退开，中锋主罚
  if (type === 'penalty') {
    const setup = setupPenalty(team, x, z);
    x = setup.x;
    z = setup.z;
    forcedTaker = setup.taker;
  }

  // 球门球：球摆在小禁区内，门将用脚开；对方退出禁区，不再是抱在手里抛
  if (type === 'goalkick') {
    const sign = Math.sign(z) || (team === 'red' ? 1 : -1);
    z = sign * (FIELD.halfLength - 2.4);
    x = THREE.MathUtils.clamp(x, -FIELD.goalHalfWidth + 1, FIELD.goalHalfWidth - 1);
    pushOpponentsBack(team, x, z, 9.5);
    forcedTaker = players.find((player) => player.team === team && player.isGoalkeeper) || null;
  }

  const aim = restartAim(type, team, x, z);
  ball.pos.set(x, z);
  ball.vel.set(0, 0);
  ball.y = ball.radius;
  ball.vy = 0;
  ball.lastTouchTeam = team;
  ball.mesh.position.set(x, ball.y, z);
  // 任意球：防守方退到规定距离外，最近两人排人墙，门将留在球门前
  if (type === 'freekick') {
    pushOpponentsBack(team, x, z, FREE_KICK_DISTANCE, true);
    setupFreeKickWall(team, x, z);
  }

  const candidates = players.filter((player) => player.team === team && !player.isGoalkeeper);
  candidates.sort((a, b) => a.pos.distanceTo(ball.pos) - b.pos.distanceTo(ball.pos));
  const taker = forcedTaker || candidates[0];
  ball.lastTouchPlayer = taker || null;

  if (taker) {
    if (type === 'throwin') {
      // 手抛界外球：人站边线外，球举在头顶，对手退到 2.6 米外
      const side = Math.sign(x) || 1;
      taker.setPosition(side * (FIELD.halfWidth + 0.7), z);
      taker.aim.set(-side, 0);
      taker.facing.set(-side, 0);
      taker.holdingBall = true;
      ball.holder = taker;
      pushOpponentsBack(team, x, z, 2.6);
    } else {
      // 其余定位球：开球者站在球后方，球正好在脚前，可以直接蓄力
      taker.setPosition(x - aim.x * 1.35, z - aim.y * 1.35);
      taker.aim.copy(aim);
      taker.facing.copy(aim);
    }
    taker.kickCooldown = 0;
  }

  ball.frozen = type !== 'throwin';
  if (team === 'red' && taker) {
    setControlled(taker, aim);
    restartState = { type, team, taker, timer: 0, wait: 0, playerTake: true };
    const hint =
      type === 'throwin'
        ? '长按 J 近抛 / K 远抛，方向键调方向（只能朝场内）'
        : type === 'goalkick'
          ? '长按 J 传给队友 / K 开大脚'
          : type === 'corner'
            ? '长按 J 短角球 / K 传中，方向键调落点'
            : type === 'penalty'
              ? 'J / K 主罚点球，方向键瞄准球门两侧'
              : '长按 J 短传 / K 长传，方向键调方向';
    showToast(`红队${restartLabel(type)} · ${hint}`, 3200);
  } else {
    restartState = { type, team, taker, timer: 1.1, wait: 0, playerTake: false };
    showToast(`${restartLabel(type)} · ${team === 'red' ? '红队' : '蓝队'}`, 1500);
  }
}

function completeRestart() {
  const { type, team, taker } = restartState;
  restartState = null;
  ball.frozen = false;
  restartKickAt = elapsed; // AI 定位球开出，豁免越位
  if (!taker) return;

  const zSign = Math.sign(ball.pos.y) || (team === 'red' ? -1 : 1);

  if (type === 'kickoff') {
    // 开球往前传：找最靠前的队友，绝不往回踢
    const dir = team === 'red' ? -1 : 1;
    const mates = players.filter((player) => player.team === team && player !== taker && !player.isGoalkeeper);
    mates.sort((a, b) => b.pos.y * dir - a.pos.y * dir);
    const mate = mates[0];
    kickBall(ball, 0, 0, mate ? mate.pos.x : 0, mate ? mate.pos.y : dir * 12, 26, team, taker, 'pass');
  } else if (type === 'freekick') {
    // 任意球：进射程就直接打门，远了再交给附近队友重组
    const goalZ = team === 'red' ? -FIELD.halfLength : FIELD.halfLength;
    const distanceToGoal = Math.abs(goalZ - ball.pos.y);
    const keeper = players.find((player) => player.team !== team && player.isGoalkeeper);
    if (distanceToGoal < 24) {
      const aimX = keeper
        ? THREE.MathUtils.clamp(-Math.sign(keeper.pos.x || 1) * (FIELD.goalHalfWidth - 0.9), -FIELD.goalHalfWidth + 0.8, FIELD.goalHalfWidth - 0.8)
        : 0;
      kickBall(ball, ball.pos.x, ball.pos.y, aimX, goalZ, THREE.MathUtils.clamp(46 + distanceToGoal * 0.6, 46, 72), team, taker, 'shoot', 0.15);
    } else {
      const mates = players.filter((player) => player.team === team && player !== taker);
      mates.sort((a, b) => a.pos.distanceTo(ball.pos) - b.pos.distanceTo(ball.pos));
      const mate = mates[0];
      if (mate) kickBall(ball, ball.pos.x, ball.pos.y, mate.pos.x + mate.vel.x * 0.3, mate.pos.y + mate.vel.y * 0.3, 34, team, taker, 'pass');
      else kickBall(ball, ball.pos.x, ball.pos.y, 0, -zSign * 14, 38, team, taker, 'shoot');
    }
  } else if (type === 'penalty') {
    // 点球：门将站中间，AI 主罚打反方向，一脚定胜负
    const goalZ = team === 'red' ? -FIELD.halfLength : FIELD.halfLength;
    const keeper = players.find((player) => player.team !== team && player.isGoalkeeper);
    const aimX = keeper
      ? -Math.sign(keeper.pos.x || 1) * (FIELD.goalHalfWidth - 0.8)
      : 0;
    kickBall(ball, ball.pos.x, ball.pos.y, aimX, goalZ, 60, team, taker, 'shoot', 0);
    if (taker) taker.kickCooldown = 1.0;
  } else if (type === 'throwin') {
    // 界外球：AI 也必须是手抛，不能脚踢
    const mates = players.filter((player) => player.team === team && player !== taker && !player.isGoalkeeper);
    mates.sort((a, b) => a.pos.distanceTo(ball.pos) - b.pos.distanceTo(ball.pos));
    const mate = mates[0];
    const side = Math.sign(ball.pos.x) || 1;
    const targetX = mate ? THREE.MathUtils.clamp(mate.pos.x, -FIELD.halfWidth + 2, FIELD.halfWidth - 2) : -side * 12;
    const targetZ = mate ? mate.pos.y : ball.pos.y;
    const d = Math.hypot(targetX - ball.pos.x, targetZ - ball.pos.y);
    ball.holder = null;
    taker.holdingBall = false;
    kickBall(ball, ball.pos.x, ball.pos.y, targetX, targetZ, THREE.MathUtils.clamp(d * 2.2, 22, 46), team, taker, 'throw', 0.3);
    ball.y = 1.35;
    ball.shield(team, 1.0, 10);
  } else if (type === 'goalkick') {
    // 球门球：从禁区内把球交给前场队友，用脚开出而不是抱在手里
    const mates = players.filter((player) => player.team === team && player !== taker && !player.isGoalkeeper);
    mates.sort((a, b) => {
      const forward = (p) => p.pos.y * (team === 'red' ? -1 : 1);
      return forward(b) - forward(a);
    });
    const mate = mates[0];
    const targetX = mate ? mate.pos.x + mate.vel.x * 0.5 : 0;
    const targetZ = mate ? mate.pos.y + mate.vel.y * 0.5 : -zSign * 20;
    const d = Math.hypot(targetX - ball.pos.x, targetZ - ball.pos.y);
    kickBall(ball, ball.pos.x, ball.pos.y, targetX, targetZ, THREE.MathUtils.clamp(d * 1.25, 34, 66), team, taker, 'pass', 0.34);
  } else if (type === 'corner') {
    // 角球吊向门前，不是往回踢
    const goalZ = team === 'red' ? -FIELD.halfLength : FIELD.halfLength;
    kickBall(ball, ball.pos.x, ball.pos.y, 0, goalZ - Math.sign(goalZ) * 4.5, 40, team, taker, 'pass', 0.8);
  } else {
    kickBall(ball, ball.pos.x, ball.pos.y, 0, -zSign * 14, 44, team, taker, 'shoot');
  }
}

// 门柱与横梁是实体：球打在框上「铛」一声弹回场内，而不是穿过去
const POST_RADIUS = 0.29; // 与画面中加粗后的门柱宽度一致
let postCooldown = 0;
let bounceCooldown = 0;

// 二维扫掠：这一帧球从 (ax,ay) 走到 (bx,by)，有没有撞进圆心 (cx,cy)、半径 r 的范围。
// 用线段最近点判断，高速球一帧跨过整根门柱也能算到碰撞。
function sweptCircle(ax, ay, bx, by, cx, cy, r) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 1e-8 ? THREE.MathUtils.clamp(((cx - ax) * dx + (cy - ay) * dy) / lenSq, 0, 1) : 0;
  const px = ax + dx * t;
  const py = ay + dy * t;
  const dist = Math.hypot(px - cx, py - cy);
  if (dist >= r) return null;
  const nx = dist > 1e-4 ? (px - cx) / dist : 1;
  const ny = dist > 1e-4 ? (py - cy) / dist : 0;
  return { nx, ny, x: cx + nx * (r + 0.002), y: cy + ny * (r + 0.002) };
}

function handleGoalFrame(dt) {
  if (postCooldown > 0) postCooldown -= dt;
  if (ball.holder || ball.frozen) return;
  if (ball.vel.length() < 4) return;
  const min = ball.radius + POST_RADIUS;
  const { halfLength: hl, goalHalfWidth: gw, goalHeight: gh } = FIELD;
  // 只有整帧都在网窝深处才不再挡；高速球一帧就能从门前跨到网后，
  // 只看终点会让门框判定被整个跳过，球直接被 checkBall 判成进球。
  if (Math.abs(ball.pos.y) > hl + 1.6 && Math.abs(ball.prevPos.y) > hl + 1.6) return;
  let hit = 0;

  for (const zSign of [-1, 1]) {
    const lineZ = zSign * hl;
    if (Math.abs(ball.pos.y - lineZ) > 3.5 && Math.abs(ball.prevPos.y - lineZ) > 3.5) continue;

    // 立柱：水平面 (x,z) 上的竖直圆柱
    for (const xSign of [-1, 1]) {
      const px = xSign * gw;
      if (ball.y > gh + POST_RADIUS) break;
      const c = sweptCircle(ball.prevPos.x, ball.prevPos.y, ball.pos.x, ball.pos.y, px, lineZ, min);
      if (!c) continue;
      ball.pos.x = c.x;
      ball.pos.y = c.y;
      const vn = ball.vel.x * c.nx + ball.vel.y * c.ny;
      if (vn < 0) {
        ball.vel.x -= 1.62 * vn * c.nx;
        ball.vel.y -= 1.62 * vn * c.ny;
        ball.vel.multiplyScalar(0.9);
      }
      hit = Math.max(hit, Math.abs(vn));
    }

    // 横梁：沿 x 轴的水平圆柱，在 (z, y) 平面上做扫掠判定。
    // 高速球一帧能跨过整根横梁，只判断当前点会直接漏过去飞进球门，所以按线段最近点算。
    if (Math.abs(ball.pos.x) < gw + POST_RADIUS) {
      const az = ball.prevPos.y;
      const ay = ball.prevY;
      const bz = ball.pos.y;
      const by = ball.y;
      const dz = bz - az;
      const dy = by - ay;
      const lenSq = dz * dz + dy * dy;
      const t = lenSq > 1e-8
        ? THREE.MathUtils.clamp(((lineZ - az) * dz + (gh - ay) * dy) / lenSq, 0, 1)
        : 0;
      const cz = az + dz * t;
      const cy = ay + dy * t;
      if (Math.hypot(cz - lineZ, cy - gh) < min) {
        // 用「速度主轴」选弹性面：水平飞来的从正面弹回，挑高的从上/下弹开
        if (Math.abs(ball.vel.y) >= Math.abs(ball.vy)) {
          const side = Math.sign(az - lineZ) || Math.sign(cz - lineZ) || 1;
          const vn = ball.vel.y * side;
          if (vn < 0) {
            ball.vel.y = -ball.vel.y * 0.62;
            ball.vel.multiplyScalar(0.96);
            ball.vy *= 0.9;
            hit = Math.max(hit, Math.abs(vn));
          }
          ball.pos.y = lineZ + side * min;
        } else {
          const side = Math.sign(ay - gh) || Math.sign(cy - gh) || 1;
          const vn = ball.vy * side;
          if (vn < 0) {
            ball.vy = -ball.vy * 0.62;
            ball.vel.multiplyScalar(0.96);
            hit = Math.max(hit, Math.abs(vn));
          }
          ball.y = gh + side * min;
        }
      }
    }
  }

  if (hit > 0) ball.mesh.position.set(ball.pos.x, ball.y, ball.pos.y);
  if (hit > 4 && postCooldown <= 0) {
    postCooldown = 0.16;
    sfx('post');
    ball.clearShield();
    if (hit > 16) addShake(0.36, 0.24);
    showToast('打中门框！', 650);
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
    beginRestart('throwin', team, side * (FIELD.halfWidth - 0.15), z);
  }
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;
  updateShaderTime(elapsed);
  updateStadium(elapsed);

  // 镜头注视点跟随当前控制的球员；球飞远时略微朝球偏一点，传球后还看得到落点
  let targetFollowX = 0;
  let targetFollowZ = 0;
  if (cameraMode === 'follow' && human) {
    const dx = ball.pos.x - human.pos.x;
    const dz = ball.pos.y - human.pos.y;
    const ballDist = Math.hypot(dx, dz);
    const lead = ballDist > 12 ? Math.min(0.32, (ballDist - 12) / 60) : 0;
    targetFollowX = human.pos.x + THREE.MathUtils.clamp(dx * lead, -10, 10);
    targetFollowZ = human.pos.y + THREE.MathUtils.clamp(dz * lead, -10, 10);
  }
  const followLerp = Math.min(1, dt * 3.4);
  followX += (targetFollowX - followX) * followLerp;
  followZ += (targetFollowZ - followZ) * followLerp;

  // 切换视角时平滑缩放，不会突然跳一下
  viewSize += (targetView - viewSize) * Math.min(1, dt * 5);
  applyFrustum(viewSize);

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
  // 下半场易边：相机绕注视点转到场地另一侧，画面上两队交换球门，
  // 玩家操作方向在 updateHuman 里同步镜像。注视点始终对准跟随目标，不会拍到场外。
  camera.position.set(
    sideSign * camBase.x + followX + shakeX,
    camBase.y + shakeY,
    sideSign * camBase.z + followZ + shakeZ
  );
  camera.lookAt(followX, 0, followZ);

  // 雨雪跟随镜头注视点循环下落；草地湿润/积雪同步变化
  const weatherPitch = weather.update(dt, followX, followZ, renderer.getPixelRatio());
  setPitchWeather(weatherPitch.wet, weatherPitch.snow);
  updateWeatherLabel();

  if (state === 'playing') {
    if (input.consume('KeyC')) {
      cameraMode = cameraMode === 'follow' ? 'full' : 'follow';
      refreshViewTarget();
      showToast(cameraMode === 'follow' ? '跟随视角 · 按 C 看全场' : '全场视角 · 按 C 跟随球员', 1500);
    }
    if (input.consume('KeyM')) {
      showToast(toggleMute() ? '静音' : '音效开启', 900);
    }
    if (input.consume('KeyT')) changeWeather(true);
    weatherTimer += dt;
    if (weatherTimer >= nextWeatherAt) changeWeather();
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

    // 门将 6 秒持球规则：超时判违例，球权交给对方，在门将位置开任意球
    if (ball.holder && ball.holder.isGoalkeeper) {
      const keeper = ball.holder;
      if (keeper !== keeperHoldOwner) {
        keeperHoldOwner = keeper;
        keeperHoldTime = 0;
        keeper.keeperHold = 0;
      }
      keeperHoldTime += dt;
      keeper.keeperHold = keeperHoldTime;
      if (keeperHoldTime >= KEEPER_HOLD_LIMIT) {
        const otherTeam = keeper.team === 'red' ? 'blue' : 'red';
        keeperHoldTime = 0;
        keeperHoldOwner = null;
        keeper.keeperHold = 0;
        keeper.holdingBall = false;
        keeper.holdRing.visible = false;
        ball.holder = null;
        sfx('whistle');
        showToast('门将持球超过 6 秒 · 违例，对方前场任意球', 2200);
        if (human === keeper) handOffKeeper();
        beginRestart('freekick', otherTeam, keeper.pos.x, keeper.pos.y);
      }
    } else {
      keeperHoldOwner = null;
      keeperHoldTime = 0;
    }

    // 玩家操控的定位球：等玩家开球；若控制权被切走，改由 AI 代开
    if (restartState && restartState.playerTake && restartState.taker !== human) {
      restartState.playerTake = false;
      restartState.timer = 0.9;
    }
    // 站着不开关球也不行：6.5 秒后自动开出，避免比赛卡死
    if (restartState && restartState.playerTake) {
      restartState.wait = (restartState.wait || 0) + dt;
      if (restartState.wait > 6.5) {
        restartState.playerTake = false;
        restartState.timer = 0.4;
        showToast('开球超时 · 自动开出', 900);
      }
    }
    const restartPending = restartState && !restartState.playerTake;
    if (restartPending) {
      restartState.timer -= dt;
      for (const player of players) player.vel.set(0, 0);
      if (restartState.timer <= 0) completeRestart();
    } else {
      if (input.consume('Tab')) switchPlayer(1);
      updateHuman(dt);
      // 定位球还没开出：双方站定，人墙和罚球队员不能提前跑位。
      // 身体分离照常做，否则开球者撞向对手会穿模卡住。
      if (restartState) {
        separate(players);
      } else {
        updateAI(players, ball, dt);
      }

      // 定位球开球者可以站到边线/底线外一点点，像真实界外球那样
      const restartTaker = restartState ? restartState.taker : null;
      for (const player of players) {
        player.update(dt, elapsed);
        const pad = player === restartTaker ? -1.1 : 1;
        player.pos.x = THREE.MathUtils.clamp(player.pos.x, -FIELD.halfWidth + pad, FIELD.halfWidth - pad);
        player.pos.y = THREE.MathUtils.clamp(player.pos.y, -FIELD.halfLength + pad, FIELD.halfLength - pad);
        // 开球者必须留在本方半场、球的后方，不能跑进对手堆里把自己卡住
        if (restartState && restartState.type === 'kickoff' && player === restartTaker) {
          const ownSign = restartState.team === 'red' ? 1 : -1;
          if (player.pos.y * ownSign < 0.7) player.pos.y = ownSign * 0.7;
        }
        // 手抛界外球：抛球者不能抱着球跑进场
        if (restartState && restartState.type === 'throwin' && player === restartTaker) {
          const side = Math.sign(player.pos.x) || 1;
          const minX = side > 0 ? FIELD.halfWidth - 0.15 : -FIELD.halfWidth - 1.1;
          const maxX = side > 0 ? FIELD.halfWidth + 1.1 : -FIELD.halfWidth + 0.15;
          player.pos.x = THREE.MathUtils.clamp(player.pos.x, minX, maxX);
          player.pos.y = THREE.MathUtils.clamp(player.pos.y, ball.pos.y - 1.6, ball.pos.y + 1.6);
        }
        if (player.vel.length() > player.speed * 1.35) player.vel.setLength(player.speed * 1.35);
      }
      // 门将把球抱在手里时，对方贴不上来掏球
      keepOpponentsOffKeeper();

      ball.update(dt);
      // 落地音效：轻轻滚停不响，只有真正砸下来才出声
      if (bounceCooldown > 0) bounceCooldown -= dt;
      if (ball.bounceEvent > 3 && bounceCooldown <= 0) {
        bounceCooldown = 0.07;
        sfx('bounce');
        if (ball.bounceEvent > 9) addShake(0.08, 0.1);
      }
      // 定位球还没开出时球是钉住的，不参与碰撞和出界判定
      if (!ball.frozen) {
        handleGoalFrame(dt);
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

    // 90 分钟比赛时钟：现实 4 分钟跑完 45 比赛分钟；到点后进入随机伤停补时
    matchState.clock += dt * MATCH_TIME_SCALE;
    if (!matchState.stoppageAnnounced && matchState.clock >= HALF_MATCH_SECONDS) {
      matchState.stoppageAnnounced = true;
      matchState.stoppage = (1 + Math.floor(Math.random() * 4)) * 60; // 1~4 分钟
      showToast(`伤停补时 ${matchState.stoppage / 60} 分钟`, 2200);
    }
    if (matchState.clock >= HALF_MATCH_SECONDS + matchState.stoppage) endHalf();
  }

  if (state === 'halftime') {
    halftimeTimer -= dt;
    for (const player of players) {
      player.vel.set(0, 0);
      player.update(dt, elapsed);
    }
    ball.update(dt);
    if (halftimeTimer <= 0) beginSecondHalf();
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
    if (celebrateTimer <= 0) resumeAfterGoal();
  }

  updateScoreboard();

  if (toastTimer > 0) {
    toastTimer -= dt * 1000;
    if (toastTimer <= 0) toastEl.classList.add('hidden');
  }

  // 体力条：跟着当前操控的球员走，见底变红
  if (staminaEl) {
    staminaEl.classList.toggle('hidden', state !== 'playing');
    if (staminaFill) {
      const pct = Math.round(human.stamina * 100);
      staminaFill.style.width = `${pct}%`;
      staminaFill.classList.toggle('low', human.stamina < 0.3);
    }
  }

  input.endFrame();
  drawMinimap();
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  refreshViewTarget();
  applyFrustum(viewSize);
  resizeRenderer();
});

initFormationPickers();
animate();



