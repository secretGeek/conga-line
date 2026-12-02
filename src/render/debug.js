// Debug overlays. Each is independent and toggled from the UI. Drawn in metres.
// Reads sim state only.

import { pairSpace } from '../sim/steering.js';
import { spruikReachOf, isSpruiking } from '../sim/spruiking.js';

/** @typedef {import('../sim/floor.js').Floor} Floor */

export const DEBUG_OPTIONS = /** @type {const} */ ([
  ['velocity', 'velocity vectors'],
  ['separation', 'separation radii'],
  ['home', 'jiggle home anchors'],
  ['reach', 'spruik reach'],
  ['events', 'recruitment events'],
  ['plans', 'join plan labels'],
  ['trail', 'leader trail'],
  ['targets', 'trail targets'],
  ['hash', 'spatial hash cells'],
  ['jams', 'jam links'],
  ['tails', 'tail patience bars'],
  ['merges', 'merge targets'],
  ['lineCount', 'line count'],
]);

/** @returns {Record<string, boolean>} */
export function defaultDebugFlags() {
  return Object.fromEntries(DEBUG_OPTIONS.map(([k]) => [k, k === 'lineCount'])); // only line count on by default
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {Floor} floor
 * @param {Record<string, boolean>} flags
 * @param {number} ppm pixels per metre (for constant-pixel line widths and text)
 */
export function drawDebug(ctx, floor, flags, ppm) {
  const px = 1 / ppm;
  const p = floor.params;

  if (flags.hash) {
    const h = floor.hash;
    ctx.lineWidth = px;
    ctx.strokeStyle = 'rgba(120,200,255,0.12)';
    ctx.beginPath();
    for (let i = 1; i < h.nx; i++) {
      ctx.moveTo(i * h.cellSize, 0);
      ctx.lineTo(i * h.cellSize, floor.height);
    }
    for (let j = 1; j < h.ny; j++) {
      ctx.moveTo(0, j * h.cellSize);
      ctx.lineTo(floor.width, j * h.cellSize);
    }
    ctx.stroke();
  }

  if (flags.trail) {
    for (const c of floor.congas) {
      const t = c.trail;
      if (!t || t.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(t.xs[0], t.ys[0]);
      for (let i = 1; i < t.length; i++) ctx.lineTo(t.xs[i], t.ys[i]);
      ctx.lineWidth = 2 * px;
      ctx.strokeStyle = `hsla(${c.hue}, 80%, 70%, 0.45)`;
      ctx.stroke();
    }
  }

  for (const d of floor.dancers) {
    if (flags.separation) {
      ctx.beginPath();
      ctx.arc(d.pos.x, d.pos.y, p.personalSpaceIdle / 2, 0, Math.PI * 2);
      ctx.lineWidth = px;
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.stroke();
      if (d.ahead) {
        // Conga spacing shown as the radius actually used with the person ahead.
        const R = pairSpace(d, d.ahead, p);
        ctx.beginPath();
        ctx.arc(d.pos.x, d.pos.y, R / 2, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,220,120,0.25)';
        ctx.stroke();
      }
    }
    if (flags.home && (d.state === 'idle' || d.state === 'recruited' || d.state === 'dropout')) {
      ctx.beginPath();
      ctx.moveTo(d.home.x, d.home.y);
      ctx.lineTo(d.pos.x, d.pos.y);
      ctx.lineWidth = px;
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillRect(d.home.x - 1.5 * px, d.home.y - 1.5 * px, 3 * px, 3 * px);
    }
    if (flags.velocity) {
      ctx.beginPath();
      ctx.moveTo(d.pos.x, d.pos.y);
      ctx.lineTo(d.pos.x + d.vel.x * 0.5, d.pos.y + d.vel.y * 0.5); // 0.5 s of travel
      ctx.lineWidth = 1.5 * px;
      ctx.strokeStyle = 'rgba(120,255,160,0.8)';
      ctx.stroke();
    }
    if (flags.reach && isSpruiking(d)) {
      const { reach, tailOnly } = spruikReachOf(d, p);
      ctx.beginPath();
      if (tailOnly) {
        // Tail body-spruik covers behind and the sides: everything outside a 120° front cone.
        ctx.moveTo(d.pos.x, d.pos.y);
        ctx.arc(d.pos.x, d.pos.y, reach, d.heading + Math.PI / 3, d.heading + (5 * Math.PI) / 3);
        ctx.closePath();
      } else {
        ctx.arc(d.pos.x, d.pos.y, reach, 0, Math.PI * 2);
      }
      ctx.lineWidth = px;
      ctx.strokeStyle = 'rgba(255,200,80,0.35)';
      ctx.fillStyle = 'rgba(255,200,80,0.04)';
      ctx.fill();
      ctx.stroke();
    }
    if (flags.targets && d.state === 'conga' && d.ahead && d.conga?.trail) {
      const t = d.conga.trail.pointAt(d.ahead.trailS - d.congaGap(p), { x: 0, y: 0 });
      ctx.beginPath();
      ctx.moveTo(d.pos.x, d.pos.y);
      ctx.lineTo(t.x, t.y);
      ctx.lineWidth = px;
      ctx.strokeStyle = 'rgba(255,120,255,0.7)';
      ctx.stroke();
    }
    if (flags.targets && d.approach) {
      ctx.beginPath();
      ctx.moveTo(d.pos.x, d.pos.y);
      ctx.lineTo(d.approach.after.pos.x, d.approach.after.pos.y);
      ctx.setLineDash([4 * px, 4 * px]);
      ctx.lineWidth = 1.5 * px;
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  if (flags.events && floor.events) {
    for (const ev of floor.events) {
      const age = floor.time - ev.time;
      if (age > 0.8 || age < 0) continue;
      const a = 1 - age / 0.8;
      ctx.beginPath();
      ctx.arc(ev.pos.x, ev.pos.y, 0.25 + age * 0.6, 0, Math.PI * 2);
      // Recruitment pitches are greens: a landed one is bright and thick, a
      // failed one (most of them) a thinner, duller sage green.
      ctx.lineWidth = (ev.type === 'recruit' ? 3 : 2) * px;
      ctx.strokeStyle = ev.type === 'recruit' ? `rgba(80,255,120,${a})` : ev.type === 'spruikFail' ? `rgba(120,170,110,${a * 0.6})` : `rgba(255,255,255,${a})`;
      ctx.stroke();
      if (ev.from) {
        ctx.beginPath();
        ctx.moveTo(ev.from.x, ev.from.y);
        ctx.lineTo(ev.pos.x, ev.pos.y);
        ctx.lineWidth = px;
        ctx.stroke();
      }
    }
  }

  const fontPx = 11;
  ctx.font = `${fontPx * px}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';

  if (flags.plans) {
    for (const d of floor.dancers) {
      if (d.state !== 'recruited' || !d.joinPlan) continue;
      const label = { breakIn: 'break-in', waitForGap: 'gap', waitForTail: 'tail' }[d.joinPlan];
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillText(label, d.pos.x, d.pos.y - p.dancerRadius - 2 * px);
    }
  }

  for (const c of floor.congas) {
    if (flags.tails && c.status === 'active' && c.tail) {
      // tailTime as a bar filling toward the tail's patience limit, plus the line's drop-out streak.
      const t = c.tail;
      const w = 0.5;
      const frac = Math.min(1, t.tailTime / Math.max(1e-6, t.tailPatienceLimit));
      const x = t.pos.x - w / 2;
      const y = t.pos.y + p.dancerRadius + 4 * px;
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(x, y, w, 5 * px);
      ctx.fillStyle = frac > 0.8 ? '#ff6b5a' : '#f0c040';
      ctx.fillRect(x, y, w * frac, 5 * px);
      if (c.dropoutStreak > 0.05) {
        ctx.fillStyle = '#ff9a8a';
        ctx.textBaseline = 'top';
        ctx.fillText(`streak ${c.dropoutStreak.toFixed(1)}`, t.pos.x, y + 6 * px);
        ctx.textBaseline = 'bottom';
      }
    }
    if (flags.merges && c.mergeTarget?.tail) {
      const a = c.leader.pos;
      const b = c.mergeTarget.tail.pos;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.setLineDash([6 * px, 4 * px]);
      ctx.lineWidth = 2 * px;
      ctx.strokeStyle = `hsla(${c.hue}, 90%, 70%, 0.9)`;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = `hsla(${c.hue}, 90%, 75%, 1)`;
      ctx.fillText('merging', a.x, a.y - p.dancerRadius * p.leaderScale - 2 * px);
    }
  }

  // Line count: how many people are in each line, centred on its leader
  // (a would-be leader on their own shows 1).
  if (flags.lineCount) {
    const size = 14 * px;
    ctx.font = `bold ${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3 * px;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.fillStyle = '#fff';
    for (const c of floor.congas) {
      const L = c.leader;
      if (!L) continue;
      const label = String(c.length);
      ctx.strokeText(label, L.pos.x, L.pos.y);
      ctx.fillText(label, L.pos.x, L.pos.y);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
}
