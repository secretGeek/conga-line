// Small 2D vector helpers. Vectors are plain {x, y} objects.
//
// Every function that returns a vector takes an optional `out` argument so hot
// loops can reuse scratch vectors instead of allocating. All functions are safe
// when `out` aliases an input.

/** @typedef {{x: number, y: number}} Vec */

/** @param {number} [x] @param {number} [y] @returns {Vec} */
export function vec(x = 0, y = 0) {
  return { x, y };
}

/** @param {Vec} a @param {Vec} [out] @returns {Vec} */
export function copy(a, out = { x: 0, y: 0 }) {
  out.x = a.x;
  out.y = a.y;
  return out;
}

/** @param {Vec} out @param {number} x @param {number} y @returns {Vec} */
export function set(out, x, y) {
  out.x = x;
  out.y = y;
  return out;
}

/** @param {Vec} a @param {Vec} b @param {Vec} [out] @returns {Vec} */
export function add(a, b, out = { x: 0, y: 0 }) {
  out.x = a.x + b.x;
  out.y = a.y + b.y;
  return out;
}

/** a − b. @param {Vec} a @param {Vec} b @param {Vec} [out] @returns {Vec} */
export function sub(a, b, out = { x: 0, y: 0 }) {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  return out;
}

/** @param {Vec} a @param {number} s @param {Vec} [out] @returns {Vec} */
export function scale(a, s, out = { x: 0, y: 0 }) {
  out.x = a.x * s;
  out.y = a.y * s;
  return out;
}

/** a + b·s (the workhorse of force accumulation). @param {Vec} a @param {Vec} b @param {number} s @param {Vec} [out] @returns {Vec} */
export function addScaled(a, b, s, out = { x: 0, y: 0 }) {
  out.x = a.x + b.x * s;
  out.y = a.y + b.y * s;
  return out;
}

/** @param {Vec} a @param {Vec} b @returns {number} */
export function dot(a, b) {
  return a.x * b.x + a.y * b.y;
}

/** z-component of the 3D cross product; positive when b is anticlockwise of a. @param {Vec} a @param {Vec} b @returns {number} */
export function cross(a, b) {
  return a.x * b.y - a.y * b.x;
}

/** @param {Vec} a @returns {number} */
export function lenSq(a) {
  return a.x * a.x + a.y * a.y;
}

/** @param {Vec} a @returns {number} */
export function len(a) {
  return Math.hypot(a.x, a.y);
}

/** @param {Vec} a @param {Vec} b @returns {number} */
export function distSq(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/** @param {Vec} a @param {Vec} b @returns {number} */
export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Unit vector in the direction of a. The zero vector stays zero (no NaN). @param {Vec} a @param {Vec} [out] @returns {Vec} */
export function normalize(a, out = { x: 0, y: 0 }) {
  const l = Math.hypot(a.x, a.y);
  if (l > 0) {
    out.x = a.x / l;
    out.y = a.y / l;
  } else {
    out.x = 0;
    out.y = 0;
  }
  return out;
}

/** Scale a down so its length is at most max; shorter vectors are unchanged. @param {Vec} a @param {number} max @param {Vec} [out] @returns {Vec} */
export function clampLength(a, max, out = { x: 0, y: 0 }) {
  const l2 = a.x * a.x + a.y * a.y;
  if (l2 > max * max) {
    const s = max / Math.sqrt(l2);
    out.x = a.x * s;
    out.y = a.y * s;
  } else {
    out.x = a.x;
    out.y = a.y;
  }
  return out;
}

/** Left-hand perpendicular (rotate +90°). @param {Vec} a @param {Vec} [out] @returns {Vec} */
export function perp(a, out = { x: 0, y: 0 }) {
  const x = a.x;
  out.x = -a.y;
  out.y = x;
  return out;
}

/** Rotate anticlockwise by angle (radians). @param {Vec} a @param {number} angle @param {Vec} [out] @returns {Vec} */
export function rotate(a, angle, out = { x: 0, y: 0 }) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const x = a.x * c - a.y * s;
  out.y = a.x * s + a.y * c;
  out.x = x;
  return out;
}

/** @param {Vec} a @param {Vec} b @param {number} t @param {Vec} [out] @returns {Vec} */
export function lerp(a, b, t, out = { x: 0, y: 0 }) {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  return out;
}

/** Unit vector at the given heading. @param {number} angle @param {Vec} [out] @returns {Vec} */
export function fromAngle(angle, out = { x: 0, y: 0 }) {
  out.x = Math.cos(angle);
  out.y = Math.sin(angle);
  return out;
}

/** Heading of a (radians, −π..π). @param {Vec} a @returns {number} */
export function angle(a) {
  return Math.atan2(a.y, a.x);
}

/** Wrap an angle into −π..π. @param {number} a @returns {number} */
export function wrapAngle(a) {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

/** True when both components are finite (no NaN or ±Infinity). @param {Vec} a @returns {boolean} */
export function isFiniteVec(a) {
  return Number.isFinite(a.x) && Number.isFinite(a.y);
}
