import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as v from '../src/sim/vec.js';

const close = (a, b, eps = 1e-12) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const closeVec = (a, b, eps = 1e-12) => {
  close(a.x, b.x, eps);
  close(a.y, b.y, eps);
};

test('basic arithmetic', () => {
  assert.deepEqual(v.add({ x: 1, y: 2 }, { x: 3, y: 4 }), { x: 4, y: 6 });
  assert.deepEqual(v.sub({ x: 1, y: 2 }, { x: 3, y: 5 }), { x: -2, y: -3 });
  assert.deepEqual(v.scale({ x: 1, y: -2 }, 3), { x: 3, y: -6 });
  assert.deepEqual(v.addScaled({ x: 1, y: 1 }, { x: 2, y: 3 }, 0.5), { x: 2, y: 2.5 });
  assert.equal(v.dot({ x: 1, y: 2 }, { x: 3, y: 4 }), 11);
  assert.equal(v.cross({ x: 1, y: 0 }, { x: 0, y: 1 }), 1);
  assert.equal(v.len({ x: 3, y: 4 }), 5);
  assert.equal(v.lenSq({ x: 3, y: 4 }), 25);
  assert.equal(v.dist({ x: 1, y: 1 }, { x: 4, y: 5 }), 5);
  assert.equal(v.distSq({ x: 1, y: 1 }, { x: 4, y: 5 }), 25);
});

test('out parameter is used and returned, and may alias an input', () => {
  const out = { x: 0, y: 0 };
  assert.equal(v.add({ x: 1, y: 1 }, { x: 1, y: 1 }, out), out);
  const a = { x: 1, y: 2 };
  v.add(a, a, a);
  assert.deepEqual(a, { x: 2, y: 4 });
  const p = { x: 1, y: 2 };
  v.perp(p, p);
  assert.deepEqual(p, { x: -2, y: 1 });
  const r = { x: 1, y: 0 };
  v.rotate(r, Math.PI / 2, r);
  closeVec(r, { x: 0, y: 1 });
});

test('normalize: unit length, and zero stays zero (no NaN)', () => {
  closeVec(v.normalize({ x: 3, y: 4 }), { x: 0.6, y: 0.8 });
  assert.deepEqual(v.normalize({ x: 0, y: 0 }), { x: 0, y: 0 });
});

test('clampLength only shortens', () => {
  closeVec(v.clampLength({ x: 3, y: 4 }, 2.5), { x: 1.5, y: 2 });
  assert.deepEqual(v.clampLength({ x: 0.3, y: 0.4 }, 2.5), { x: 0.3, y: 0.4 });
});

test('perp is left-hand (+90°), rotate is anticlockwise', () => {
  assert.deepEqual(v.perp({ x: 1, y: 0 }), { x: -0, y: 1 });
  closeVec(v.rotate({ x: 1, y: 0 }, Math.PI), { x: -1, y: 0 });
});

test('angles', () => {
  closeVec(v.fromAngle(Math.PI / 2), { x: 0, y: 1 });
  close(v.angle({ x: 0, y: -2 }), -Math.PI / 2);
  close(Math.abs(v.wrapAngle(3 * Math.PI)), Math.PI, 1e-9); // ±π are the same heading
  close(v.wrapAngle(-Math.PI / 2 - 4 * Math.PI), -Math.PI / 2, 1e-9);
  close(v.wrapAngle(0.5), 0.5);
});

test('lerp and isFiniteVec', () => {
  assert.deepEqual(v.lerp({ x: 0, y: 0 }, { x: 2, y: 4 }, 0.25), { x: 0.5, y: 1 });
  assert.ok(v.isFiniteVec({ x: 1, y: 2 }));
  assert.ok(!v.isFiniteVec({ x: NaN, y: 2 }));
  assert.ok(!v.isFiniteVec({ x: 1, y: Infinity }));
});
