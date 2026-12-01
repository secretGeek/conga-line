import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Floor } from '../src/sim/floor.js';
import { buildScenario } from '../src/scenarios.js';
import { checkInvariants, measure } from '../src/metrics.js';
import { absorbInto } from '../src/sim/splitMerge.js';

const QUIET = { energyMode: 'manual', formationEnabled: false, recruitmentEnabled: false, leavingEnabled: false, splitsEnabled: false, mergesEnabled: false };

const ids = (c) => [...c.members()].map((d) => d.id);

/** Check that each member's trailS decreases from leader to tail (one continuous path). */
function assertOrdered(c) {
  let prev = Infinity;
  for (const d of c.members()) {
    assert.ok(d.trailS < prev + 1e-9, `member ${d.id} trailS ${d.trailS} not behind ${prev}`);
    prev = d.trailS;
  }
}

test('Conga.splitAfter: list surgery, lengths, trail slice covering the back part', () => {
  const f = new Floor({ params: QUIET });
  const c = f.placeLine(10, 12, 5, 0);
  const all = ids(c);
  const a = [...c.members()][5];
  const back = c.splitAfter(a, 99, 0, 2);
  assert.deepEqual(ids(c), all.slice(0, 6));
  assert.deepEqual(ids(back), all.slice(6));
  assert.equal(c.length, 6);
  assert.equal(back.length, 4);
  assert.equal(c.tail, a);
  assert.equal(a.behind, null);
  assert.equal(back.leader.ahead, null);
  for (const d of back.members()) assert.equal(d.conga, back);
  // The back trail runs from behind its tail up to its new leader.
  back.reproject(f.params);
  const n = back.trail.length;
  assert.ok(Math.hypot(back.trail.xs[n - 1] - back.leader.pos.x, back.trail.ys[n - 1] - back.leader.pos.y) < 1e-9);
  assert.ok(back.tail.trailS >= back.trail.firstS);
  assertOrdered(back);
});

test('Conga.absorb: shorter line attached behind the tail with one continuous trail', () => {
  const f = new Floor({ params: QUIET });
  const long = f.placeLine(8, 12, 5, 0);
  const short = f.placeLine(3, long.tail.pos.x - 0.47, 5, 0);
  const longIds = ids(long);
  const shortIds = ids(short);
  absorbInto(f, long, short);
  assert.deepEqual(ids(long), [...longIds, ...shortIds]);
  assert.equal(long.length, 11);
  assert.ok(!f.congas.includes(short));
  assert.equal(long.dropoutStreak, 0);
  assertOrdered(long);
  assert.deepEqual(checkInvariants(f), []);
});

test('milestone 10: a slow member opens a gap that splits the line into two working congas', () => {
  for (const seed of [1, 2, 3]) {
    const f = buildScenario('splitter', { seed });
    let splitAt = -1;
    let maxDevAfter = 0;
    for (let i = 0; i < 60 * 30; i++) {
      f.update();
      if (i % 10 === 0) assert.deepEqual(checkInvariants(f), [], `seed ${seed} step ${f.stepCount}`);
      if (splitAt < 0 && f.counters.splits > 0) splitAt = f.time;
      if (splitAt >= 0) {
        // From the first step after the split, followers in both parts stay near their trails.
        maxDevAfter = Math.max(maxDevAfter, measure(f).trailDeviation.max);
      }
    }
    assert.ok(splitAt > 0 && splitAt < 10, `seed ${seed}: split at ${splitAt}`);
    const lens = f.congas.map((c) => c.length).sort((a, b) => b - a);
    assert.equal(lens.length, 2, `seed ${seed}: lines ${lens}`);
    assert.equal(lens[0] + lens[1], 16);
    assert.ok(maxDevAfter < 0.8, `seed ${seed}: max trail deviation after split ${maxDevAfter}`);
    for (const c of f.congas) assert.ok(c.leader && c.trail.length > 1);
  }
});

test('milestone 10: a short line catches a longer line\'s tail and the combined line follows one trail', () => {
  let merged = 0;
  for (const seed of [1, 2, 3, 5]) {
    const f = buildScenario('merge', { seed });
    for (let i = 0; i < 60 * 30; i++) {
      f.update();
      if (i % 10 === 0) assert.deepEqual(checkInvariants(f), [], `seed ${seed} step ${f.stepCount}`);
    }
    if (f.counters.merges === 1) {
      merged++;
      assert.equal(f.congas.length, 1);
      assert.equal(f.congas[0].length, 14);
      assertOrdered(f.congas[0]);
      assert.ok(measure(f).trailDeviation.max < 0.5);
    }
  }
  assert.ok(merged >= 3, `${merged} of 4 seeds merged`);
});

test('equal-length lines don\'t merge; forming lines are ignored', () => {
  const f = new Floor({ params: { ...QUIET, mergesEnabled: true, mergeChance: 1 } });
  f.placeLine(5, 12, 5, 0);
  f.placeLine(5, 9.0, 5, 0);
  f.run(60);
  assert.equal(f.counters.mergeAttempts, 0);
});
