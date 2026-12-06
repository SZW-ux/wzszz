import * as THREE from 'three';
import { createWorld, FIELD } from './world.js';
import { Player, Ball } from './entities.js';
import { createInput } from './input.js';
import { updateAI, kickBall } from './ai.js';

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
  [0, 8, false],
  [-8, 2, false],
  [8, 2, false],
  [0, -6, false],
  [0, 28, true],
];
const blueFormation = [
  [0, -8, false],
  [-8, -2, false],
  [8, -2, false],
  [0, 6, false],
  [0, -28, true],
];

redFormation.forEach(([x, z, isGoalkeeper], index) => {
  players.push(new Player({ team: 'red', isHuman: index === 0, index, isGoalkeeper, scene }));
});
blueFormation.forEach(([x, z, isGoalkeeper], index) => {
  players.push(new Player({ team: 'blue', isHuman: false, index, isGoalkeeper, scene }));
});

const human = players[0];
const ball = new Ball(scene);
const input = createInput();

let state = 'ready';
let elapsed = 0;
let toastTimer = 0;
const clock = new THREE.Clock();

function showToast(text, duration = 1400) {
  toastEl.textContent = text;
  toastEl.classList.remove('hidden');
  toastTimer = duration;
}

function resetMatch() {
  redFormation.forEach(([x, z], index) => players[index].setPosition(x, z));
  blueFormation.forEach(([x, z], index) => players[5 + index].setPosition(x, z));
  ball.reset();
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
    resultTitle.textContent = '金球！你赢了';
    resultText.textContent = '红队进球，比赛立即结束。';
  } else {
    resultTitle.textContent = '金球！AI 获胜';
    resultText.textContent = '蓝队进球，再试一次吧。';
  }
}

document.getElementById('start-button').addEventListener('click', resetMatch);
document.getElementById('restart-button').addEventListener('click', resetMatch);

function updateHuman(dt) {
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

  const nearBall = human.pos.distanceTo(ball.pos) < 2.3;
  if (nearBall && human.kickCooldown <= 0) {
    if (input.consume('KeyJ')) {
      const mates = players.filter((player) => player.team === 'red' && player !== human);
      mates.sort((a, b) => a.pos.distanceTo(human.pos) - b.pos.distanceTo(human.pos));
      const mate = mates[0];
      kickBall(ball, human.pos.x, human.pos.y, mate.pos.x + mate.vel.x * 0.3, mate.pos.y + mate.vel.y * 0.3, 19);
      human.kickCooldown = 0.4;
      showToast('传球！', 700);
    }
    if (input.consume('KeyK') || input.consume('Space')) {
      kickBall(ball, human.pos.x, human.pos.y, THREE.MathUtils.clamp(human.pos.x * 0.25, -4.5, 4.5), -FIELD.halfLength, 32);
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
    }
  }
}

function checkBall() {
  const inGoalMouth = Math.abs(ball.pos.x) < FIELD.goalHalfWidth;
  if (inGoalMouth && ball.pos.y < -FIELD.halfLength - 0.6) {
    endMatch('red');
    return;
  }
  if (inGoalMouth && ball.pos.y > FIELD.halfLength + 0.6) {
    endMatch('blue');
    return;
  }
  if (Math.abs(ball.pos.x) > FIELD.halfWidth + 1 || Math.abs(ball.pos.y) > FIELD.halfLength + 1) {
    ball.reset();
    showToast('出界 · 球回中点', 1100);
  }
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;

  if (state === 'playing') {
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
    checkBall();

    if (toastTimer > 0) {
      toastTimer -= dt * 1000;
      if (toastTimer <= 0) toastEl.classList.add('hidden');
    }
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
