import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildScenario } from '../src/scenarios.js';
import { makeRecipe, floorFromRecipe } from '../src/recipe.js';
import { checkInvariants } from '../src/metrics.js';

const snap = (f) => f.dancers.flatMap((d) => [d.id, d.state, d.pos.x, d.pos.y, d.vel.x, d.vel.y]);

test('clicking an idle dancer makes them a forming leader, logged in the change log', () => {
  const f = buildScenario('idleCrowd', { seed: 2 });
  f.run(60);
  const d = f.dancers[7];
  const c = f.startCongaWith(d.id);
  assert.ok(c);
  assert.equal(c.status, 'forming');
  assert.equal(c.origin, 'manual');
  assert.equal(c.leader, d);
  assert.equal(d.state, 'conga');
  assert.deepEqual(f.changeLog.at(-1), { step: 60, changes: {}, actions: [{ type: 'lead', id: d.id }] });
  // Clicking them again, or someone who isn't idle, does nothing and logs nothing.
  assert.equal(f.startCongaWith(d.id), null);
  assert.equal(f.startCongaWith(99999), null);
  assert.equal(f.changeLog.length, 1);
  f.run(120);
  assert.deepEqual(checkInvariants(f), []);
});

test('a clicked leader recruits like a formed one and is not capped by maxFormedCongas', () => {
  const f = buildScenario('fullNight', { seed: 3, params: { energyMode: 'manual', energyManual: 0.9, maxFormedCongas: 0 } });
  f.run(60);
  const ids = f.dancers.filter((d) => f.canLead(d)).slice(0, 2).map((d) => d.id);
  for (const id of ids) assert.ok(f.startCongaWith(id));
  assert.equal(f.congas.length, 2);
  // Watch for a recruit joining: some clicked line should go active within a minute.
  let active = false;
  for (let i = 0; i < 60 * 60 && !active; i++) {
    f.update();
    active = f.congas.some((c) => c.origin === 'manual' && c.status === 'active');
  }
  assert.ok(active, 'a clicked leader should recruit someone at ε 0.9');
  assert.equal(f.counters.manualLeaders, 2);
});

test('a run with clicks replays exactly from its recipe', () => {
  const a = buildScenario('fullNight', { seed: 5, params: { energyMode: 'manual', energyManual: 0.85 } });
  a.run(200);
  a.applyChanges({ Tc: 0.5 });
  a.startCongaWith(a.dancers.find((d) => a.canLead(d)).id); // same step as a param change
  a.run(500);
  a.startCongaWith(a.dancers.filter((d) => a.canLead(d)).at(-1).id);
  a.run(800);
  const json = JSON.parse(JSON.stringify(makeRecipe(a)));
  const { floor: b } = floorFromRecipe(json);
  b.run(json.steps);
  assert.deepEqual(snap(b), snap(a));
  assert.deepEqual(b.changeLog, a.changeLog);
});
