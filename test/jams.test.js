import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildScenario } from '../src/scenarios.js';
import { isJammed } from '../src/sim/conga.js';
import { makeParams } from '../src/params.js';

test('isJammed uses the squeeze room between contact and the follower\'s own rest gap', () => {
  const p = makeParams();
  const follower = /** @type {any} */ ({ armLength: 0.27, congaGap: (pp) => 2 * pp.dancerRadius + pp.congaGrip * 0.27 });
  const rest = follower.congaGap(p); // ≈ 0.468
  const threshold = 0.36 + p.jamFraction * (rest - 0.36);
  assert.equal(isJammed(follower, threshold - 1e-6, p), true);
  assert.equal(isJammed(follower, threshold + 1e-6, p), false);
  assert.equal(isJammed(follower, rest, p), false);
});

test('milestone 8: a break-in jams the line, and the jam clears on its own well within 10 s', () => {
  for (const seed of [1, 2, 3]) {
    const f = buildScenario('breakIn', { seed });
    let latch = null;
    let peak = 0;
    let after = 0;
    let n = 0;
    for (let i = 0; i < 60 * 15; i++) {
      f.update();
      const j = f.congas[0].jamIndex;
      if (latch === null && f.counters.joins.breakIn) latch = f.time;
      if (latch === null) continue;
      if (f.time - latch < 3) peak = Math.max(peak, j);
      if (f.time - latch > 5 && f.time - latch < 10) {
        after += j;
        n++;
      }
    }
    assert.ok(latch !== null, 'break-in happened');
    assert.ok(peak >= 0.15, `seed ${seed}: peak jamIndex ${peak}`);
    assert.ok(after / n < 0.05, `seed ${seed}: jamIndex 5–10 s later ${after / n}`);
  }
});

test('milestone 8: a line going round the room without break-ins stays (nearly) jam-free', () => {
  const f = buildScenario('singleLine', { seed: 1 });
  f.run(600);
  let sum = 0;
  for (let i = 0; i < 60 * 60; i++) {
    f.update();
    sum += f.congas[0].jamIndex;
  }
  assert.ok(sum / 3600 < 0.05, `mean jamIndex ${sum / 3600}`);
});
