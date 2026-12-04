import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildScenario } from '../src/scenarios.js';
import { checkInvariants } from '../src/metrics.js';
import { RING_MIN_LENGTH } from '../src/sim/splitMerge.js';
import { leaveLine } from '../src/sim/leaving.js';

const ringFloor = () => buildScenario('longLine', { seed: 1, params: { selfMergeEnabled: true, selfMergeChance: 1, serpentineEnabled: false } });

test('a long line whose leader sees their own tail closes into a ring and holds together', () => {
  const f = ringFloor();
  let ring = null;
  for (let i = 0; i < 60 * 60; i++) {
    f.update(1 / 60);
    assert.deepEqual(checkInvariants(f), [], `step ${i}`);
    ring ??= f.congas.find((c) => c.ring) ?? null;
  }
  assert.ok(ring, 'a ring formed');
  assert.equal(f.counters.selfMerges, 1);
  assert.ok(f.congas.includes(ring) && ring.ring, 'still a ring after a minute');
  // Nobody leads or tails a ring; the head holds the tail.
  assert.equal(ring.leader.isLeader, false);
  assert.equal(ring.tail.isTail, false);
  assert.equal(ring.leader.chaseTarget, ring.tail);
  assert.equal(ring.tail.tailTime, 0, 'no tail fatigue in a ring');
  const seam = Math.hypot(ring.leader.pos.x - ring.tail.pos.x, ring.leader.pos.y - ring.tail.pos.y);
  assert.ok(seam < 1.0, `head stays on the tail (${seam.toFixed(2)} m)`);
});

test('self-merge is off by default, and needs selfMergeMinLength people', () => {
  const off = buildScenario('longLine', { seed: 1, params: { selfMergeChance: 1, serpentineEnabled: false } });
  const short = buildScenario('longLine', { seed: 1, params: { selfMergeEnabled: true, selfMergeChance: 1, selfMergeMinLength: 41, serpentineEnabled: false } });
  for (let i = 0; i < 60 * 30; i++) {
    off.update(1 / 60);
    short.update(1 / 60);
  }
  assert.equal(off.counters.selfMerges, 0);
  assert.equal(short.counters.selfMerges, 0);
});

test('a ring that shrinks too small opens back into a line', () => {
  const f = ringFloor();
  let ring = null;
  while (!ring) {
    f.update(1 / 60);
    ring = f.congas.find((c) => c.ring) ?? null;
  }
  while (ring.length >= RING_MIN_LENGTH) leaveLine(f, ring.tail);
  f.update(1 / 60);
  assert.equal(ring.ring, false);
  assert.equal(ring.leader.isLeader, true);
  assert.equal(f.counters.ringsOpened, 1);
});

test('a line can merge into a ring: the head makes room, then holds the newcomers\' tail', () => {
  const f = buildScenario('longLine', {
    seed: 1,
    dancerCount: 0,
    params: { selfMergeEnabled: true, selfMergeChance: 1, serpentineEnabled: false, mergesEnabled: true, mergeChance: 0 },
  });
  let ring = null;
  while (!(ring = f.congas.find((c) => c.ring) ?? null)) f.update(1 / 60);
  for (let i = 0; i < 600; i++) f.update(1 / 60);
  // Place a line of 6 in the clearest spot 2.5 m from the ring's tail, facing it.
  const t = ring.tail.pos;
  let best = null;
  for (let k = 0; k < 72; k++) {
    const a = (k * Math.PI) / 36;
    const sx = t.x + Math.cos(a) * 2.5;
    const sy = t.y + Math.sin(a) * 2.5;
    const pts = [...Array(6)].map((_, i) => ({ x: sx + Math.cos(a) * 0.5 * i, y: sy + Math.sin(a) * 0.5 * i }));
    const clear = Math.min(...pts.flatMap((q) => [q.x, q.y, f.width - q.x, f.height - q.y, ...f.dancers.map((d) => Math.hypot(d.pos.x - q.x, d.pos.y - q.y))]));
    if (!best || clear > best.clear) best = { clear, sx, sy, a };
  }
  const line = f.placeLine(6, best.sx, best.sy, best.a + Math.PI);
  line.mergeTarget = ring; // shorter than the ring, but length doesn't matter for rings anyway
  const before = ring.length;
  let madeRoom = false;
  for (let i = 0; i < 60 * 20 && f.congas.includes(line); i++) {
    f.update(1 / 60);
    madeRoom ||= ring.makingRoom;
    // Structure must hold throughout (body overlaps aside: a 40+ ring nearly fills this floor).
    assert.deepEqual(checkInvariants(f).filter((e) => !e.includes('overlap')), [], `step ${i}`);
  }
  assert.ok(!f.congas.includes(line), 'the line merged');
  assert.ok(madeRoom, 'the head made room');
  assert.equal(ring.length, before + 6);
  assert.ok(ring.ring, 'still a ring');
  assert.equal(ring.leader.chaseTarget, ring.tail, "the head holds the newcomers' tail");
});

test('nobody leaves a death-mill: not from fatigue, song changes or a flat floor', () => {
  const f = buildScenario('longLine', {
    seed: 1,
    params: { selfMergeEnabled: true, selfMergeChance: 1, serpentineEnabled: false },
  });
  let ring = null;
  for (let i = 0; i < 60 * 30 && !ring; i++) {
    f.update(1 / 60);
    ring = f.congas.find((c) => c.ring) ?? null;
  }
  assert.ok(ring, 'a ring formed');
  // Now make leaving as likely as possible (as a pause-and-adjust would).
  Object.assign(f.params, { leavingEnabled: true, fatigueRate: 0.5, energyManual: 0, dissolveRate: 5 });
  const n = ring.length;
  for (let i = 0; i < 60 * 20; i++) f.update(1 / 60);
  assert.ok(f.congas.includes(ring) && ring.ring);
  assert.equal(ring.length, n);
});
