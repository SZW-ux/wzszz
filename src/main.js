import * as THREE from 'three';
import { createWorld, FIELD } from './world.js';
import { Player, Ball } from './entities.js';
import { createInput } from './input.js';
import { updateAI, kickBall, resetAI, startTackle } from './ai.js';

const app = document.getElementById('app');
const hud = document.getElementById('hud');
const toastEl = document.getElementById('toast');
const startScreen = document.getElementById('start-screen');
const resultScreen = document.getElementById('result-screen');
const resultTitle = document.getElementById('result-title');
const resultText = document.getElementById('result-text');

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2e5d24);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 300);
camera.position.set(0, 68, 42);
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
app.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0xffffff, 0.78));
const sun = new THREE.DirectionalLight(0xffffff, 0.9);
sun.position.set(25, 60, 20);
scene.add(sun);

createWorld(scene);

const players = [];
const redFormation = [
  [0, -9, false, 'ST'],
  [-7, 10, false, 'DF'],
  [7, 10, false, 'DF'],
  [0, 0, false, 'MF'],
  [0, 28, true, 'GK'],
];
const blueFormation = [
  [0, 9, false, 'ST'],
  [-7, -10, false, 'DF'],
  [7, -10, false, 'DF'],
  [0, 0, false, 'MF'],
  [0, -28, true, 'GK'],
];

