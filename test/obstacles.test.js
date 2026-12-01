import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CircleObstacle, RectObstacle, defaultLayout, obstaclesFromJSON } from '../src/sim/obstacles.js';
import { buildScenario } from '../src/scenarios.js';
import { checkInvariants, measure } from '../src/metrics.js';
import { Rng } from '../src/sim/rng.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

test('circle: signed distance, closest point, normal', () => {
  const c = new CircleObstacle(2, 3, 1);
  close(c.signedDistance({ x: 5, y: 3 }), 2);
  close(c.signedDistance({ x: 2, y: 3.5 }), -0.5);
  const cp = c.closestPoint({ x: 2, y: 10 });
  close(cp.x, 2);
  close(cp.y, 4);
  const n = c.normalAt({ x: 0, y: 3 });
  close(n.x, -1);
  close(n.y, 0);
});

test('axis-aligned rect: signed distance inside, outside, at corners', () => {
  const r = new RectObstacle(0, 0, 2, 1);
  close(r.signedDistance({ x: 3, y: 0 }), 1);
  close(r.signedDistance({ x: 0, y: -1.5 }), 0.5);
  close(r.signedDistance({ x: 0, y: 0 }), -1); // nearest edges are the long sides
  close(r.signedDistance({ x: 1.9, y: 0 }), -0.1);
  close(r.signedDistance({ x: 5, y: 5 }), Math.hypot(3, 4)); // corner region
  const cp = r.closestPoint({ x: 1.9, y: 0.2 });
  close(cp.x, 2);
  close(cp.y, 0.2);
  const n = r.normalAt({ x: 0.5, y: -0.9 });
  close(n.x, 0);
  close(n.y, -1);
});

test('rotated rect matches the unrotated one in its own frame', () => {
  const a = 0.7;
  const rr = new RectObstacle(5, 4, 1.5, 0.4, a);
  const flat = new RectObstacle(0, 0, 1.5, 0.4, 0);
  const rng = new Rng(9);
  for (let i = 0; i < 500; i++) {
    const lx = rng.range(-3, 3);
    const ly = rng.range(-2, 2);
    const wx = 5 + lx * Math.cos(a) - ly * Math.sin(a);
    const wy = 4 + lx * Math.sin(a) + ly * Math.cos(a);
    close(rr.signedDistance({ x: wx, y: wy }), flat.signedDistance({ x: lx, y: ly }), 1e-9);
  }
});

test('closestPoint lies on the boundary; pushOut reaches exactly minDist', () => {
  const rng = new Rng(4);
  const shapes = [new CircleObstacle(5, 5, 0.6), new RectObstacle(5, 5, 1.2, 0.5, 0.35)];
  for (const s of shapes) {
    for (let i = 0; i < 500; i++) {
      const p = { x: rng.range(3, 7), y: rng.range(3, 7) };
      close(s.signedDistance(s.closestPoint(p)), 0, 1e-9);
      const q = { ...p };
      const moved = s.pushOut(q, 0.18);
      if (s.signedDistance(p) >= 0.18) assert.equal(moved, false);
      else close(s.signedDistance(q), 0.18, 1e-9);
    }
  }
});

test('intersectsSegment: circle and rotated rect, with padding', () => {
  const c = new CircleObstacle(0, 0, 1);
  assert.equal(c.intersectsSegment({ x: -3, y: 0 }, { x: 3, y: 0 }), true);
  assert.equal(c.intersectsSegment({ x: -3, y: 1.5 }, { x: 3, y: 1.5 }), false);
  assert.equal(c.intersectsSegment({ x: -3, y: 1.5 }, { x: 3, y: 1.5 }, 0.6), true);
  assert.equal(c.intersectsSegment({ x: 2, y: 0 }, { x: 4, y: 0 }), false); // segment ends before it
  const r = new RectObstacle(0, 0, 2, 0.2, Math.PI / 4);
  assert.equal(r.intersectsSegment({ x: -3, y: 3 }, { x: 3, y: -3 }), true); // crosses the middle
  assert.equal(r.intersectsSegment({ x: 1.5, y: -1.5 }, { x: 3, y: -3 }), false); // off to the side of a diagonal bar
  assert.equal(r.intersectsSegment({ x: 0.1, y: 0 }, { x: 0.2, y: 0 }), true); // wholly inside
});

test('layouts round-trip through JSON', () => {
  const json = defaultLayout().map((o) => o.toJSON());
  const back = obstaclesFromJSON(JSON.parse(JSON.stringify(json)));
  assert.deepEqual(back.map((o) => o.toJSON()), json);
});

test('tables scenario: spawns outside tables, nobody ever inside one', () => {
  for (const seed of [1, 2, 3]) {
    const f = buildScenario('tables', { seed, dancerCount: 200, params: { energyManual: 1 } });
    assert.deepEqual(checkInvariants(f), []);
    for (let i = 0; i < 900; i++) {
      f.update();
      const e = checkInvariants(f);
      assert.deepEqual(e, [], `seed ${seed} step ${f.stepCount}`);
    }
    assert.ok(measure(f).motion.idleExcursion > 0.03);
  }
});
