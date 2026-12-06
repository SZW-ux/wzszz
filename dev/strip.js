import * as THREE from 'three';
import { Player } from '../src/entities.js';

// 动作分镜：把同一个动作按不同进度排成一排，一屏看清整套动作的连贯性。
// 用法：/dev/strip.html?type=trap&frames=6&view=front&move=0.6&dribble=0
// type   动作名（idle/pass/shoot/header/jump/trap/touch/tackle/... 或 dribble）
// view   front（正面）/ side（侧面）/ top（俯视，接近游戏镜头）
// move   0~1.3 的跑动速度比例；dribble=1 进入带球姿态

const params = new URLSearchParams(location.search);
const type = params.get('type') || 'idle';
const frames = Math.min(Number(params.get('frames') || 6), 10);
const view = params.get('view') || 'front';
const duration = Number(params.get('duration') || (type === 'jump' ? 0.44 : 0.5));
const move = Number(params.get('move') || 0);
const dribbling = params.get('dribble') === '1' || type === 'dribble';
const jumpPower = Number(params.get('jump') || 0.6);
const keeper = params.get('keeper') === '1';
const simTime = Number(params.get('t') || 0);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2e5d24);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0xffffff, 0.8));
const sun = new THREE.DirectionalLight(0xffffff, 0.9);
sun.position.set(12, 26, -14);
scene.add(sun);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(120, 60),
  new THREE.MeshLambertMaterial({ color: 0x4f7d3a })
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

// 每人脚下一条参考线，方便判断脚有没有插进地面或悬空
const spacing = 3.1;
// 侧面视角时让所有人朝左站，镜头从正前方看过去就是侧影
const facingDir = view === 'side' ? new THREE.Vector2(-1, 0) : new THREE.Vector2(0, -1);
const list = [];
for (let i = 0; i < frames; i += 1) {
  const x = (i - (frames - 1) / 2) * spacing;
  const player = new Player({ team: i % 2 ? 'blue' : 'red', isGoalkeeper: keeper, role: 'MF', scene, index: i });
  player.pos.set(x, 0);
  player.facing.copy(facingDir);
  player.aim.copy(facingDir);
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(2.2, 0.12),
    new THREE.MeshBasicMaterial({ color: 0x7bbf62 })
  );
  line.rotation.x = -Math.PI / 2;
  line.position.set(x, 0.01, 0);
  scene.add(line);
  if (move > 0) player.vel.copy(facingDir).multiplyScalar(player.speed * Math.min(move, 1.3));
  list.push(player);
}

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 300);
const dist = Math.max(14, frames * 2.9);
if (view === 'top') {
  camera.position.set(0, dist * 0.72, dist * 0.62);
} else if (view === 'side') {
  camera.position.set(0, 4.6, -dist);
} else {
  camera.position.set(0, 5.2, -dist);
}
camera.lookAt(0, 1.6, 0);

// 每个球员锁在自己的进度上，混合若干帧让姿态收敛
for (let step = 0; step < 140; step += 1) {
  for (let i = 0; i < list.length; i += 1) {
    const player = list[i];
    const phase = frames > 1 ? i / (frames - 1) : 0;
    player.anim.type = type === 'dribble' ? 'idle' : type;
    player.anim.duration = duration;
    player.anim.timer = phase > 0 ? duration * (1 - phase) : type === 'idle' ? 0 : duration;
    player.animSwitch = 0;
    if (type === 'jump') {
      player.jumpDuration = duration;
      player.jumpTimer = duration * (1 - phase);
      player.jumpPower = jumpPower;
      player.jumpPhase = phase;
    }
    player.dribbling = dribbling;
    player.pos.set((i - (frames - 1) / 2) * spacing, 0);
    if (move > 0) player.vel.copy(facingDir).multiplyScalar(player.speed * Math.min(move, 1.3));
    // 循环动作靠 time 驱动，每人取不同的时间点才能看出动作差别
    player.update(1 / 140, simTime + i * 0.11);
  }
}

// 调试：暴露场景方便手动改姿态后再渲染
window.__strip = { list, scene, camera, renderer, render: () => renderer.render(scene, camera) };

renderer.render(scene, camera);
