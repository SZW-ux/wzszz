import * as THREE from 'three';
import { ballTexture } from './textures.js';

const SKIN = 0xe0ac74;
const SHORTS = 0x222222;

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
    this.speed = isHuman ? 13.5 : isGoalkeeper ? 10.5 : 12;
    this.radius = 0.85;
    this.kickCooldown = 0;
    this.aiTimer = 0;
    this.aiTarget = new THREE.Vector2();
    this.tackleTimer = 0;
    this.tackleCooldown = 0;
    this.tackleDir = new THREE.Vector2();
    this.calling = false;

    const parts = buildPlayerMesh(team, isGoalkeeper);
    this.mesh = parts.group;
    this.leftLeg = parts.leftLeg;
    this.rightLeg = parts.rightLeg;
    this.leftArm = parts.leftArm;
    this.rightArm = parts.rightArm;

    if (isHuman) {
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
      this.mesh.add(this.marker);
    }

    if (!isHuman) {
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
    }

    scene.add(this.mesh);
  }

  setPosition(x, z) {
    this.pos.set(x, z);
    this.vel.set(0, 0);
    this.mesh.position.set(x, 0, z);
  }

  update(dt, time) {
    this.pos.addScaledVector(this.vel, dt);
    const sliding = this.tackleTimer > 0;
    this.mesh.position.set(this.pos.x, sliding ? -0.35 : 0, this.pos.y);
    if (this.vel.lengthSq() > 0.1) {
      this.facing.copy(this.vel).normalize();
    }
    this.mesh.rotation.y = Math.atan2(-this.facing.x, -this.facing.y);
    this.mesh.rotation.z = sliding ? (this.tackleDir.x >= 0 ? 0.85 : -0.85) : 0;

    const swing = Math.min(this.vel.length() / this.speed, 1) * Math.sin(time * 13) * 0.5;
    this.leftLeg.rotation.x = swing;
    this.rightLeg.rotation.x = -swing;
    this.leftArm.rotation.x = -swing * 0.8;
    this.rightArm.rotation.x = swing * 0.8;

    if (this.marker) {
      this.marker.position.y = 4.3 + Math.sin(time * (this.calling ? 9 : 5)) * 0.15;
      this.marker.rotation.y += dt * 2;
      this.markerMaterial.color.setHex(this.calling ? 0x7fe8ff : 0xffd83d);
    }

    if (this.callMarker) {
      this.callMarker.visible = this.calling;
      if (this.calling) this.callMarker.position.y = 3.9 + Math.sin(time * 8) * 0.12;
    }

    if (this.kickCooldown > 0) this.kickCooldown -= dt;
    if (this.tackleTimer > 0) this.tackleTimer -= dt;
    if (this.tackleCooldown > 0) this.tackleCooldown -= dt;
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
    this.vel.multiplyScalar(Math.exp(-1.3 * dt));

    this.vy -= 20 * dt;
    this.y += this.vy * dt;
    if (this.y < 0.5) {
      this.y = 0.5;
      this.vy = Math.abs(this.vy) > 1.5 ? -this.vy * 0.45 : 0;
    }

    this.mesh.position.set(this.pos.x, this.y, this.pos.y);
    this.mesh.rotation.x += this.vel.y * dt * 0.9;
    this.mesh.rotation.z -= this.vel.x * dt * 0.9;
  }
}
