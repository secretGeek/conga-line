// Steering behaviours. Each adds a desired force (m/s², i.e. acceleration —
// all dancers have unit mass) into `out`. They read positions and velocities
// only, never write them: integration happens after every force is computed.

import { DT } from '../params.js';

/** @typedef {import('./dancer.js').Dancer} Dancer */
/** @typedef {import('./floor.js').Floor} Floor */
/** @typedef {import('../params.js').Params} Params */
/** @typedef {import('./vec.js').Vec} Vec */
/** @typedef {import('./rng.js').Rng} Rng */

const GOLDEN = 2.399963229728653; // golden angle: deterministic, well-spread fallback directions

/**
 * Idle jiggle: spring to `home`, damping, plus an Ornstein–Uhlenbeck random force.
 *
 * Why OU and not white noise: white noise at 60 Hz averages out to almost nothing
 * and looks like buzzing. OU has memory (correlation time 1/rate), so the force
 * leans one way for a fraction of a second, then another — like weight shifts.
 * The exact OU update below is timestep-independent.
 *
 * Why the dancer only *roughly* tracks it: with maxForce 2.5 m/s² a body can't
 * physically do 10 cm swings at 2–4 Hz (that needs ~15 m/s²). The visible fast
 * beat comes from the render-only bob; the sim gives the slower weight-shifting.
 * @param {Dancer} d @param {Floor} floor @param {Vec} out
 */
export function jiggle(d, floor, out) {
  const p = floor.params;
  const rng = floor.rng.jiggle;
  const e = floor.energy;
  const radius = p.jiggleRadiusBase + p.jiggleRadiusEnergy * e;
  const rate = p.jiggleRateBase + p.jiggleRateEnergy * e;

  // OU: x ← x·a + σ·√(1−a²)·N, with stationary sd σ.
  const a = Math.exp(-rate * DT);
  const b = Math.sqrt(1 - a * a);
  const sigma = p.jiggleForceGain * p.homeStiffness * radius;
  d.jig.x = d.jig.x * a + sigma * b * rng.gaussian();
  d.jig.y = d.jig.y * a + sigma * b * rng.gaussian();
  d.jigHeading = d.jigHeading * a + p.headingJiggle * b * rng.gaussian();

  driftHome(d, floor);

  out.x += p.homeStiffness * (d.home.x - d.pos.x) - p.jiggleDamping * d.vel.x + d.jig.x;
  out.y += p.homeStiffness * (d.home.y - d.pos.y) - p.jiggleDamping * d.vel.y + d.jig.y;
}

/**
 * The jiggle home wanders: its velocity is a slow OU process (speed sd
 * homeDriftSpeed, correlation time homeDriftTime), so dancers jiggle fast
 * around a spot that itself random-walks across the floor over minutes.
 * If a step would put home in a table or a wall margin, the drift bounces
 * back instead. Uses its own `drift` stream so the jiggle draws don't shift.
 * @param {Dancer} d @param {Floor} floor
 */
function driftHome(d, floor) {
  const p = floor.params;
  if (!(p.homeDriftSpeed > 0)) return;
  const rng = floor.rng.drift;
  const a = Math.exp(-DT / p.homeDriftTime);
  const b = p.homeDriftSpeed * Math.sqrt(1 - a * a);
  d.drift.x = d.drift.x * a + b * rng.gaussian();
  d.drift.y = d.drift.y * a + b * rng.gaussian();
  const nx = d.home.x + d.drift.x * DT;
  const ny = d.home.y + d.drift.y * DT;
  const r = p.dancerRadius + 0.1;
  let ok = nx > r && nx < floor.width - r && ny > r && ny < floor.height - r;
  if (ok) for (const o of floor.obstacles) if (o.signedDistance({ x: nx, y: ny }) < r) { ok = false; break; }
  if (ok) {
    d.home.x = nx;
    d.home.y = ny;
  } else {
    d.drift.x = -d.drift.x;
    d.drift.y = -d.drift.y;
  }
}

/**
 * Personal-space radius between two dancers. Adjacent members of one line (and
 * a recruit with the two dancers either side of their slot) use the smaller
 * conga spacing, or they could never get close enough to hold on.
 * @param {Dancer} a @param {Dancer} b @param {Params} p
 */
