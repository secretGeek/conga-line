// Splits (a gap held open too long breaks a line in two) and merges (a
// shorter line's leader spots a longer line's tail and joins on the back).
//
// Step-pipeline stage 5. Merge decisions use the `merge` random stream.

import { mergeSlot } from './steering.js';

/** @typedef {import('./dancer.js').Dancer} Dancer */
/** @typedef {import('./conga.js').Conga} Conga */
/** @typedef {import('./floor.js').Floor} Floor */

/**
 * Split any line whose gap has stayed above splitGap for splitDelay.
 * At most one split per line per step; the next is found on a later step.
 * @param {Floor} floor @param {number} dt
 */
export function updateSplits(floor, dt) {
  const p = floor.params;
  for (const c of [...floor.congas]) {
    if (c.status !== 'active' || c.ring) continue; // rings hold together until they dissolve
    /** @type {Dancer | null} */
    let splitAt = null;
    for (let d = c.leader.behind; d; d = d.behind) {
      const a = /** @type {Dancer} */ (d.ahead);
      const gap = Math.hypot(d.pos.x - a.pos.x, d.pos.y - a.pos.y);
      d.gapTimer = gap > p.splitGap ? d.gapTimer + dt : 0;
      if (p.splitsEnabled && !splitAt && d.gapTimer > p.splitDelay) splitAt = a;
    }
    if (splitAt) split(floor, c, splitAt);
  }
}

/**
 * Split c behind `a`. Front keeps its leader and gets `a` as new tail (current
 * streak, no increment). Back becomes a new line led by the first dancer
 * behind the gap, with the slice of trail it was already following; its tail
 * keeps their tailTime and the line keeps the old streak. A part of one isn't
 * a line: that person goes idle.
 * @param {Floor} floor @param {Conga} c @param {Dancer} a
 */
export function split(floor, c, a) {
  const p = floor.params;
  const back = c.splitAfter(a, floor.nextCongaId++, floor.time, p.trailPruneMargin);
  back.dropoutStreak = c.dropoutStreak;
  back.knownTail = back.tail; // the old tail is still the tail: keep their tailTime and patience
  floor.counters.splits++;
  floor.addEvent('split', a.pos);

  if (back.length === 1) {
    floor.dissolveConga(back, false);
  } else {
    floor.congas.push(back);
    back.reproject(p);
  }
  if (c.length === 1) {
    floor.dissolveConga(c, false);
  } else {
    c.reproject(p);
    floor.syncTail(c);
  }
}

/** Can the leader see this point (no table in the way, within range)? @param {Floor} floor @param {Dancer} from @param {{x: number, y: number}} to @param {number} range */
function canSee(floor, from, to, range, fov = Math.PI) {
  if (Math.hypot(to.x - from.pos.x, to.y - from.pos.y) > range) return false;
  if (fov < Math.PI) {
    const heading = from.conga?.heading ?? from.heading;
    const a = Math.atan2(to.y - from.pos.y, to.x - from.pos.x) - heading;
    if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) > fov) return false;
  }
  for (const o of floor.obstacles) if (o.intersectsSegment(from.pos, to, 0)) return false;
  return true;
}

/**
 * Merge sighting, pursuit and absorption.
 * - A line's leader who sees the tail of a *longer* active line decides once
 *   per sighting (mergeChance) whether to go for it.
 * - While merging, the leader steers for the slot behind that tail
 *   (steering.leaderSteering handles the boosted speed).
 * - Only tails within mergeSightAngle of the leader's heading are spotted (nobody sees behind their back).
 * - Gives up if the target is out of sight for longer than mergeLostSightTime, dissolves, or isn't longer any more.
 * - On reaching the slot: the longer line absorbs this one.
 * Self-merge (selfMergeEnabled): a leader of a line of at least
 * selfMergeMinLength who spots their own tail goes for it with
 * selfMergeChance, using the same pursuit; on arrival the line closes into a
 * ring (see closeRing). Rings don't go looking for merges, but a ring's tail
 * is still a target, for a line of any length (a ring is a party anyone can
 * join). When the merging leader gets within ringMakeRoomDistance, the ring's
 * head drops back to open a gap; on arrival the line is attached behind the
 * ring's tail and the head takes hold of the newcomers' tail, so the ring
 * grows by the whole line.
 * Long-range checks loop over the few lines directly, not the spatial hash.
 * @param {Floor} floor @param {number} dt
 */
