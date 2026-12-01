// The leader's path: a polyline with cumulative arc length.
//
// Points are stored oldest (tail end) → newest (leader end), so arc length s
// increases toward the leader. Followers each hold a `trailS` and steer weakly
// toward the point a congaGap behind the person ahead's s.
//
// Arc lengths are absolute within one Trail; slice() and append() build new
// coordinates, after which every member's trailS must be re-projected.

/** @typedef {import('./vec.js').Vec} Vec */

export class Trail {
  constructor() {
    /** @type {number[]} */ this.xs = [];
    /** @type {number[]} */ this.ys = [];
    /** @type {number[]} cumulative arc length, non-decreasing */ this.ss = [];
  }

  /** @param {Vec[]} points oldest first @param {number} [s0] arc length of the first point */
  static fromPoints(points, s0 = 0) {
    const t = new Trail();
    for (const p of points) t.push(p.x, p.y, s0);
    return t;
  }

  get length() {
    return this.xs.length;
  }

  get firstS() {
    return this.ss.length ? this.ss[0] : 0;
  }

  get lastS() {
    return this.ss.length ? this.ss[this.ss.length - 1] : 0;
  }

  /** Append a point at the newest end. Zero-length steps are skipped. @param {number} x @param {number} y @param {number} [s0] s for the very first point */
  push(x, y, s0 = 0) {
    const n = this.xs.length;
    if (n === 0) {
      this.xs.push(x);
      this.ys.push(y);
      this.ss.push(s0);
      return;
    }
    const d = Math.hypot(x - this.xs[n - 1], y - this.ys[n - 1]);
    if (d <= 1e-9) return;
    this.xs.push(x);
    this.ys.push(y);
    this.ss.push(this.ss[n - 1] + d);
  }

  /**
   * Record the leader's position if it has moved at least `spacing` since the
   * last sample (sampling by distance, not by tick, so a slow leader doesn't
   * pile up points). Returns the leader's s (last sample s + distance beyond it).
   * @param {Vec} pos @param {number} spacing
   */
  sampleLeader(pos, spacing) {
    const n = this.xs.length;
    if (n === 0) {
      this.push(pos.x, pos.y);
      return 0;
    }
    const d = Math.hypot(pos.x - this.xs[n - 1], pos.y - this.ys[n - 1]);
    if (d >= spacing) {
      this.push(pos.x, pos.y);
      return this.lastS;
    }
    return this.lastS + d;
  }

