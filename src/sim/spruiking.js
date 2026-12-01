// Spruiking (who is trying to pull people into a line) and recruitment (when it works).
//
// These rules are placeholders the brief expects to refine, so everything is
// behind a handful of small exported functions:
//   isSpruiking, spruikReachOf, updateSpruikBouts, recruitRate, runRecruitment

/** @typedef {import('./dancer.js').Dancer} Dancer */
/** @typedef {import('./floor.js').Floor} Floor */
/** @typedef {import('../params.js').Params} Params */

/**
 * Leaders and tails spruik continuously; other members only during bouts.
 * @param {Dancer} d
 */
export function isSpruiking(d) {
  if (d.state !== 'conga' || !d.conga) return false;
  return d.isLeader || d.isTail || d.spruiking;
}

/** True when d spruiks with the body (tail of an active line) rather than the arms. @param {Dancer} d */
export function isBodySpruik(d) {
  return d.isTail && !d.isLeader;
}

/**
 * Reach of a spruiker. Arm-wavers scale with arm length; the tail's body-spruik doesn't.
 * @param {Dancer} d @param {Params} p
 */
export function spruikReachOf(d, p) {
  if (isBodySpruik(d)) return { reach: p.tailSpruikReach, tailOnly: true };
  return { reach: p.spruikReach * (d.armLength / p.armLengthMean), tailOnly: false };
}

/**
 * Is target inside a tail's body-spruik zone: within reach and not in the
 * 120° cone in front of them (they're facing the person ahead).
 * @param {Dancer} tail @param {Dancer} target @param {number} reach
 */
function inTailZone(tail, target, reach) {
  const dx = target.pos.x - tail.pos.x;
  const dy = target.pos.y - tail.pos.y;
  const dist = Math.hypot(dx, dy);
  if (dist > reach) return false;
  if (dist < 1e-9) return true;
  const fwd = (dx * Math.cos(tail.heading) + dy * Math.sin(tail.heading)) / dist;
  return fwd < 0.5; // cos 60°
}

/**
 * Spruik bouts for ordinary members: alternate a random bout with a random
 * rest; higher spruikiness shortens the rests. Uses the `spruik` stream.
 * @param {Floor} floor @param {number} dt
 */
export function updateSpruikBouts(floor, dt) {
  const p = floor.params;
  const rng = floor.rng.spruik;
  for (const d of floor.dancers) {
    if (d.state !== 'conga') {
      d.spruiking = false;
      continue;
    }
    if (d.isLeader || d.isTail) {
      d.spruiking = true; // continuous
      continue;
    }
    d.spruikTimer -= dt;
    if (d.spruikTimer <= 0) {
      d.spruiking = !d.spruiking;
      d.spruikTimer = d.spruiking
        ? rng.range(p.spruikBoutMin, p.spruikBoutMax)
        : rng.range(p.spruikRestMin, p.spruikRestMax) * (1 - 0.7 * d.spruikiness);
    }
  }
}

/**
 * How the floor's energy scales recruitment: f(ε) = ε. Nobody's persuadable
 * on a dead floor; a buzzing one roughly doubles the odds versus ε = 0.5.
 * @param {number} e
 */
export function energyFactor(e) {
  return e;
}

/**
 * Per-second recruitment rate (the brief's p):
 *   recruitBase · spruiker.spruikiness · armFactor · target.enthusiasm · f(ε)
 * armFactor = (armLength / mean)² for arm-wavers, 1 for the tail's body-spruik.
 * Drop-outs still resisting are multiplied by dropoutResistFactor.
 * Ordinary members' bout spruiks are multiplied by memberSpruikFactor: without
 * it, a long line has dozens of spruikers covering the floor and recruitment
 * snowballs (measured: members made 88% of recruitments and lines hit 100+).
 * @param {Dancer} spruiker @param {Dancer} target @param {Floor} floor
 */
