import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildScenario } from '../src/scenarios.js';
import { checkInvariants } from '../src/metrics.js';
import { recruitRate } from '../src/sim/spruiking.js';
import { dropOut, leaveLine } from '../src/sim/leaving.js';
import { slotPosition } from '../src/sim/joining.js';

/** Run until pred() or maxSteps, checking invariants every 10 steps. */
function runUntil(f, pred, maxSteps) {
  for (let i = 0; i < maxSteps; i++) {
    if (pred()) return true;
    f.update();
    if (i % 10 === 0) assert.deepEqual(checkInvariants(f), [], `step ${f.stepCount}`);
  }
  return pred();
}

test('milestone 9: a line nobody joins shrinks from the back, faster and faster', () => {
  for (const seed of [1, 2, 3]) {
    const f = buildScenario('dyingLine', { seed });
    const times = [];
    let n = 0;
    runUntil(
      f,
      () => {
        if (f.counters.dropouts > n) {
          n = f.counters.dropouts;
          times.push(f.time);
        }
        return f.congas.length === 0;
      },
      60 * 600,
    );
    assert.ok(times.length >= 10, `seed ${seed}: ${times.length} drop-outs`);
    const gaps = times.map((t, i) => t - (times[i - 1] ?? 0));
    const firstThree = (gaps[0] + gaps[1] + gaps[2]) / 3;
    const lastThree = gaps.slice(-3).reduce((a, b) => a + b, 0) / 3;
    assert.ok(lastThree < firstThree / 4, `seed ${seed}: intervals ${gaps.map((g) => g.toFixed(0)).join(' ')}`);
    assert.equal(f.counters.leaves, 0, 'drop-outs, not fatigue, did it');
  }
});

test('milestone 9: the sinking feeling — each drop-out shrinks the next tail\'s patience', () => {
  const f = buildScenario('dyingLine', { seed: 1 });
  const c = f.congas[0];
  const p = f.params;
  const base = (d) => p.tailPatienceBase + p.tailPatienceRange * d.patience;
  assert.equal(c.tail.tailPatienceLimit, base(c.tail));
  dropOut(f, c.tail);
  assert.ok(Math.abs(c.tail.tailPatienceLimit - base(c.tail) * 0.6) < 1e-9);
  dropOut(f, c.tail);
  assert.ok(Math.abs(c.tail.tailPatienceLimit - base(c.tail) * 0.36) < 1e-9);
  // Becoming tail for another reason uses the current streak but doesn't add to it.
  leaveLine(f, c.tail);
  assert.equal(c.dropoutStreak, 2);
  assert.ok(Math.abs(c.tail.tailPatienceLimit - base(c.tail) * 0.36) < 1e-9);
});

test('milestone 9: a single recruit joining the tail stops the unravelling', () => {
  const f = buildScenario('dyingLine', { seed: 2 });
  const c = f.congas[0];
  runUntil(f, () => f.counters.dropouts >= 3, 60 * 300);
  assert.ok(c.dropoutStreak > 1.5);
  // A recruit appears right at the slot behind the tail and latches on next step.
  const slot = slotPosition(/** @type {any} */ ({ congaGap: () => 0.47 }), { after: c.tail, before: null }, c, f.params);
  const r = f.addDancer(slot);
  f.recruit(r, c.tail);
  r.joinPlan = 'waitForTail';
  r.recruitDeadline = f.time + 30;
  runUntil(f, () => r.state === 'conga', 120);
  assert.equal(c.tail, r);
  assert.equal(c.dropoutStreak, 0);
  const p = f.params;
  assert.equal(r.tailPatienceLimit, p.tailPatienceBase + p.tailPatienceRange * r.patience);
  // The next drop-out takes at least the base patience (it was down to seconds).
  const t0 = f.time;
  const d0 = f.counters.dropouts;
  runUntil(f, () => f.counters.dropouts > d0, 60 * 120);
  assert.ok(f.time - t0 >= p.tailPatienceBase - 0.1, `next drop-out after ${f.time - t0} s`);
});

test('milestone 9: drop-outs step clear, resist recruitment, then become idle again', () => {
  const f = buildScenario('dyingLine', { seed: 3 });
  const c = f.congas[0];
  const tail = c.tail;
  dropOut(f, tail);
  assert.equal(tail.state, 'dropout');
  assert.ok(tail.clearingFrom);
  runUntil(f, () => !tail.clearingFrom, 60 * 10);
  for (let m = c.leader; m; m = m.behind) assert.ok(Math.hypot(m.pos.x - tail.pos.x, m.pos.y - tail.pos.y) >= f.params.clearDistance - 0.05 || f.time > 5);
  // While resisting, recruitment odds are dropoutResistFactor of normal.
  const resisting = recruitRate(c.leader, tail, f);
  tail.state = 'idle';
  const normal = recruitRate(c.leader, tail, f);
  tail.state = 'dropout';
  assert.ok(Math.abs(resisting / normal - f.params.dropoutResistFactor) < 1e-12);
  // After the resistance time they're ordinary idle dancers.
  runUntil(f, () => tail.state === 'idle', 60 * (f.params.dropoutResistTime * 1.3));
  assert.equal(tail.state, 'idle');
});

test('milestone 9: leader leaving promotes the next member; a line of one dissolves', () => {
  const f = buildScenario('dyingLine', { seed: 4 });
  const c = f.congas[0];
  f.run(30);
  const second = /** @type {any} */ (c.leader.behind);
  leaveLine(f, c.leader);
  assert.equal(c.leader, second);
  f.run(5);
  assert.deepEqual(checkInvariants(f), []);
  while (c.length > 2) leaveLine(f, c.tail);
  const last = c.leader;
  leaveLine(f, c.tail);
  assert.equal(f.congas.length, 0);
  assert.equal(last.state, 'idle');
  f.run(5);
  assert.deepEqual(checkInvariants(f), []);
});

test('milestone 9: a flat floor dissolves lines tail first; recovering ε stops it', () => {
  const f = buildScenario('dyingLine', { seed: 5, params: { tailPatienceBase: 1e6, energyManual: 0.7, Tc: 0.6 } }); // pinned: this tests the mechanism, not the default
  const c = f.congas[0];
  f.applyChanges({ energyManual: 0.3 }); // below Τc − dissolveMargin = 0.45
  runUntil(f, () => c.length <= 10, 60 * 120);
  assert.ok(c.length <= 10);
  assert.ok(f.counters.leaves >= 5);
  f.applyChanges({ energyManual: 0.8 });
  const len = c.length;
  f.run(60 * 20);
  assert.equal(c.length, len);
});
