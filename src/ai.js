import * as THREE from 'three';
import { FIELD } from './world.js';

const desired = new THREE.Vector2();
const target = new THREE.Vector2();

function attackDir(team) {
  return team === 'red' ? -1 : 1;
}

function clamp(value, min, max) {
  return THREE.MathUtils.clamp(value, min, max);
}

function steer(player, destination, dt, scale = 1) {
  desired.copy(destination).sub(player.pos);
  const distance = desired.length();
  if (distance < 0.35) {
    player.vel.multiplyScalar(0.75);
    return;
  }
  desired.normalize().multiplyScalar(player.speed * scale * Math.min(1, distance / 2.5));
  player.vel.lerp(desired, Math.min(1, dt * 9));
}

export function kickBall(ball, fromX, fromZ, toX, toZ, power, team = null) {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const length = Math.hypot(dx, dz) || 1;
  const nx = dx / length;
  const nz = dz / length;
  ball.pos.x = fromX + nx * 1.1;
  ball.pos.y = fromZ + nz * 1.1;
  ball.vel.set(nx * power, nz * power);
  ball.vy = 2.5;
  if (team) {
    ball.lastTouchTeam = team;
    ball.lastTouchPlayer = null;
  }
}

function updateTeam(teamPlayers, allPlayers, ball, dt) {
  if (teamPlayers.length === 0) return;

  const team = teamPlayers[0].team;
  const dir = attackDir(team);
  const opponents = allPlayers.filter((player) => player.team !== team);
  const outfield = teamPlayers.filter((player) => !player.isGoalkeeper);

  let carrier = null;
  let nearest = Infinity;
  for (const player of allPlayers) {
    const distance = player.pos.distanceTo(ball.pos);
    if (distance < 1.9 && distance < nearest && ball.vel.length() < 16) {
      carrier = player;
      nearest = distance;
    }
  }
  const teamCarrier = carrier && carrier.team === team ? carrier : null;
  const opponentCarrier = carrier && carrier.team !== team ? carrier : null;

  const chasers = new Set();
  if (!teamCarrier && outfield.length > 0) {
    const sorted = [...outfield].sort((a, b) => a.pos.distanceTo(ball.pos) - b.pos.distanceTo(ball.pos));
    chasers.add(sorted[0]);
    if (sorted[1] && (carrier || ball.vel.length() > 8)) chasers.add(sorted[1]);
  }

  for (const player of teamPlayers) {
    player.aiTimer -= dt;

    if (player.isGoalkeeper) {
      const ownGoalZ = -dir * (FIELD.halfLength - 2.2);
      const ballNearGoal = Math.abs(ball.pos.y - ownGoalZ) < 9;
      if (ballNearGoal) {
        target.set(ball.pos.x + ball.vel.x * 0.2, ball.pos.y + ball.vel.y * 0.2);
        steer(player, target, dt, 1);
      } else {
        target.set(clamp(ball.pos.x * 0.5, -FIELD.goalHalfWidth + 1, FIELD.goalHalfWidth - 1), ownGoalZ);
        steer(player, target, dt, 0.85);
      }
      if (player.pos.distanceTo(ball.pos) < 1.9 && player.kickCooldown <= 0) {
        kickBall(ball, player.pos.x, player.pos.y, ball.pos.x, dir * 12, 24, team);
        player.kickCooldown = 1;
      }
      continue;
    }

    if (teamCarrier === player) {
      const goalZ = dir * FIELD.halfLength;
      const goalDistance = Math.abs(player.pos.y - goalZ);
      if (goalDistance < 20 && player.kickCooldown <= 0) {
        kickBall(ball, player.pos.x, player.pos.y, clamp(player.pos.x * 0.25, -4.5, 4.5), goalZ, 31, team);
        player.kickCooldown = 1.1;
      } else {
        target.set(clamp(player.pos.x * 0.7, -14, 14), goalZ);
        steer(player, target, dt, 0.95);
      }
      continue;
    }

    if (teamCarrier) {
      const side = player.index % 2 === 0 ? -6 : 6;
      target.set(
        clamp(teamCarrier.pos.x + side, -16, 16),
        clamp(teamCarrier.pos.y + dir * 8, -FIELD.halfLength + 2, FIELD.halfLength - 2)
      );
      steer(player, target, dt, 0.9);
      continue;
    }

    if (chasers.has(player)) {
      target.set(ball.pos.x + ball.vel.x * 0.22, ball.pos.y + ball.vel.y * 0.22);
      steer(player, target, dt, 1);
      continue;
    }

    if (opponentCarrier) {
      target.set(opponentCarrier.pos.x * 0.85, opponentCarrier.pos.y - dir * 3.5);
      steer(player, target, dt, 0.88);
      continue;
    }

    const baseX = (player.index - 1.5) * 7;
    target.set(
      clamp(ball.pos.x * 0.35 + baseX, -16, 16),
      clamp(ball.pos.y * 0.45 + dir * 5, -FIELD.halfLength + 3, FIELD.halfLength - 3)
    );
    steer(player, target, dt, 0.8);
  }
}

function separate(players) {
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i];
      const b = players[j];
      const dx = a.pos.x - b.pos.x;
      const dz = a.pos.y - b.pos.y;
      const distance = Math.hypot(dx, dz);
      if (distance < 2.3 && distance > 0.001) {
        const push = (2.3 - distance) * 2.6;
        a.vel.x += (dx / distance) * push;
        a.vel.y += (dz / distance) * push;
        b.vel.x -= (dx / distance) * push;
        b.vel.y -= (dz / distance) * push;
      }
    }
  }
}

export function updateAI(players, ball, dt) {
  const reds = players.filter((player) => player.team === 'red' && !player.isHuman);
  const blues = players.filter((player) => player.team === 'blue');
  updateTeam(reds, players, ball, dt);
  updateTeam(blues, players, ball, dt);
  separate(players);
}
