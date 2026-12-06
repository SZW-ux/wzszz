import * as THREE from 'three';
import { FIELD } from './world.js';

const desired = new THREE.Vector2();
const planTimers = { red: 0, blue: 0 };

function dirOf(team) {
  return team === 'red' ? -1 : 1;
}

function other(team) {
  return team === 'red' ? 'blue' : 'red';
}

function clamp(value, min, max) {
  return THREE.MathUtils.clamp(value, min, max);
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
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

function steer(player, destination, dt, scale = 1) {
  desired.copy(destination).sub(player.pos);
  const distance = desired.length();
  if (distance < 0.3) {
    player.vel.multiplyScalar(0.7);
    return;
  }
  desired.normalize().multiplyScalar(player.speed * scale * Math.min(1, distance / 2.2));
  player.vel.lerp(desired, Math.min(1, dt * 10));
}

function setIntent(player, type, x, z, scale = 0.9) {
  player.aiPlan = { type, target: new THREE.Vector2(x, z), scale };
}

function nearestOpponentDistance(pos, allPlayers, team) {
  let best = Infinity;
  for (const player of allPlayers) {
    if (player.team !== team) best = Math.min(best, dist(pos, player.pos));
  }
  return best;
}

function laneScore(from, to, allPlayers, team) {
  const dx = to.x - from.x;
  const dz = to.y - from.y;
  const lengthSq = dx * dx + dz * dz || 1;
  let min = Infinity;
  for (const player of allPlayers) {
    if (player.team === team) continue;
    const t = clamp(((player.pos.x - from.x) * dx + (player.pos.y - from.y) * dz) / lengthSq, 0, 1);
    const px = from.x + dx * t;
    const pz = from.y + dz * t;
    min = Math.min(min, Math.hypot(player.pos.x - px, player.pos.y - pz));
  }
  return min === Infinity ? 12 : min;
}

function findPassTarget(player, team, allPlayers, dir) {
  let best = null;
  let bestScore = -Infinity;
  for (const mate of allPlayers) {
    if (mate.team !== team || mate === player || mate.isGoalkeeper) continue;
    const distance = dist(player.pos, mate.pos);
    if (distance < 5 || distance > 26) continue;
    const ahead = (mate.pos.y - player.pos.y) * dir;
    const openness = Math.min(nearestOpponentDistance(mate.pos, allPlayers, team), 9);
    const lane = Math.min(laneScore(player.pos, mate.pos, allPlayers, team), 7);
    const score = ahead * 1.4 + openness * 0.9 + lane * 0.9 - distance * 0.12;
    if (score > bestScore) {
      bestScore = score;
      best = mate;
    }
  }
  return best;
}

function planGoalkeeper(player, team, allPlayers, ball, carrier) {
  const dir = dirOf(team);
  const ownGoalZ = -dir * (FIELD.halfLength - 2.2);
  const ballToGoal = Math.abs(ball.pos.y - ownGoalZ);
  const distanceToBall = dist(player.pos, ball.pos);

  if (carrier === player && player.kickCooldown <= 0) {
    const mate = findPassTarget(player, team, allPlayers, dir);
    if (mate) {
      kickBall(ball, player.pos.x, player.pos.y, mate.pos.x + mate.vel.x * 0.3, mate.pos.y + mate.vel.y * 0.3, 22, team);
    } else {
      kickBall(ball, player.pos.x, player.pos.y, clamp(player.pos.x * 0.3, -10, 10), dir * 16, 24, team);
    }
    player.kickCooldown = 0.9;
    setIntent(player, 'recover', clamp(player.pos.x * 0.5, -4, 4), ownGoalZ, 0.8);
    return;
  }

  let closestTeammate = Infinity;
  for (const mate of allPlayers) {
    if (mate.team === team && mate !== player) closestTeammate = Math.min(closestTeammate, dist(mate.pos, ball.pos));
  }

  if (ballToGoal < 8 && distanceToBall < closestTeammate - 1 && player.kickCooldown <= 0) {
    const lead = clamp(distanceToBall / (player.speed * 1.2), 0, 0.5);
    setIntent(player, 'rush', ball.pos.x + ball.vel.x * lead, ball.pos.y + ball.vel.y * lead, 1.1);
    return;
  }

  setIntent(player, 'guard', clamp(ball.pos.x * 0.6, -FIELD.goalHalfWidth + 1, FIELD.goalHalfWidth - 1), ownGoalZ, 0.85);
}

function planCarrier(player, team, allPlayers, ball) {
  const dir = dirOf(team);
  const goalZ = dir * FIELD.halfLength;
  const goalDistance = Math.abs(player.pos.y - goalZ);
  const pressure = nearestOpponentDistance(player.pos, allPlayers, team);
  const opponentKeeper = allPlayers.find((candidate) => candidate.team === other(team) && candidate.isGoalkeeper);

  if (goalDistance < 19 && player.kickCooldown <= 0) {
    const aimX = opponentKeeper
      ? clamp(-Math.sign(opponentKeeper.pos.x || 1) * 3.8, -5, 5)
      : clamp(player.pos.x * 0.2, -4.5, 4.5);
    const power = clamp(24 + goalDistance * 0.42, 25, 34);
    kickBall(ball, player.pos.x, player.pos.y, aimX, goalZ, power, team);
    player.kickCooldown = 0.9;
    setIntent(player, 'follow', clamp(player.pos.x * 0.5, -10, 10), goalZ - dir * 4, 0.95);
    return;
  }

  if (pressure < 4.2 && player.kickCooldown <= 0) {
    const mate = findPassTarget(player, team, allPlayers, dir);
    if (mate) {
      const distance = dist(player.pos, mate.pos);
      kickBall(ball, player.pos.x, player.pos.y, mate.pos.x + mate.vel.x * 0.35, mate.pos.y + mate.vel.y * 0.35, clamp(13 + distance * 0.5, 15, 27), team);
      player.kickCooldown = 0.7;
      setIntent(player, 'support', player.pos.x - dir * 3, player.pos.y - dir * 2, 0.85);
      return;
    }
  }

  let danger = null;
  let dangerDistance = Infinity;
  for (const candidate of allPlayers) {
    if (candidate.team === team) continue;
    const distance = dist(candidate.pos, player.pos);
    if (distance < dangerDistance) {
      dangerDistance = distance;
      danger = candidate;
    }
  }
  const escapeX = danger ? player.pos.x + (player.pos.x - danger.pos.x) * 1.2 : player.pos.x;
  setIntent(player, 'dribble', clamp(escapeX * 0.8, -15, 15), goalZ, 0.98);
}

function planSupport(player, team, allPlayers, carrier, dir) {
  const candidates = [
    [carrier.pos.x - 7, carrier.pos.y + dir * 9],
    [carrier.pos.x + 7, carrier.pos.y + dir * 9],
    [carrier.pos.x, carrier.pos.y + dir * 12],
    [carrier.pos.x - 11, carrier.pos.y + dir * 2],
    [carrier.pos.x + 11, carrier.pos.y + dir * 2],
  ];

  let best = candidates[player.index % candidates.length];
  let bestScore = -Infinity;
  candidates.forEach(([x, z], index) => {
    const point = { x, y: z };
    const openness = Math.min(nearestOpponentDistance(point, allPlayers, team), 10);
    const lane = Math.min(laneScore(carrier.pos, point, allPlayers, team), 7);
    let crowd = 0;
    for (const mate of allPlayers) {
      if (mate.team !== team || mate === player) continue;
      crowd += Math.max(0, 4 - dist(mate.pos, point)) * 0.6;
    }
    const bias = Math.abs(index - (player.index % candidates.length)) * 0.8;
    const score = openness * 0.8 + lane * 0.8 + z * dir * 0.05 - crowd - bias;
    if (score > bestScore) {
      bestScore = score;
      best = [x, z];
    }
  });

  setIntent(player, 'support', clamp(best[0], -16, 16), clamp(best[1], -FIELD.halfLength + 2, FIELD.halfLength - 2), 0.92);
}

function planDefense(player, team, allPlayers, ball, dir, isChaser, opponentCarrier) {
  if (isChaser) {
    const distance = dist(player.pos, ball.pos);
    const lead = clamp(distance / (player.speed * 1.25), 0, 0.6);
    setIntent(player, 'chase', ball.pos.x + ball.vel.x * lead, ball.pos.y + ball.vel.y * lead, 1.18);
    return;
  }

  if (opponentCarrier) {
    setIntent(player, 'mark', opponentCarrier.pos.x * 0.9, opponentCarrier.pos.y - dir * 3.2, 0.95);
    return;
  }

  const baseX = (player.index - 1.5) * 6.5;
  setIntent(player, 'shape', clamp(ball.pos.x * 0.3 + baseX, -16, 16), clamp(ball.pos.y * 0.35 + dir * 4, -24, 24), 0.88);
}

function chooseChasers(teamPlayers, allPlayers, ball, team) {
  const ranked = teamPlayers
    .filter((player) => !player.isGoalkeeper)
    .map((player) => ({ player, score: dist(player.pos, ball.pos) / (player.speed * 1.25) }))
    .sort((a, b) => a.score - b.score);

  const chasers = new Set();
  if (ranked[0]) chasers.add(ranked[0].player);

  if (ranked[1]) {
    let opponentScore = Infinity;
    for (const player of allPlayers) {
      if (player.team === team || player.isGoalkeeper) continue;
      opponentScore = Math.min(opponentScore, dist(player.pos, ball.pos) / (player.speed * 1.25));
    }
    if (ranked[1].score < opponentScore + 0.45 || ball.vel.length() > 12) chasers.add(ranked[1].player);
  }

  return chasers;
}

function planTeam(team, teamPlayers, allPlayers, ball) {
  if (teamPlayers.length === 0) return;

  const dir = dirOf(team);
  let carrier = null;
  let nearest = Infinity;
  for (const player of allPlayers) {
    const distance = dist(player.pos, ball.pos);
    if (distance < 2 && ball.vel.length() < 18 && distance < nearest) {
      carrier = player;
      nearest = distance;
    }
  }

  const teamCarrier = carrier && carrier.team === team ? carrier : null;
  const opponentCarrier = carrier && carrier.team !== team ? carrier : null;
  const chasers = teamCarrier ? new Set() : chooseChasers(teamPlayers, allPlayers, ball, team);

  for (const player of teamPlayers) {
    if (player.isGoalkeeper) {
      planGoalkeeper(player, team, allPlayers, ball, carrier);
    } else if (teamCarrier === player) {
      planCarrier(player, team, allPlayers, ball);
    } else if (teamCarrier) {
      planSupport(player, team, allPlayers, teamCarrier, dir);
    } else {
      planDefense(player, team, allPlayers, ball, dir, chasers.has(player), opponentCarrier);
    }
  }
}

function executeIntent(player, ball, dt, team) {
  const intent = player.aiPlan;
  if (!intent) return;

  steer(player, intent.target, dt, intent.scale);

  if (intent.type === 'dribble' && dist(player.pos, ball.pos) < 2.2 && player.vel.lengthSq() > 0.5) {
    const speed = player.vel.length();
    const fx = player.vel.x / speed;
    const fz = player.vel.y / speed;
    ball.pos.x = player.pos.x + fx * 1.45;
    ball.pos.y = player.pos.y + fz * 1.45;
    ball.vel.set(player.vel.x * 1.02, player.vel.y * 1.02);
    ball.y = 0.5;
    ball.vy = 0;
    ball.lastTouchTeam = team;
    ball.lastTouchPlayer = player;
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
      if (distance < 2.4 && distance > 0.001) {
        const push = (2.4 - distance) * 2.2;
        a.vel.x += (dx / distance) * push;
        a.vel.y += (dz / distance) * push;
        b.vel.x -= (dx / distance) * push;
        b.vel.y -= (dz / distance) * push;
      }
    }
  }
}

export function resetAI() {
  planTimers.red = 0;
  planTimers.blue = 0;
}

export function updateAI(players, ball, dt) {
  for (const team of ['red', 'blue']) {
    planTimers[team] -= dt;
    if (planTimers[team] <= 0) {
      const squad = players.filter((player) => player.team === team && !player.isHuman);
      planTeam(team, squad, players, ball);
      planTimers[team] = 0.15;
    }
  }

  for (const player of players) {
    if (!player.isHuman) executeIntent(player, ball, dt, player.team);
  }

  separate(players);
}
