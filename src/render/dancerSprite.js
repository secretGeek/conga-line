// Draws one dancer: a circle body with two straight arms. All units are metres
// (the renderer has already scaled the context). Every animation here is a
// render-only offset: nothing feeds back into the simulation.

/** @typedef {import('../sim/dancer.js').Dancer} Dancer */
/** @typedef {import('../sim/floor.js').Floor} Floor */

import { deriveSeed } from '../sim/rng.js';

// Colour scheme: every dancer's body is their own muted colour (clothes, not
// role), so the crowd reads as individuals. Role is shown only by the outline:
// its colour, thickness and dash. Line identity also shows in the link colour.
const DEATH_MILL_RED = 'hsl(0, 90%, 52%)';
const TAIL_COLOUR = 'hsl(38, 95%, 60%)';
const IDLE_OUTLINE = 'rgba(0, 0, 0, 0.55)';
const DROPOUT_RGB = [110, 150, 210]; // tired blue...
const DROPOUT_END_RGB = [40, 40, 48]; // ...fading to the idle outline's dark

/** @param {number} hue */
export function congaColour(hue, light = 52, sat = 55) {
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

/** Body colour per dancer, cached. Render-only: derived from seed + id by hashing, so it never draws from (or disturbs) the sim's random streams. */
const fillCache = new WeakMap();

/**
 * A dancer's own fill colour: any hue, muted saturation and mid-dark lightness, so
 * bright outlines stand out against it. Same seed gives the same colours.
 * @param {Dancer} d @param {Floor} floor
 */
export function dancerFill(d, floor) {
  let c = fillCache.get(d);
  if (!c) {
    const h = deriveSeed(floor.seed ?? 1, `colour/${d.id}`);
    const hue = h % 360;
    const sat = 28 + ((h >>> 9) % 18); // 28–45%
    const light = 36 + ((h >>> 17) % 13); // 36–48%
    c = `hsl(${hue}, ${sat}%, ${light}%)`;
    fillCache.set(d, c);
  }
  return c;
}

/** Beat phase (in beats) for a dancer, offset per id so the crowd isn't in lockstep. @param {Floor} floor @param {Dancer} d */
function beatPhase(floor, d) {
  const bpm = floor.music?.bpm ?? 120;
  return floor.time * (bpm / 60) + ((d.id * 0.618034) % 1);
}

/**
 * How a dancer's role is drawn. The fill is always their own colour; the
 * outline (colour, width in metres, optional dash) carries the role.
 * @param {Dancer} d @param {Floor} floor
 * @returns {{ fill: string, alpha: number, outline: string, outlineWidth: number, dash: number[] | null }}
 */
export function roleStyle(d, floor) {
  const fill = dancerFill(d, floor);
  const base = { fill, alpha: 1, outline: IDLE_OUTLINE, outlineWidth: 0.015, dash: null };
  switch (d.state) {
    case 'conga': {
      const hue = d.conga?.hue ?? 0;
      // Death-mill (self-merged ring): everyone in it is outlined in red.
      if (d.conga?.ring) return { ...base, outline: DEATH_MILL_RED, outlineWidth: 0.05 };
      // Leader: thickest, brightest ring in the line's colour (and drawn larger).
      if (d.isLeader) return { ...base, outline: congaColour(hue, 72, 95), outlineWidth: 0.065 };
      // Tail: thick amber ring, the same colour as their hip-wiggle mark.
      if (d.isTail) return { ...base, outline: TAIL_COLOUR, outlineWidth: 0.06 };
      // Ordinary member: medium ring in the line's colour.
      return { ...base, outline: congaColour(hue, 62, 70), outlineWidth: 0.035 };
    }
    case 'recruited': {
      // Dashed ring in the colour of the line they're about to join.
      const hue = d.recruitedBy?.conga?.hue ?? 0;
      return { ...base, outline: congaColour(hue, 70, 90), outlineWidth: 0.045, dash: [0.07, 0.045] };
    }
    case 'leaving':
      // Faded, with a thin ring in their old line's colour.
      return { ...base, alpha: 0.45, outline: d.clearingFrom ? congaColour(d.clearingFrom.hue, 62, 50) : IDLE_OUTLINE, outlineWidth: 0.02 };
    case 'dropout': {
      // Tired-blue ring, thinning and fading to the idle outline as resistance wears off.
      const left = Math.max(0, d.recruitResistUntil - floor.time);
      const t = d.recruitResistTotal > 0 ? Math.min(1, left / d.recruitResistTotal) : 0;
      const c = DROPOUT_RGB.map((v, i) => Math.round(DROPOUT_END_RGB[i] + (v - DROPOUT_END_RGB[i]) * t));
      return { ...base, outline: `rgb(${c.join(',')})`, outlineWidth: 0.015 + 0.035 * t };
    }
    default:
      return base;
  }
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {Dancer} d
 * @param {Floor} floor
 */
export function drawDancer(ctx, d, floor) {
  const p = floor.params;
  const style = roleStyle(d, floor);
  const leader = d.isLeader;
  const tail = d.isTail && !leader;
  const r = p.dancerRadius * (leader ? p.leaderScale : 1);
  const beat = beatPhase(floor, d);
  const hx = Math.cos(d.heading);
  const hy = Math.sin(d.heading);
  // Left-hand side normal.
  const sx = -hy;
  const sy = hx;

  // Cosmetic bob: a small forward-back pulse on the beat (energy-scaled for idle).
  const bobAmp = d.state === 'conga' ? 0.012 : 0.008 + 0.012 * floor.energy;
  const bob = bobAmp * Math.sin(beat * 2 * Math.PI);
  let cx = d.pos.x + hx * bob;
  let cy = d.pos.y + hy * bob;
  // Tail body-spruik: lateral sway.
  const sway = tail ? 0.045 * Math.sin(beat * Math.PI) : 0;
  cx += sx * sway;
  cy += sy * sway;

  ctx.globalAlpha = style.alpha;

  // ── Arms ──
  // Leaders always wave (including a would-be leader on their own); members wave during spruik bouts.
  const waving = leader || (d.state === 'conga' && d.spruiking && !tail);
  ctx.lineCap = 'round';
  ctx.lineWidth = 0.045;
  ctx.strokeStyle = style.fill;
  for (const side of [1, -1]) {
    const shx = cx + sx * side * r * 0.9;
    const shy = cy + sy * side * r * 0.9;
    let ax;
    let ay;
    let reach = d.armLength;
    if (waving) {
      // Arms swing between straight out to the side and up-forward, on the beat.
      const swing = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(beat * Math.PI * 2 + (side > 0 ? 0 : Math.PI)));
      const ang = swing * 1.2; // radians from sideways toward forward
      ax = sx * side * Math.cos(ang) + hx * Math.sin(ang);
      ay = sy * side * Math.cos(ang) + hy * Math.sin(ang);
      reach *= 1.1;
    } else if (d.state === 'conga' && d.chaseTarget) {
      // Hands on the hips ahead: forward, angled slightly inward.
      ax = hx - sx * side * 0.12;
      ay = hy - sy * side * 0.12;
      const l = Math.hypot(ax, ay);
      ax /= l;
      ay /= l;
    } else {
      // Relaxed: out to the side, angled back.
      ax = sx * side * 0.55 - hx * 0.84;
      ay = sy * side * 0.55 - hy * 0.84;
      reach *= 0.85;
    }
    ctx.beginPath();
    ctx.moveTo(shx, shy);
    ctx.lineTo(shx + ax * reach, shy + ay * reach);
    ctx.stroke();
  }

  // ── Body ──
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = style.fill;
  ctx.fill();
  ctx.lineWidth = style.outlineWidth;
  ctx.strokeStyle = style.outline;
  if (style.dash) ctx.setLineDash(style.dash);
  ctx.stroke();
  if (style.dash) ctx.setLineDash([]);
  // Facing mark (nose) so heading is readable.
  ctx.beginPath();
  ctx.arc(cx + hx * r * 0.62, cy + hy * r * 0.62, r * 0.22, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fill();

  // Tail hip-wiggle mark: an exaggerated little arc behind them, flipping side on the beat.
  if (tail) {
    const w = Math.sin(beat * Math.PI * 2);
    const bx = cx - hx * (r + 0.07) + sx * w * 0.06;
    const by = cy - hy * (r + 0.07) + sy * w * 0.06;
    ctx.beginPath();
    ctx.arc(bx, by, 0.06, d.heading + Math.PI / 2, d.heading + (3 * Math.PI) / 2);
    ctx.lineWidth = 0.03;
    ctx.strokeStyle = TAIL_COLOUR;
    ctx.stroke();
  }

  ctx.globalAlpha = 1;
}