redFormation.forEach(([x, z, isGoalkeeper, role], index) => {
  players.push(new Player({ team: 'red', isHuman: index === 0, index, isGoalkeeper, role, scene }));
});
blueFormation.forEach(([x, z, isGoalkeeper, role], index) => {
  players.push(new Player({ team: 'blue', isHuman: false, index, isGoalkeeper, role, scene }));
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

function setControlled(player) {
  if (human) {
    human.tackleTimer = 0;
    human.calling = false;
    human.charge.active = false;
  }
  for (const item of players) item.isHuman = false;
  player.isHuman = true;
  human = player;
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
  }
  setControlled(players[0]);
  resetCharge();
  input.clearReleases();
  restartState = null;
  state = 'playing';
  startScreen.classList.add('hidden');
  resultScreen.classList.add('hidden');
  hud.classList.remove('hidden');
  showToast('开球！先进球者获胜', 1800);
}

function endMatch(winner) {
  state = 'finished';
  resetCharge();
  hud.classList.add('hidden');
  resultScreen.classList.remove('hidden');
  if (winner === 'red') {
    resultTitle.textContent = '红队获胜';
    resultText.textContent = '金球制胜！红队进球，比赛结束。';
  } else {
    resultTitle.textContent = '蓝队获胜';
    resultText.textContent = '金球制胜！蓝队进球，比赛结束。';
  }
}

document.getElementById('start-button').addEventListener('click', resetMatch);
document.getElementById('restart-button').addEventListener('click', resetMatch);

function releaseKick(key, duration) {
  const action = CHARGE_KEYS[key];
  if (!action) return;

  const p = THREE.MathUtils.clamp((duration - 0.05) / CHARGE_MAX, 0, 1);
  const percent = Math.round(p * 100);
  const mates = players.filter((player) => player.team === 'red' && player !== human);
  mates.sort((a, b) => {
    const aScore = a.pos.distanceTo(human.pos) - (a.calling ? 8 : 0);
    const bScore = b.pos.distanceTo(human.pos) - (b.calling ? 8 : 0);
    return aScore - bScore;
  });

  if (action === 'pass' && mates[0]) {
    const mate = mates[0];
    kickBall(ball, human.pos.x, human.pos.y, mate.pos.x + mate.vel.x * 0.3, mate.pos.y + mate.vel.y * 0.3, 17 + p * 20, 'red', human, 'pass');
    human.kickCooldown = 0.4 + p * 0.25;
    showToast(`传球 ${percent}%`, 700);
  } else if (action === 'loftpass') {
    const forward = [...mates].sort((a, b) => a.pos.y - b.pos.y)[0];
    const targetX = forward ? forward.pos.x + forward.vel.x * 0.6 : THREE.MathUtils.clamp(human.pos.x * 0.3, -10, 10);
    const targetZ = forward ? forward.pos.y + forward.vel.y * 0.6 : -FIELD.halfLength * 0.6;
    kickBall(ball, human.pos.x, human.pos.y, targetX, targetZ, 19 + p * 21, 'red', human, 'pass', 0.9);
    human.kickCooldown = 0.55 + p * 0.25;
    showToast(`高空挑传 ${percent}%`, 850);
  } else if (action === 'shoot') {
    kickBall(ball, human.pos.x, human.pos.y, THREE.MathUtils.clamp(human.pos.x * 0.25, -4.5, 4.5), -FIELD.halfLength, 30 + p * 18, 'red', human, 'shoot');
    human.kickCooldown = 0.7 + p * 0.35;
    showToast(`射门 ${percent}%`, 700);
  } else if (action === 'loftshot') {
    kickBall(ball, human.pos.x, human.pos.y, THREE.MathUtils.clamp(human.pos.x * 0.25, -4.5, 4.5), -FIELD.halfLength, 27 + p * 19, 'red', human, 'shoot', 0.7);
    human.kickCooldown = 0.8 + p * 0.35;
    showToast(`挑射 ${percent}%`, 850);
  }

  resetCharge();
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
    // 球稳在脚前，配合脚下蓄力条
    if (human.pos.distanceTo(ball.pos) < 2.8 && ball.y < 1.6) {
      const t = Math.min(1, dt * 8);
      ball.pos.x += (human.pos.x + human.facing.x * 1.55 - ball.pos.x) * t;
      ball.pos.y += (human.pos.y + human.facing.y * 1.55 - ball.pos.y) * t;
      ball.vel.set(0, 0);
      ball.y = 0.5;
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

  let mx = (input.isDown('KeyD') ? 1 : 0) - (input.isDown('KeyA') ? 1 : 0);
  let mz = (input.isDown('KeyS') ? 1 : 0) - (input.isDown('KeyW') ? 1 : 0);
  const length = Math.hypot(mx, mz);
  if (length > 0) {
    mx /= length;
    mz /= length;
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
  // 带球：把球稳稳护在脚前，随移动方向滚动
  if (nearBall && groundBall && human.kickCooldown <= 0 && human.tackleTimer <= 0 && ball.vel.length() < 20) {
    const speed = human.vel.length();
    if (speed > 1) {
      ball.pos.x = human.pos.x + (human.vel.x / speed) * 1.35;
      ball.pos.y = human.pos.y + (human.vel.y / speed) * 1.35;
      ball.vel.set(human.vel.x * 0.96, human.vel.y * 0.96);
      ball.y = 0.5;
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
  const canCharge =
    human.pos.distanceTo(ball.pos) < 2.8 && groundBall && human.kickCooldown <= 0 && human.tackleTimer <= 0;
  updateCharge(dt, canCharge);
}

function handleBallContact() {
  if (ball.y > 1.6 || ball.holder) return;
  for (const player of players) {
    const dx = ball.pos.x - player.pos.x;
    const dz = ball.pos.y - player.pos.y;
    const distance = Math.hypot(dx, dz);
    const minDistance = player.radius + ball.radius;
    if (distance < minDistance && distance > 0.001) {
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
      ball.pos.x = player.pos.x + nx * minDistance;
      ball.pos.y = player.pos.y + nz * minDistance;
      const push = Math.max(4.5, player.vel.length() * 1.25);
      ball.vel.set(nx * push + player.vel.x * 0.35, nz * push + player.vel.y * 0.35);
      if (ball.vel.length() > 36) ball.vel.setLength(36);
      ball.vy = Math.max(ball.vy, 1.2);
      ball.lastTouchTeam = player.team;
      ball.lastTouchPlayer = player;
    }
  }
}

// 门将把球抱在手里，稍后由 AI 决定手抛或脚下开出
function keeperCatch(keeper, animType = 'catch') {
  keeper.holdingBall = true;
  keeper.holdTimer = 0;
  keeper.releaseTimer = 0.9 + Math.random() * 0.5;
  keeper.kickCooldown = 0.6;
  keeper.playAnimation(animType, animType === 'smother' ? 0.5 : 0.45, Math.sign(keeper.pos.x - ball.pos.x) || 1);
  ball.holder = keeper;
  ball.vel.set(0, 0);
  ball.vy = 0;
  ball.y = 1.32;
  ball.lastTouchTeam = keeper.team;
  ball.lastTouchPlayer = keeper;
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
}

function handleAerialBall() {
  if (ball.holder) return;
  if (ball.y <= 1.6 || ball.y > 4.6) return;
  let best = null;
  let bestDistance = Infinity;
  for (const player of players) {
    const distance = player.pos.distanceTo(ball.pos);
    const reach = player.isGoalkeeper ? 2.6 : 2.0;
    if (distance < reach && distance < bestDistance) {
      bestDistance = distance;
      best = player;
    }
  }
  if (!best || best.anim.timer > 0 || best.kickCooldown > 0) return;

  if (best.isGoalkeeper) {
    // 门将处理高球：大力来球单拳托出，抛物线/传中球跳起抱住
    const speed = ball.vel.length();
    if (speed > 22) {
      best.playAnimation('punch', 0.45, Math.sign(ball.pos.x - best.pos.x) || 1);
      const side = Math.sign(ball.pos.x - best.pos.x) || 1;
      const pushZ = best.team === 'red' ? -1 : 1;
      ball.vel.set(side * 17, pushZ * 13);
      ball.vy = 2.5;
      ball.y = Math.max(ball.y, 2);
      ball.lastTouchTeam = best.team;
      ball.lastTouchPlayer = best;
      best.kickCooldown = 0.5;
      if (best.team === 'blue') showToast('门将托出横梁！', 850);
      return;
    }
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
  if (best.isHuman) showToast('头球！', 700);
}

function handleTackles() {
  if (ball.y > 1.6 || ball.holder) return;
  for (const player of players) {
    if (player.tackleTimer <= 0) continue;
    if (player.pos.distanceTo(ball.pos) < 2) {
      ball.lastTouchTeam = player.team;
      ball.lastTouchPlayer = player;
      ball.vel.set(player.tackleDir.x * 15, player.tackleDir.y * 15);
      player.tackleTimer = 0;
    }
  }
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
  let candidates = players.filter((player) => player.team === team);
  if (type === 'goalkick') {
    candidates = candidates.filter((player) => player.isGoalkeeper);
  } else {
    candidates = candidates.filter((player) => !player.isGoalkeeper);
    candidates.sort((a, b) => a.pos.distanceTo(ball.pos) - b.pos.distanceTo(ball.pos));
  }
  const taker = candidates[0];

  ball.pos.set(x, z);
  ball.vel.set(0, 0);
  ball.y = 0.5;
  ball.vy = 0;
  ball.lastTouchTeam = team;
  ball.lastTouchPlayer = taker || null;
  ball.mesh.position.set(x, ball.y, z);

  if (taker) {
    taker.setPosition(x, z);
    taker.vel.set(0, 0);
  }

  restartState = { type, team, taker, timer: 1.1 };
  const label = type === 'throwin' ? '手抛球' : type === 'corner' ? '角球' : '球门球';
  showToast(`${label} · ${team === 'red' ? '红队' : '蓝队'}`, 1500);
}

function completeRestart() {
  const { type, team, taker } = restartState;
  restartState = null;
  if (!taker) return;

  const zSign = Math.sign(ball.pos.y) || (team === 'red' ? -1 : 1);

  if (type === 'throwin') {
    const mates = players.filter((player) => player.team === team && player !== taker);
    mates.sort((a, b) => a.pos.distanceTo(taker.pos) - b.pos.distanceTo(taker.pos));
    const mate = mates[0];
    const targetX = mate ? mate.pos.x : -Math.sign(ball.pos.x) * 10;
    const targetZ = mate ? mate.pos.y : ball.pos.y;
    kickBall(ball, ball.pos.x, ball.pos.y, targetX, targetZ, 16, team, taker, 'pass');
  } else if (type === 'corner') {
    kickBall(ball, ball.pos.x, ball.pos.y, 0, -zSign * 12, 22, team, taker, 'shoot');
  } else {
    kickBall(ball, ball.pos.x, ball.pos.y, 0, -zSign * 14, 24, team, taker, 'shoot');
  }
}

function checkBall() {
  if (ball.holder) return;
  const absX = Math.abs(ball.pos.x);
  const absZ = Math.abs(ball.pos.y);
  const inGoalMouth = absX < FIELD.goalHalfWidth;

  if (absZ > FIELD.halfLength + 0.6) {
    const zSign = Math.sign(ball.pos.y);
    if (inGoalMouth) {
      endMatch(zSign === 1 ? 'blue' : 'red');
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

  if (state === 'playing') {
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
    if (restartState) {
      restartState.timer -= dt;
      for (const player of players) player.vel.set(0, 0);
      if (restartState.timer <= 0) completeRestart();
    } else {
      if (input.consume('Tab')) switchPlayer(1);
      updateHuman(dt);
      updateAI(players, ball, dt);

      for (const player of players) {
        player.update(dt, elapsed);
        player.pos.x = THREE.MathUtils.clamp(player.pos.x, -FIELD.halfWidth + 1, FIELD.halfWidth - 1);
        player.pos.y = THREE.MathUtils.clamp(player.pos.y, -FIELD.halfLength + 1, FIELD.halfLength - 1);
        if (player.vel.length() > player.speed * 1.35) player.vel.setLength(player.speed * 1.35);
      }

      ball.update(dt);
      handleBallContact();
      handleAerialBall();
      handleTackles();
      checkBall();
    }

    if (humanCallTimer > 0) {
      humanCallTimer -= dt;
      if (humanCallTimer <= 0) human.calling = false;
    }
  }

  if (toastTimer > 0) {
    toastTimer -= dt * 1000;
    if (toastTimer <= 0) toastEl.classList.add('hidden');
  }

  input.endFrame();
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

animate();

