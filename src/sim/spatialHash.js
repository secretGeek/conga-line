// Uniform-grid neighbour lookup. Purely an acceleration structure: it never
// affects motion, only which pairs get looked at.
//
// Determinism: dancers are inserted in array order (which is id order), and
// cells are scanned in a fixed row-major order, so neighbours() always returns
// the same dancers in the same order for the same positions.

/** @typedef {import('./dancer.js').Dancer} Dancer */
/** @typedef {import('./vec.js').Vec} Vec */

export class SpatialHash {
  /**
   * @param {number} width m
   * @param {number} height m
   * @param {number} cellSize m (≈ the common short-range query radius)
   */
  constructor(width, height, cellSize) {
    this.cellSize = cellSize;
    this.nx = Math.max(1, Math.ceil(width / cellSize));
    this.ny = Math.max(1, Math.ceil(height / cellSize));
    /** @type {Dancer[][]} */
    this.cells = Array.from({ length: this.nx * this.ny }, () => []);
  }

  /** @param {number} x */
  cx(x) {
    const i = Math.floor(x / this.cellSize);
    return i < 0 ? 0 : i >= this.nx ? this.nx - 1 : i;
  }

  /** @param {number} y */
  cy(y) {
    const i = Math.floor(y / this.cellSize);
    return i < 0 ? 0 : i >= this.ny ? this.ny - 1 : i;
  }

  /** Rebuild from scratch (called every step; cheap). @param {readonly Dancer[]} dancers */
  build(dancers) {
    for (const c of this.cells) c.length = 0;
    for (const d of dancers) this.cells[this.cy(d.pos.y) * this.nx + this.cx(d.pos.x)].push(d);
  }

  /**
   * All dancers within r of pos (including one at pos itself — callers skip self).
   * @param {Vec} pos
   * @param {number} r
   * @param {Dancer[]} [out] reused to avoid allocation
   * @returns {Dancer[]}
   */
  neighbours(pos, r, out = []) {
    out.length = 0;
    const r2 = r * r;
    const x0 = this.cx(pos.x - r);
    const x1 = this.cx(pos.x + r);
    const y0 = this.cy(pos.y - r);
    const y1 = this.cy(pos.y + r);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        for (const d of this.cells[y * this.nx + x]) {
          const dx = d.pos.x - pos.x;
          const dy = d.pos.y - pos.y;
          if (dx * dx + dy * dy <= r2) out.push(d);
        }
      }
    }
    return out;
  }
}