export function pairSpace(a, b, p) {
  if (a.conga !== null && a.conga === b.conga && (a.ahead === b || a.behind === b || a.chaseTarget === b || b.chaseTarget === a)) return p.personalSpaceConga;
  if (a.approach && (a.approach.after === b || a.approach.before === b)) return p.personalSpaceConga;
  if (b.approach && (b.approach.after === a || b.approach.before === a)) return p.personalSpaceConga;
  // A merging leader has to get right up behind the target line's tail.
  if (a.isLeader && a.conga?.mergeTarget?.tail === b) return p.personalSpaceConga;
  if (b.isLeader && b.conga?.mergeTarget?.tail === a) return p.personalSpaceConga;
  // Merging into a ring means stepping into the ring itself: conga spacing with all of it.
  if (a.isLeader && a.conga?.mergeTarget?.ring && b.conga === a.conga.mergeTarget) return p.personalSpaceConga;
  if (b.isLeader && b.conga?.mergeTarget?.ring && a.conga === b.conga.mergeTarget) return p.personalSpaceConga;
  return p.personalSpaceIdle;
}

const scratch = /** @type {Dancer[]} */ ([]);

/**
 * Soft separation: linear ramp from 0 at the edge of personal space to
 * separationForce at contact distance 0. Records the magnitude in d.jostle.
 * `weightFor(other)` lets conga members be pushed less by the crowd than the
 * crowd is pushed by them (the line has momentum; bystanders step aside).
 * @param {Dancer} d @param {Floor} floor @param {Vec} out
 * @param {(other: Dancer) => number} [weightFor]
 */
export function separate(d, floor, out, weightFor) {
  const p = floor.params;
  const near = floor.hash.neighbours(d.pos, p.personalSpaceIdle, scratch);
  let fx = 0;
  let fy = 0;
  for (const o of near) {
    if (o === d) continue;
    const R = pairSpace(d, o, p);
    let dx = d.pos.x - o.pos.x;
    let dy = d.pos.y - o.pos.y;
    const dist = Math.hypot(dx, dy);
    if (dist >= R) continue;
    if (dist > 1e-9) {
      dx /= dist;
      dy /= dist;
    } else {
      // Exactly coincident: pick a direction from the ids so it's deterministic and opposite for the pair.
      const ang = (Math.min(d.id, o.id) * GOLDEN) % (2 * Math.PI);
      const sgn = d.id < o.id ? 1 : -1;
      dx = Math.cos(ang) * sgn;
      dy = Math.sin(ang) * sgn;
    }
    const w = weightFor ? weightFor(o) : 1;
    const mag = w * p.separationForce * (1 - dist / R);
    fx += dx * mag;
    fy += dy * mag;
  }
  d.jostle = Math.hypot(fx, fy);
  out.x += fx;
  out.y += fy;
}

/**
 * Soft wall repulsion, measured from the body surface, linear inside wallMargin.
 * @param {Dancer} d @param {Floor} floor @param {Vec} out
 */
export function walls(d, floor, out) {
  const p = floor.params;
  const r = p.dancerRadius;
  const m = p.wallMargin;
  const left = d.pos.x - r;
  const right = floor.width - r - d.pos.x;
  const top = d.pos.y - r;
  const bottom = floor.height - r - d.pos.y;
  if (left < m) out.x += p.wallForce * (1 - Math.max(0, left) / m);
  if (right < m) out.x -= p.wallForce * (1 - Math.max(0, right) / m);
  if (top < m) out.y += p.wallForce * (1 - Math.max(0, top) / m);
  if (bottom < m) out.y -= p.wallForce * (1 - Math.max(0, bottom) / m);
}

const nScratch = { x: 0, y: 0 };

/**
 * Soft table repulsion via signed distance, linear inside obstacleMargin.
 * @param {Dancer} d @param {Floor} floor @param {Vec} out @param {number} [scale]
 */
