// Join plans for recruited dancers: break in now, wait for a gap, or wait for
// the tail. Approach first (dash, then arrive), latch on when at the slot.
//
// Rules Leon expects to refine are isolated here:
//   planWeights  — how a recruit chooses a plan
//   findSlot     — where each plan wants to go right now
//   slotPosition — the exact point a recruit is aiming for

import { separate, walls, obstacles } from './steering.js';

/** @typedef {import('./dancer.js').Dancer} Dancer */
/** @typedef {import('./dancer.js').JoinPlan} JoinPlan */
/** @typedef {import('./conga.js').Conga} Conga */
/** @typedef {import('./floor.js').Floor} Floor */
/** @typedef {import('../params.js').Params} Params */
/** @typedef {{ after: Dancer, before: Dancer | null }} Slot */

/** Plans in fallback order. */
const ORDER = /** @type {JoinPlan[]} */ (['breakIn', 'waitForGap', 'waitForTail']);

/** Is there a usable gap (≥ gapJoinThreshold) with its midpoint within joinReach of d? @param {Dancer} d @param {Conga} line @param {Params} p */
export function gapNearby(d, line, p) {
  for (const g of line.gaps()) {
    if (g.gap < p.gapJoinThreshold) continue;
    const mx = (g.ahead.pos.x + g.behind.pos.x) / 2;
    const my = (g.ahead.pos.y + g.behind.pos.y) / 2;
    if (Math.hypot(mx - d.pos.x, my - d.pos.y) <= p.joinReach) return true;
  }
  return false;
}

/**
 * Plan weights from personality and circumstance. Break-ins are for the tipsy
 * and impatient, and much likelier when a real gap is right there.
 * @param {Dancer} d @param {Conga} line @param {Params} p
 */
export function planWeights(d, line, p) {
  let breakIn = 0.15 + 0.5 * d.intoxication + 0.3 * (1 - d.patience);
  if (gapNearby(d, line, p)) breakIn *= 4;
  return {
    breakIn,
    waitForGap: 0.3 + 0.4 * d.patience,
    waitForTail: 0.7 + 0.5 * d.patience,
  };
}

/** @param {Dancer} d @param {Conga} line @param {Floor} floor @returns {JoinPlan} */
export function choosePlan(d, line, floor) {
  const w = planWeights(d, line, floor.params);
  return /** @type {JoinPlan} */ (floor.rng.join.weightedPick(ORDER, (k) => w[k]));
}

/**
 * Where a recruit aims for a slot: congaGap behind `after`, toward `before`
 * (break-in, capped at half the pair's spacing) or straight behind (tail).
 * @param {Dancer} d @param {Slot} slot @param {Conga} line @param {Params} p
 * @param {{x: number, y: number}} [out]
 */
export function slotPosition(d, slot, line, p, out = { x: 0, y: 0 }) {
  const a = slot.after;
  const gap = d.congaGap(p);
  let dx;
  let dy;
  let dist;
  if (slot.before) {
    dx = slot.before.pos.x - a.pos.x;
    dy = slot.before.pos.y - a.pos.y;
    dist = Math.hypot(dx, dy);
    if (dist > 1e-9) {
      dx /= dist;
      dy /= dist;
    }
    const along = Math.min(gap, dist / 2);
    out.x = a.pos.x + dx * along;
    out.y = a.pos.y + dy * along;
    return out;
  }
  // Behind the tail: away from the person ahead of them, or opposite the line's heading for a lone leader.
  if (a.ahead) {
    dx = a.pos.x - a.ahead.pos.x;
    dy = a.pos.y - a.ahead.pos.y;
  } else {
    dx = -Math.cos(line.heading);
    dy = -Math.sin(line.heading);
  }
  dist = Math.hypot(dx, dy) || 1;
  out.x = a.pos.x + (dx / dist) * gap;
  out.y = a.pos.y + (dy / dist) * gap;
  return out;
}

