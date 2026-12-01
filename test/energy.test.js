import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Music, DEFAULT_SONGS } from '../src/sim/music.js';
import { Rng } from '../src/sim/rng.js';
import { buildScenario } from '../src/scenarios.js';
import { formationRate, energyTarget } from '../src/sim/energy.js';
import { checkInvariants } from '../src/metrics.js';
import { DT } from '../src/params.js';

test('music loops through the set and flags each transition once', () => {
  const m = new Music(new Rng(1));
  const start = m.index;
  let changes = 0;
  const total = DEFAULT_SONGS.reduce((a, s) => a + s.duration, 0);
  for (let t = DT; t <= total + 1; t += DT) {
    m.update(DT, t);
    if (m.justChanged) changes++;
  }
  assert.ok(changes === DEFAULT_SONGS.length || changes === DEFAULT_SONGS.length + 1, `changes ${changes}`);
  assert.ok(m.index !== undefined && start !== undefined);
});

test('manual mode holds ε; model mode lags toward its target', () => {
  const man = buildScenario('fullNight', { params: { energyMode: 'manual', energyManual: 0.33 } });
  man.run(100);
  assert.equal(man.energy, 0.33);

  const f = buildScenario('fullNight', { seed: 3 });
  const e0 = f.energy;
  f.update();
  const { target } = energyTarget(f);
  // One step moves only a small fraction of the way (time constant 20 s).
  assert.ok(Math.abs(f.energy - e0) < Math.abs(target - e0) * 0.01 + 1e-9);
  f.run(60 * 60);
  assert.ok(Math.abs(f.energy - f.energyTarget) < 0.15, `ε ${f.energy} target ${f.energyTarget}`);
});

test('formation hazard is zero at or below Τc and grows above it', () => {
  const f = buildScenario('fullNight', { params: { energyMode: 'manual', energyManual: 0.6, Tc: 0.6 } });
  f.update();
  assert.equal(formationRate(f), 0);
  f.applyChanges({ energyManual: 0.8 });
  f.update();
  const r1 = formationRate(f);
  f.applyChanges({ energyManual: 1.0 });
  f.update();
  assert.ok(r1 > 0 && formationRate(f) > r1);
});

test('no formation below Τc; at high ε would-be leaders appear, capped, and time out', () => {
  const low = buildScenario('fullNight', { params: { energyMode: 'manual', energyManual: 0.5, Tc: 0.6, recruitmentEnabled: false } });
  low.run(60 * 120);
  assert.equal(low.counters.formations, 0);

  const hi = buildScenario('fullNight', { seed: 5, params: { energyMode: 'manual', energyManual: 1.0, Tc: 0.6, recruitmentEnabled: false } });
  let maxForming = 0;
  for (let i = 0; i < 60 * 300; i++) {
    hi.update();
    maxForming = Math.max(maxForming, hi.congas.length);
    if (i % 60 === 0) assert.deepEqual(checkInvariants(hi), []);
  }
  assert.ok(hi.counters.formations >= 3, `formations ${hi.counters.formations}`);
  assert.equal(maxForming, 1, 'maxFormedCongas = 1');
  // With recruitment off, every would-be leader gives up (bar one possibly still spruiking).
  assert.ok(hi.counters.formationTimeouts >= hi.counters.formations - 1);
});
