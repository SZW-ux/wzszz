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
  [0, -8, false, 'ST'],
  [-8, 12, false, 'DF'],
  [8, 12, false, 'DF'],
  [0, 2, false, 'MF'],
  [0, 28, true, 'GK'],
];
const blueFormation = [
  [0, 8, false, 'ST'],
  [-8, -12, false, 'DF'],
  [8, -12, false, 'DF'],
  [0, -2, false, 'MF'],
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

function showToast(text, duration = 1400) {
  toastEl.textContent = text;
  toastEl.classList.remove('hidden');
  toastTimer = duration;
}

function setControlled(player) {
  if (human) {
    human.tackleTimer = 0;
    human.calling = false;
  }
  for (const item of players) item.isHuman = false;
  player.isHuman = true;
  human = player;
  humanCallTimer = 0;
  human.calling = false;
}

function autoSelectCarrier() {
  const owner = ball.lastTouchPlayer;
  if (!owner || owner.team !== 'red' || owner.isGoalkeeper || owner === human) return;
  if (owner.pos.distanceTo(ball.pos) < 2.4 && ball.vel.length() < 22) {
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
  }
  setControlled(players[0]);
  restartState = null;
  state = 'playing';
  startScreen.classList.add('hidden');
  resultScreen.classList.add('hidden');
  hud.classList.remove('hidden');
  showToast('开球！先进球者获胜', 1800);
}

function endMatch(winner) {
  state = 'finished';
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
  const speed = human.speed * (sprint ? 1.35 : 1);
  const desired = new THREE.Vector2(mx * speed, mz * speed);
  human.vel.lerp(desired, Math.min(1, dt * 12));

  if (input.consume('KeyL') && human.tackleCooldown <= 0) {
    const opponents = players.filter((player) => player.team === 'blue');
    opponents.sort((a, b) => a.pos.distanceTo(human.pos) - b.pos.distanceTo(human.pos));
    const target = opponents[0];
    const targetX = target ? target.pos.x : ball.pos.x;
    const targetZ = target ? target.pos.y : ball.pos.y;
    if (startTackle(human, targetX, targetZ)) showToast('铲球！', 600);
  }

  const nearBall = human.pos.distanceTo(ball.pos) < 2.3;
  // 带球：把球稳稳护在脚前，随移动方向滚动
  if (nearBall && human.kickCooldown <= 0 && human.tackleTimer <= 0 && ball.y < 1.2 && ball.vel.length() < 20) {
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
  if (nearBall) human.dribbling = true;
  if (!nearBall && input.consume('KeyJ')) {
    humanCallTimer = 1.4;
    human.calling = true;
    showToast('要球！', 700);
  }
  if (nearBall && human.calling) {
    humanCallTimer = 0;
    human.calling = false;
  }
  if (nearBall && human.kickCooldown <= 0) {
    if (input.consume('KeyJ')) {
      const mates = players.filter((player) => player.team === 'red' && player !== human);
      mates.sort((a, b) => {
        const aScore = a.pos.distanceTo(human.pos) - (a.calling ? 8 : 0);
        const bScore = b.pos.distanceTo(human.pos) - (b.calling ? 8 : 0);
        return aScore - bScore;
      });
      const mate = mates[0];
      kickBall(ball, human.pos.x, human.pos.y, mate.pos.x + mate.vel.x * 0.3, mate.pos.y + mate.vel.y * 0.3, 19, 'red', human, 'pass');
      human.kickCooldown = 0.4;
      showToast('传球！', 700);
    }
    if (input.consume('KeyK') || input.consume('Space')) {
      kickBall(ball, human.pos.x, human.pos.y, THREE.MathUtils.clamp(human.pos.x * 0.25, -4.5, 4.5), -FIELD.halfLength, 32, 'red', human, 'shoot');
      human.kickCooldown = 0.7;
      showToast('射门！', 700);
    }
  }
}

function handleBallContact() {
  for (const player of players) {
    const dx = ball.pos.x - player.pos.x;
    const dz = ball.pos.y - player.pos.y;
    const distance = Math.hypot(dx, dz);
    const minDistance = player.radius + ball.radius;
    if (distance < minDistance && distance > 0.001) {
      const nx = dx / distance;
      const nz = dz / distance;
      ball.pos.x = player.pos.x + nx * minDistance;
      ball.pos.y = player.pos.y + nz * minDistance;
      const push = Math.max(4.5, player.vel.length() * 1.25);
      ball.vel.set(nx * push + player.vel.x * 0.35, nz * push + player.vel.y * 0.35);
      if (ball.vel.length() > 36) ball.vel.setLength(36);
      ball.vy = Math.max(ball.vy, 1.2);
      if (player.isGoalkeeper && player.anim.timer <= 0) {
        player.playAnimation('save', 0.45, nx >= 0 ? 1 : -1);
      }
      ball.lastTouchTeam = player.team;
      ball.lastTouchPlayer = player;
    }
  }
}

function handleTackles() {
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
    kickBall(ball, ball.pos.x, ball.pos.y, targetX, targetZ, 17, team, taker, 'pass');
  } else if (type === 'corner') {
    kickBall(ball, ball.pos.x, ball.pos.y, 0, -zSign * 12, 23, team, taker, 'shoot');
  } else {
    kickBall(ball, ball.pos.x, ball.pos.y, 0, -zSign * 14, 25, team, taker, 'shoot');
  }
}

function checkBall() {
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
    if (owner && owner.pos.distanceTo(ball.pos) < 2.5 && ball.vel.length() < 26) {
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