export function recruitRate(spruiker, target, floor) {
  const p = floor.params;
  const armFactor = isBodySpruik(spruiker) ? 1 : (spruiker.armLength / p.armLengthMean) ** 2;
  let rate = p.recruitBase * spruiker.spruikiness * armFactor * target.enthusiasm * energyFactor(floor.energy);
  if (!spruiker.isLeader && !spruiker.isTail) rate *= p.memberSpruikFactor;
  if (target.state === 'dropout' && floor.time < target.recruitResistUntil) rate *= p.dropoutResistFactor;
  return rate;
}

/** Only idle dancers and drop-outs can be recruited (not someone clearing away from a line). @param {Dancer} d */
export function isRecruitable(d) {
  return (d.state === 'idle' || d.state === 'dropout') && !d.clearingFrom;
}

/**
 * Someone who turns down a pitch takes a small step out of the line's way:
 * their `home` shifts by resistStepAside, and the jiggle spring walks them
 * there smoothly. Direction is away from the spruiker, but with any forward
 * component (along the spruiker's heading) removed, so a person in the
 * leader's path steps sideways rather than being herded ahead of the line.
 * Only people within resistStepRange step aside: they're the ones in the
 * way. Moving everyone in reach measurably halved recruitment, because each
 * "no" carried them out of spruik reach for good.
 * The step is skipped if it would put home in a table or a wall margin.
 * No RNG, so it doesn't disturb any stream.
 * @param {Dancer} target @param {Dancer} spruiker @param {Floor} floor
 */
export function stepAside(target, spruiker, floor) {
  const step = floor.params.resistStepAside;
  if (!(step > 0)) return;
  const hx = Math.cos(spruiker.heading);
  const hy = Math.sin(spruiker.heading);
  let vx = target.pos.x - spruiker.pos.x;
  let vy = target.pos.y - spruiker.pos.y;
  if (vx * vx + vy * vy > floor.params.resistStepRange ** 2) return;
  const along = vx * hx + vy * hy;
  if (along > 0) {
    vx -= along * hx;
    vy -= along * hy;
  }
  let len = Math.hypot(vx, vy);
  if (len < 1e-3) {
    // Dead ahead: step to the spruiker's left.
    vx = -hy;
    vy = hx;
    len = 1;
  }
  const nx = target.home.x + (vx / len) * step;
  const ny = target.home.y + (vy / len) * step;
  const r = floor.params.dancerRadius + 0.05;
  if (nx < r || nx > floor.width - r || ny < r || ny > floor.height - r) return;
  const q = { x: nx, y: ny };
  for (const o of floor.obstacles) if (o.signedDistance(q) < r) return;
  target.home.x = nx;
  target.home.y = ny;
}

const near = /** @type {Dancer[]} */ ([]);

/**
 * Recruitment as discrete "pitches": each spruiker–target pair pitches at
 * pitchRate per second, and a pitch lands with probability rate / pitchRate.
 * The success rate per second is exactly recruitRate (the brief's p·dt rule),
 * but failures become countable, visible events instead of a continuous blur.
 * Spruikers are processed in id order, targets in hash order (both stable).
 * @param {Floor} floor @param {number} dt
 * @param {(target: Dancer, spruiker: Dancer) => void} onRecruit
 */
export function runRecruitment(floor, dt, onRecruit) {
  const p = floor.params;
  const rng = floor.rng.spruik;
  for (const s of floor.dancers) {
    if (!isSpruiking(s)) continue;
    const { reach, tailOnly } = spruikReachOf(s, p);
    floor.hash.neighbours(s.pos, reach, near);
    for (const t of near) {
      if (t === s || !isRecruitable(t)) continue;
      if (tailOnly && !inTailZone(s, t, reach)) continue;
      if (!rng.chance(p.pitchRate * dt)) continue;
      const q = recruitRate(s, t, floor) / p.pitchRate;
      if (rng.chance(q)) {
        onRecruit(t, s);
      } else {
        floor.counters.failedSpruiks++;
        stepAside(t, s, floor);
        floor.addEvent('spruikFail', t.pos, s.pos);
      }
    }
  }
}