/** Is d behind the tail (the line has passed them)? @param {Dancer} d @param {Dancer} tail @param {Conga} line */
function behindTail(d, tail, line) {
  let fx;
  let fy;
  if (tail.ahead) {
    fx = tail.ahead.pos.x - tail.pos.x;
    fy = tail.ahead.pos.y - tail.pos.y;
  } else {
    fx = Math.cos(line.heading);
    fy = Math.sin(line.heading);
  }
  const fl = Math.hypot(fx, fy) || 1;
  const dx = d.pos.x - tail.pos.x;
  const dy = d.pos.y - tail.pos.y;
  const dl = Math.hypot(dx, dy) || 1;
  return (dx * fx + dy * fy) / (dl * fl) < 0.3; // not in front of the tail (allow beside)
}

/**
 * The slot a plan wants right now, or null to keep waiting.
 * @param {Dancer} d @param {Conga} line @param {Floor} floor
 * @returns {Slot | null}
 */
export function findSlot(d, line, floor) {
  const p = floor.params;
  // A lone would-be leader: the only place to go is behind them (the first joiner).
  if (line.length === 1) {
    return Math.hypot(line.leader.pos.x - d.pos.x, line.leader.pos.y - d.pos.y) <= p.tailJoinReach
      ? { after: line.leader, before: null }
      : null;
  }
  // A ring has no tail: tail-waiters watch for a gap instead.
  if (d.joinPlan === 'waitForTail' && !line.ring) {
    const t = line.tail;
    if (Math.hypot(t.pos.x - d.pos.x, t.pos.y - d.pos.y) <= p.tailJoinReach && behindTail(d, t, line)) return { after: t, before: null };
    return null;
  }
  // breakIn / waitForGap: look at adjacent pairs near us.
  let best = null;
  let bestCost = Infinity;
  for (const g of line.gaps()) {
    const isGap = g.gap >= p.gapJoinThreshold;
    if (d.joinPlan !== 'breakIn' && !isGap) continue;
    const mx = (g.ahead.pos.x + g.behind.pos.x) / 2;
    const my = (g.ahead.pos.y + g.behind.pos.y) / 2;
    const dist = Math.hypot(mx - d.pos.x, my - d.pos.y);
    if (dist > p.joinReach) continue;
    const cost = dist - (isGap ? 1.0 : 0); // a real gap beats a slightly nearer squeeze
    if (cost < bestCost) {
      bestCost = cost;
      best = { after: g.ahead, before: g.behind };
    }
  }
  // Break-ins can also go on the end if that's what's nearest.
  if (d.joinPlan === 'breakIn') {
    const t = line.tail;
    const dist = Math.hypot(t.pos.x - d.pos.x, t.pos.y - d.pos.y);
    if (dist <= p.joinReach && dist - 0.3 < bestCost) best = { after: t, before: null };
  }
  return best;
}

/**
 * Is the slot still worth heading for?
 * @param {Dancer} d @param {Slot} slot @param {Conga} line @param {Params} p
 */
function slotStillValid(d, slot, line, p) {
  if (slot.after.conga !== line) return false;
  if (slot.before === null) return slot.after === line.tail && (!line.ring || d.joinPlan === 'breakIn');
  if (slot.after.behind !== slot.before) return false;
  if (d.joinPlan === 'waitForGap') {
    // The gap closed before we got there (once nearly in, commit).
    const g = Math.hypot(slot.before.pos.x - slot.after.pos.x, slot.before.pos.y - slot.after.pos.y);
    const pos = slotPosition(d, slot, line, p);
    if (g < p.gapJoinThreshold * 0.7 && Math.hypot(pos.x - d.pos.x, pos.y - d.pos.y) > 0.4) return false;
  }
  return true;
}

const slotScratch = { x: 0, y: 0 };

/**
 * Per step, for each recruited dancer (id order): check the recruiter's line
 * still exists, patience, plan fallback, slot choice and latching on.
 * @param {Floor} floor @param {number} dt
 */
