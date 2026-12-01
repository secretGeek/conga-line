import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Rng, createStreams, deriveSeed, hashString, STREAM_NAMES } from '../src/sim/rng.js';

const draw = (rng, n) => Array.from({ length: n }, () => rng.next());

test('same seed gives the same sequence', () => {
  assert.deepEqual(draw(new Rng(42), 1000), draw(new Rng(42), 1000));
});

test('different seeds give different sequences', () => {
  assert.notDeepEqual(draw(new Rng(1), 20), draw(new Rng(2), 20));
});

test('known mulberry32 output (guards against accidental algorithm changes)', () => {
  // Reference values for mulberry32(0), from the canonical implementation.
  const r = new Rng(0);
  const first = [r.next(), r.next(), r.next()];
  assert.deepEqual(
    first.map((x) => Math.round(x * 4294967296)),
    [1144304738, 1416247, 958946056],
  );
});

test('next() is in [0, 1) and roughly uniform', () => {
  const r = new Rng(7);
  const buckets = new Array(10).fill(0);
  for (let i = 0; i < 100000; i++) {
    const x = r.next();
    assert.ok(x >= 0 && x < 1);
    buckets[Math.floor(x * 10)]++;
  }
  for (const b of buckets) assert.ok(Math.abs(b - 10000) < 500, `bucket ${b}`);
});

test('state can be saved and restored', () => {
  const r = new Rng(99);
  draw(r, 17);
  const saved = r.state;
  const a = draw(r, 50);
  r.state = saved;
  assert.deepEqual(draw(r, 50), a);
});

test('helpers: range, int, chance, pick, weightedPick', () => {
  const r = new Rng(3);
  for (let i = 0; i < 1000; i++) {
    const x = r.range(-2, 5);
    assert.ok(x >= -2 && x < 5);
    const k = r.int(3, 6);
    assert.ok(Number.isInteger(k) && k >= 3 && k < 6);
  }
  assert.equal(r.chance(0), false);
  assert.equal(r.chance(1), true);
  const arr = ['a', 'b', 'c'];
  for (let i = 0; i < 100; i++) assert.ok(arr.includes(r.pick(arr)));
  assert.throws(() => r.pick([]));
  // Zero-weight items are never picked; all-zero gives undefined.
  for (let i = 0; i < 200; i++) assert.equal(r.weightedPick([1, 2, 3], (x) => (x === 2 ? 1 : 0)), 2);
  assert.equal(r.weightedPick([1, 2], () => 0), undefined);
});

test('weightedPick follows weights', () => {
  const r = new Rng(11);
  let heavy = 0;
  for (let i = 0; i < 20000; i++) if (r.weightedPick(['light', 'heavy'], (x) => (x === 'heavy' ? 3 : 1)) === 'heavy') heavy++;
  assert.ok(Math.abs(heavy / 20000 - 0.75) < 0.02, `heavy fraction ${heavy / 20000}`);
});

test('gaussian has the right mean and sd; clamped version stays in bounds', () => {
  const r = new Rng(5);
  const n = 50000;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const g = r.gaussian(0.27, 0.03);
    assert.ok(Number.isFinite(g));
    sum += g;
    sumSq += g * g;
  }
  const mean = sum / n;
  const sd = Math.sqrt(sumSq / n - mean * mean);
  assert.ok(Math.abs(mean - 0.27) < 0.001, `mean ${mean}`);
  assert.ok(Math.abs(sd - 0.03) < 0.001, `sd ${sd}`);
  for (let i = 0; i < 10000; i++) {
    const g = r.gaussianClamped(0.27, 0.03, 3);
    assert.ok(g >= 0.27 - 0.09 - 1e-12 && g <= 0.27 + 0.09 + 1e-12);
  }
});

test('hashString / deriveSeed are stable and distinguish names and seeds', () => {
  assert.equal(hashString('abc'), hashString('abc'));
  assert.notEqual(hashString('abc'), hashString('abd'));
  assert.equal(deriveSeed(1, 'spawn'), deriveSeed(1, 'spawn'));
  assert.notEqual(deriveSeed(1, 'spawn'), deriveSeed(1, 'jiggle'));
  assert.notEqual(deriveSeed(1, 'spawn'), deriveSeed(2, 'spawn'));
});

test('streams: one per subsystem, all different from each other', () => {
  const s = createStreams(1234);
  assert.deepEqual(Object.keys(s).sort(), [...STREAM_NAMES].sort());
  const firsts = STREAM_NAMES.map((name) => draw(s[name], 5).join(','));
  assert.equal(new Set(firsts).size, STREAM_NAMES.length);
});

test('streams: same master seed reproduces every stream', () => {
  const a = createStreams(77);
  const b = createStreams(77);
  for (const name of STREAM_NAMES) assert.deepEqual(draw(a[name], 100), draw(b[name], 100));
});

test('streams are independent: consuming one never changes another', () => {
  const quiet = createStreams(2024);
  const busy = createStreams(2024);
  // In `busy`, the spruik subsystem draws a lot more (as if its rules changed).
  draw(busy.spruik, 12345);
  busy.join.gaussian();
  for (const name of STREAM_NAMES) {
    if (name === 'spruik' || name === 'join') continue;
    assert.deepEqual(draw(busy[name], 200), draw(quiet[name], 200), `stream ${name} was disturbed`);
  }
});

test('stream seeds do not depend on which other streams exist', () => {
  const all = createStreams(9);
  const onlySpawn = createStreams(9, ['spawn']);
  assert.deepEqual(draw(onlySpawn.spawn, 50), draw(all.spawn, 50));
});
