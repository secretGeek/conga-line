// Measurements and invariant checks on a running Floor. DOM-free.
//
// Invariant checks are written against the brief's data model now, so each
// milestone that adds dancers / lines / obstacles is checked from day one.

import { isFiniteVec } from './sim/vec.js';

/** @typedef {import('./sim/floor.js').Floor} Floor */

/** Allowed body overlap (m) after position correction before it's an invariant failure. */
export const OVERLAP_TOLERANCE = 0.02;
/** Allowed penetration (m) into walls/tables, for floating-point slack. */
export const BOUNDARY_TOLERANCE = 1e-6;

const STATES = ['idle', 'recruited', 'conga', 'leaving', 'dropout'];

const nearScratch = /** @type {any[]} */ ([]);

/**
 * Body overlaps: count of pairs deeper than the tolerance, and the worst depth.
 * Uses the floor's spatial hash (rebuilt here: positions changed since the step's own build).
 * @param {Floor} floor
 */
export function measureOverlaps(floor) {
  const minDist = 2 * floor.params.dancerRadius;
  let count = 0;
  let worst = 0;
  if (floor.hash && floor.dancers.every((d) => isFiniteVec(d.pos))) {
    floor.hash.build(floor.dancers);
    for (const a of floor.dancers) {
      for (const b of floor.hash.neighbours(a.pos, minDist, nearScratch)) {
        if (b.id <= a.id) continue;
        const depth = minDist - Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y);
        if (depth > OVERLAP_TOLERANCE) count++;
        if (depth > worst) worst = depth;
      }
    }
  } else {
    // Fallback for hand-built floors in tests (or NaN positions the hash can't bin).
    const ds = floor.dancers;
    for (let i = 0; i < ds.length; i++) {
      for (let j = i + 1; j < ds.length; j++) {
        const depth = minDist - Math.hypot(ds[i].pos.x - ds[j].pos.x, ds[i].pos.y - ds[j].pos.y);
        if (depth > OVERLAP_TOLERANCE) count++;
        if (depth > worst) worst = depth;
      }
    }
  }
  return { count, worstDepth: worst };
}

/**
 * Idle motion: mean distance from home and mean speed, over idle dancers.
 * @param {Floor} floor
 */
export function measureMotion(floor) {
  /** @type {Record<string, {n: number, speed: number}>} */
  const byState = {};
  let n = 0;
  let exc = 0;
  for (const d of floor.dancers) {
    const s = (byState[d.state] ??= { n: 0, speed: 0 });
    s.n++;
    s.speed += Math.hypot(d.vel.x, d.vel.y);
    if (d.state === 'idle') {
      n++;
      exc += Math.hypot(d.pos.x - d.home.x, d.pos.y - d.home.y);
    }
  }
  /** @type {Record<string, number>} */
  const meanSpeed = {};
  for (const [k, v] of Object.entries(byState)) meanSpeed[k] = v.speed / v.n;
  return { idleExcursion: n ? exc / n : 0, meanSpeed };
}

/**
 * Follower deviation from the trail: mean and max distance between each
 * follower and the trail point at their own trailS. Also counts followers
 * whose body is closer to a table than its own radius would allow if they'd
 * cut straight through (a corner-cutting symptom: centre within 0.05 m of
 * the minimum allowed distance means they're pressed against the table).
 * @param {Floor} floor
 */
export function measureTrailDeviation(floor) {
  let n = 0;
  let sum = 0;
  let max = 0;
  let pressed = 0;
  const pt = { x: 0, y: 0 };
  const r = floor.params.dancerRadius;
  for (const c of floor.congas) {
    if (c.status !== 'active') continue;
    for (let d = c.leader.behind; d; d = d.behind) {
      c.trail.pointAt(d.trailS, pt);
      const dev = Math.hypot(d.pos.x - pt.x, d.pos.y - pt.y);
      n++;
      sum += dev;
      if (dev > max) max = dev;
      for (const o of floor.obstacles) if (o.signedDistance(d.pos) < r + 0.02) pressed++;
    }
  }
  return { mean: n ? sum / n : 0, max, pressedAgainstTables: pressed, crossings: countLinkCrossings(floor) };
}

/**
 * Tangling: number of pairs of non-adjacent links (within or between lines)
 * that cross each other. A healthy line can curl, but links shouldn't cross.
 * @param {Floor} floor
 */
export function countLinkCrossings(floor) {
  /** @type {[any, any][]} */
  const links = [];
  for (const c of floor.congas) for (let d = c.leader?.behind; d; d = d.behind) links.push([d.ahead, d]);
  let n = 0;
  for (let i = 0; i < links.length; i++) {
    const [a, b] = links[i];
    for (let j = i + 1; j < links.length; j++) {
      const [c, d] = links[j];
      if (a === c || a === d || b === c || b === d) continue; // share a dancer
      if (segmentsCross(a.pos, b.pos, c.pos, d.pos)) n++;
    }
  }
  return n;
}

