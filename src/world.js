import * as THREE from 'three';
import { grassTexture, netTexture } from './textures.js';

export const FIELD = {
  halfWidth: 20,
  halfLength: 30,
  goalHalfWidth: 6,
  goalDepth: 3,
  goalHeight: 3.2,
};

function box(width, height, depth, color, x, y, z, materialOptions = {}) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depth),
    new THREE.MeshLambertMaterial({ color, ...materialOptions })
  );
  mesh.position.set(x, y, z);
  return mesh;
}

function line(width, depth, x, z) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, 0.06, depth),
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  );
  mesh.position.set(x, 0.05, z);
  return mesh;
}

function buildGoal(scene, z, sign) {
  const { goalHalfWidth: gw, goalHeight: gh, goalDepth: gd } = FIELD;
  const frameColor = 0xf2f2f2;
  const postWidth = 0.45;

  scene.add(box(postWidth, gh, postWidth, frameColor, -gw, gh / 2, z));
  scene.add(box(postWidth, gh, postWidth, frameColor, gw, gh / 2, z));
  scene.add(box(gw * 2 + postWidth, postWidth, postWidth, frameColor, 0, gh, z));

  const netMaterial = new THREE.MeshBasicMaterial({
    map: netTexture,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const back = new THREE.Mesh(new THREE.PlaneGeometry(gw * 2, gh), netMaterial);
  back.position.set(0, gh / 2, z + sign * gd);
  scene.add(back);

  for (const side of [-1, 1]) {
    const sideNet = new THREE.Mesh(new THREE.PlaneGeometry(gd, gh), netMaterial);
    sideNet.rotation.y = Math.PI / 2;
    sideNet.position.set(side * gw, gh / 2, z + sign * gd / 2);
    scene.add(sideNet);
  }

  const top = new THREE.Mesh(new THREE.PlaneGeometry(gw * 2, gd), netMaterial);
  top.rotation.x = -Math.PI / 2;
  top.position.set(0, gh, z + sign * gd / 2);
  scene.add(top);
}

export function createWorld(scene) {
  const { halfWidth: hw, halfLength: hl, goalHalfWidth: gw } = FIELD;

  const grass = grassTexture.clone();
  grass.wrapS = THREE.RepeatWrapping;
  grass.wrapT = THREE.RepeatWrapping;
  grass.repeat.set(10, 15);
  grass.needsUpdate = true;

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(hw * 2, hl * 2),
    new THREE.MeshLambertMaterial({ map: grass })
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  const wallColor = 0x6b4a2f;
  const wallHeight = 1.3;
  const wallThickness = 0.8;
  scene.add(box(wallThickness, wallHeight, hl * 2, wallColor, -hw, wallHeight / 2, 0));
  scene.add(box(wallThickness, wallHeight, hl * 2, wallColor, hw, wallHeight / 2, 0));

  const endSegmentWidth = hw - gw;
  for (const sign of [-1, 1]) {
    const z = sign * hl;
    scene.add(box(endSegmentWidth, wallHeight, wallThickness, wallColor, -(gw + endSegmentWidth / 2), wallHeight / 2, z));
    scene.add(box(endSegmentWidth, wallHeight, wallThickness, wallColor, gw + endSegmentWidth / 2, wallHeight / 2, z));
    buildGoal(scene, z, sign);
  }

  scene.add(line(0.16, hl * 2, 0, 0));

  const centerCircle = new THREE.Mesh(
    new THREE.RingGeometry(4.2, 4.4, 24),
    new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
  );
  centerCircle.rotation.x = -Math.PI / 2;
  centerCircle.position.y = 0.055;
  scene.add(centerCircle);

  for (const sign of [-1, 1]) {
    const boxDepth = 8;
    const boxZ = sign * (hl - boxDepth / 2);
    scene.add(line(0.16, boxDepth, -11, boxZ));
    scene.add(line(0.16, boxDepth, 11, boxZ));
    scene.add(line(22, 0.16, 0, sign * (hl - boxDepth)));
  }

  const cornerColor = 0xd8d8d8;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const corner = new THREE.Mesh(
        new THREE.CylinderGeometry(0.9, 0.9, 0.08, 10),
        new THREE.MeshBasicMaterial({ color: cornerColor })
      );
      corner.position.set(sx * (hw - 1.5), 0.06, sz * (hl - 1.5));
      scene.add(corner);
    }
  }
}