  /** Largest index i with ss[i] ≤ s (clamped to [0, n−1]). @param {number} s */
  indexAt(s) {
    const ss = this.ss;
    let lo = 0;
    let hi = ss.length - 1;
    if (hi <= 0 || s <= ss[0]) return 0;
    if (s >= ss[hi]) return hi;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (ss[mid] <= s) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  /** Position at arc length s, clamped to the ends. @param {number} s @param {Vec} [out] */
  pointAt(s, out = { x: 0, y: 0 }) {
    const n = this.xs.length;
    if (n === 0) {
      out.x = 0;
      out.y = 0;
      return out;
    }
    const i = this.indexAt(s);
    if (i >= n - 1 || s <= this.ss[0]) {
      const j = s <= this.ss[0] ? 0 : n - 1;
      out.x = this.xs[j];
      out.y = this.ys[j];
      return out;
    }
    const seg = this.ss[i + 1] - this.ss[i];
    const t = seg > 0 ? (s - this.ss[i]) / seg : 0;
    out.x = this.xs[i] + (this.xs[i + 1] - this.xs[i]) * t;
    out.y = this.ys[i] + (this.ys[i + 1] - this.ys[i]) * t;
    return out;
  }

  /** Unit tangent (direction of travel) at s. @param {number} s @param {Vec} [out] */
  tangentAt(s, out = { x: 1, y: 0 }) {
    const n = this.xs.length;
    if (n < 2) return out;
    const i = Math.min(this.indexAt(s), n - 2);
    const dx = this.xs[i + 1] - this.xs[i];
    const dy = this.ys[i + 1] - this.ys[i];
    const l = Math.hypot(dx, dy);
    if (l > 0) {
      out.x = dx / l;
      out.y = dy / l;
    }
    return out;
  }

  /**
   * Nearest arc length to pos, searching only from hintS − back to hintS + window.
   * Local on purpose: where a kinked line passes close to itself, a global
   * nearest-point search would snap a follower onto the wrong loop. Per-step
   * tracking uses a small `back`: followers move forward along the trail, and
   * a symmetric window lets a follower slide back, step by step, onto an older
   * stretch of a path that doubled back near itself (seen in testing: trailS
   * ran 1.5 m backwards while the follower moved forwards).
   * @param {Vec} pos @param {number} hintS @param {number} [window] metres searched ahead of the hint
   * @param {number} [back] metres searched behind the hint (defaults to window)
   */
  project(pos, hintS, window = 1.0, back = window) {
    const n = this.xs.length;
    if (n === 0) return 0;
    if (n === 1) return this.ss[0];
    const i0 = Math.max(0, this.indexAt(hintS - back));
    const i1 = Math.min(n - 2, this.indexAt(hintS + window));
    let bestS = this.ss[i0];
    let bestD = Infinity;
    for (let i = i0; i <= i1; i++) {
      const ax = this.xs[i];
      const ay = this.ys[i];
      const dx = this.xs[i + 1] - ax;
      const dy = this.ys[i + 1] - ay;
      const l2 = dx * dx + dy * dy;
      let t = l2 > 0 ? ((pos.x - ax) * dx + (pos.y - ay) * dy) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = ax + dx * t - pos.x;
      const py = ay + dy * t - pos.y;
      const d2 = px * px + py * py;
      if (d2 < bestD) {
        bestD = d2;
        bestS = this.ss[i] + (this.ss[i + 1] - this.ss[i]) * t;
      }
    }
    return bestS;
  }

  /**
   * Drop points older than s (keeping one interpolated point at s). Batched:
   * only splices once there's a worthwhile amount to remove.
   * @param {number} s @param {number} [minBatch]
   */
  pruneBefore(s, minBatch = 32) {
    const i = this.indexAt(s);
    if (i < minBatch || i >= this.xs.length - 1) return;
    const p = this.pointAt(s);
    this.xs.splice(0, i + 1, p.x);
    this.ys.splice(0, i + 1, p.y);
    this.ss.splice(0, i + 1, s);
  }

  /** Cut exactly at s, keeping only the newer part (no batching). @param {number} s */
  cutBefore(s) {
    if (this.xs.length < 2 || s <= this.ss[0]) return;
    this.pruneBefore(s, 0);
  }

  /** Drop everything newer than s (keeping an interpolated end point at s). Used when a leader is replaced. @param {number} s */
  truncateAfter(s) {
    const n = this.xs.length;
    if (n === 0 || s >= this.ss[n - 1]) return;
    const p = this.pointAt(s);
    const i = this.indexAt(s);
    this.xs.length = i + 1;
    this.ys.length = i + 1;
    this.ss.length = i + 1;
    if (s > this.ss[i]) this.push(p.x, p.y);
  }

  /**
   * New Trail holding [fromS, toS] of this one, re-based so it starts at s = 0.
   * Used by splits: the back part's trail is the stretch it was already following.
   * @param {number} fromS @param {number} toS
   */
  slice(fromS, toS) {
    const t = new Trail();
    if (this.xs.length === 0) return t;
    fromS = Math.max(fromS, this.firstS);
    toS = Math.min(toS, this.lastS);
    if (toS <= fromS) {
      const p = this.pointAt(fromS);
      t.push(p.x, p.y);
      return t;
    }
    const a = this.pointAt(fromS);
    t.push(a.x, a.y);
    for (let i = this.indexAt(fromS) + 1; i < this.xs.length && this.ss[i] < toS; i++) t.push(this.xs[i], this.ys[i]);
    const b = this.pointAt(toS);
    t.push(b.x, b.y);
    return t;
  }

  /**
   * Merge support. `this` is the front line's trail; the joining line follows
   * behind it. The result runs (oldest → newest): other trail, joinPoints
   * (a short connecting segment), then this trail. Arc lengths are rebuilt from 0.
   * In leader-to-tail terms: this trail, a connecting segment, then the other trail.
   * @param {Trail} other @param {Vec[]} [joinPoints]
   */
  append(other, joinPoints = []) {
    const xs = [...this.xs];
    const ys = [...this.ys];
    this.xs = [];
    this.ys = [];
    this.ss = [];
    for (let i = 0; i < other.xs.length; i++) this.push(other.xs[i], other.ys[i]);
    for (const p of joinPoints) this.push(p.x, p.y);
    for (let i = 0; i < xs.length; i++) this.push(xs[i], ys[i]);
    return this;
  }
}
