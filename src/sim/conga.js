// A conga line: doubly linked list of Dancers (leader → tail) plus the leader's trail.
//
// These methods only do list surgery and keep `conga`, `state`, `length`,
// `leader`, `tail` consistent. Policy (tail patience, streaks, who goes idle)
// lives in the Floor and the behaviour modules.

import { Trail } from './trail.js';
import { congaGapMin } from './dancer.js';

/** @typedef {import('./dancer.js').Dancer} Dancer */
/** @typedef {import('../params.js').Params} Params */

/**
 * Jammed: gap in the lowest jamFraction of the squeeze room between bodies
 * touching and this follower's own rest gap. (Relative to the squeeze room,
 * because a plain fraction of congaGap could sit below body contact and never trigger.)
 * @param {Dancer} follower @param {number} gap @param {Params} p
 */
export function isJammed(follower, gap, p) {
  const min = congaGapMin(p);
  return gap < min + p.jamFraction * (follower.congaGap(p) - min);
}

export class Conga {
  /**
   * A new line of one: a would-be leader (status 'forming').
   * @param {number} id
   * @param {Dancer} leader
   * @param {number} time
   * @param {'formation' | 'split' | 'scenario' | 'manual'} origin
   */
  constructor(id, leader, time, origin) {
    this.id = id;
    /** @type {'forming' | 'active'} */
    this.status = 'forming';
    this.leader = leader;
    this.tail = leader;
    this.length = 1;
    this.trail = new Trail();
    this.trail.push(leader.pos.x, leader.pos.y);
    this.createdAt = time;
    this.origin = origin;
    this.hue = (id * 137.508 + 20) % 360; // golden-angle hues: neighbouring ids look different
    this.jamIndex = 0;
    this.dropoutStreak = 0;
    /** @type {Conga | null} line whose tail this line's leader is heading for */
    this.mergeTarget = null;
    /** Seconds the merge target's tail has been continuously out of sight. */
    this.mergeLostFor = 0;
    /** ids of lines currently in sight (so the merge decision is made once per sighting) */
    this.sighted = new Set();
    this.dissolving = false;
    /**
     * Closed ring (self-merge): the leader has hold of their own tail. The list
     * stays leader → tail internally; the leader becomes the ring's "head", who
     * chases the tail like any follower and keeps laying the trail. Nobody is
     * leader or tail in a ring (isLeader/isTail are false).
     */
    this.ring = false;
    /** Ring centre and target radius, refreshed each step before forces. */
    this.ringCentre = { x: 0, y: 0 };
    this.ringRadius = 0;
    /** Semi-axes of the shape the ring is pulled toward (a circle unless it's too big for the room). */
    this.ringRx = 0;
    /** Where the ring's members actually are on average (ringCentre is where they should be). */
    this.ringCentroid = { x: 0, y: 0 };
    this.ringRy = 0;
    /** A line merging into this ring is close: the head drops back to make room. */
    this.makingRoom = false;
    /** The dancer the Floor last set up as tail (to detect tail changes). @type {Dancer | null} */
    this.knownTail = null;
    /** Leader steering state: current travel heading and the wander heading it drifts toward. */
    this.heading = leader.heading;
    this.wander = leader.heading;
    /** Optional scripted waypoint loop for the leader (scenarios only). @type {{x: number, y: number}[] | null} */
    this.route = null;
    this.routeIndex = 0;
    /** Serpentine lane state (milestone 11). */
    /** @type {{ active: boolean, route: {x: number, y: number}[], index: number }} */
    this.lane = { active: false, route: [], index: 0 };

    leader.conga = this;
    leader.state = 'conga';
    leader.ahead = null;
    leader.behind = null;
    leader.trailS = 0;
  }

  /** Members from leader to tail. */
  *members() {
    for (let d = this.leader; d; d = d.behind) yield d;
  }

