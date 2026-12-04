// Force accumulation, integration and hard position correction.
//
// Two-phase update: computeForces() reads a frozen snapshot (nobody moves while
// forces are computed), then integrate() moves everyone at once.

import * as steer from './steering.js';
import { approachSteering } from './joining.js';
import { clearingSteering } from './leaving.js';

/** @typedef {import('./dancer.js').Dancer} Dancer */
/** @typedef {import('./floor.js').Floor} Floor */

/**
 * Per-role steering. Roles added by later behaviours (recruit approach,
 * clearing away from a line) register here, keeping physics.js small.
 * @type {Record<string, (d: Dancer, floor: Floor) => void>}
 */
export const roleSteering = {
  leader: steer.leaderSteering,
  follower: steer.followerSteering,
  approach: approachSteering,
  clearing: clearingSteering,
};

/** Idle-style steering: jiggle on the spot, keep personal space, avoid walls and tables. @param {Dancer} d @param {Floor} floor */
export function idleSteering(d, floor) {
  const f = d.force;
  steer.jiggle(d, floor, f);
  steer.separate(d, floor, f);
  steer.walls(d, floor, f);
  steer.obstacles(d, floor, f);
  steer.stagger(d, floor, f);
}

/** @param {Dancer} d @param {Floor} floor */
function steeringFor(d, floor) {
  return roleSteering[roleOf(d)] ?? idleSteering;
}

/**
 * Which steering role a dancer is in this step.
 * @param {Dancer} d
 * @returns {string}
 */
export function roleOf(d) {
  if (d.state === 'conga') return d.isLeader ? 'leader' : 'follower';
  if (d.clearingFrom) return 'clearing';
  if (d.state === 'recruited' && d.approach) return 'approach';
  return 'idle';
}

/** Phase 1: compute every dancer's force from the same snapshot. @param {Floor} floor */
export function computeForces(floor) {
  // Ring geometry from the same snapshot as everything else: centroid, and the
  // radius of a circle whose circumference is the members' rest gaps.
  for (const c of floor.congas) {
    if (!c.ring) continue;
    let x = 0;
    let y = 0;
    let circ = 0;
    for (const m of c.members()) {
      x += m.pos.x;
      y += m.pos.y;
      circ += m.congaGap(floor.params);
    }
    // The circle the ring is pulled toward must fit inside the room (clear of
    // the walls by wallMargin). Its centre is the ring's own centroid, shifted
    // in from the walls as needed, so a ring that drifted into a corner is
    // drawn back out. A ring too big for any circle in the room gets the
    // largest ellipse that fits instead, and folds to take up the rest.
    const p = floor.params;
    const R = circ / (2 * Math.PI);
    const m = p.wallMargin;
    c.ringRadius = R;
    c.ringRx = Math.min(R, floor.width / 2 - m);
    c.ringRy = Math.min(R, floor.height / 2 - m);
    const clamp = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
    c.ringCentroid.x = x / c.length;
    c.ringCentroid.y = y / c.length;
    c.ringCentre.x = clamp(x / c.length, c.ringRx + m, floor.width - c.ringRx - m);
    c.ringCentre.y = clamp(y / c.length, c.ringRy + m, floor.height - c.ringRy - m);
  }
  for (const d of floor.dancers) {
    d.force.x = 0;
    d.force.y = 0;
    steeringFor(d, floor)(d, floor);
  }
}

/** Speed and force limits for a dancer's current role. @param {Dancer} d @param {Floor} floor */
export function limitsFor(d, floor) {
  const p = floor.params;
  const role = roleOf(d);
  let maxSpeed = p.maxSpeedIdle;
  let maxForce = p.maxForce;
  if (role === 'leader' || role === 'follower') maxSpeed = p.maxSpeedConga;
  else if (role === 'approach') {
    maxSpeed = p.maxSpeedConga * p.approachSpeedFactor;
    maxForce = p.approachForce;
  }
  if (floor.time < d.speedCapUntil) maxSpeed = Math.min(maxSpeed, d.speedCap);
  return { maxSpeed, maxForce };
}

/**
 * Phase 2: semi-implicit Euler. Clamp force, update velocity, clamp speed, move.
 * Also relaxes idle dancers' `home` toward where jostling has pushed them.
 * @param {Floor} floor @param {number} dt
 */
