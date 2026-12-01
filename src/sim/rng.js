// Seeded randomness. Sim code must never call Math.random().
//
// mulberry32 is a tiny 32-bit-state PRNG: fast, good enough statistically for a
// simulation, and its whole state is one integer, so saving/restoring a stream
// (for exported runs later) is trivial.
//
// Each subsystem gets its own named stream, seeded from hash(masterSeed, name).
// Changing how many numbers one subsystem draws then can't reshuffle another:
// same seed → same crowd layout even after the spruiking rules change.

/** Stream names used by the Floor. Add new subsystems to the end; order doesn't affect seeding. */
export const STREAM_NAMES = Object.freeze([
  'spawn',
  'jiggle',
  'music',
  'formation',
  'spruik',
  'join',
  'leave',
  'steerNoise',
  'merge', // added in milestone 10 (stream seeds don't depend on list order)
  'drift', // slow random walk of jiggle homes
]);

/**
 * Murmur3 32-bit finaliser: scrambles bits so nearby inputs give unrelated outputs.
 * @param {number} h
 * @returns {number} unsigned 32-bit
 */
function fmix32(h) {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * FNV-1a over UTF-16 code units, then finalised. Stable across platforms.
 * @param {string} s
 * @returns {number} unsigned 32-bit
 */
export function hashString(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return fmix32(h);
}

/**
 * Seed for a named stream derived from the master seed.
 * @param {number} masterSeed any integer (taken mod 2^32)
 * @param {string} name
 * @returns {number} unsigned 32-bit
 */
export function deriveSeed(masterSeed, name) {
  return hashString(`${masterSeed >>> 0}/${name}`);
}

/** Seeded PRNG (mulberry32) with convenience helpers. */
export class Rng {
  /** @param {number} seed */
  constructor(seed) {
    /** Entire generator state. Public so runs can be snapshotted. */
    this.state = seed >>> 0;
  }

  /** Uniform in [0, 1). @returns {number} */
  next() {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform in [min, max). @param {number} min @param {number} max @returns {number} */
  range(min, max) {
    return min + (max - min) * this.next();
  }

  /** Integer in [min, maxExclusive). @param {number} min @param {number} maxExclusive @returns {number} */
  int(min, maxExclusive) {
    return min + Math.floor((maxExclusive - min) * this.next());
  }

  /** True with probability p. @param {number} p @returns {boolean} */
  chance(p) {
    return this.next() < p;
  }

  /**
   * Normal deviate via Box–Muller. Always consumes exactly two draws (no cached
   * spare), which keeps "how many numbers did that use" easy to reason about.
   * @param {number} [mean] @param {number} [sd] @returns {number}
   */
  gaussian(mean = 0, sd = 1) {
    const u = 1 - this.next(); // (0, 1], so log() is finite
    const v = this.next();
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /** Normal deviate clamped to mean ± k·sd. @param {number} mean @param {number} sd @param {number} k @returns {number} */
  gaussianClamped(mean, sd, k) {
    const g = this.gaussian(mean, sd);
    return Math.min(mean + k * sd, Math.max(mean - k * sd, g));
  }

  /** Uniformly chosen element. @template T @param {readonly T[]} arr @returns {T} */
  pick(arr) {
    if (arr.length === 0) throw new Error('pick from empty array');
    return arr[Math.floor(this.next() * arr.length)];
  }

  /**
   * Element chosen with probability proportional to weight(el). Returns
   * undefined if all weights are zero. Uses one draw.
   * @template T @param {readonly T[]} arr @param {(el: T) => number} weight @returns {T | undefined}
   */
  weightedPick(arr, weight) {
    let total = 0;
    for (const el of arr) total += Math.max(0, weight(el));
    if (total <= 0) return undefined;
    let r = this.next() * total;
    for (const el of arr) {
      r -= Math.max(0, weight(el));
      if (r < 0) return el;
    }
    return arr[arr.length - 1]; // floating-point fallthrough
  }
}

/**
 * One independent Rng per subsystem, all derived from the master seed.
 * @param {number} masterSeed
 * @param {readonly string[]} [names]
 * @returns {Record<string, Rng>}
 */
export function createStreams(masterSeed, names = STREAM_NAMES) {
  /** @type {Record<string, Rng>} */
  const streams = {};
  for (const name of names) streams[name] = new Rng(deriveSeed(masterSeed, name));
  return streams;
}
