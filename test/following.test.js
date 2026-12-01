import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Floor } from '../src/sim/floor.js';
import { Trail } from '../src/sim/trail.js';
import { CircleObstacle, RectObstacle } from '../src/sim/obstacles.js';
import { buildScenario } from '../src/scenarios.js';
import { checkInvariants, measure } from '../src/metrics.js';

const QUIET = { energyMode: 'manual', formationEnabled: false, recruitmentEnabled: false, leavingEnabled: false, splitsEnabled: false, mergesEnabled: false };

test('singleLine: 20 follow the leader round the tables for 2 minutes without tangling or cutting through tables', () => {
  const f = buildScenario('singleLine', { seed: 1 });
  const c = f.congas[0];
  assert.equal(c.length, 20);
  let throughTable = 0;
  let maxDev = 0;
  for (let i = 0; i < 60 * 120; i++) {
    f.update();
    if (i % 30 === 0) {
      assert.deepEqual(checkInvariants(f), [], `step ${f.stepCount}`);
      const m = measure(f).trailDeviation;
      assert.equal(m.crossings, 0, `links crossed at step ${f.stepCount}`);
      maxDev = Math.max(maxDev, m.max);
    }
    for (let d = c.leader.behind; d; d = d.behind) {
      if (f.obstacles.some((o) => o.intersectsSegment(d.pos, /** @type {any} */ (d.ahead).pos, 0))) throughTable++;
    }
  }
  assert.equal(throughTable, 0);
  assert.ok(maxDev < 1.2, `max trail deviation ${maxDev}`);
  assert.equal(c.length, 20);
});

/**
 * A stretched follower 2.3 m behind, with a table squarely between them and
 * the person ahead, and the trail curving round the table's side.
 */
function blockedCase(shape) {
  const f = new Floor({ params: QUIET });
  f.obstacles = [shape === 'rect' ? new RectObstacle(5, 5, 0.6, 0.6) : new CircleObstacle(5, 5, 0.6)];
  const L = f.addDancer({ x: 5, y: 3.85 });
  const c = f.formConga(L, 'scenario');
  const F = f.addDancer({ x: 5, y: 6.15 });
  c.appendTail(F);
  c.status = 'active';
  const t = new Trail();
  for (let a = 90; a <= 270; a += 2) t.push(5 + 1.15 * Math.cos((a * Math.PI) / 180), 5 + 1.15 * Math.sin((a * Math.PI) / 180));
  c.trail = t;
  c.heading = c.wander = 0;
  c.route = [{ x: 9, y: 3.85 }, { x: 12, y: 3.85 }];
  c.reproject(f.params);
  f.syncTail(c);
  let minClear = Infinity;
  let sawBlocked = false;
  for (let i = 0; i < 600; i++) {
    f.update();
    sawBlocked ||= F.blocked;
    minClear = Math.min(minClear, f.obstacles[0].signedDistance(F.pos) - f.params.dancerRadius);
  }
  return { minClear, sawBlocked, F, L };
}

for (const shape of ['circle', 'rect']) {
  test(`blocked line of sight (${shape} table): follower goes round, never pressed against it`, () => {
    const { minClear, sawBlocked, F, L } = blockedCase(shape);
    assert.ok(sawBlocked, 'the table should block the line of sight at first');
    assert.ok(minClear > 0.05, `min clearance ${minClear}`);
    assert.ok(Math.hypot(F.pos.x - L.pos.x, F.pos.y - L.pos.y) < 0.7, 'caught up behind the leader');
  });
}

test('debug add-to-tail is logged and replays identically', () => {
  const a = buildScenario('singleLine', { seed: 2 });
  a.run(100);
  a.debugAddToTail();
  a.debugAddToTail();
  a.run(200);
  assert.equal(a.congas[0].length, 22);
  assert.deepEqual(a.changeLog, [{ step: 100, changes: {}, actions: ['addToTail', 'addToTail'] }]);

  const b = buildScenario('singleLine', { seed: 2 });
  const log = [...a.changeLog];
  while (b.stepCount < a.stepCount) {
    while (log.length && log[0].step === b.stepCount) b.applyLogEntry(/** @type {any} */ (log.shift()));
    b.update();
  }
  assert.deepEqual(
    b.dancers.map((d) => [d.pos.x, d.pos.y]),
    a.dancers.map((d) => [d.pos.x, d.pos.y]),
  );
});
