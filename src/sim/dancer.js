// A single dancer. Plain data plus a few derived getters; behaviour lives in
// steering.js, spruiking.js, joining.js etc. so rules can be swapped easily.

/** @typedef {import('./vec.js').Vec} Vec */
/** @typedef {import('./rng.js').Rng} Rng */
/** @typedef {import('../params.js').Params} Params */
/** @typedef {'idle' | 'recruited' | 'conga' | 'leaving' | 'dropout'} DancerState */
/** @typedef {'breakIn' | 'waitForGap' | 'waitForTail'} JoinPlan */

export class Dancer {
  /**
   * Personality and arm length are drawn from the `spawn` stream in a fixed
   * order, so the same seed always gives the same crowd.
   * @param {number} id
   * @param {Vec} pos
   * @param {Rng} rng the floor's `spawn` stream
   * @param {Params} p
   */
  constructor(id, pos, rng, p) {
    this.id = id;
    this.pos = { x: pos.x, y: pos.y };
    this.vel = { x: 0, y: 0 };
    this.heading = rng.range(-Math.PI, Math.PI);
    /** @type {DancerState} */
    this.state = 'idle';

    this.armLength = rng.gaussianClamped(p.armLengthMean, p.armLengthSd, 3);
    this.enthusiasm = rng.next();
    this.spruikiness = rng.next();
    // Most people are only mildly tipsy: skew towards 0, mean scaled by intoxicationMean.
    this.intoxication = Math.min(1, rng.next() ** 2 * (p.intoxicationMean / (1 / 3)));
    this.patience = rng.next();

    this.home = { x: pos.x, y: pos.y };
    /** Base facing direction an idle dancer turns around. */
    this.facing = this.heading;

    // ── Line membership ──
    /** @type {import('./conga.js').Conga | null} */
    this.conga = null;
    /** @type {Dancer | null} */
    this.ahead = null;
    /** @type {Dancer | null} */
    this.behind = null;
    this.trailS = 0;
    /** Seconds the gap in front of this dancer has exceeded splitGap. */
    this.gapTimer = 0;
    /** Whether a table blocked the straight line to the person ahead this step (debug). */
    this.blocked = false;

    // ── Tail ──
    this.tailTime = 0;
    this.tailPatienceLimit = Infinity;

    // ── Spruiking ──
    this.spruiking = false;
    this.spruikTimer = 0;

    // ── Recruitment / joining ──
    /** @type {JoinPlan | null} */
    this.joinPlan = null;
    /** @type {Dancer | null} */
    this.recruitedBy = null;
    this.recruitedAt = 0;
    this.recruitDeadline = 0;
    /**
     * Slot the recruit is currently approaching: insert after `after`,
     * expecting `before` (null = joining at the tail).
     * @type {{ after: Dancer, before: Dancer | null } | null}
     */
    this.approach = null;
    /** Seconds spent waiting on the current plan (for falling back). */
    this.planTime = 0;

    // ── Leaving ──
    this.fatigue = 0;
    this.recruitResistUntil = 0;
    this.recruitResistTotal = 0; // for the drop-out colour fade
    /** Line this dancer is stepping away from (leaving or dropping out), or null. */
    /** @type {import('./conga.js').Conga | null} */
    this.clearingFrom = null;
    this.clearingTime = 0;

    // ── Per-step scratch and noise state ──
    this.force = { x: 0, y: 0 };
    /** Ornstein–Uhlenbeck jiggle force (idle) — has memory, unlike white noise. */
    this.jig = { x: 0, y: 0 };
    this.jigHeading = 0;
    /** Slow OU velocity of `home` (m/s): the spot they dance on wanders over time. */
    this.drift = { x: 0, y: 0 };
    /** Magnitude of separation force this step (drives home relaxation). */
    this.jostle = 0;
    /** Optional per-dancer speed cap (scenarios use it for a slow member), and when it expires. */
    this.speedCap = Infinity;
    this.speedCapUntil = 0;
  }

  get isLeader() {
    return this.conga !== null && this.conga.leader === this && !this.conga.ring;
  }

  get isTail() {
    return this.conga !== null && this.conga.tail === this && !this.conga.ring;
  }

  /** Whose hips this member holds: the person ahead, or in a ring, the head holds the tail. */
  get chaseTarget() {
    if (this.ahead) return this.ahead;
    const c = this.conga;
    return c !== null && c.ring && c.leader === this ? c.tail : null;
  }

  /** Rest distance to the person ahead: bodies plus bent-elbow grip of this dancer's arms. @param {Params} p */
  congaGap(p) {
    return 2 * p.dancerRadius + p.congaGrip * this.armLength;
  }
}

/** Bodies touching. @param {Params} p */
export function congaGapMin(p) {
  return 2 * p.dancerRadius;
}
