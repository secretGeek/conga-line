import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildScenario } from '../src/scenarios.js';
import { checkInvariants, measure } from '../src/metrics.js';
import { SpatialHash } from '../src/sim/spatialHash.js';
import { Rng } from '../src/sim/rng.js';

/** Positions and velocities of every dancer, as a flat array (exact floats). */
const snapshot = (floor) => floor.dancers.flatMap((d) => [d.id, d.pos.x, d.pos.y, d.vel.x, d.vel.y, d.home.x, d.home.y]);

test('spatial hash returns exactly the brute-force neighbours, in a stable order', () => {
  const rng = new Rng(5);
  const pts = Array.from({ length: 300 }, (_, i) => ({ id: i + 1, pos: { x: rng.range(0, 14), y: rng.range(0, 10) } }));
  const h = new SpatialHash(14, 10, 0.6);
  h.build(/** @type {any} */ (pts));
  for (const r of [0.3, 0.6, 1.5, 4]) {
    for (let k = 0; k < 30; k++) {
      const q = { x: rng.range(-0.5, 14.5), y: rng.range(-0.5, 10.5) };
      const got = h.neighbours(q, r).map((d) => d.id);
      const want = pts.filter((d) => Math.hypot(d.pos.x - q.x, d.pos.y - q.y) <= r).map((d) => d.id);
      assert.deepEqual([...got].sort((a, b) => a - b), want);
      assert.deepEqual(h.neighbours(q, r).map((d) => d.id), got); // same order twice
    }
  }
});

test('idle crowd: 150 dancers spawn, jiggle, never overlap or leave the floor', () => {
  const f = buildScenario('idleCrowd', { seed: 11 });
  assert.equal(f.dancers.length, 150);
  assert.deepEqual(checkInvariants(f), []);
  for (let i = 0; i < 600; i++) {
    f.update();
    const errs = checkInvariants(f);
    assert.deepEqual(errs, [], `step ${f.stepCount}`);
  }
  const m = measure(f);
  assert.ok(m.motion.idleExcursion > 0.03 && m.motion.idleExcursion < 0.4, `excursion ${m.motion.idleExcursion}`);
});

test('jiggle is more vigorous at higher ε', () => {
  const run = (e) => {
    const f = buildScenario('idleCrowd', { seed: 4, params: { energyManual: e } });
    let speed = 0;
    let exc = 0;
    for (let i = 0; i < 1200; i++) {
      f.update();
      if (i >= 300) {
        const m = measure(f).motion;
        speed += m.meanSpeed.idle;
        exc += m.idleExcursion;
      }
    }
    return { speed, exc };
  };
  const lo = run(0.0);
  const hi = run(1.0);
  assert.ok(hi.speed > lo.speed * 1.5, `speed lo ${lo.speed} hi ${hi.speed}`);
  assert.ok(hi.exc > lo.exc * 1.2, `excursion lo ${lo.exc} hi ${hi.exc}`);
});

test('300 dancers: no overlaps beyond tolerance', () => {
  const f = buildScenario('idleCrowd', { seed: 2, dancerCount: 300, params: { energyManual: 1 } });
  for (let i = 0; i < 600; i++) f.update();
  assert.deepEqual(checkInvariants(f), []);
});

test('same seed reproduces the same run; different seed does not', () => {
  const a = buildScenario('idleCrowd', { seed: 21 });
  const b = buildScenario('idleCrowd', { seed: 21 });
  const c = buildScenario('idleCrowd', { seed: 22 });
  a.run(500);
  b.run(500);
  c.run(500);
  assert.deepEqual(snapshot(a), snapshot(b));
  assert.notDeepEqual(snapshot(a), snapshot(c));
});

test('replaying seed + change log reproduces the original run exactly', () => {
  // Original: "pause" at a few steps and change params, as the UI would.
  const orig = buildScenario('idleCrowd', { seed: 8 });
  orig.run(200);
  orig.applyChanges({ energyManual: 0.95 });
  orig.run(150);
  orig.applyChanges({ jiggleRateBase: 3.5, homeRelax: 0.5 });
  orig.applyChanges({ energyManual: 0.1 });
  orig.run(250);

  // Replay from the recipe alone.
  const replay = buildScenario(orig.scenario, { seed: orig.seed, dancerCount: orig.dancerCount, params: { ...orig.initialParams } });
  const log = orig.changeLog.map((e) => ({ ...e }));
  assert.equal(log.length, 2);
  while (replay.stepCount < orig.stepCount) {
    while (log.length && log[0].step === replay.stepCount) replay.applyChanges(/** @type {any} */ (log.shift()).changes);
    replay.update();
  }
  assert.deepEqual(snapshot(replay), snapshot(orig));
  assert.deepEqual(replay.changeLog, orig.changeLog);
});

test('pausing and changing ε continues without a jump', () => {
  // The step after a change must move nobody further than an ordinary step does.
  const f = buildScenario('idleCrowd', { seed: 3 });
  f.run(300);
  let maxStep = 0;
  for (let i = 0; i < 60; i++) {
    const before = f.dancers.map((d) => ({ ...d.pos }));
    f.update();
    f.dancers.forEach((d, k) => (maxStep = Math.max(maxStep, Math.hypot(d.pos.x - before[k].x, d.pos.y - before[k].y))));
  }
  f.applyChanges({ energyManual: 1.0 });
  const before = f.dancers.map((d) => ({ ...d.pos }));
  f.update();
  let jump = 0;
  f.dancers.forEach((d, k) => (jump = Math.max(jump, Math.hypot(d.pos.x - before[k].x, d.pos.y - before[k].y))));
  assert.ok(jump <= Math.max(maxStep, 0.6 / 60) * 1.5, `jump ${jump} vs normal ${maxStep}`);
});
