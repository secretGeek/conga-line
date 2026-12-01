import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Trail } from '../src/sim/trail.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

/** L-shaped trail: (0,0) → (4,0) → (4,3), sampled every 0.05 m. */
function lTrail() {
  const t = new Trail();
  for (let x = 0; x <= 4 + 1e-9; x += 0.05) t.push(x, 0);
  for (let y = 0.05; y <= 3 + 1e-9; y += 0.05) t.push(4, y);
  return t;
}

test('arc length accumulates; pointAt interpolates and clamps', () => {
  const t = lTrail();
  close(t.firstS, 0);
  close(t.lastS, 7, 1e-6);
  const p = t.pointAt(2.025);
  close(p.x, 2.025, 1e-6);
  close(p.y, 0);
  const q = t.pointAt(5.5);
  close(q.x, 4, 1e-6);
  close(q.y, 1.5, 1e-6);
  assert.deepEqual(t.pointAt(-3), { x: 0, y: 0 });
  close(t.pointAt(99).y, 3, 1e-6);
});

test('sampleLeader samples by distance, not by call', () => {
  const t = new Trail();
  t.sampleLeader({ x: 0, y: 0 }, 0.05);
  for (let i = 1; i <= 100; i++) t.sampleLeader({ x: i * 0.001, y: 0 }, 0.05); // 10 cm in 1 mm steps
  assert.equal(t.length, 3); // start + 2 samples
  const s = t.sampleLeader({ x: 0.13, y: 0 }, 0.05);
  close(s, t.lastS + 0.03, 1e-9); // leader's s is beyond the last sample
});

test('project finds the nearest point, but only near the hint', () => {
  const t = lTrail();
  close(t.project({ x: 1.3, y: 0.2 }, 1.2), 1.3, 1e-9);
  close(t.project({ x: 4.3, y: 2.0 }, 6.1), 6.0, 1e-9);
  // A point near the corner region but with a hint far up the second leg stays local.
  const s = t.project({ x: 3.5, y: 0.1 }, 6.5, 1.0);
  assert.ok(s >= 5.5 - 1e-9, `snapped to ${s}`);
});

test('a looped trail: project with a hint does not jump to the other loop', () => {
  // Spiral-ish: a circle of radius 1 traversed twice, offset slightly outward the second time.
  const t = new Trail();
  for (let a = 0; a <= 4 * Math.PI; a += 0.05) {
    const r = 1 + (a > 2 * Math.PI ? 0.3 : 0);
    t.push(r * Math.cos(a), r * Math.sin(a));
  }
  const firstLoopS = t.project({ x: 1.0, y: 0.0 }, 0.2, 1.0);
  assert.ok(firstLoopS < 1.5, `first loop s ${firstLoopS}`);
  const secondHint = t.lastS - 0.5;
  const second = t.project({ x: 1.2, y: -0.05 }, secondHint, 1.0);
  assert.ok(second > t.lastS - 2, `second loop s ${second}`);
});

test('pruneBefore keeps an exact point at s; truncateAfter cuts the new end', () => {
  const t = lTrail();
  t.pruneBefore(2.0, 0);
  close(t.firstS, 2.0, 1e-9);
  close(t.pointAt(2.0).x, 2.0, 1e-6);
  close(t.lastS, 7, 1e-6);
  t.truncateAfter(5.0);
  close(t.lastS, 5.0, 1e-6);
  close(t.pointAt(5.0).y, 1.0, 1e-6);
});

test('slice re-bases to 0 and keeps the shape', () => {
  const t = lTrail();
  const s = t.slice(3.0, 5.0);
  close(s.firstS, 0);
  close(s.lastS, 2.0, 1e-6);
  const a = s.pointAt(0);
  const b = s.pointAt(1.0);
  const c = s.pointAt(2.0);
  close(a.x, 3, 1e-6);
  close(b.x, 4, 1e-6);
  close(b.y, 0, 1e-6);
  close(c.y, 1, 1e-6);
  // Out-of-range requests are clamped.
  close(t.slice(-5, 100).lastS, 7, 1e-6);
});

test('append puts the other trail behind this one with a connector, arc lengths continuous', () => {
  const front = new Trail();
  for (let x = 5; x <= 8 + 1e-9; x += 0.5) front.push(x, 0); // front line's trail: (5,0) → (8,0)
  const back = new Trail();
  for (let y = 3; y >= 1 - 1e-9; y -= 0.5) back.push(4, y); // back line: (4,3) → (4,1), its leader at (4,1)
  front.append(back, [{ x: 4, y: 1 }, { x: 5, y: 0 }]);
  close(front.firstS, 0);
  assert.deepEqual(front.pointAt(0), { x: 4, y: 3 });
  close(front.lastS, 2 + Math.SQRT2 + 3, 1e-9);
  const end = front.pointAt(front.lastS);
  close(end.x, 8);
  for (let i = 1; i < front.length; i++) assert.ok(front.ss[i] > front.ss[i - 1]);
});
