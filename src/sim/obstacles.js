// Static obstacles: round tables / pillars (circles) and long tables, the bar,
// the DJ booth (rectangles, optionally rotated).
//
// Common interface:
//   signedDistance(p)      < 0 inside, > 0 outside (m)
//   closestPoint(p, out)   nearest point on the boundary
//   normalAt(p, out)       outward unit normal for the boundary point nearest p
//   pushOut(p, minDist)    move p (in place) so signedDistance(p) ≥ minDist
//   intersectsSegment(a, b, pad)  line-of-sight test, with optional padding
//   toJSON()               for saving layouts

/** @typedef {import('./vec.js').Vec} Vec */

export class CircleObstacle {
  /** @param {number} cx @param {number} cy @param {number} r @param {string} [label] */
  constructor(cx, cy, r, label = 'table') {
    this.kind = /** @type {const} */ ('circle');
    this.cx = cx;
    this.cy = cy;
    this.r = r;
    this.label = label;
    this.id = 0;
  }

  /** @param {Vec} p */
  signedDistance(p) {
    return Math.hypot(p.x - this.cx, p.y - this.cy) - this.r;
  }

  /** @param {Vec} p @param {Vec} [out] */
  normalAt(p, out = { x: 0, y: 0 }) {
    const dx = p.x - this.cx;
    const dy = p.y - this.cy;
    const l = Math.hypot(dx, dy);
    if (l > 1e-9) {
      out.x = dx / l;
      out.y = dy / l;
    } else {
      out.x = 1;
      out.y = 0;
    }
    return out;
  }

  /** @param {Vec} p @param {Vec} [out] */
  closestPoint(p, out = { x: 0, y: 0 }) {
    this.normalAt(p, out);
    out.x = this.cx + out.x * this.r;
    out.y = this.cy + out.y * this.r;
    return out;
  }

  /** @param {Vec} p @param {number} minDist */
  pushOut(p, minDist) {
    if (this.signedDistance(p) >= minDist) return false;
    const n = this.normalAt(p);
    p.x = this.cx + n.x * (this.r + minDist);
    p.y = this.cy + n.y * (this.r + minDist);
    return true;
  }

  /** True if segment ab passes within pad of the circle. @param {Vec} a @param {Vec} b @param {number} [pad] */
  intersectsSegment(a, b, pad = 0) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((this.cx - a.x) * dx + (this.cy - a.y) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(a.x + dx * t - this.cx, a.y + dy * t - this.cy) <= this.r + pad;
  }

  /** Move the centre (editor). @param {number} x @param {number} y */
  moveTo(x, y) {
    this.cx = x;
    this.cy = y;
  }

  toJSON() {
    return { kind: 'circle', cx: this.cx, cy: this.cy, r: this.r, label: this.label };
  }
}

export class RectObstacle {
  /**
   * @param {number} cx centre x @param {number} cy centre y
   * @param {number} hw half width (local x) @param {number} hh half height (local y)
   * @param {number} [angle] rotation (rad, anticlockwise) @param {string} [label]
   */
  constructor(cx, cy, hw, hh, angle = 0, label = 'table') {
    this.kind = /** @type {const} */ ('rect');
    this.cx = cx;
    this.cy = cy;
    this.hw = hw;
    this.hh = hh;
    this.angle = angle;
    this.label = label;
    this.id = 0;
    this.cos = Math.cos(angle);
    this.sin = Math.sin(angle);
  }

