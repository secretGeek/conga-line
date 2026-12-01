// Click an idle dancer to make them a would-be leader. Works running or paused:
// it's an action on the world, not a parameter change, and it is logged in the
// change log at the current step (between steps), so the run stays replayable.
// The table editor takes priority over clicks while it's switched on.

/** @typedef {import('./controls.js').App} App */
/** @typedef {import('../sim/dancer.js').Dancer} Dancer */

/** Extra click slop around a body (m), so small dancers are easy to hit. */
const PICK_SLOP = 0.1;

export class LeaderPicker {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {App & { editor?: { active: boolean, enabled: boolean } }} app
   * @param {{ before?: () => void, after?: (msg: string) => void }} [hooks]
   *   before: runs first (main.js applies pending paused changes, so they log before the click);
   *   after: runs on success with a message to show.
   */
  constructor(canvas, app, hooks = {}) {
    this.canvas = canvas;
    this.app = app;
    this.hooks = hooks;
    canvas.addEventListener('pointerdown', (e) => this.#down(e));
    canvas.addEventListener('pointermove', (e) => this.#hover(e));
  }

  get #editing() {
    return !!this.app.editor?.enabled;
  }

  /** @param {PointerEvent} e */
  #floorPoint(e) {
    const rect = this.canvas.getBoundingClientRect();
    return this.app.renderer.toFloor(e.clientX - rect.left, e.clientY - rect.top);
  }

  /**
   * The dancer under a floor point who could lead, or null. Nearest wins.
   * @param {{ x: number, y: number }} pt
   * @returns {Dancer | null}
   */
  pick(pt) {
    const f = this.app.floor;
    const reach = f.params.dancerRadius + PICK_SLOP;
    let best = null;
    let bestD = reach * reach;
    for (const d of f.dancers) {
      const dx = d.pos.x - pt.x;
      const dy = d.pos.y - pt.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD) {
        bestD = d2;
        best = d;
      }
    }
    // Only the nearest body counts: clicking a line member next to an idle dancer does nothing.
    return best && f.canLead(best) ? best : null;
  }

  /** @param {PointerEvent} e */
  #down(e) {
    if (this.#editing || e.button !== 0) return;
    const d = this.pick(this.#floorPoint(e));
    if (!d) return;
    this.hooks.before?.();
    const c = this.app.floor.startCongaWith(d.id);
    if (c) this.hooks.after?.(`Dancer ${d.id} is starting a conga`);
  }

  /** Pointer cursor over a dancer who could lead. @param {PointerEvent} e */
  #hover(e) {
    if (this.#editing) return;
    this.canvas.style.cursor = this.pick(this.#floorPoint(e)) ? 'pointer' : '';
  }
}