  /** @param {Dancer} d */
  #adopt(d) {
    d.conga = this;
    d.state = 'conga';
    d.gapTimer = 0;
  }

  /** Join at the back. @param {Dancer} d */
  appendTail(d) {
    const t = this.tail;
    t.behind = d;
    d.ahead = t;
    d.behind = null;
    this.tail = d;
    this.length++;
    this.#adopt(d);
  }

  /** Break-in: O(1) splice of d between `existing` and the one behind them. @param {Dancer} existing @param {Dancer} d */
  insertAfter(existing, d) {
    if (existing === this.tail) {
      this.appendTail(d);
      return;
    }
    const b = /** @type {Dancer} */ (existing.behind);
    existing.behind = d;
    d.ahead = existing;
    d.behind = b;
    b.ahead = d;
    b.gapTimer = 0;
    this.length++;
    this.#adopt(d);
  }

  /**
   * Splice d out. If d led, the next member is promoted and the trail is cut
   * back to them (the old leader's last few steps aren't part of the new path).
   * Leaves d with conga = null; the caller sets d's new state.
   * @param {Dancer} d
   */
  remove(d) {
    const a = d.ahead;
    const b = d.behind;
    if (a) a.behind = b;
    if (b) {
      b.ahead = a;
      b.gapTimer = 0;
    }
    if (this.leader === d) {
      this.leader = /** @type {Dancer} */ (b);
      if (b) {
        // The new leader's path starts where they actually are (followers sit a little off the trail).
        this.trail.truncateAfter(b.trailS);
        this.trail.push(b.pos.x, b.pos.y);
        this.heading = Math.atan2(b.vel.y, b.vel.x);
        this.wander = this.heading;
      }
    }
    if (this.tail === d) this.tail = /** @type {Dancer} */ (a);
    this.length--;
    d.conga = null;
    d.ahead = null;
    d.behind = null;
    d.spruiking = false;
  }

  /** Leader leaves: the next member takes over. Returns the old leader (now detached). */
  promoteLeader() {
    const old = this.leader;
    this.remove(old);
    this.mergeTarget = null;
    this.sighted.clear();
    return old;
  }

  /** Break the line up entirely. Returns the former members; caller sets their states. */
  dissolve() {
    const out = [...this.members()];
    for (const d of out) {
      d.conga = null;
      d.ahead = null;
      d.behind = null;
      d.spruiking = false;
    }
    this.leader = /** @type {any} */ (null);
    this.tail = /** @type {any} */ (null);
    this.length = 0;
    this.mergeTarget = null;
    return out;
  }

  /** Adjacent pairs and their current spacing, leader first. */
  gaps() {
    /** @type {{ ahead: Dancer, behind: Dancer, gap: number }[]} */
    const out = [];
    for (let d = this.leader.behind; d; d = d.behind) {
      const a = /** @type {Dancer} */ (d.ahead);
      out.push({ ahead: a, behind: d, gap: Math.hypot(d.pos.x - a.pos.x, d.pos.y - a.pos.y) });
    }
    return out;
  }

  /**
   * Split behind d. Returns a new Conga led by d.behind (status active if it has
   * ≥ 2 members, otherwise forming-shaped with length 1 for the caller to dissolve).
   * The new line's trail is the stretch of this trail it was already following.
   * @param {Dancer} d @param {number} newId @param {number} time @param {number} pruneMargin
   */
  splitAfter(d, newId, time, pruneMargin) {
    const newLeader = /** @type {Dancer} */ (d.behind);
    const second = newLeader.behind; // the constructor below resets newLeader's links
    const oldTail = this.tail;
    d.behind = null;
    newLeader.ahead = null;
    this.tail = d;

    const back = new Conga(newId, newLeader, time, 'split');
    newLeader.behind = second;
    newLeader.gapTimer = 0;
    back.trail = this.trail.slice(oldTail.trailS - pruneMargin, newLeader.trailS);
    back.trail.push(newLeader.pos.x, newLeader.pos.y);
    back.heading = Math.atan2(newLeader.vel.y, newLeader.vel.x);
    back.wander = back.heading;
    // Hand the rest of the chain to the new line.
    let n = 1;
    for (let m = newLeader.behind; m; m = m.behind) {
      m.conga = back;
      n++;
    }
    back.tail = oldTail;
    back.length = n;
    back.status = n >= 2 ? 'active' : 'forming';
    this.length -= n;
    return back;
  }

  /**
   * Attach the whole of `other` behind this line's tail. The combined trail is
   * this trail, a connecting segment from our tail back to their leader, then
   * their trail. `other` is left empty.
   * @param {Conga} other
   */
  absorb(other) {
    const oldTail = this.tail;
    const theirLeader = other.leader;
    // Cut our trail at our tail so the connector starts exactly where the tail is.
    this.trail.cutBefore(oldTail.trailS);
    this.trail.append(other.trail, [theirLeader.pos, oldTail.pos]);

    oldTail.behind = theirLeader;
    theirLeader.ahead = oldTail;
    theirLeader.gapTimer = 0;
    for (const m of other.members()) m.conga = this;
    this.tail = other.tail;
    this.length += other.length;
    this.status = 'active';

    other.leader = /** @type {any} */ (null);
    other.tail = /** @type {any} */ (null);
    other.length = 0;
    other.mergeTarget = null;
  }

  /**
   * Re-project every member's trailS onto the current trail. Each member uses
   * the person ahead's s minus a rest gap as the hint, so the local search
   * finds the right stretch even on a kinked line.
   * @param {Params} p
   */
  reproject(p) {
    const t = this.trail;
    const L = this.leader;
    if (!L) return;
    const n = t.length;
    L.trailS = n ? t.lastS + Math.hypot(L.pos.x - t.xs[n - 1], L.pos.y - t.ys[n - 1]) : 0;
    for (let d = L.behind; d; d = d.behind) {
      const a = /** @type {Dancer} */ (d.ahead);
      d.trailS = t.project(d.pos, a.trailS - d.congaGap(p), 1.5);
    }
  }
}
