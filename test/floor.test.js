import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Floor } from '../src/sim/floor.js';
import { DT, makeParams, coerceParam, DEFAULT_PARAMS } from '../src/params.js';
import { buildScenario } from '../src/scenarios.js';
import { checkInvariants } from '../src/metrics.js';
import { computeView } from '../src/render/renderer.js';

test('makeParams: defaults, overrides, unknown keys rejected', () => {
  const p = makeParams({ Tc: 0.7 });
  assert.equal(p.Tc, 0.7);
  assert.equal(p.dancerRadius, DEFAULT_PARAMS.dancerRadius);
  assert.throws(() => makeParams(/** @type {any} */ ({ Tcc: 1 })), /Unknown param/);
  const before = DEFAULT_PARAMS.Tc;
  p.Tc = before + 0.1; // the copy is mutable; the defaults are not
  assert.equal(DEFAULT_PARAMS.Tc, before);
});

test('coerceParam converts to the default type', () => {
  assert.equal(coerceParam('Tc', '0.65'), 0.65);
  assert.equal(coerceParam('energyMode', 'manual'), 'manual');
  assert.throws(() => coerceParam('Tc', 'abc'));
  assert.throws(() => coerceParam('nope', '1'));
});

test('time advances in exact fixed steps', () => {
  const f = new Floor();
  f.run(600);
  assert.equal(f.stepCount, 600);
  assert.equal(f.time, 600 * DT);
});

test('applyChanges records the step and merges repeated changes at one step', () => {
  const f = buildScenario('idleCrowd', { seed: 3 });
  f.run(10);
  f.applyChanges({ energyManual: 0.8 });
  f.applyChanges({ Tc: 0.5 });
  f.run(5);
  f.applyChanges({ energyManual: 0.2 });
  assert.deepEqual(f.changeLog, [
    { step: 10, changes: { energyManual: 0.8, Tc: 0.5 } },
    { step: 15, changes: { energyManual: 0.2 } },
  ]);
  assert.equal(f.initialParams.energyManual, 0.5); // reset params untouched
  assert.throws(() => f.applyChanges({ floorWidth: 20 }), /only change on reset/);
});

test('manual energy follows energyManual changes', () => {
  const f = buildScenario('idleCrowd');
  f.update();
  assert.equal(f.energy, 0.5);
  f.applyChanges({ energyManual: 0.9 });
  f.update();
  assert.equal(f.energy, 0.9);
});

test('scenario params sit under caller overrides', () => {
  const f = buildScenario('idleCrowd', { params: { energyManual: 0.3 } });
  assert.equal(f.params.energyMode, 'manual');
  assert.equal(f.params.energyManual, 0.3);
  assert.equal(f.dancerCount, 150);
  assert.throws(() => buildScenario('nope'), /Unknown scenario/);
});

test('invariant checker: empty floor is clean, broken state is caught', () => {
  const f = buildScenario('idleCrowd');
  assert.deepEqual(checkInvariants(f), []);

  // Hand-built bad data, to prove the checker actually bites.
  const mk = (id, x, y) => ({ id, pos: { x, y }, vel: { x: 0, y: 0 }, state: 'idle', conga: null, ahead: null, behind: null });
  const a = mk(1, 5, 5);
  const b = mk(2, 5.1, 5); // overlapping a
  const c = mk(3, -1, 5); // outside the floor
  const d = mk(4, NaN, 5);
  f.dancers.push(a, b, c, d);
  const errs = checkInvariants(f).join('\n');
  assert.match(errs, /overlap/);
  assert.match(errs, /dancer 3: outside floor/);
  assert.match(errs, /dancer 4: non-finite pos/);

  // A broken line: list says a→b but b.ahead is wrong, length mismatched, length-1 active line.
  f.dancers.length = 0;
  const l1 = mk(10, 2, 2);
  const l2 = mk(11, 3, 2);
  l1.state = l2.state = 'conga';
  const line = { id: 'L', status: 'active', leader: l1, tail: l2, length: 3 };
  l1.conga = l2.conga = line;
  l1.behind = l2;
  l2.ahead = null; // should be l1
  f.dancers.push(l1, l2);
  f.congas.push(line);
  const lineErrs = checkInvariants(f).join('\n');
  assert.match(lineErrs, /dancer 11\.ahead disagrees/);
  assert.match(lineErrs, /length 3 but 2 members/);
});

test('computeView fits and centres the floor, preserving aspect', () => {
  // Wide canvas: height-limited, horizontally centred.
  const v = computeView(1000, 500, 14, 10, 0);
  assert.equal(v.pixelsPerMetre, 50);
  assert.equal(v.offsetY, 0);
  assert.equal(v.offsetX, (1000 - 700) / 2);
  // Tall canvas with margin: width-limited.
  const t = computeView(320, 1000, 14, 10, 20);
  assert.equal(t.pixelsPerMetre, 20);
  assert.equal(t.offsetX, 20);
  assert.equal(t.offsetY, (1000 - 200) / 2);
});

const headless = fileURLToPath(new URL('../headless.js', import.meta.url));

test('headless runner: idleCrowd 600 steps exits 0', () => {
  const out = execFileSync(process.execPath, [headless, '--scenario', 'idleCrowd', '--steps', '600'], { encoding: 'utf8' });
  assert.match(out, /invariants: ok/);
  assert.match(out, /step +600/);
});

test('headless runner: --change is applied at the requested step (json)', () => {
  const out = execFileSync(
    process.execPath,
    [headless, '--scenario', 'idleCrowd', '--steps', '120', '--every', '60', '--change', '60:energyManual=0.9', '--json'],
    { encoding: 'utf8' },
  );
  const { samples, summary } = JSON.parse(out);
  assert.deepEqual(summary.changeLog, [{ step: 60, changes: { energyManual: 0.9 } }]);
  assert.equal(samples[0].energy, 0.5); // step 60 measured before the change ran
  assert.equal(samples[1].energy, 0.9);
});

test('headless runner: bad arguments exit 2', () => {
  const r = spawnSync(process.execPath, [headless, '--scenario', 'nope'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  const r2 = spawnSync(process.execPath, [headless, '--scenario', 'idleCrowd', '--param', 'bogus=1'], { encoding: 'utf8' });
  assert.equal(r2.status, 2);
});