export function updateMerges(floor, dt) {
  const p = floor.params;
  const rng = floor.rng.merge;
  for (const c of [...floor.congas]) {
    if (!floor.congas.includes(c) || c.status !== 'active') continue;
    if (c.ring) {
      // Make room when a merging leader is close to the slot behind our tail.
      c.makingRoom = false;
      for (const o of floor.congas) {
        if (o === c || o.mergeTarget !== c) continue;
        const s = mergeSlot(c, o.leader, p);
        if (Math.hypot(s.x - o.leader.pos.x, s.y - o.leader.pos.y) < p.ringMakeRoomDistance) c.makingRoom = true;
      }
      // People leave rings too (fatigue, song changes, dissolving). A ring this
      // small isn't a ring any more: it opens back into a line.
      if (c.length < RING_MIN_LENGTH) openRing(floor, c);
      continue;
    }
    const L = c.leader;

    if (c.mergeTarget === c) {
      // Chasing our own tail.
      c.mergeLostFor = canSee(floor, L, c.tail.pos, p.mergeSightRange * 1.25) ? 0 : c.mergeLostFor + dt;
      if (!p.selfMergeEnabled || c.length < p.selfMergeMinLength || c.mergeLostFor > p.mergeLostSightTime) {
        c.mergeTarget = null;
        c.mergeLostFor = 0;
        floor.counters.mergeGiveUps++;
        continue;
      }
      const slot = mergeSlot(c, L, p);
      if (Math.hypot(slot.x - L.pos.x, slot.y - L.pos.y) <= p.mergeArriveDistance) closeRing(floor, c);
      continue;
    }

    if (c.mergeTarget) {
      const t = c.mergeTarget;
      const alive = floor.congas.includes(t) && t.status === 'active';
      // Once committed, the leader can look round (no field of view), and a
      // tail lost behind a table for a moment is remembered for mergeLostSightTime.
      c.mergeLostFor = canSee(floor, L, t.tail.pos, p.mergeSightRange * 1.25) ? 0 : c.mergeLostFor + dt;
      if (!alive || !p.mergesEnabled || (!t.ring && t.length <= c.length) || c.mergeLostFor > p.mergeLostSightTime) {
        c.mergeTarget = null;
        c.mergeLostFor = 0;
        floor.counters.mergeGiveUps++;
        continue;
      }
      const slot = mergeSlot(t, L, p);
      const arrive = t.ring ? p.ringArriveDistance : p.mergeArriveDistance;
      if (Math.hypot(slot.x - L.pos.x, slot.y - L.pos.y) <= arrive) absorbInto(floor, t, c);
      continue;
    }

    // Own tail: considered once per sighting, like another line's.
    if (p.selfMergeEnabled && c.length >= p.selfMergeMinLength) {
      const inSight = canSee(floor, L, c.tail.pos, p.mergeSightRange, p.mergeSightAngle);
      if (!inSight) c.sighted.delete(c.id);
      else if (!c.sighted.has(c.id)) {
        c.sighted.add(c.id);
        if (rng.chance(p.selfMergeChance)) {
          c.mergeTarget = c;
          c.mergeLostFor = 0;
          floor.counters.mergeAttempts++;
          floor.addEvent('mergeStart', L.pos, c.tail.pos);
          continue;
        }
      }
    }

    // Sighting: each line in view is considered once, until it goes out of view again.
    for (const o of floor.congas) {
      if (o === c || o.status !== 'active') continue;
      const inSight = (o.ring || o.length > c.length) && canSee(floor, L, o.tail.pos, p.mergeSightRange, p.mergeSightAngle);
      if (!inSight) {
        c.sighted.delete(o.id);
        continue;
      }
      if (c.sighted.has(o.id)) continue;
      c.sighted.add(o.id);
      if (p.mergesEnabled && rng.chance(p.mergeChance)) {
        c.mergeTarget = o;
        c.mergeLostFor = 0;
        floor.counters.mergeAttempts++;
        floor.addEvent('mergeStart', L.pos, o.tail.pos);
        break;
      }
    }
  }
}

/**
 * The longer line takes the shorter one on its back. Counts as someone
 * joining its tail: the streak resets; the combined tail (the shorter line's
 * tail) keeps their tailTime with patience recalculated at streak 0.
 * @param {Floor} floor @param {Conga} longer @param {Conga} shorter
 */
export function absorbInto(floor, longer, shorter) {
  const p = floor.params;
  const formerTail = longer.tail;
  longer.absorb(shorter);
  formerTail.tailTime = 0;
  longer.dropoutStreak = 0;
  longer.knownTail = longer.tail;
  longer.tail.tailPatienceLimit = floor.tailPatienceFor(longer);
  if (longer.ring) {
    // The ring's head now holds the newcomers' tail; still nobody's tail.
    longer.makingRoom = false;
    floor.syncTail(longer);
  }
  longer.reproject(p);
  const i = floor.congas.indexOf(shorter);
  if (i >= 0) floor.congas.splice(i, 1);
  for (const o of floor.congas) {
    // Someone chasing the shorter line's tail is still chasing the same person, now the combined line's tail.
    if (o.mergeTarget === shorter) o.mergeTarget = o === longer ? null : longer;
    o.sighted.delete(shorter.id);
  }
  floor.counters.merges++;
  floor.addEvent('merge', formerTail.pos);
}

/** Below this many people a ring opens back into an ordinary line. */
export const RING_MIN_LENGTH = 4;

/**
 * Self-merge complete: the leader takes hold of their own tail. The line
 * becomes a ring: no leader, no tail (so no tail fatigue or drop-outs), and
 * the former leader just chases the former tail. Counts as someone joining
 * the tail, so the drop-out streak resets.
 * @param {Floor} floor @param {Conga} c
 */
export function closeRing(floor, c) {
  c.ring = true;
  c.mergeTarget = null;
  c.mergeLostFor = 0;
  c.sighted.clear();
  c.lane.active = false;
  c.dropoutStreak = 0;
  floor.syncTail(c);
  floor.counters.selfMerges++;
  floor.addEvent('merge', c.tail.pos);
}

/**
 * A ring too small to be one lets go: the head leads again, heading the way
 * they're moving, and the tail is a tail again (fresh patience).
 * @param {Floor} floor @param {Conga} c
 */
export function openRing(floor, c) {
  c.ring = false;
  const L = c.leader;
  c.heading = Math.atan2(L.vel.y, L.vel.x);
  c.wander = c.heading;
  c.knownTail = null; // so syncTail treats the tail as new
  floor.syncTail(c);
  floor.counters.ringsOpened++;
}
