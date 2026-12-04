// Canvas drawing. The only place pixels exist: the sim is all metres.
// No DOM access at module top level, so computeView() is testable in Node.

import { drawDancer } from './dancerSprite.js';
import { drawDebug, defaultDebugFlags } from './debug.js';
import { isJammed } from '../sim/conga.js';

/** @typedef {import('../sim/floor.js').Floor} Floor */

/**
 * @typedef {object} View
 * @property {number} pixelsPerMetre
 * @property {number} offsetX CSS px from canvas left to floor x = 0
 * @property {number} offsetY CSS px from canvas top to floor y = 0
 */

/**
 * Fit a floor of floorW × floorH metres into a canvas, centred and letterboxed,
 * with `margin` CSS px around it (default none: the floor fills the canvas).
 * @param {number} canvasW CSS px
 * @param {number} canvasH CSS px
 * @param {number} floorW m
 * @param {number} floorH m
 * @param {number} [margin] CSS px
 * @returns {View}
 */
export function computeView(canvasW, canvasH, floorW, floorH, margin = 0) {
  const availW = Math.max(1, canvasW - 2 * margin);
  const availH = Math.max(1, canvasH - 2 * margin);
  const pixelsPerMetre = Math.min(availW / floorW, availH / floorH);
  return {
    pixelsPerMetre,
    offsetX: (canvasW - floorW * pixelsPerMetre) / 2,
    offsetY: (canvasH - floorH * pixelsPerMetre) / 2,
  };
}

const COLOURS = {
  background: '#15151c', // letterbox
  floor: '#2a2833',
  gridMinor: 'rgba(255,255,255,0.05)',
  gridMajor: 'rgba(255,255,255,0.12)',
  border: '#5d5a6b',
  text: '#a9a6b8',
  table: '#4a3f36',
  tableEdge: '#6b5a4c',
  tableSelected: '#c9a26b',
};

