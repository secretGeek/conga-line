// Simple drag-to-place table editor. Only active while paused and switched on.
// Every finished edit (drop, add, rotate, delete) is applied with
// floor.setObstacles(), which logs it in the change log so the run stays
// replayable, and is remembered for the next Reset.

/** @typedef {import('./controls.js').App} App */

/** @param {any[]} json @param {number} w @param {number} h */
function clampAll(json, w, h) {
  for (const o of json) {
    const ext = o.kind === 'circle' ? o.r : Math.hypot(o.hw, o.hh);
    o.cx = Math.min(w - ext * 0.5, Math.max(ext * 0.5, o.cx));
    o.cy = Math.min(h - ext * 0.5, Math.max(ext * 0.5, o.cy));
  }
  return json;
}

export class TableEditor {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {App & { layout: any[] | null }} app
   * @param {() => void} onChange called after each committed edit
   */
  constructor(canvas, app, onChange) {
    this.canvas = canvas;
    this.app = app;
    this.onChange = onChange;
    this.enabled = false;
    /** Index of the selected obstacle in floor.obstacles, or -1. */
    this.selected = -1;
    /** @type {{ dx: number, dy: number } | null} */
    this.drag = null;

    canvas.addEventListener('pointerdown', (e) => this.#down(e));
    canvas.addEventListener('pointermove', (e) => this.#move(e));
    canvas.addEventListener('pointerup', (e) => this.#up(e));
    window.addEventListener('keydown', (e) => {
      if (this.active && (e.key === 'Delete' || e.key === 'Backspace') && this.selected >= 0) {
        e.preventDefault();
        this.remove();
      }
    });
  }

  get active() {
    return this.enabled && !this.app.running;
  }

  /** @param {boolean} on */
  setEnabled(on) {
    this.enabled = on;
    if (!on) this.select(-1);
    this.canvas.style.cursor = on ? 'crosshair' : '';
  }

  /** @param {number} i */
  select(i) {
    this.selected = i;
    this.app.renderer.selectedObstacle = i >= 0 ? this.app.floor.obstacles[i] : null;
  }

  /** @param {PointerEvent} e */
  #floorPoint(e) {
    const rect = this.canvas.getBoundingClientRect();
    return this.app.renderer.toFloor(e.clientX - rect.left, e.clientY - rect.top);
  }

  /** @param {PointerEvent} e */
  #down(e) {
    if (!this.active) return;
    const pt = this.#floorPoint(e);
    const obs = this.app.floor.obstacles;
    let hit = -1;
    for (let i = obs.length - 1; i >= 0; i--) {
      if (obs[i].signedDistance(pt) < 0.05) {
        hit = i;
        break;
      }
    }
    this.select(hit);
    if (hit >= 0) {
      this.drag = { dx: obs[hit].cx - pt.x, dy: obs[hit].cy - pt.y };
      this.canvas.setPointerCapture(e.pointerId);
    }
  }

  /** @param {PointerEvent} e */
  #move(e) {
    if (!this.active || !this.drag || this.selected < 0) return;
    const pt = this.#floorPoint(e);
    // Live preview only; committed (and logged) on release.
    this.app.floor.obstacles[this.selected].moveTo(pt.x + this.drag.dx, pt.y + this.drag.dy);
  }

  /** @param {PointerEvent} e */
  #up(e) {
    if (!this.drag) return;
    this.drag = null;
    this.canvas.releasePointerCapture(e.pointerId);
    this.commit(this.app.floor.obstacles.map((o) => o.toJSON()));
  }

  /** Apply a layout to the floor (logged) and remember it for Reset. @param {any[]} json */
  commit(json) {
    const f = this.app.floor;
    clampAll(json, f.width, f.height);
    f.setObstacles(json);
    this.app.layout = structuredClone(json);
    this.select(Math.min(this.selected, f.obstacles.length - 1));
    this.onChange();
  }

  /** @param {'circle' | 'rect'} kind */
  add(kind) {
    if (!this.active) return;
    const f = this.app.floor;
    const json = f.obstacles.map((o) => o.toJSON());
    json.push(kind === 'circle' ? { kind, cx: f.width / 2, cy: f.height / 2, r: 0.5, label: 'table' } : { kind, cx: f.width / 2, cy: f.height / 2, hw: 1.0, hh: 0.35, angle: 0, label: 'long table' });
    this.selected = json.length - 1;
    this.commit(json);
  }

  rotate() {
    if (!this.active || this.selected < 0) return;
    const json = this.app.floor.obstacles.map((o) => o.toJSON());
    const o = json[this.selected];
    if (o.kind !== 'rect') return;
    o.angle = (o.angle ?? 0) + Math.PI / 12;
    this.commit(json);
  }

  remove() {
    if (!this.active || this.selected < 0) return;
    const json = this.app.floor.obstacles.map((o) => o.toJSON());
    json.splice(this.selected, 1);
    this.selected = -1;
    this.commit(json);
  }
}