export function updateJoinPlans(floor, dt) {
  const p = floor.params;
  for (const d of floor.dancers) {
    if (d.state !== 'recruited') continue;
    const r = d.recruitedBy;
    // Target line = whichever line the recruiter is in now (lines split, merge, dissolve).
    const line = r && r.state === 'conga' ? r.conga : null;
    if (!line) {
      floor.counters.recruitFailures++;
      floor.becomeIdle(d);
      continue;
    }
    if (floor.time >= d.recruitDeadline) {
      floor.counters.giveUps++;
      floor.addEvent('giveUp', d.pos);
      floor.becomeIdle(d);
      continue;
    }

    if (d.approach && !slotStillValid(d, d.approach, line, p)) {
      // Retarget a tail join to the new tail; otherwise go back to waiting.
      d.approach = d.approach.before === null && d.joinPlan === 'waitForTail' && line.tail && !line.ring ? { after: line.tail, before: null } : null;
      if (!d.approach) settle(d);
    }
    if (d.approach) {
      const s = slotPosition(d, d.approach, line, p, slotScratch);
      const dist = Math.hypot(s.x - d.pos.x, s.y - d.pos.y);
      if (dist > p.joinAbandonReach) {
        // The line moved on out of reach.
        d.approach = null;
        settle(d);
      } else if (dist <= p.latchRadius) {
        latch(d, line, floor);
        continue;
      }
    }

    if (!d.approach) {
      d.planTime += dt;
      const slot = findSlot(d, line, floor);
      if (slot) {
        d.approach = slot;
      } else if (d.joinPlan === 'breakIn' || (d.joinPlan === 'waitForGap' && d.planTime > p.gapWaitFraction * (d.recruitDeadline - d.recruitedAt))) {
        // Nothing to break into here / no gap came by in time: fall back to the next plan.
        d.joinPlan = ORDER[ORDER.indexOf(d.joinPlan) + 1];
        d.planTime = 0;
        floor.counters.fallbacks++;
      }
    }
  }
}

/** Stop approaching: jiggle where they are now instead of dashing back. @param {Dancer} d */
function settle(d) {
  d.home.x = d.pos.x;
  d.home.y = d.pos.y;
}

/**
 * Reached the slot: become a member. Joining at the back resets the line's
 * drop-out streak (it's clearly alive) and gives the new tail fresh patience.
 * @param {Dancer} d @param {Conga} line @param {Floor} floor
 */
function latch(d, line, floor) {
  const slot = /** @type {Slot} */ (d.approach);
  const plan = /** @type {JoinPlan} */ (d.joinPlan);
  const atTail = slot.before === null;
  if (atTail) {
    line.appendTail(d);
    line.dropoutStreak = 0;
  } else {
    line.insertAfter(slot.after, d);
  }
  line.status = 'active';
  d.approach = null;
  d.joinPlan = null;
  d.recruitedBy = null;
  d.spruikTimer = 0;
  d.heading = Math.atan2(slot.after.pos.y - d.pos.y, slot.after.pos.x - d.pos.x);
  line.reproject(floor.params);
  floor.syncTail(line);
  floor.counters.joins[plan]++;
  floor.addEvent('join', d.pos);
}

/**
 * Approaching recruits dash, then arrive: desired velocity is the slot's own
 * velocity plus a correction proportional to the remaining distance, capped
 * at the approach speed. Close in, that leaves just the slot's velocity, so a
 * fast approach doesn't overshoot or slam into the line.
 * @param {Dancer} d @param {Floor} floor
 */
export function approachSteering(d, floor) {
  const p = floor.params;
  const slot = /** @type {Slot} */ (d.approach);
  const line = /** @type {Conga} */ (slot.after.conga);
  const s = slotPosition(d, slot, line, p, slotScratch);
  const v = slot.after.vel;
  let wx = v.x + (s.x - d.pos.x) * p.arriveGain;
  let wy = v.y + (s.y - d.pos.y) * p.arriveGain;
  const max = p.maxSpeedConga * p.approachSpeedFactor;
  const wl = Math.hypot(wx, wy);
  if (wl > max) {
    wx *= max / wl;
    wy *= max / wl;
  }
  const f = d.force;
  f.x += (wx - d.vel.x) / p.approachResponse;
  f.y += (wy - d.vel.y) / p.approachResponse;
  separate(d, floor, f);
  walls(d, floor, f);
  obstacles(d, floor, f);
  // Face where they're going.
  d.heading = Math.atan2(s.y - d.pos.y, s.x - d.pos.x);
}