/** Proper intersection of segments pq and rs. */
function segmentsCross(p, q, r, s) {
  const o = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = o(p, q, r);
  const d2 = o(p, q, s);
  const d3 = o(r, s, p);
  const d4 = o(r, s, q);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/**
 * Snapshot of everything worth printing. Grows with each milestone.
 * @param {Floor} floor
 */
export function measure(floor) {
  /** @type {Record<string, number>} */
  const byState = Object.fromEntries(STATES.map((s) => [s, 0]));
  for (const d of floor.dancers) byState[d.state] = (byState[d.state] ?? 0) + 1;

  const active = floor.congas.filter((c) => c.status === 'active');
  const lengths = active.map((c) => c.length);
  let longestGap = 0;
  for (const c of active) for (const g of c.gaps()) longestGap = Math.max(longestGap, g.gap);
  /** @type {Record<string, number>} */
  const waiting = { breakIn: 0, waitForGap: 0, waitForTail: 0 };
  for (const d of floor.dancers) if (d.state === 'recruited' && d.joinPlan) waiting[d.joinPlan]++;
  return {
    step: floor.stepCount,
    time: floor.time,
    energy: floor.energy,
    energyTarget: floor.energyTarget,
    song: floor.params.energyMode === 'manual' ? null : { name: floor.music.name, bpm: floor.music.bpm, energy: floor.music.energy },
    dancers: floor.dancers.length,
    byState,
    waiting,
    congas: {
      forming: floor.congas.length - active.length,
      active: active.length,
      lengths,
      longest: lengths.length ? Math.max(...lengths) : 0,
      jamIndex: active.map((c) => c.jamIndex),
      longestGap,
      dropoutStreaks: active.map((c) => c.dropoutStreak),
    },
    counters: structuredClone(floor.counters),
    trailDeviation: measureTrailDeviation(floor),
    overlaps: measureOverlaps(floor),
    motion: measureMotion(floor),
  };
}

/**
 * Check every invariant. Returns a list of human-readable violations (empty = all good).
 * @param {Floor} floor
 * @returns {string[]}
 */
export function checkInvariants(floor) {
  /** @type {string[]} */
  const errors = [];
  const r = floor.params.dancerRadius;

  // ── Dancers: finite, inside the floor, outside tables, valid state ──────
  for (const d of floor.dancers) {
    if (!isFiniteVec(d.pos)) errors.push(`dancer ${d.id}: non-finite pos`);
    if (!isFiniteVec(d.vel)) errors.push(`dancer ${d.id}: non-finite vel`);
    if (!STATES.includes(d.state)) errors.push(`dancer ${d.id}: unknown state "${d.state}"`);

    const t = BOUNDARY_TOLERANCE;
    if (d.pos.x < r - t || d.pos.x > floor.width - r + t || d.pos.y < r - t || d.pos.y > floor.height - r + t) {
      errors.push(`dancer ${d.id}: outside floor at (${d.pos.x.toFixed(3)}, ${d.pos.y.toFixed(3)})`);
    }
    for (const o of floor.obstacles) {
      // Body must not penetrate the table: centre at least r from its surface.
      if (o.signedDistance(d.pos) < r - BOUNDARY_TOLERANCE) {
        errors.push(`dancer ${d.id}: inside obstacle ${o.id ?? '?'}`);
      }
    }

    if (d.state === 'conga' && !d.conga) errors.push(`dancer ${d.id}: state conga but no line`);
    if (d.state !== 'conga' && d.conga) errors.push(`dancer ${d.id}: state ${d.state} but still in a line`);
  }

  // ── Body overlaps ────────────────────────────────────────────────────────
  const ov = measureOverlaps(floor);
  if (ov.count > 0) {
    errors.push(`${ov.count} body overlap(s) deeper than ${OVERLAP_TOLERANCE} m (worst ${ov.worstDepth.toFixed(3)} m)`);
  }

  // ── Lines: linked-list integrity, membership, status ─────────────────────
  /** @type {Map<any, any>} dancer → the conga that walked to them */
  const seenIn = new Map();
  for (const c of floor.congas) {
    const tag = `conga ${c.id ?? '?'}`;
    if (!c.leader) {
      errors.push(`${tag}: no leader`);
      continue;
    }
    if (c.leader.ahead !== null) errors.push(`${tag}: leader.ahead is not null`);
    if (c.tail && c.tail.behind !== null) errors.push(`${tag}: tail.behind is not null`);

    let n = 0;
    let prev = null;
    let d = c.leader;
    while (d) {
      n++;
      if (n > floor.dancers.length + 1) {
        errors.push(`${tag}: cycle in linked list`);
        break;
      }
      if (d.ahead !== prev) errors.push(`${tag}: dancer ${d.id}.ahead disagrees with list order`);
      if (d.conga !== c) errors.push(`${tag}: dancer ${d.id}.conga points elsewhere`);
      if (d.state !== 'conga') errors.push(`${tag}: member ${d.id} has state ${d.state}`);
      if (seenIn.has(d)) errors.push(`dancer ${d.id}: in more than one line`);
      seenIn.set(d, c);
      prev = d;
      d = d.behind;
    }
    if (prev !== c.tail) errors.push(`${tag}: walking from leader doesn't end at tail`);
    if (n !== c.length) errors.push(`${tag}: length ${c.length} but ${n} members`);
    if (n === 1 && c.status !== 'forming') errors.push(`${tag}: length 1 but status ${c.status}`);
    // Trail must cover the line: from (at or behind) the tail's s up to the leader.
    const t = c.trail;
    if (!t || t.length === 0) errors.push(`${tag}: no trail`);
    else if (c.status === 'active') {
      if (c.tail.trailS < t.firstS - 1e-6) errors.push(`${tag}: tail is behind the start of the trail`);
      const n = t.length;
      const lead = Math.hypot(c.leader.pos.x - t.xs[n - 1], c.leader.pos.y - t.ys[n - 1]);
      if (lead > 2 * floor.params.trailSampleSpacing + 0.05) errors.push(`${tag}: trail end is ${lead.toFixed(3)} m from the leader`);
      for (let m = c.leader.behind; m; m = m.behind) {
        if (!Number.isFinite(m.trailS)) errors.push(`${tag}: member ${m.id} has non-finite trailS`);
      }
    }
  }
  for (const d of floor.dancers) {
    if (d.state === 'conga' && d.conga && !seenIn.has(d)) {
      errors.push(`dancer ${d.id}: state conga but not reachable from its line's leader`);
    }
  }

  return errors;
}
