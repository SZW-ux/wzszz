import * as THREE from 'three';
import { Player } from '../src/entities.js';

// 动作预览器：用于逐个检查球员/门将的动作幅度与朝向。
// 用法：/dev/poses.html?type=dive&phase=0.45&side=1&view=side
// view 可选 side（侧面）/ top（俯视，接近游戏内视角）/ front（正面）

const params = new URLSearchParams(location.search);
const type = params.get('type') || 'idle';
const phase = Number(params.get('phase') || 0);
const side = Number(params.get('side') || 1);
const view = params.get('view') || 'side';
const duration = Number(params.get('duration') || 4);
const keeper = params.get('keeper') !== '0';

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2e5d24);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0xffffff, 0.85));
const sun = new THREE.DirectionalLight(0xffffff, 0.85);
sun.position.set(18, 30, 14);
scene.add(sun);

// 地面与方向标记：白色方块在球员身前（-z），棕色横梁在身后（+z，球门方向）
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(30, 30),
  new THREE.MeshLambertMaterial({ color: 0x4f7d3a })
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const marker = (color, x, z) => {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.6, 0.6, 0.6),
    new THREE.MeshLambertMaterial({ color })
  );
  mesh.position.set(x, 0.3, z);
  scene.add(mesh);
};
marker(0xffd83d, 0, -2.4); // 身前
marker(0x8a4b2a, 0, 2.4); // 身后（球门侧）

const player = new Player({ team: 'red', isGoalkeeper: keeper, role: keeper ? 'GK' : 'MF', scene });
player.facing.set(0, -1);
if (phase > 0) {
  player.anim.type = type;
  player.anim.duration = duration;
  player.anim.timer = duration * (1 - phase);
  player.anim.side = side;
} else if (type !== 'idle') {
  player.playAnimation(type, duration, side);
}

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 200);
if (view === 'top') {
  camera.position.set(0, 16, 8);
} else if (view === 'front') {
  camera.position.set(0, 4.4, -11);
} else {
  camera.position.set(11, 4.6, 2.5);
}
camera.lookAt(0, 1.7, 0);

player.update(0, 0);

// 可选：手动覆盖手臂角度，便于调参（pitchL,rollL,pitchR,rollR）
const arms = params.get('arms');
if (arms) {
  const [pl, rl, pr, rr] = arms.split(',').map(Number);
  player.leftArm.rotation.x = pl;
  player.leftArm.rotation.z = rl;
  player.rightArm.rotation.x = pr;
  player.rightArm.rotation.z = rr;
}

renderer.render(scene, camera);