  /** World → local (rect axis-aligned at origin). @param {Vec} p */
  #toLocal(p) {
    const dx = p.x - this.cx;
    const dy = p.y - this.cy;
    return { x: dx * this.cos + dy * this.sin, y: -dx * this.sin + dy * this.cos };
  }

  /** Local → world, for a direction (no translation). @param {number} x @param {number} y @param {Vec} out */
  #dirToWorld(x, y, out) {
    out.x = x * this.cos - y * this.sin;
    out.y = x * this.sin + y * this.cos;
    return out;
  }

  /** Local → world point. @param {number} x @param {number} y @param {Vec} out */
  #toWorld(x, y, out) {
    this.#dirToWorld(x, y, out);
    out.x += this.cx;
    out.y += this.cy;
    return out;
  }

  /** @param {Vec} p */
  signedDistance(p) {
    const q = this.#toLocal(p);
    const dx = Math.abs(q.x) - this.hw;
    const dy = Math.abs(q.y) - this.hh;
    const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
    const inside = Math.min(Math.max(dx, dy), 0);
    return outside + inside;
  }

  /** Nearest boundary point, and the outward normal there, in local coords. @param {Vec} q */
  #localClosest(q) {
    const dx = Math.abs(q.x) - this.hw;
    const dy = Math.abs(q.y) - this.hh;
    const sx = q.x >= 0 ? 1 : -1;
    const sy = q.y >= 0 ? 1 : -1;
    if (dx > 0 || dy > 0) {
      // Outside: clamp onto the box; normal points from there to q (rounded corners).
      const px = Math.max(-this.hw, Math.min(this.hw, q.x));
      const py = Math.max(-this.hh, Math.min(this.hh, q.y));
      const nx = q.x - px;
      const ny = q.y - py;
      const l = Math.hypot(nx, ny);
      return { px, py, nx: nx / l, ny: ny / l };
    }
    // Inside: nearest edge wins.
    if (dx > dy) return { px: sx * this.hw, py: q.y, nx: sx, ny: 0 };
    return { px: q.x, py: sy * this.hh, nx: 0, ny: sy };
  }

  /** @param {Vec} p @param {Vec} [out] */
  closestPoint(p, out = { x: 0, y: 0 }) {
    const c = this.#localClosest(this.#toLocal(p));
    return this.#toWorld(c.px, c.py, out);
  }

  /** @param {Vec} p @param {Vec} [out] */
  normalAt(p, out = { x: 0, y: 0 }) {
    const c = this.#localClosest(this.#toLocal(p));
    return this.#dirToWorld(c.nx, c.ny, out);
  }

  /** @param {Vec} p @param {number} minDist */
  pushOut(p, minDist) {
    if (this.signedDistance(p) >= minDist) return false;
    const c = this.#localClosest(this.#toLocal(p));
    // From the nearest boundary point, step out along the normal. For an edge
    // point that lands exactly minDist away; for a corner, the normal is radial.
    const w = this.#toWorld(c.px + c.nx * minDist, c.py + c.ny * minDist, { x: 0, y: 0 });
    p.x = w.x;
    p.y = w.y;
    return true;
  }

  /**
   * Segment vs box expanded by pad (slab test in local coords). Treating the
   * padded shape as a bigger box (square corners) errs on the side of "blocked".
   * @param {Vec} a @param {Vec} b @param {number} [pad]
   */
  intersectsSegment(a, b, pad = 0) {
    const la = this.#toLocal(a);
    const lb = this.#toLocal(b);
    const hw = this.hw + pad;
    const hh = this.hh + pad;
    let t0 = 0;
    let t1 = 1;
    const d = { x: lb.x - la.x, y: lb.y - la.y };
    for (const [o, dir, h] of [
      [la.x, d.x, hw],
      [la.y, d.y, hh],
    ]) {
      if (Math.abs(dir) < 1e-12) {
        if (o < -h || o > h) return false;
      } else {
        let ta = (-h - o) / dir;
        let tb = (h - o) / dir;
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta);
        t1 = Math.min(t1, tb);
        if (t0 > t1) return false;
      }
    }
    return true;
  }

  /** @param {number} x @param {number} y */
  moveTo(x, y) {
    this.cx = x;
    this.cy = y;
  }

  toJSON() {
    return { kind: 'rect', cx: this.cx, cy: this.cy, hw: this.hw, hh: this.hh, angle: this.angle, label: this.label };
  }
}

/** @typedef {CircleObstacle | RectObstacle} Obstacle */

/**
 * Rebuild obstacles from saved JSON.
 * @param {any[]} list
 * @returns {Obstacle[]}
 */
export function obstaclesFromJSON(list) {
  return list.map((o, i) => {
    const ob =
      o.kind === 'circle'
        ? new CircleObstacle(o.cx, o.cy, o.r, o.label)
        : new RectObstacle(o.cx, o.cy, o.hw, o.hh, o.angle ?? 0, o.label);
    ob.id = i + 1;
    return ob;
  });
}

/**
 * The default 14 × 10 m layout. Tables are either flush with a wall or leave
 * at least ~0.6 m (more than one body) between them and the wall, so position
 * correction can never wedge someone between a wall and a table.
 */
export function defaultLayout(width = 14, height = 10) {
  // Designed for the 14 × 10 m floor. On other floor sizes (e.g. the 9 × 12 m
  // portrait floor on phones) table centres scale with the floor; sizes don't.
  const sx = width / 14;
  const sy = height / 10;
  return obstaclesFromJSON(
    [
      { kind: 'rect', cx: 7, cy: 0.4, hw: 2.5, hh: 0.4, label: 'bar' }, // flush with the top wall
      { kind: 'rect', cx: 7, cy: 9.6, hw: 1.0, hh: 0.4, label: 'DJ booth' }, // flush with the bottom wall
      { kind: 'circle', cx: 2.2, cy: 2.4, r: 0.5 },
      { kind: 'circle', cx: 11.8, cy: 2.4, r: 0.5 },
      { kind: 'circle', cx: 2.2, cy: 7.6, r: 0.5 },
      { kind: 'circle', cx: 11.8, cy: 7.6, r: 0.5 },
      { kind: 'rect', cx: 7, cy: 5.6, hw: 1.0, hh: 0.35, angle: 0.35, label: 'long table' },
    ].map((o) => ({
      ...o,
      cx: o.cx * sx,
      // Keep the bar and DJ booth flush with their walls.
      cy: o.label === 'bar' ? o.cy : o.label === 'DJ booth' ? height - (10 - o.cy) : o.cy * sy,
    })),
  );
}