export function integrate(floor, dt) {
  const p = floor.params;
  for (const d of floor.dancers) {
    const { maxSpeed, maxForce } = limitsFor(d, floor);
    let fx = d.force.x;
    let fy = d.force.y;
    const fl = Math.hypot(fx, fy);
    if (fl > maxForce) {
      fx *= maxForce / fl;
      fy *= maxForce / fl;
    }
    d.vel.x += fx * dt;
    d.vel.y += fy * dt;
    const sp = Math.hypot(d.vel.x, d.vel.y);
    if (sp > maxSpeed) {
      d.vel.x *= maxSpeed / sp;
      d.vel.y *= maxSpeed / sp;
    }
    d.pos.x += d.vel.x * dt;
    d.pos.y += d.vel.y * dt;

    const role = roleOf(d);
    if (role === 'leader' || role === 'follower') {
      // Face the person ahead (followers) or the direction of travel (leader), turning smoothly.
      let want = d.heading;
      const a = d.chaseTarget;
      if (a) want = Math.atan2(a.pos.y - d.pos.y, a.pos.x - d.pos.x);
      else if (sp > 0.05) want = Math.atan2(d.vel.y, d.vel.x);
      d.heading += steer.angleDiff(want, d.heading) * Math.min(1, 8 * dt);
    } else if (role === 'idle') {
      // Jostled dancers let their anchor drift to where they've been pushed,
      // so the crowd makes room instead of springing back. Unjostled dancers
      // keep their home: otherwise jiggle alone would random-walk them away.
      const j = Math.min(1, d.jostle / (0.3 * p.separationForce));
      const k = p.homeRelax * dt * j;
      d.home.x += (d.pos.x - d.home.x) * k;
      d.home.y += (d.pos.y - d.home.y) * k;
      d.heading = d.facing + d.jigHeading;
    }
  }
}

const near = /** @type {Dancer[]} */ ([]);

/**
 * Hard constraints, after integration: separate overlapping bodies (equal and
 * opposite pushes, several passes), then walls, then tables, then walls again
 * (a table push can't leave anyone outside the floor because the default
 * layouts keep tables either flush with a wall or ≥ one body width from it).
 * @param {Floor} floor
 */
export function correctPositions(floor) {
  const p = floor.params;
  const r = p.dancerRadius;
  const minD = 2 * r;
  for (let pass = 0; pass < p.correctionIterations; pass++) {
    floor.hash.build(floor.dancers);
    for (const a of floor.dancers) {
      floor.hash.neighbours(a.pos, minD, near);
      for (const b of near) {
        if (b.id <= a.id) continue; // each pair once, lower id first: deterministic
        let dx = b.pos.x - a.pos.x;
        let dy = b.pos.y - a.pos.y;
        const dist = Math.hypot(dx, dy);
        if (dist >= minD) continue;
        if (dist > 1e-9) {
          dx /= dist;
          dy /= dist;
        } else {
          const ang = (a.id * 2.399963229728653) % (2 * Math.PI);
          dx = Math.cos(ang);
          dy = Math.sin(ang);
        }
        const push = (minD - dist) / 2;
        a.pos.x -= dx * push;
        a.pos.y -= dy * push;
        b.pos.x += dx * push;
        b.pos.y += dy * push;
      }
    }
  }
  let tablePushes = 0;
  for (const d of floor.dancers) {
    clampToFloor(d, floor);
    for (const o of floor.obstacles) {
      if (o.pushOut(d.pos, r)) {
        tablePushes++;
        // Kill the velocity component into the table, so they don't keep pressing.
        const n = o.normalAt(d.pos);
        const vn = d.vel.x * n.x + d.vel.y * n.y;
        if (vn < 0) {
          d.vel.x -= vn * n.x;
          d.vel.y -= vn * n.y;
        }
      }
    }
    clampToFloor(d, floor);
  }
  floor.stepStats.tablePushes = tablePushes;
}

/** @param {Dancer} d @param {Floor} floor */
function clampToFloor(d, floor) {
  const r = floor.params.dancerRadius;
  if (d.pos.x < r) { d.pos.x = r; if (d.vel.x < 0) d.vel.x = 0; }
  if (d.pos.x > floor.width - r) { d.pos.x = floor.width - r; if (d.vel.x > 0) d.vel.x = 0; }
  if (d.pos.y < r) { d.pos.y = r; if (d.vel.y < 0) d.vel.y = 0; }
  if (d.pos.y > floor.height - r) { d.pos.y = floor.height - r; if (d.vel.y > 0) d.vel.y = 0; }
}
