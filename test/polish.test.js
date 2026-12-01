import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS } from '../src/presets.js';
import { makeParams } from '../src/params.js';
import { buildScenario } from '../src/scenarios.js';
import { makeRecipe, floorFromRecipe } from '../src/recipe.js';
import { bodyLength, rasterCircuit } from '../src/sim/steering.js';
import { checkInvariants } from '../src/metrics.js';

const snap = (f) => f.dancers.flatMap((d) => [d.id, d.state, d.pos.x, d.pos.y, d.vel.x, d.vel.y]);

test('presets only use real params and sensible dancer counts', () => {
  for (const [name, p] of Object.entries(PRESETS)) {
    assert.doesNotThrow(() => makeParams(p.params), name);
    assert.ok(p.dancerCount > 0 && p.dancerCount <= 400, name);
    const f = buildScenario('fullNight', { dancerCount: p.dancerCount, params: p.params });
    f.run(60);
    assert.deepEqual(checkInvariants(f), [], name);
  }
});

test('a saved run (params, table edit, debug action) replays exactly from its recipe', () => {
  const a = buildScenario('fullNight', { seed: 9, params: { energyMode: 'manual', energyManual: 0.9 } });
  a.run(400);
  a.applyChanges({ recruitBase: 0.3 });
  a.run(300);
  // Editor: move a table and delete another, mid-run.
  const layout = a.obstacles.map((o) => o.toJSON());
  layout[2].cx += 1.0;
  layout.splice(4, 1);
  a.setObstacles(layout);
  a.run(500);
  const json = JSON.parse(JSON.stringify(makeRecipe(a)));
  assert.equal(json.changeLog.length, 2);

  const { floor: b, dropped } = floorFromRecipe(json);
  assert.deepEqual(dropped, []);
  b.run(json.steps);
  assert.deepEqual(snap(b), snap(a));
  assert.deepEqual(b.changeLog, a.changeLog);
  assert.deepEqual(b.obstacles.map((o) => o.toJSON()), a.obstacles.map((o) => o.toJSON()));
});

test('recipes from a newer/older version: unknown params are dropped, not fatal', () => {
  const f = buildScenario('idleCrowd');
  const r = makeRecipe(f);
  r.params.someOldParam = 3;
  const { dropped } = floorFromRecipe(r);
  assert.deepEqual(dropped, ['someOldParam']);
  assert.throws(() => floorFromRecipe({ format: 'nope' }), /recipe/);
});

test('raster circuit is a closed loop of lanes that stays inside the floor', () => {
  const f = buildScenario('idleCrowd');
  const pts = rasterCircuit(f);
  for (const p of pts) assert.ok(p.x > 0.5 && p.x < f.width - 0.5 && p.y > 0.5 && p.y < f.height - 0.5);
  const ys = new Set(pts.map((p) => p.y.toFixed(3)));
  assert.ok(ys.size >= 4);
});

test('serpentine packing engages for a long line and keeps it more compact', () => {
  const area = (on) => {
    const f = buildScenario('longLine', { seed: 1, params: { serpentineEnabled: on } });
    const c = f.congas[0];
    assert.ok(bodyLength(c) > f.params.serpentineFraction * 2 * (f.width + f.height));
    let sum = 0;
    let n = 0;
    for (let i = 0; i < 60 * 90; i++) {
      f.update();
      if (i < 60 * 30 || i % 30) continue;
      let x0 = 99, x1 = 0, y0 = 99, y1 = 0;
      for (const m of c.members()) {
        x0 = Math.min(x0, m.pos.x);
        x1 = Math.max(x1, m.pos.x);
        y0 = Math.min(y0, m.pos.y);
        y1 = Math.max(y1, m.pos.y);
      }
      sum += (x1 - x0) * (y1 - y0);
      n++;
    }
    if (on) assert.ok(c.lane.active);
    return sum / n;
  };
  const on = area(true);
  const off = area(false);
  assert.ok(on < off, `bbox with serpentine ${on.toFixed(1)} m² vs without ${off.toFixed(1)} m²`);
});