export class Renderer {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
    this.cssW = 0;
    this.cssH = 0;
    this.dpr = 1;
    /** @type {View} */
    this.view = { pixelsPerMetre: 1, offsetX: 0, offsetY: 0 };
    /** @type {Record<string, boolean>} */
    this.debug = defaultDebugFlags();
    /** Obstacle highlighted by the editor, if any. */
    this.selectedObstacle = null;
  }

  /** Match the backing store to the canvas's CSS size × devicePixelRatio, so lines stay crisp. */
  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.cssW = rect.width;
    this.cssH = rect.height;
    this.canvas.width = Math.max(1, Math.round(rect.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * this.dpr));
  }

  /** CSS-pixel canvas coordinates → floor metres. @param {number} x @param {number} y */
  toFloor(x, y) {
    const { pixelsPerMetre: ppm, offsetX, offsetY } = this.view;
    return { x: (x - offsetX) / ppm, y: (y - offsetY) / ppm };
  }

  /** @param {Floor} floor */
  draw(floor) {
    const { ctx } = this;
    this.view = computeView(this.cssW, this.cssH, floor.width, floor.height);
    const { pixelsPerMetre: ppm, offsetX, offsetY } = this.view;

    // Draw in CSS px; dpr is folded into the base transform.
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = COLOURS.background;
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    // From here on, units are metres.
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(ppm, ppm);

    ctx.fillStyle = COLOURS.floor;
    ctx.fillRect(0, 0, floor.width, floor.height);
    this.drawGrid(floor);
    this.drawObstacles(floor);
    this.drawLinks(floor);
    for (const d of floor.dancers) drawDancer(ctx, d, floor);
    drawDebug(ctx, floor, this.debug, ppm);

    ctx.lineWidth = 2 / ppm;
    ctx.strokeStyle = COLOURS.border;
    ctx.strokeRect(0, 0, floor.width, floor.height);
    ctx.restore();

    this.drawScaleBar(floor);
  }

  /** 1 m grid, brighter every 5 m. Visual reference only; nothing snaps to it. @param {Floor} floor */
  drawGrid(floor) {
    const { ctx } = this;
    const ppm = this.view.pixelsPerMetre;
    for (const major of [false, true]) {
      ctx.beginPath();
      for (let x = 1; x < floor.width; x++) {
        if ((x % 5 === 0) !== major) continue;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, floor.height);
      }
      for (let y = 1; y < floor.height; y++) {
        if ((y % 5 === 0) !== major) continue;
        ctx.moveTo(0, y);
        ctx.lineTo(floor.width, y);
      }
      ctx.lineWidth = 1 / ppm;
      ctx.strokeStyle = major ? COLOURS.gridMajor : COLOURS.gridMinor;
      ctx.stroke();
    }
  }

  /** Tables, beneath everyone. @param {Floor} floor */
  drawObstacles(floor) {
    const { ctx } = this;
    for (const o of floor.obstacles) {
      ctx.beginPath();
      if (o.kind === 'circle') {
        ctx.arc(o.cx, o.cy, o.r, 0, Math.PI * 2);
      } else {
        ctx.save();
        ctx.translate(o.cx, o.cy);
        ctx.rotate(o.angle);
        ctx.rect(-o.hw, -o.hh, 2 * o.hw, 2 * o.hh);
        ctx.restore();
      }
      ctx.fillStyle = COLOURS.table;
      ctx.fill();
      ctx.lineWidth = (o === this.selectedObstacle ? 3 : 1.5) / this.view.pixelsPerMetre;
      ctx.strokeStyle = o === this.selectedObstacle ? COLOURS.tableSelected : COLOURS.tableEdge;
      ctx.stroke();
    }
  }

  /**
   * Links between adjacent members. Red when jammed; orange when the gap is
   * building toward a split (brighter the closer the split timer is to firing).
   * @param {Floor} floor
   */
  drawLinks(floor) {
    const { ctx } = this;
    const p = floor.params;
    const ppm = this.view.pixelsPerMetre;
    for (const c of floor.congas) {
      // In a ring, the head (c.leader) also holds the tail: draw that link too.
      for (let d = c.ring ? c.leader : c.leader?.behind; d; d = d.behind) {
        const a = /** @type {any} */ (d.chaseTarget);
        const gap = Math.hypot(d.pos.x - a.pos.x, d.pos.y - a.pos.y);
        let colour = c.ring ? 'rgba(220, 30, 30, 0.8)' : `hsla(${c.hue}, 60%, 70%, 0.55)`;
        let width = 2;
        if (this.debug.jams && isJammed(d, gap, p)) {
          colour = 'rgba(255,60,60,0.95)';
          width = 3;
        } else if (gap > p.splitGap * 0.75) {
          const t = Math.min(1, d.gapTimer / p.splitDelay);
          colour = `rgba(255,${Math.round(170 - 90 * t)},40,${0.6 + 0.4 * t})`;
          width = 2 + 2 * t;
        }
        ctx.beginPath();
        ctx.moveTo(a.pos.x, a.pos.y);
        ctx.lineTo(d.pos.x, d.pos.y);
        ctx.lineWidth = width / ppm;
        ctx.strokeStyle = colour;
        ctx.stroke();
      }
    }
  }

  /** 1 m scale bar and floor dimensions, just inside the floor's bottom edge (there's no margin below it). @param {Floor} floor */
  drawScaleBar(floor) {
    const { ctx } = this;
    const { pixelsPerMetre: ppm, offsetX, offsetY } = this.view;
    const x = offsetX + 10;
    const y = offsetY + floor.height * ppm - 10;
    ctx.strokeStyle = COLOURS.text;
    ctx.fillStyle = COLOURS.text;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y - 4);
    ctx.lineTo(x, y);
    ctx.lineTo(x + ppm, y);
    ctx.lineTo(x + ppm, y - 4);
    ctx.stroke();
    ctx.font = '12px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText('1 m', x + ppm + 6, y - 2);
    ctx.textAlign = 'right';
    ctx.fillText(`${floor.width} × ${floor.height} m`, offsetX + floor.width * ppm - 10, y - 2);
    ctx.textAlign = 'left';
  }
}
