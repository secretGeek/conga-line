import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Floor } from '../src/sim/floor.js';
import { buildScenario, ovalRoute } from '../src/scenarios.js';
import { checkInvariants } from '../src/metrics.js';

const QUIET = { energyMode: 'manual', energyManual: 0.7, formationEnabled: false, recruitmentEnabled: false, leavingEnabled: false, splitsEnabled: false, mergesEnabled: false, serpentineEnabled: false };

/** Run with invariants checked every few steps. */
function run(f, steps, every = 10) {
  for (let i = 0; i < steps; i++) {
    f.update();
    if (i % every === 0) assert.deepEqual(checkInvariants(f), [], `step ${f.stepCount}`);
  }
}

test('milestone 6: with recruitment off, would-be leaders never grow a line', () => {
  const f = buildScenario('fullNight', { seed: 2, params: { energyMode: 'manual', energyManual: 1, recruitmentEnabled: false } });
  let maxLen = 0;
  for (let i = 0; i < 60 * 120; i++) {
    f.update();
    for (const c of f.congas) maxLen = Math.max(maxLen, c.length);
  }
  assert.ok(f.counters.formations > 0);
  assert.equal(maxLen, 1);
  assert.equal(f.counters.recruitments, 0);
});

test('milestone 6: lines grow only by recruits joining; failed and successful spruiks are both recorded', () => {
  const f = buildScenario('fullNight', { seed: 3, params: { energyMode: 'manual', energyManual: 0.8, leavingEnabled: false, splitsEnabled: false, mergesEnabled: false } });
  const seen = new Set();
  for (let i = 0; i < 60 * 180; i++) {
    f.update();
    for (const e of f.events) seen.add(e.type);
    if (i % 60 === 0) assert.deepEqual(checkInvariants(f), []);
    // Every member is a leader or got there by a recorded join.
    const members = f.congas.reduce((a, c) => a + c.length, 0);
    const j = f.counters.joins;
    assert.equal(members, f.congas.length + j.breakIn + j.waitForGap + j.waitForTail);
  }
  assert.ok(f.counters.recruitments > 5, `recruitments ${f.counters.recruitments}`);
  assert.ok(f.counters.failedSpruiks > f.counters.recruitments, 'most attempts fail');
  assert.ok(seen.has('recruit') && seen.has('spruikFail') && seen.has('join'));
});

test('milestone 7: breakIn and gap joins happen in their scenarios', () => {
  const b = buildScenario('breakIn', { seed: 1 });
  run(b, 300);
  assert.equal(b.counters.joins.breakIn, 1);
  assert.equal(b.congas[0].length, 13);

  const g = buildScenario('gapJoin', { seed: 1 });
  run(g, 300);
  assert.equal(g.counters.joins.waitForGap, 1);
  assert.equal(g.congas[0].length, 15);
});

/** A line on the oval and one recruit standing beside the route ahead of it. */
function lineAndRecruit(plan, recruitPos) {
  const f = new Floor({ seed: 4, params: QUIET });
  const line = f.placeLine(10, 9.0, 8.2, 0);
  line.route = ovalRoute();
  const r = f.addDancer(recruitPos);
  f.recruit(r, line.leader);
  r.joinPlan = plan;
  r.recruitDeadline = f.time + 60;
  return { f, line, r };
}

test('milestone 7: a waitForTail recruit waits for the line to pass, then catches the moving tail', () => {
  // Beside the route, ahead of the leader (the right-hand side of the oval).
  const { f, line, r } = lineAndRecruit('waitForTail', { x: 13.0, y: 5.0 });
  let waitedWhileLinePassed = false;
  let joinedAt = -1;
  for (let i = 0; i < 60 * 40 && joinedAt < 0; i++) {
    f.update();
    if (r.state === 'recruited' && !r.approach && line.leader.pos.y < 5.0) waitedWhileLinePassed = true;
    if (r.state === 'conga') joinedAt = f.time;
  }
  assert.ok(joinedAt > 0, 'joined');
  assert.ok(waitedWhileLinePassed, 'let the leader go past first');
  assert.equal(f.counters.joins.waitForTail, 1);
  assert.equal(line.tail, r);
  assert.ok(Math.hypot(line.tail.vel.x, line.tail.vel.y) > 0.2, 'the tail was moving');
  run(f, 120);
});

test('milestone 7: a breakIn recruit with nothing in reach falls back; a recruit who waits too long goes idle', () => {
  // Far from the oval route: corner of the floor.
  const { f, r } = lineAndRecruit('breakIn', { x: 7.0, y: 5.0 }); // centre: the oval never comes within reach
  r.recruitDeadline = f.time + 15;
  let sawFallback = false;
  for (let i = 0; i < 60 * 20; i++) {
    f.update();
    if (r.state === 'recruited' && r.joinPlan !== 'breakIn') sawFallback = true;
  }
  assert.ok(sawFallback);
  assert.ok(f.counters.fallbacks >= 1);
  assert.equal(r.state, 'idle');
  assert.equal(f.counters.giveUps, 1);
});

test('milestone 7: if the recruiter leaves the line, the recruitment fails', () => {
  const { f, line, r } = lineAndRecruit('waitForTail', { x: 13.0, y: 5.0 });
  f.run(10);
  const leader = line.leader;
  f.detach(leader);
  f.becomeIdle(leader);
  f.update();
  assert.equal(r.state, 'idle');
  assert.equal(f.counters.recruitFailures, 1);
});
