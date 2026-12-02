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
