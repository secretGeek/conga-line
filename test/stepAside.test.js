import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepAside } from '../src/sim/spruiking.js';
import { DEFAULT_PARAMS } from '../src/params.js';
import { CircleObstacle } from '../src/sim/obstacles.js';

const floorWith = (over = {}, obstacles = []) => ({ params: { ...DEFAULT_PARAMS, ...over }, width: 14, height: 10, obstacles });
const dancer = (x, y, heading = 0) => ({ pos: { x, y }, home: { x, y }, heading });

test('someone in the leader\'s path steps sideways, not ahead of the line', () => {
  const leader = dancer(5, 5, 0); // heading +x
  const t = dancer(5.6, 5.1); // ahead, slightly to the left (+y)
  stepAside(t, leader, floorWith());
  assert.equal(t.home.x, 5.6, 'no forward component');
  assert.ok(Math.abs(t.home.y - (5.1 + DEFAULT_PARAMS.resistStepAside)) < 1e-9);
});

test('someone behind the spruiker steps straight away from them', () => {
  const tail = dancer(5, 5, 0);
  const t = dancer(4.4, 5);
  stepAside(t, tail, floorWith());
  assert.ok(Math.abs(t.home.x - (4.4 - DEFAULT_PARAMS.resistStepAside)) < 1e-9);
  assert.equal(t.home.y, 5);
});

test('out of range, turned off, or into a table: nobody moves', () => {
  const s = dancer(5, 5, 0);
  const far = dancer(5, 6.2);
  stepAside(far, s, floorWith());
  assert.deepEqual(far.home, { x: 5, y: 6.2 });
  const off = dancer(5, 5.5);
  stepAside(off, s, floorWith({ resistStepAside: 0 }));
  assert.deepEqual(off.home, { x: 5, y: 5.5 });
  const blocked = dancer(5, 5.5);
  stepAside(blocked, s, floorWith({}, [new CircleObstacle(5, 6.1, 0.4)]));
  assert.deepEqual(blocked.home, { x: 5, y: 5.5 });
});
