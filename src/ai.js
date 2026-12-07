import * as THREE from 'three';
import { FIELD } from './world.js';
import { sfx } from './audio.js';

const desired = new THREE.Vector2();
const planTimers = { red: 0, blue: 0 };
const lastCarrier = { red: null, blue: null };

// 出球事件钩子：由主循环注册，用来在传球瞬间锁定越位线。
// 放在这里是因为所有出球（玩家和 AI）最终都经过 kickBall，是唯一可靠的挂钩点。
let kickListener = null;
export function setKickListener(fn) {
  kickListener = fn;
}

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

export function kickBall(ball, fromX, fromZ, toX, toZ, power, team = null, player = null, type = 'pass', loft = 0) {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const length = Math.hypot(dx, dz) || 1;
  const nx = dx / length;
  const nz = dz / length;
  // power 直接就是出球初速度：蓄力越满，球速越快、飞得越远
  const groundSpeed = power * (1 - loft * 0.14);
  ball.pos.x = fromX + nx * 1.45;
  ball.pos.y = fromZ + nz * 1.45;
  ball.prevPos.copy(ball.pos);
  ball.vel.set(nx * groundSpeed, nz * groundSpeed);
  ball.frozen = false;
  // 地面短传几乎贴地，只有挑传/射门才把球带起来
  ball.vy = loft > 0.2 ? 1.6 + loft * 9.5 : 0.6;
  if (team) {
    ball.lastTouchTeam = team;
    ball.lastTouchPlayer = player || null;
  }
  if (player) {
    const duration = type === 'shoot' ? 0.6 : type === 'throw' ? 0.45 : loft > 0.3 ? 0.36 : 0.3;
    player.playAnimation(type, duration);
    sfx(type === 'shoot' ? 'shoot' : type === 'throw' ? 'pass' : loft > 0.3 ? 'kick' : 'pass');
  }
  // 每一次出球都通知主循环：传球瞬间锁定越位线。射门/界外球/角球/球门球由主循环判定是否豁免。
  if (kickListener) kickListener(ball, team, player, type, fromX, fromZ);
}

// AI 出脚前先蓄力一小段时间，脚下的蓄力条会跟着涨，出脚更有预兆
export function aiKick(ball, player, toX, toZ, power, team, type = 'pass', loft = 0) {
  if (player.pendingKick) return false;
  const duration =
    type === 'shoot' ? (loft > 0.3 ? 0.6 : 0.55) : type === 'throw' ? 0.5 : loft > 0.3 ? 0.46 : 0.34;
  player.pendingKick = { ball, toX, toZ, power, team, type, loft, timer: duration, duration };
  player.charge.active = true;
  player.charge.progress = 0.15;
  player.charge.type = type;
  return true;
}

function processPendingKicks(players, ball, dt) {
  for (const player of players) {
    if (!player.pendingKick) {
      if (!player.isHuman) player.charge.active = false;
      continue;
    }
    const kick = player.pendingKick;
    kick.timer -= dt;
    player.charge.active = true;
    player.charge.type = kick.type;
    player.charge.progress = clamp(0.15 + 0.85 * (1 - kick.timer / kick.duration), 0, 1);
    if (kick.timer > 0) continue;

    player.pendingKick = null;
    player.charge.active = false;
    // 门将出球：球一直抱在手里，到出手这一刻才松手
    if (kick.fromKeeper) {
      ball.holder = null;
      player.holdingBall = false;
    }
    // 蓄力途中被断球就不出脚，避免球瞬移
    if (dist(player.pos, ball.pos) < 3.4 && ball.y < 2.4) {
      kickBall(kick.ball, player.pos.x, player.pos.y, kick.toX, kick.toZ, kick.power, kick.team, player, kick.type, kick.loft);
      if (kick.fromKeeper) {
        // 手抛从手里出手；刚开出的球带一段保护期，对方不能直接抢断
        if (kick.handRelease) ball.y = 1.15;
        ball.shield(kick.team, kick.handRelease ? 1.0 : 0.7, kick.handRelease ? 10 : 9);
        player.catchCooldown = Math.max(player.catchCooldown, 0.9);
        player.kickCooldown = Math.max(player.kickCooldown, 0.6);
      }
    }
  }
}

export function startTackle(player, targetX, targetZ) {
  if (player.tackleCooldown > 0 || player.tackleTimer > 0) return false;
  const dx = targetX - player.pos.x;
  const dz = targetZ - player.pos.y;
  const length = Math.hypot(dx, dz) || 1;
  player.tackleDir.set(dx / length, dz / length);
  player.tackleTimer = 0.38;
  player.tackleCooldown = 1.6;
  player.vel.set(player.tackleDir.x * player.speed * 1.7, player.tackleDir.y * player.speed * 1.7);
  sfx('tackle');
  return true;
}