export function obstacles(d, floor, out, scale = 1) {
  const p = floor.params;
  const r = p.dancerRadius;
  const m = p.obstacleMargin;
  for (const o of floor.obstacles) {
    const gap = o.signedDistance(d.pos) - r;
    if (gap >= m) continue;
    o.normalAt(d.pos, nScratch);
    const mag = scale * p.obstacleForce * (1 - Math.max(0, gap) / m);
    out.x += nScratch.x * mag;
    out.y += nScratch.y * mag;
  }
}

/**
 * Steering noise from intoxication: white noise is fine here (it's a stagger,
 * not a dance move), drawn from its own stream.
 * @param {Dancer} d @param {Floor} floor @param {Vec} out
 */
export function stagger(d, floor, out) {
  if (d.intoxication <= 0) return;
  const rng = floor.rng.steerNoise;
  const s = floor.params.intoxNoise * d.intoxication;
  out.x += s * rng.gaussian();
  out.y += s * rng.gaussian();
}

// ── Conga steering ─────────────────────────────────────────────────────────

/** Smallest signed difference a − b, in −π..π. @param {number} a @param {number} b */
export function angleDiff(a, b) {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

/** Idle bystanders push conga members only weakly: the line has momentum, people step aside. */
const congaWeight = (/** @type {Floor} */ floor) => (/** @type {Dancer} */ o) => (o.state === 'conga' ? 1 : floor.params.crowdYield);

/**
 * Cost of heading along `theta` for a leader: walls and tables within the
 * lookahead (nearer = worse), bodies of any line (own line from the 4th member
 * back, so the leader doesn't steer into their own line when it curls round).
 * @param {Dancer} d @param {Floor} floor @param {number} theta
 */
function headingCost(d, floor, theta) {
  const p = floor.params;
  const r = p.dancerRadius;
  const cx = Math.cos(theta);
  const cy = Math.sin(theta);
  const look = p.leaderLookahead;
  const margin = Math.max(p.wallMargin, p.obstacleMargin);
  let cost = 0;
  for (let t = 0.3; t <= look + 1e-9; t += 0.3) {
    const qx = d.pos.x + cx * t;
    const qy = d.pos.y + cy * t;
    const near = 1 / t; // nearer trouble matters more
    let clear = Math.min(qx, floor.width - qx, qy, floor.height - qy) - r;
    for (const o of floor.obstacles) clear = Math.min(clear, o.signedDistance({ x: qx, y: qy }) - r);
    if (clear < margin) {
      const k = 1 - Math.max(clear, -margin) / margin; // 0 at margin, 2 at −margin
      cost += p.leaderClearanceWeight * near * k * k;
    }
    const target = d.conga?.mergeTarget;
    for (const c of floor.congas) {
      let i = 0;
      for (let m = c.leader; m; m = m.behind, i++) {
        if (c === d.conga && i < 4) continue;
        if (target && (m === target.tail || m === target.tail.ahead || (target.ring && m === target.leader))) continue;
        const dd = Math.hypot(m.pos.x - qx, m.pos.y - qy);
        if (dd < 0.7) cost += p.leaderBodyWeight * near * (1 - dd / 0.7);
      }
    }
  }
  return cost;
}

const CANDIDATES = Array.from({ length: 13 }, (_, i) => ((i - 6) * Math.PI) / 12); // ±90° in 15° steps

/**
 * Leader: low-jitter wander at leaderSpeed, choosing among nearby headings by
 * a lookahead cost (walls, tables, bodies) plus a preference for the wander
 * direction. Merging leaders head for the slot behind their target's tail.
 * Updates the line's steering state (conga.heading, conga.wander) — that's
 * steering memory, not position/velocity, so the two-phase rule still holds.
 * @param {Dancer} d @param {Floor} floor
 */
export function leaderSteering(d, floor) {
  const p = floor.params;
  const c = /** @type {import('./conga.js').Conga} */ (d.conga);
  const f = d.force;

  let speed = p.leaderSpeed;
  if (c.status === 'forming') speed *= p.formingSpeedFactor;

  // What the leader would like to do, ignoring obstacles.
  let desired;
  if (c.mergeTarget?.tail) {
    const t = c.mergeTarget.tail;
    const slot = mergeSlot(c.mergeTarget, d, p);
    desired = Math.atan2(slot.y - d.pos.y, slot.x - d.pos.x);
    speed = Math.min(p.leaderSpeed * p.mergeSpeedBoost, p.maxSpeedConga);
    // Arrive: near the slot, match the target tail's speed plus a closing speed
    // proportional to the distance left (never just the tail's speed, or the gap never closes).
    const dist = Math.hypot(slot.x - d.pos.x, slot.y - d.pos.y);
    const tailSpeed = Math.hypot(t.vel.x, t.vel.y);
    speed = Math.min(speed, tailSpeed + p.arriveGain * 0.5 * dist);
    // Facing away from the slot: mostly turn round rather than stride further
    // away (full speed at ≤ 90° off, down to mergeTurnSpeedMin when facing directly away).
    const off = Math.cos(angleDiff(desired, c.heading));
    if (off < 0) speed *= 1 + (1 - p.mergeTurnSpeedMin) * off;
  } else if (c.route) {
    // Scripted route (scenarios): head for the current waypoint, advance when close.
    let w = c.route[c.routeIndex];
    if (Math.hypot(w.x - d.pos.x, w.y - d.pos.y) < 0.6) {
      c.routeIndex = (c.routeIndex + 1) % c.route.length;
      w = c.route[c.routeIndex];
    }
    desired = Math.atan2(w.y - d.pos.y, w.x - d.pos.x);
  } else {
    c.wander += p.wanderRate * Math.sqrt(DT) * floor.rng.steerNoise.gaussian();
    desired = serpentineHeading(c, d, floor) ?? c.wander;
  }

  // Pick the cheapest heading near the current one.
  let best = c.heading;
  let bestCost = Infinity;
  for (const off of CANDIDATES) {
    const theta = c.heading + off;
    const cost = headingCost(d, floor, theta) + p.leaderTurnWeight * (1 - Math.cos(angleDiff(theta, desired)));
    if (cost < bestCost) {
      bestCost = cost;
      best = theta;
    }
  }
  // Turn toward it at a limited rate.
  const maxTurn = p.leaderTurnRate * DT;
  const turn = Math.max(-maxTurn, Math.min(maxTurn, angleDiff(best, c.heading)));
  c.heading += turn;
  // Let the wander heading follow avoidance, so the leader doesn't keep fighting a wall.
  if (!c.mergeTarget) c.wander += angleDiff(c.heading, c.wander) * (1 - Math.exp(-1.5 * DT));

  f.x += (Math.cos(c.heading) * speed - d.vel.x) * p.leaderSteerGain;
  f.y += (Math.sin(c.heading) * speed - d.vel.y) * p.leaderSteerGain;
  separate(d, floor, f, congaWeight(floor));
  walls(d, floor, f);
  obstacles(d, floor, f);
  stagger(d, floor, f);
}

/** Length of a line along its body (sum of link lengths), m. @param {import('./conga.js').Conga} c */
export function bodyLength(c) {
  let L = 0;
  for (let m = c.leader.behind; m; m = m.behind) {
    const a = /** @type {Dancer} */ (m.ahead);
    L += Math.hypot(m.pos.x - a.pos.x, m.pos.y - a.pos.y);
  }
  return L;
}

/**
 * Closed raster circuit for serpentine packing: an even number of lanes
 * across the floor, alternating direction, then a return corridor up the
 * right-hand side back to the first lane. Because it's a simple closed loop
 * (≈ 60 m on the default floor, far longer than any line), a line following it
 * never has to cross its own body. A plain back-and-forth sweep that reverses
 * at the floor's edge does (measured: 3× the link crossings of wandering).
 * @param {Floor} floor
 * @returns {{x: number, y: number}[]}
 */
export function rasterCircuit(floor) {
  const p = floor.params;
  const m = 1.1; // keep lanes off the walls
  const corridor = floor.width - m;
  const x0 = m + 0.3;
  const x1 = corridor - 1.5 * p.serpentineLaneSpacing; // U-turn bulges stay well clear of the corridor
  let lanes = Math.floor((floor.height - 2 * m) / p.serpentineLaneSpacing) + 1;
  if (lanes % 2) lanes--; // even, so the last lane ends on the corridor side
  lanes = Math.max(2, lanes);
  const dy = (floor.height - 2 * m) / (lanes - 1);
  const pts = [];
  for (let k = 0; k < lanes; k++) {
    const y = m + k * dy;
    const west = k % 2 === 0;
    const [a, b] = west ? [x1, x0] : [x0, x1];
    // Intermediate points keep the leader on the lane over long stretches.
    for (let i = 0; i <= 4; i++) pts.push({ x: a + ((b - a) * i) / 4, y });
  }
  // Return corridor, bottom to top.
  const yTop = m;
  const yBot = m + (lanes - 1) * dy;
  for (let i = 0; i <= 4; i++) pts.push({ x: corridor, y: yBot + ((yTop - yBot) * i) / 4 });
  return pts;
}

/**
 * Serpentine packing: when a line is long relative to the floor (body length
 * > serpentineFraction × perimeter), the leader stops wandering and follows a
 * raster circuit of lanes, folding the line into less space. Tables are still
 * avoided by the lookahead cost, so lanes bend round them. Returns the desired
 * heading, or null when not active (then the leader wanders as usual).
 * @param {import('./conga.js').Conga} c @param {Dancer} d @param {Floor} floor
 * @returns {number | null}
 */
export function serpentineHeading(c, d, floor) {
  const p = floor.params;
  const lane = c.lane;
  const long = p.serpentineEnabled && bodyLength(c) > p.serpentineFraction * 2 * (floor.width + floor.height);
  if (!long) {
    lane.active = false;
    return null;
  }
  if (!lane.active) {
    lane.active = true;
    let pts = rasterCircuit(floor);
    // Join the circuit at the nearest waypoint, going whichever way suits the current heading.
    let best = 0;
    let bestD = Infinity;
    pts.forEach((w, i) => {
      const dd = Math.hypot(w.x - d.pos.x, w.y - d.pos.y);
      if (dd < bestD) {
        bestD = dd;
        best = i;
      }
    });
    const next = pts[(best + 1) % pts.length];
    const fwd = Math.cos(Math.atan2(next.y - pts[best].y, next.x - pts[best].x) - c.heading);
    if (fwd < 0) {
      pts = pts.reverse();
      best = pts.length - 1 - best;
    }
    lane.route = pts;
    lane.index = (best + 1) % pts.length;
  }
  let w = lane.route[lane.index];
  if (Math.hypot(w.x - d.pos.x, w.y - d.pos.y) < 0.7) {
    lane.index = (lane.index + 1) % lane.route.length;
    w = lane.route[lane.index];
  }
  return Math.atan2(w.y - d.pos.y, w.x - d.pos.x);
}

/**
 * Where a merging leader aims: congaGap behind the target line's tail, along
 * the direction from the person ahead of that tail to the tail.
 * @param {import('./conga.js').Conga} target @param {Dancer} leader @param {Params} p
 */
export function mergeSlot(target, leader, p) {
  const t = target.tail;
  const a = t.ahead ?? t;
  let dx = t.pos.x - a.pos.x;
  let dy = t.pos.y - a.pos.y;
  let l = Math.hypot(dx, dy);
  if (l < 1e-6) {
    dx = -Math.cos(t.heading);
    dy = -Math.sin(t.heading);
    l = 1;
  }
  const gap = leader.congaGap(p);
  return { x: t.pos.x + (dx / l) * gap, y: t.pos.y + (dy / l) * gap };
}

const trailPt = { x: 0, y: 0 };

/**
 * Follower: damped spring toward congaGap behind the person ahead (chase),
 * plus a weak pull toward the trail. The chase gives lag, overshoot and
 * compression; the trail pull keeps the line's shape through turns.
 *
 * Trail target: the point congaGap behind the person ahead's trail position,
 * but never more than trailLookahead ahead of this follower's own trail
 * position. When spacing is normal those are the same point. When stretched,
 * the first one sits right behind the person ahead — pulling toward it is the
 * same as chasing in a straight line. The lookahead keeps the target on the
 * path just in front of the follower, so they retrace the leader's route.
 *
 * Blocked by a table (straight line to the person ahead passes through one):
 * the trail pull rises to trailPullBlocked AND the chase spring is aimed at
 * the trail target rather than through the table. Without the second part a
 * stretched follower is dragged straight into the table (measured: pressed
 * against it ~1.5 s per pass in the blocked test), because a stretched chase
 * spring is several times stronger than any trail pull.
 * @param {Dancer} d @param {Floor} floor
 */
export function followerSteering(d, floor) {
  const p = floor.params;
  const a = /** @type {Dancer} */ (d.chaseTarget);
  const c = /** @type {import('./conga.js').Conga} */ (d.conga);
  const f = d.force;
  const gap = d.congaGap(p);
  // A ring's head holds the tail, who is at the far end of the trail: no trail
  // pull for them (chase only), or they'd be pulled back round the ring.
  const ringHead = !d.ahead;
  // ...and while a line merges in, the head drops back to make room for it.
  const gapHere = ringHead && c.makingRoom ? gap + p.ringMakeRoomGap : gap;

  let blocked = false;
  for (const o of floor.obstacles) {
    if (o.intersectsSegment(d.pos, a.pos, p.dancerRadius * 0.5)) {
      blocked = true;
      break;
    }
  }
  d.blocked = blocked;

  const targetS = Math.min(a.trailS - gap, d.trailS + p.trailLookahead);
  c.trail.pointAt(targetS, trailPt);

  let dx = d.pos.x - a.pos.x;
  let dy = d.pos.y - a.pos.y;
  const dist = Math.hypot(dx, dy);
  // Direction the chase spring pulls along (unit vector away from where it pulls to).
  let ux = dist > 1e-9 ? dx / dist : 0;
  let uy = dist > 1e-9 ? dy / dist : 0;
  if (blocked && !ringHead) {
    const tx = d.pos.x - trailPt.x;
    const ty = d.pos.y - trailPt.y;
    const tl = Math.hypot(tx, ty);
    if (tl > 1e-6) {
      ux = tx / tl;
      uy = ty / tl;
    }
  }
  const k = p.chaseStiffness;
  f.x += -k * (dist - gapHere) * ux;
  f.y += -k * (dist - gapHere) * uy;
  // Damping on velocity relative to the person ahead, split into the part along
  // the line (closing/opening speed — this is what keeps spacing stable down a
  // long line) and the sideways part (damped less: copying the person ahead's
  // sideways motion on a curve makes you cut inside and bunch up).
  const rvx = d.vel.x - a.vel.x;
  const rvy = d.vel.y - a.vel.y;
  const along = rvx * ux + rvy * uy;
  const cl = p.chaseDamping;
  const cs = p.chaseDamping * p.chaseDampingLateral;
  f.x += -cl * along * ux - cs * (rvx - along * ux);
  f.y += -cl * along * uy - cs * (rvy - along * uy);

  const w = ringHead ? 0 : blocked ? p.trailPullBlocked : p.trailPullWeight;
  f.x += w * k * (trailPt.x - d.pos.x);
  f.y += w * k * (trailPt.y - d.pos.y);

  if (c.ring) {
    // Rings: ease toward a circle of the line's own size (or the biggest
    // ellipse that fits the room), placed inside the room. Keeps it circulating
    // instead of spiralling in on itself, and off the walls and corners.
    const rx = d.pos.x - c.ringCentre.x;
    const ry = d.pos.y - c.ringCentre.y;
    const rl = Math.hypot(rx, ry);
    if (rl > 1e-6) {
      const tx = c.ringCentre.x + (c.ringRx * rx) / rl;
      const ty = c.ringCentre.y + (c.ringRy * ry) / rl;
      f.x += p.ringShapeStiffness * (tx - d.pos.x);
      f.y += p.ringShapeStiffness * (ty - d.pos.y);
    }
    // Shift the whole ring toward where it fits. The pull above only moves
    // each member to the nearest point of the circle, so a ring bunched up
    // against a wall would otherwise just sit on that side of it.
    f.x += p.ringShapeStiffness * (c.ringCentre.x - c.ringCentroid.x);
    f.y += p.ringShapeStiffness * (c.ringCentre.y - c.ringCentroid.y);
  }

  separate(d, floor, f, congaWeight(floor));
  walls(d, floor, f);
  obstacles(d, floor, f);
  stagger(d, floor, f);
}
