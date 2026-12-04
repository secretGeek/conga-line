// Leaving lines: tail drop-outs (with the sinking feeling), general fatigue,
// song-change departures, ε-driven dissolving, and stepping clear of the line.
//
// Step-pipeline stage 6. Uses the `leave` random stream.

import { separate, walls, obstacles } from './steering.js';

/** @typedef {import('./dancer.js').Dancer} Dancer */
/** @typedef {import('./conga.js').Conga} Conga */
/** @typedef {import('./floor.js').Floor} Floor */

/**
 * Ordinary leaver (fatigue, song change, dissolving): splice out, step clear,
 * then idle. The people either side close the gap by chase physics.
 * @param {Floor} floor @param {Dancer} d
 */
export function leaveLine(floor, d) {
  const line = /** @type {Conga} */ (d.conga);
  floor.detach(d);
  d.state = 'leaving';
  d.clearingFrom = line;
  d.clearingTime = 0;
  d.spruiking = false;
  floor.counters.leaves++;
  floor.addEvent('leave', d.pos);
}

/**
 * The tail has had enough: drop out. Adds to the line's drop-out streak
 * *before* the new tail is set up, so the new tail inherits the sinking feeling.
 * @param {Floor} floor @param {Dancer} d
 */
export function dropOut(floor, d) {
  const p = floor.params;
  const line = /** @type {Conga} */ (d.conga);
  line.dropoutStreak += 1;
  floor.detach(d);
  d.state = 'dropout';
  const resist = p.dropoutResistTime * (0.75 + 0.5 * floor.rng.leave.next());
  d.recruitResistUntil = floor.time + resist;
  d.recruitResistTotal = resist;
  d.clearingFrom = line;
  d.clearingTime = 0;
  d.tailTime = 0;
  d.tailPatienceLimit = Infinity;
  floor.counters.dropouts++;
  floor.addEvent('dropout', d.pos);
}

/** Fatigue at which a member leaves. @param {Dancer} d @param {import('../params.js').Params} p */
export function fatigueLimit(d, p) {
  return p.fatigueLimitBase + 0.4 * d.patience;
}

/** @param {Floor} floor @param {number} dt */
export function updateLeaving(floor, dt) {
  const p = floor.params;
  const rng = floor.rng.leave;

  // The line slowly forgets its recent drop-outs.
  const decay = 0.5 ** (dt / p.dropoutStreakHalfLife);
  for (const c of floor.congas) c.dropoutStreak *= decay;

  if (p.leavingEnabled) {
    // a) Tail drop-outs. Forming lines have no tail fatigue.
    for (const c of [...floor.congas]) {
      if (c.status !== 'active' || c.ring) continue; // a ring has no tail to tire
      const t = c.tail;
      t.tailTime += dt;
      if (t.tailTime > t.tailPatienceLimit) dropOut(floor, t);
    }

    // b) General fatigue (tails are excluded: their tiredness is tailTime).
    for (const d of floor.dancers) {
      // Nobody leaves a death-mill (a ring): they keep going, tired or not.
      if (d.state !== 'conga' || !d.conga || d.conga.status !== 'active' || d.isTail || d.conga.ring) continue;
      d.fatigue += p.fatigueRate * dt;
      if (d.fatigue > fatigueLimit(d, p)) leaveLine(floor, d);
    }

    // c) Song change: everyone in a line reconsiders.
    if (floor.music.justChanged && p.energyMode !== 'manual') {
      const members = floor.dancers.filter((d) => d.state === 'conga' && d.conga?.status === 'active' && !d.conga.ring);
      for (const d of members) {
        if (d.state === 'conga' && d.conga && rng.chance(p.songChangeLeaveChance)) {
          leaveLine(floor, d);
          floor.counters.songChangeLeaves++;
        }
      }
    }

    // d) A floor gone flat dissolves lines from the back.
    const flat = floor.energy < p.Tc - p.dissolveMargin;
    for (const c of [...floor.congas]) {
      c.dissolving = flat && c.status === 'active' && !c.ring; // a death-mill never dissolves
      if (c.dissolving && rng.chance(p.dissolveRate * dt)) leaveLine(floor, c.tail);
    }
  }

  // e) Stepping clear of the line; resistance wearing off; fatigue recovering.
  for (const d of floor.dancers) {
    if (d.clearingFrom) {
      d.clearingTime += dt;
      if (isClear(d, d.clearingFrom, p.clearDistance) || d.clearingTime > p.clearMaxTime) {
        if (d.state === 'leaving') floor.becomeIdle(d);
        else {
          d.clearingFrom = null;
          d.home.x = d.pos.x;
          d.home.y = d.pos.y;
        }
      }
    }
    if (d.state === 'dropout' && !d.clearingFrom && floor.time >= d.recruitResistUntil) floor.becomeIdle(d);
    if (d.state !== 'conga' && d.fatigue > 0) d.fatigue = Math.max(0, d.fatigue - p.fatigueRecovery * dt);
  }
}

/** No member of the line within r. @param {Dancer} d @param {Conga} line @param {number} r */
function isClear(d, line, r) {
  for (let m = line.leader; m; m = m.behind) {
    if (Math.hypot(m.pos.x - d.pos.x, m.pos.y - d.pos.y) < r) return false;
  }
  return true;
}

/**
 * Step away from the line just left: walk directly away from the nearest
 * member at a relaxed pace, keeping personal space and avoiding walls/tables.
 * @param {Dancer} d @param {Floor} floor
 */
export function clearingSteering(d, floor) {
  const p = floor.params;
  const line = /** @type {Conga} */ (d.clearingFrom);
  let best = null;
  let bestD = Infinity;
  for (let m = line.leader; m; m = m.behind) {
    const dd = Math.hypot(m.pos.x - d.pos.x, m.pos.y - d.pos.y);
    if (dd < bestD) {
      bestD = dd;
      best = m;
    }
  }
  const f = d.force;
  if (best && bestD > 1e-6) {
    const speed = p.maxSpeedIdle * 0.7;
    const wx = ((d.pos.x - best.pos.x) / bestD) * speed;
    const wy = ((d.pos.y - best.pos.y) / bestD) * speed;
    f.x += (wx - d.vel.x) * 3;
    f.y += (wy - d.vel.y) * 3;
  } else {
    f.x -= d.vel.x * 3;
    f.y -= d.vel.y * 3;
  }
  separate(d, floor, f);
  walls(d, floor, f);
  obstacles(d, floor, f);
}