// 按当前所选阵型的基准位和球的位置计算落位：progress = +1 全线压上，-1 全线回收。
// home 已经是该球员的世界坐标，红队本方球门在 +z、蓝队在 -z，不需要再镜像。
// 每个槽位有自己的前压幅度：中卫少动、翼卫和中场多跑，前锋保持纵深，不会 11 人挤成一团。
function formationTarget(team, player, ball) {
  const dir = dirOf(team);
  const progress = clamp((ball.pos.y * dir) / FIELD.halfLength, -1, 1);
  const defend = clamp(-progress, 0, 1);

  const homeX = player.home ? player.home.x : 0;
  const homeZ = player.home ? player.home.y : 0;
  const push = player.slot ? player.slot.push : player.role === 'DF' ? 9 : player.role === 'MF' ? 13 : 10;
  const shift = progress * push;
  // 防守时横向收紧到中路，进攻时回到各自边路
  const spread = 1 - defend * 0.22;

  const x = clamp(homeX * spread + ball.pos.x * (0.3 - defend * 0.12), -FIELD.halfWidth + 2, FIELD.halfWidth - 2);
  const z = clamp(homeZ + dir * shift, -FIELD.halfLength + 3, FIELD.halfLength - 3);
  return { x, z };
}

function steer(player, destination, dt, scale = 1) {
  desired.copy(destination).sub(player.pos);
  const distance = desired.length();
  if (distance < 0.35) {
    // 到位后慢慢停下，不再原地抖动
    const stopStep = player.accel * 1.5 * dt;
    const speed = player.vel.length();
    if (speed > stopStep) player.vel.multiplyScalar(1 - stopStep / speed);
    else player.vel.set(0, 0);
    return;
  }
  desired.normalize().multiplyScalar(player.speed * scale * Math.min(1, distance / 2.8));
  // 和玩家一样受加速度限制：转身、起速都要先蹬地，不能瞬间满速
  const dx = desired.x - player.vel.x;
  const dy = desired.y - player.vel.y;
  const delta = Math.hypot(dx, dy);
  const step = player.accel * dt;
  if (delta > step) {
    player.vel.x += (dx / delta) * step;
    player.vel.y += (dy / delta) * step;
  } else {
    player.vel.copy(desired);
  }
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

// 11 人制越位判定：接球人在对方半场、比出球点更靠近对方球门、
// 且比「倒数第二名防守球员」（含门将）更靠前，才算处在越位位置。
// 传球选人时用它跳过越位队友，接球时的正式吹罚在主循环里做。
function isOffsidePosition(receiver, team, allPlayers, dir, fromPos) {
  const forward = (p) => p.pos.y * dir;
  const at = forward(receiver);
  if (at <= 0.5) return false; // 本方半场不越位
  if (at <= forward(fromPos) + 0.4) return false; // 没越过出球点不越位
  const defenders = allPlayers.filter((p) => p.team !== team).map(forward).sort((a, b) => a - b);
  // 越位线 = 倒数第二名防守球员（门将最靠后算第一，最后一名后卫算第二）。
  // forward 越大越靠近被进攻的球门，所以取升序的第二大 = 倒数第二。
  const line = defenders.length >= 2 ? defenders[defenders.length - 2] : defenders[0];
  if (line === undefined) return false;
  return at > line + 0.4;
}

// 传球选人：按「这次传球值不值」打分，挑最合适的那个队友。
// 权重围绕真实足球的决策：线路安全 > 接球空间 > 推进价值 > 跑位配合。
function findPassTarget(player, team, allPlayers, dir) {
  const goalZ = dir * FIELD.halfLength;
  let best = null;
  let bestScore = -Infinity;
  for (const mate of allPlayers) {
    if (mate.team !== team || mate === player || mate.isGoalkeeper) continue;
    const distance = dist(player.pos, mate.pos);
    if (distance < 4 || distance > 24) continue;
    if (isOffsidePosition(mate, team, allPlayers, dir, player)) continue;
    const lane = Math.min(laneScore(player.pos, mate.pos, allPlayers, team), 7);
    const openness = Math.min(nearestOpponentDistance(mate.pos, allPlayers, team), 8);
    // 被盯死或者传球线被堵死，不是合适的接球人
    if (lane < 1.1 || openness < 1.4) continue;
    const ahead = (mate.pos.y - player.pos.y) * dir;
    const forwardRun = mate.vel.y * dir; // 队友朝对方球门前插
    let score =
      lane * 1.25 +          // 传球线路净空最重要
      openness * 1.3 +       // 接球人身边有空间，接完能转身
      ahead * 1.15 +         // 向前推进的价值
      Math.min(forwardRun, 5) * 0.4 + // 正在前插的队友值得给
      (mate.calling ? (mate.isHuman ? 6 : 2.5) : 0) -
      distance * 0.16 -
      (ahead < -3 ? 2 : 0);
    // 接球后直接进射门范围，额外加分
    if (ahead > 0 && Math.abs(mate.pos.y - goalZ) < 22) score += 2.2;
    // 长传失误率更高，超过 18 米开始扣分
    if (distance > 18) score -= (distance - 18) * 0.8;
    if (score > bestScore) {
      bestScore = score;
      best = mate;
    }
  }
  return best;
}

// 门将出球选人：给短传和长传各打一个「出球价值」分，比较后决定怎么开。
// 不再靠随机数选人，也不再随机决定手抛还是大脚——完全看场上谁最合适。
function chooseKeeperOutlet(player, team, allPlayers, dir, short) {
  let best = null;
  let bestScore = -Infinity;
  for (const mate of allPlayers) {
    if (mate.team !== team || mate === player || mate.isGoalkeeper) continue;
    const d = dist(player.pos, mate.pos);
    if (short ? (d < 4 || d > 24) : (d < 8 || d > 52)) continue;
    if (isOffsidePosition(mate, team, allPlayers, dir, player)) continue;
    const open = Math.min(nearestOpponentDistance(mate.pos, allPlayers, team), 9);
    const lane = Math.min(laneScore(player.pos, mate.pos, allPlayers, team), 7);
    const ahead = (mate.pos.y - player.pos.y) * dir;
    const forwardRun = mate.vel.y * dir;
    const call = mate.calling ? (mate.isHuman ? 2 : 1) : 0;
    let value;
    if (short) {
      // 近处被盯死或线路被挡就不硬塞
      if (lane < 1.2 || open < 2.4) continue;
      value = open * 1.3 + lane * 1.4 + Math.min(forwardRun, 5) * 0.4
        + Math.min(ahead, 12) * 0.3 + call * 2 - d * 0.1;
    } else {
      // 大脚只找真正靠前、有空档的队友，近处后卫被轰过去会飞过头
      if (ahead < 8) continue;
      value = Math.min(ahead, 26) * 0.85 + open * 0.9
        + Math.min(forwardRun, 6) * 0.3 - d * 0.02;
    }
    // 只留极小抖动模拟人类判断误差；上一位接球人轻微降权，避免总找同一人
    value += Math.random() * 0.6;
    if (mate === player.lastOutlet) value -= 2.5;
    if (value > bestScore) {
      bestScore = value;
      best = { mate, d, open, lane, value };
    }
  }
  return best;
}

function planGoalkeeper(player, team, allPlayers, ball) {
  if (player.pendingKick) return;
  const dir = dirOf(team);
  // 谁贴着球：用来判断对方是不是已经带球到跟前
  let carrier = null;
  let carrierGap = 2.4;
  for (const candidate of allPlayers) {
    const gap = dist(candidate.pos, ball.pos);
    if (gap < carrierGap) {
      carrierGap = gap;
      carrier = candidate;
    }
  }
  const ownGoalZ = -dir * (FIELD.halfLength - 2.2);
  const mouthX = FIELD.goalHalfWidth;
  const ballToGoal = Math.abs(ball.pos.y - ownGoalZ);
  const distanceToBall = dist(player.pos, ball.pos);

  // 抱住球：先稳住观察，随后手抛或大脚开出
  if (player.holdingBall) {
    if (player.releaseTimer > 0) {
      setIntent(player, 'hold', clamp(player.pos.x * 0.5, -4, 4), ownGoalZ, 0.35);
      return;
    }
    const shortOut = chooseKeeperOutlet(player, team, allPlayers, dir, true);
    const longOut = chooseKeeperOutlet(player, team, allPlayers, dir, false);
    // 短传是否可用（净空门槛已在 chooseKeeperOutlet 里卡过）
    const canThrow = !!shortOut && shortOut.d < 22;
    const underPressure = nearestOpponentDistance(player.pos, allPlayers, team) < 3.6;
    // 前场明显更优才大脚，不靠随机数决定出球方式
    const longBetter = !!longOut && (!canThrow || longOut.value > shortOut.value + 4.5);
    // 被逼抢时优先大脚解围；没有大脚目标就依然手抛，不胡乱踢
    const useThrow = canThrow && (!underPressure || !longOut) && !longBetter;
    const pick = useThrow ? shortOut : (longOut || shortOut);
    if (pick) {
      const mate = pick.mate;
      player.lastOutlet = mate;
      // kickBall 出球点会在门将前方 1.45m，滞空约 0.5s(手抛)/0.85s(大脚)，按这个给提前量
      const lead = useThrow ? 0.5 : 0.85;
      const spread = useThrow ? 0.9 : 2.2;
      const targetX = mate.pos.x + mate.vel.x * lead + (Math.random() - 0.5) * spread;
      const targetZ = mate.pos.y + mate.vel.y * lead;
      // 第一落点 ≈ power*0.41(手抛) / power*0.67(大脚)，反解力度让球落在队友脚下而不是飞过头
      const reach = Math.max(1, pick.d - 1.45);
      const power = useThrow
        ? clamp(reach * 2.4, 13, 40)
        : clamp(reach * 1.5, 22, 62);
      const loft = useThrow ? 0.34 : 0.72;
      const type = useThrow ? 'throw' : 'shoot';
      // 球先留在手里完成蓄力动作，pendingKick 到点才真正出手
      if (aiKick(ball, player, targetX, targetZ, power, team, type, loft)) {
        player.pendingKick.fromKeeper = true;
        player.pendingKick.handRelease = useThrow;
        setIntent(player, 'hold', clamp(player.pos.x * 0.5, -4, 4), ownGoalZ, 0.35);
      }
      return;
    }
    // 极端情况一个队友都够不到：大脚踢向随机一侧的前场空当
    if (aiKick(ball, player, (Math.random() - 0.5) * 12, dir * 14, 24, team, 'shoot', 0.72)) {
      player.pendingKick.fromKeeper = true;
      player.lastOutlet = null;
      setIntent(player, 'hold', clamp(player.pos.x * 0.5, -4, 4), ownGoalZ, 0.35);
    }
    return;
  }

  // 射门预判：球到门线的用时、落点与高度
  const closing = -ball.vel.y * dir; // > 0 表示正朝本方球门滚
  const timeToLine = closing > 0.5 ? Math.min(ballToGoal / closing, 1.6) : Infinity;
  const aimX = ball.pos.x + ball.vel.x * timeToLine;
  const aimY = ball.y + ball.vy * timeToLine - 10 * timeToLine * timeToLine;
  const onTarget = Math.abs(aimX) < mouthX - 0.1 && aimY > 0.15 && aimY < FIELD.goalHeight + 0.2;

  // 射门来了：算好提前量再蹬地，斜着扑向落点，而不是只横着滑
  if (
    onTarget &&
    closing > 11 &&
    timeToLine < 1.05 &&
    ballToGoal < 22 &&
    Math.abs(aimX) < mouthX + 0.6 &&
    player.diveCooldown <= 0 &&
    player.anim.timer <= 0
  ) {
    const tx = clamp(aimX, -mouthX - 0.4, mouthX + 0.4);
    const tz = ownGoalZ + dir * 0.6;
    const dx = tx - player.pos.x;
    const dz = tz - player.pos.y;
    const need = Math.hypot(dx, dz);
    if (need > 0.9) {
      // 球到门线的时间就是扑救时间，远角够不到也得扑出去封角度
      const diveTime = clamp(timeToLine, 0.2, 0.5);
      player.diveDir.set(dx / need, dz / need);
      player.diveSpeed = clamp(need / diveTime, player.speed * 0.85, player.speed * 1.6);
      player.diveTimer = diveTime;
      player.diveCooldown = 1.15;
      player.playAnimation('dive', Math.max(0.4, diveTime + 0.1), Math.sign(dx) || 1);
      setIntent(player, 'dive', tx, tz, 1);
      return;
    }
    // 正对来球：不飞身，站住用身体挡
    player.playAnimation('save', 0.34, Math.sign(ball.vel.x) || 1);
  }

  // 高空球：算好落点，敢出小禁区摘传中，够不到就退回门线
  if (ball.y > 1.6) {
    const gravity = 20;
    const fall =
      (ball.vy + Math.sqrt(Math.max(0, ball.vy * ball.vy + 2 * gravity * Math.max(0, ball.y - ball.radius)))) / gravity;
    const landX = ball.pos.x + ball.vel.x * fall * 0.85;
    const landZ = ball.pos.y + ball.vel.y * fall * 0.85;
    const inBox = Math.abs(landZ - ownGoalZ) < 8.5 && Math.abs(landX) < mouthX + 5;
    if (inBox && fall < 2.2 && player.anim.timer <= 0) {
      setIntent(player, 'claim', landX, landZ, 1);
      return;
    }
  }

  // 出击：算自己和对方谁先碰到球，能先到才敢出去（门卫式扫荡）
  const opponentCarrying = !!carrier && carrier.team !== team && dist(carrier.pos, ball.pos) < 2.4;
  let closestTeammate = Infinity;
  for (const mate of allPlayers) {
    if (mate.team === team && mate !== player) closestTeammate = Math.min(closestTeammate, dist(mate.pos, ball.pos));
  }
  let closestOpponent = Infinity;
  for (const foe of allPlayers) {
    if (foe.team === team) continue;
    closestOpponent = Math.min(closestOpponent, dist(foe.pos, ball.pos) / Math.max(foe.speed, 1));
  }
  const keeperEta = distanceToBall / Math.max(player.speed * 1.15, 1);
  // 只在禁区里扫荡，别为了一个死球跑到大禁区外把空门让出来
  const inPenaltyBox = Math.abs(ball.pos.x) < FIELD.penaltyHalfWidth && ballToGoal < FIELD.penaltyDepth;
  const sweep =
    !opponentCarrying &&
    inPenaltyBox &&
    ball.y < 1.6 &&
    keeperEta < 0.85 &&
    keeperEta < closestOpponent + 0.1 &&
    distanceToBall < closestTeammate + 1;
  // 单刀才出击：球门前 6.5 米内、自己比任何队友都更接近球，否则站住守门
  const oneOnOne =
    opponentCarrying &&
    ballToGoal < 6.5 &&
    distanceToBall < 3.4 &&
    closestTeammate > distanceToBall + 1.5;
  if ((sweep || oneOnOne) && ball.y < 2.2 && player.kickCooldown <= 0) {
    // 低身下扑：快贴到球时才做动作，免得在门前反复扑空气
    if (distanceToBall < 2.4 && ball.y < 1.4 && player.anim.timer <= 0) {
      player.playAnimation('smother', 0.45, Math.sign(ball.pos.x - player.pos.x) || 1);
    }
    const lead = clamp(distanceToBall / (player.speed * 1.3), 0, 0.4);
    setIntent(player, 'rush', ball.pos.x + ball.vel.x * lead, ball.pos.y + ball.vel.y * lead, 0.95);
    return;
  }

  // 守位：站在球与球门中心的连线上，球越近越往外压，把射门角度封死
  const offsetX = ball.pos.x;
  const offsetZ = ball.pos.y - ownGoalZ;
  const span = Math.max(Math.hypot(offsetX, offsetZ), 0.001);
  const standOff = clamp(1.1 + 13 / Math.max(span, 4), 1.3, 3.4);
  const guardX = clamp((offsetX / span) * standOff, -mouthX - 0.8, mouthX + 0.8);
  const guardZ = ownGoalZ + (offsetZ / span) * standOff;
  setIntent(player, 'guard', guardX, guardZ, 0.85);
}

function planCarrier(player, team, allPlayers, ball) {
  if (player.pendingKick) return;
  const dir = dirOf(team);
  const goalZ = dir * FIELD.halfLength;
  const goalDistance = Math.abs(player.pos.y - goalZ);
  const pressure = nearestOpponentDistance(player.pos, allPlayers, team);
  const opponentKeeper = allPlayers.find((candidate) => candidate.team === other(team) && candidate.isGoalkeeper);

  if (goalDistance < 22 && player.kickCooldown <= 0 && player.holdTimer <= 0) {
    // 往门将的反方向打，落点尽量贴柱：门将扑得到 3 米内，死角才进得去
    const aimX = opponentKeeper
      ? clamp(-Math.sign(opponentKeeper.pos.x || 1) * (3.9 + Math.random() * 1.5), -5.4, 5.4)
      : clamp(player.pos.x * 0.2, -5, 5);
    const power = clamp(52 + goalDistance * 1.5, 54, 80);
    aiKick(ball, player, aimX, goalZ, power, team, 'shoot');
    player.kickCooldown = 1.1;
    setIntent(player, 'follow', clamp(player.pos.x * 0.5, -10, 10), goalZ - dir * 4, 0.8);
    return;
  }

  const longRange = player.role === 'ST' ? 42 : player.role === 'MF' ? 34 : 22;
  const shootChance = player.role === 'ST' ? 0.26 : player.role === 'MF' ? 0.14 : 0.04;
  if (goalDistance >= 22 && goalDistance < longRange && player.kickCooldown <= 0 && player.holdTimer <= 0) {
    const aimX = clamp((Math.random() - 0.5) * 9, -4.5, 4.5);
    const lane = laneScore(player.pos, { x: aimX, y: goalZ }, allPlayers, team);
    if (lane > 2.8 && Math.random() < shootChance) {
      const power = clamp(52 + goalDistance * 1.15, 54, 84);
      // 门将站位靠边时改用挑射，越过门将
      const lofted = opponentKeeper && Math.abs(opponentKeeper.pos.x) > 3.5 && Math.random() < 0.4;
      aiKick(ball, player, aimX, goalZ, power, team, 'shoot', lofted ? 0.55 : 0);
      player.kickCooldown = 1.3;
      setIntent(player, 'follow', clamp(player.pos.x * 0.5, -10, 10), goalZ - dir * 4, 0.8);
      return;
    }
  }

  const callingMate = allPlayers.find((candidate) => candidate.team === team && candidate.isHuman && candidate.calling);
  if (callingMate && player.kickCooldown <= 0) {
    const callDistance = dist(player.pos, callingMate.pos);
    const callLane = laneScore(player.pos, callingMate.pos, allPlayers, team);
    if (callDistance > 4 && callDistance < 28 && callLane > 1.5) {
      aiKick(ball, player, callingMate.pos.x + callingMate.vel.x * 0.4, callingMate.pos.y + callingMate.vel.y * 0.4, clamp(16 + callDistance * 1.05, 18, 52), team, 'pass');
      player.kickCooldown = 0.7;
      setIntent(player, 'support', player.pos.x - dir * 2, player.pos.y - dir * 2, 0.75);
      return;
    }
  }

  // 被紧逼时偶尔挑高球解围/找前锋，越过第一道防线
  if (pressure < 3.6 && player.kickCooldown <= 0 && player.holdTimer <= 0 && Math.random() < 0.35) {
    const targets = allPlayers.filter((candidate) => candidate.team === team && candidate !== player);
    targets.sort((a, b) => (b.pos.y - a.pos.y) * dir);
    const target = targets[0];
    if (target) {
      const distance = dist(player.pos, target.pos);
      const loftPower = clamp(18 + distance * 1.0, 22, 48);
      aiKick(
        ball,
        player,
        target.pos.x + target.vel.x * 0.6,
        target.pos.y + target.vel.y * 0.6,
        loftPower,
        team,
        'pass',
        0.85
      );
      player.kickCooldown = 0.9;
      setIntent(player, 'support', player.pos.x - dir * 2, player.pos.y - dir * 2, 0.75);
      return;
    }
  }

  if (pressure < 4.2 && player.kickCooldown <= 0 && player.holdTimer <= 0) {
    const mate = findPassTarget(player, team, allPlayers, dir);
    if (mate) {
      const distance = dist(player.pos, mate.pos);
      aiKick(ball, player, mate.pos.x + mate.vel.x * 0.35, mate.pos.y + mate.vel.y * 0.35, clamp(15 + distance * 1.05, 18, 54), team, 'pass');
      player.kickCooldown = 0.8;
      setIntent(player, 'support', player.pos.x - dir * 3, player.pos.y - dir * 2, 0.75);
      return;
    }
  }

  // 无人逼抢时也不急着推进，偶尔回做/横传，放慢进攻节奏
  if (pressure > 6 && player.kickCooldown <= 0 && player.holdTimer <= 0 && Math.random() < 0.16) {
    const mate = findPassTarget(player, team, allPlayers, dir);
    if (mate) {
      const distance = dist(player.pos, mate.pos);
      aiKick(ball, player, mate.pos.x + mate.vel.x * 0.3, mate.pos.y + mate.vel.y * 0.3, clamp(14 + distance * 1.0, 16, 48), team, 'pass');
      player.kickCooldown = 0.9;
      setIntent(player, 'support', player.pos.x - dir * 2, player.pos.y - dir * 2, 0.7);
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
  setIntent(player, 'dribble', clamp(escapeX * 0.8, -FIELD.halfWidth + 2, FIELD.halfWidth - 2), goalZ, 0.72);
}

function planSupport(player, team, allPlayers, carrier, dir) {
  // 先站住自己的阵型位置，再在不脱离位置太多的前提下找接应点
  const shape = formationTarget(team, player, carrier);
  const sideSign = player.index % 2 === 0 ? -1 : 1;
  // 接应深度跟着阵型槽位走：后腰少插上，前腰/边锋可以顶到更深的位置
  const depth = player.slot ? player.slot.support : player.role === 'ST' ? 6 : player.role === 'MF' ? 4 : 2;
  const candidates = [
    [shape.x, shape.z],
    [shape.x + sideSign * 5, shape.z + dir * depth],
    [shape.x - sideSign * 5, shape.z + dir * depth],
    [carrier.pos.x + sideSign * 6, carrier.pos.y + dir * (depth + 2)],
    [shape.x, shape.z - dir * 4],
  ];

  let best = candidates[0];
  let bestScore = -Infinity;
  candidates.forEach(([x, z], index) => {
    const point = { x, y: z };
    const openness = Math.min(nearestOpponentDistance(point, allPlayers, team), 9);
    const lane = Math.min(laneScore(carrier.pos, point, allPlayers, team), 6);
    let crowd = 0;
    for (const mate of allPlayers) {
      if (mate.team !== team || mate === player) continue;
      crowd += Math.max(0, 4.5 - dist(mate.pos, point)) * 0.7;
    }
    const zonePenalty = Math.hypot(x - shape.x, z - shape.z) * 0.35;
    const score = openness * 0.9 + lane * 0.7 - crowd - zonePenalty - index * 0.4;
    if (score > bestScore) {
      bestScore = score;
      best = [x, z];
    }
  });

  const bestX = clamp(best[0], -FIELD.halfWidth + 2, FIELD.halfWidth - 2);
  const bestZ = clamp(best[1], -FIELD.halfLength + 3, FIELD.halfLength - 3);
  const openness = nearestOpponentDistance({ x: bestX, y: bestZ }, allPlayers, team);
  const carrierDistance = dist(carrier.pos, { x: bestX, y: bestZ });
  player.calling = openness > 5 && carrierDistance > 6 && carrierDistance < 22 && (bestZ - carrier.pos.y) * dir > 1;
  setIntent(player, 'support', bestX, bestZ, 0.66);
}

function planDefense(player, team, allPlayers, ball, dir, isChaser, opponentCarrier) {
  // 门将把球抱在手里时不去贴抢：碰不到球，也免得全队围在门前
  const keeperHolding = !!ball.holder && ball.holder.isGoalkeeper;
  if (isChaser && !keeperHolding) {
    const distance = dist(player.pos, ball.pos);
    if (opponentCarrier && distance < 2.8 && player.tackleCooldown <= 0) {
      startTackle(player, ball.pos.x + ball.vel.x * 0.12, ball.pos.y + ball.vel.y * 0.12);
      setIntent(player, 'tackle', ball.pos.x, ball.pos.y, 0.85);
      return;
    }
    // 上抢但不全速飞扑，保持身体位置
    const lead = clamp(distance / (player.speed * 1.5), 0, 0.5);
    setIntent(player, 'chase', ball.pos.x + ball.vel.x * lead, ball.pos.y + ball.vel.y * lead, 0.9);
    return;
  }

  // 其余人回到自己的防守落位，只在区域内盯最近的人，不再全队围抢持球者
  const shape = formationTarget(team, player, ball);
  const ownGoalZ = -dir * FIELD.halfLength;
  let mark = null;
  let markDistance = player.role === 'DF' ? 8 : 6.5;
  for (const opponent of allPlayers) {
    if (opponent.team === team || opponent.isGoalkeeper || opponent === opponentCarrier) continue;
    const distance = dist(opponent.pos, shape);
    if (distance < markDistance) {
      markDistance = distance;
      mark = opponent;
    }
  }

  if (mark) {
    // 站在对手与本方球门之间，保持一两步距离
    const x = clamp(mark.pos.x + (shape.x - mark.pos.x) * 0.55, -FIELD.halfWidth + 2, FIELD.halfWidth - 2);
    const z = clamp(mark.pos.y + (ownGoalZ - mark.pos.y) * 0.16, -FIELD.halfLength + 3, FIELD.halfLength - 3);
    setIntent(player, 'mark', x, z, 0.7);
    return;
  }

  setIntent(player, 'shape', shape.x, shape.z, 0.68);
}

function chooseChasers(teamPlayers, allPlayers, ball, team) {
  const ranked = teamPlayers
    .filter((player) => !player.isGoalkeeper)
    .map((player) => ({ player, score: dist(player.pos, ball.pos) / (player.speed * 1.25) }))
    .sort((a, b) => a.score - b.score);

  const chasers = new Set();
  if (ranked[0]) chasers.add(ranked[0].player);

  // 只有球进入本方危险区域时才允许第二人协防，其他时候保持阵型
  const dir = dirOf(team);
  const deepInOwnHalf = ball.pos.y * dir < -FIELD.halfLength * 0.45;
  if (ranked[1] && deepInOwnHalf && ball.vel.length() < 16) {
    chasers.add(ranked[1].player);
  }

  return chasers;
}

function planTeam(team, teamPlayers, allPlayers, ball) {
  if (teamPlayers.length === 0) return;

  for (const player of teamPlayers) player.calling = false;

  const dir = dirOf(team);
  let carrier = null;
  let nearest = Infinity;
  for (const player of allPlayers) {
    const distance = dist(player.pos, ball.pos);
    // 判定圈要给带球留余量：球在脚前 1.45 米，一加速就会短暂漂出圈外
    if (distance < 2.6 && ball.vel.length() < 18 && distance < nearest) {
      carrier = player;
      nearest = distance;
    }
  }

  const teamCarrier = carrier && carrier.team === team ? carrier : null;
  const opponentCarrier = carrier && carrier.team !== team ? carrier : null;

  // 刚拿到球先护球观察一下，不立刻出球，让进攻节奏慢下来。
  // 注意：只有真的换人了才重新计时。球短暂漂出判定圈时不能清空 lastCarrier，
  // 否则 holdTimer 会被反复重置，前锋永远等不到「护球结束」而不射门。
  if (teamCarrier) {
    if (teamCarrier !== lastCarrier[team]) {
      teamCarrier.holdTimer = 0.55 + Math.random() * 0.65;
      lastCarrier[team] = teamCarrier;
    }
  }

  const chasers = teamCarrier ? new Set() : chooseChasers(teamPlayers, allPlayers, ball, team);

  for (const player of teamPlayers) {
    // 门将每帧单独决策，不跟着 0.3 秒的队形节奏走，否则射门来了还在发呆
    if (player.isGoalkeeper) continue;
    if (teamCarrier === player) {
      planCarrier(player, team, allPlayers, ball);
    } else if (teamCarrier) {
      planSupport(player, team, allPlayers, teamCarrier, dir);
    } else {
      planDefense(player, team, allPlayers, ball, dir, chasers.has(player), opponentCarrier);
    }
  }
}

function executeIntent(player, ball, dt, team, aerial = false) {
  const intent = player.aiPlan;
  if (!intent) return;

  if (player.tackleTimer > 0) {
    player.vel.copy(player.tackleDir).multiplyScalar(player.speed * 1.55);
    return;
  }

  // 飞扑：横向蹬出，末段逐渐减速落地
  if (player.diveTimer > 0 && player.diveDir.lengthSq() > 0.01) {
    const decay = Math.min(1, player.diveTimer / 0.16);
    player.vel.copy(player.diveDir).multiplyScalar((player.diveSpeed || player.speed) * decay);
    return;
  }

  // 蓄力出脚时站稳脚步，把球护在脚前
  if (player.pendingKick) {
    player.vel.multiplyScalar(1 - Math.min(1, dt * 6));
    if (!aerial && dist(player.pos, ball.pos) < 2.8) {
      ball.pos.x += (player.pos.x + player.facing.x * 1.55 - ball.pos.x) * Math.min(1, dt * 8);
      ball.pos.y += (player.pos.y + player.facing.y * 1.55 - ball.pos.y) * Math.min(1, dt * 8);
      ball.vel.set(0, 0);
      ball.y = ball.radius;
      ball.vy = 0;
      ball.lastTouchTeam = team;
      ball.lastTouchPlayer = player;
    }
    return;
  }

  steer(player, intent.target, dt, intent.scale);

  if (!aerial && intent.type === 'dribble' && dist(player.pos, ball.pos) < 2.2 && player.vel.lengthSq() > 0.5) {
    player.dribbling = true;
    const speed = player.vel.length();
    const fx = player.vel.x / speed;
    const fz = player.vel.y / speed;
    ball.pos.x = player.pos.x + fx * 1.45;
    ball.pos.y = player.pos.y + fz * 1.45;
    ball.vel.set(player.vel.x * 0.98, player.vel.y * 0.98);
    ball.y = ball.radius;
    ball.vy = 0;
    ball.lastTouchTeam = team;
    ball.lastTouchPlayer = player;
  }
}

export function separate(players) {
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i];
      const b = players[j];
      const dx = a.pos.x - b.pos.x;
      const dz = a.pos.y - b.pos.y;
      const distance = Math.hypot(dx, dz);
      // 贴身距离按两人的身体半径算：原来固定 2.4 米，看起来像互相躲着跑
      const minGap = a.radius + b.radius + 0.2;
      if (distance < minGap && distance > 0.001) {
        const push = (minGap - distance) * 1.8;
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
  lastCarrier.red = null;
  lastCarrier.blue = null;
}

export function updateAI(players, ball, dt) {
  processPendingKicks(players, ball, dt);

  // 高空球时按预计落点跑位，而不是追着当前的影子跑
  const aerial = ball.y > 1.5;
  let planningBall = ball;
  if (aerial) {
    const gravity = 20;
    const fallTime =
      (ball.vy + Math.sqrt(Math.max(0, ball.vy * ball.vy + 2 * gravity * Math.max(0, ball.y - ball.radius)))) / gravity;
    planningBall = {
      pos: new THREE.Vector2(
        ball.pos.x + ball.vel.x * fallTime * 0.85,
        ball.pos.y + ball.vel.y * fallTime * 0.85
      ),
      vel: ball.vel,
      y: 0.5,
      vy: 0,
      lastTouchTeam: ball.lastTouchTeam,
      lastTouchPlayer: ball.lastTouchPlayer,
    };
  }

  for (const team of ['red', 'blue']) {
    planTimers[team] -= dt;
    if (planTimers[team] <= 0) {
      const squad = players.filter((player) => player.team === team && !player.isHuman);
      planTeam(team, squad, players, planningBall);
      planTimers[team] = 0.3;
    }
  }

  // 门将单独每帧决策：射门、传中都可能在一瞬间到门前
  for (const player of players) {
    if (player.isGoalkeeper && !player.isHuman) planGoalkeeper(player, player.team, players, ball);
  }

  for (const player of players) {
    if (!player.isHuman) executeIntent(player, ball, dt, player.team, aerial);
  }

  separate(players);
}
