// Every tunable constant, in SI units (metres, seconds). Values are starting
// guesses from the brief, to be tuned with the headless runner.
//
// Derived quantities (congaGap, congaGapMin) are deliberately NOT here: they are
// computed per dancer so they can't drift out of sync with dancerRadius etc.

/** Fixed simulation timestep (s). Not tunable: determinism depends on it. */
export const DT = 1 / 60;

/** Max real-time frame delta fed to the accumulator (s), to avoid spiral-of-death. */
export const MAX_FRAME_DT = 0.25;

export const DEFAULT_PARAMS = Object.freeze({
  // ── Behaviour switches (scenarios turn subsystems off to test one thing) ─
  formationEnabled: true,
  recruitmentEnabled: true,
  leavingEnabled: true, // fatigue, tail drop-outs, song-change departures, dissolving
  splitsEnabled: true,
  mergesEnabled: true,
  selfMergeEnabled: false, // a long line's leader may grab their own tail, closing the line into a ring (see splitMerge.js)
  serpentineEnabled: false, // raster-lane packing when a line is long (milestone 11). Off by default: it packs ~30% tighter but long lines cross themselves more often

  // ── Floor ────────────────────────────────────────────────────────────────
  floorWidth: 14, // m
  floorHeight: 10, // m

  // ── Bodies and spacing ───────────────────────────────────────────────────
  dancerRadius: 0.18, // m. Front-to-back body depth, since conga spacing is front-to-back
  leaderScale: 1.25, // leader drawn this much larger
  armLengthMean: 0.27, // m. Affects new dancers only
  armLengthSd: 0.03, // m, clamped to ±3 sd. Affects new dancers only
  personalSpaceIdle: 0.6, // m, separation radius when idle
  personalSpaceConga: 0.4, // m, between adjacent conga members: above contact, below rest gap
  congaGrip: 0.4, // fraction of arm length used holding the hips ahead (elbows bent)
  jamFraction: 0.33, // jammed when gap is in the lowest third of [congaGapMin, congaGap]
  gapJoinThreshold: 0.9, // m, spacing a recruit can step into
  splitGap: 2.0, // m, spacing that (held for splitDelay) splits a line
  splitDelay: 1.5, // s

  // ── Tail patience and drop-outs ──────────────────────────────────────────
  tailPatienceBase: 20, // s
  tailPatienceRange: 40, // s, scaled by patience
  sinkingFactor: 0.6, // tail patience multiplier per recent drop-out
  dropoutStreakHalfLife: 30, // s
  dropoutResistTime: 90, // s (± random variation)

  // ── Merging ──────────────────────────────────────────────────────────────
  mergeSightRange: 4.0, // m
  mergeChance: 0.85, // per sighting
  mergeSpeedBoost: 1.3, // × leaderSpeed, capped at maxSpeedConga
  mergeArriveDistance: 0.25, // m from the slot behind the target tail at which the lines join
  mergeSightAngle: 1.75, // rad (≈100°) either side of the leader's heading: they only spot tails roughly in front of them, not behind their back
  mergeLostSightTime: 2.0, // s the target's tail can be out of sight (behind a table, or briefly out of range) before the leader gives up
  selfMergeMinLength: 20, // a line needs at least this many people before its leader will go for their own tail
  ringShapeStiffness: 1.5, // 1/s². Pull on each ring member toward a circle sized to the line. Without it a ring folds in on itself (cyclic pursuit spirals inward)
  ringMakeRoomDistance: 2.0, // m. When a line merging into a ring gets this close to the slot, the ring's head drops back...
  ringArriveDistance: 0.6, // m. Latch distance for merging into a ring: its tail circles, so the slot is a moving target a leader can't pin down to mergeArriveDistance
  ringMakeRoomGap: 1.0, // m ...this much further behind the tail, opening a space for the newcomers
  selfMergeChance: 0.3, // chance per sighting of their own tail that the leader goes for it (rings are a treat, not every long line's fate)
  mergeTurnSpeedMin: 0.3, // a merging leader facing away from the slot slows to this × merge speed while turning round, instead of striding away

  // ── Idle jiggle (Ornstein–Uhlenbeck around home) ─────────────────────────
  jiggleRadiusBase: 0.08, // m at ε = 0
  jiggleRadiusEnergy: 0.12, // m extra at ε = 1
  jiggleRateBase: 2.0, // Hz at ε = 0
  jiggleRateEnergy: 2.0, // Hz extra at ε = 1
  homeStiffness: 4.0, // spring toward home (1/s²)
  homeRelax: 0.2, // 1/s, home drifts toward a jostled dancer's actual position
  homeDriftSpeed: 0.03, // m/s typical speed the jiggle home wanders at (0 = fixed home). Much slower than the jiggle itself
  homeDriftTime: 8, // s the drift keeps roughly one direction before changing (OU correlation time)
  jiggleDamping: 2.0, // 1/s, velocity damping for idle dancers (≈ critically damped with homeStiffness 4)
  // OU force amplitude, as a multiple of homeStiffness × jiggle radius. Calibrated with the
  // headless runner so mean excursion from home ≈ the jiggle radius (see milestone 2 notes).
  jiggleForceGain: 1.0,
  headingJiggle: 0.35, // rad, sd of idle heading wobble around their facing direction
  intoxicationMean: 0.25, // mean intoxication of new dancers (skewed: most are mildly tipsy). Affects new dancers

  // ── Separation and boundaries (soft forces) ──────────────────────────────
  separationForce: 3.0, // m/s² at full overlap of personal space, falling linearly to 0 at its edge
  wallForce: 4.0, // m/s² at the wall, falling linearly to 0 at wallMargin
  obstacleForce: 4.0, // m/s² at a table's edge, falling linearly to 0 at obstacleMargin
  intoxNoise: 1.5, // m/s², sd of steering noise at intoxication 1

  // ── Speeds and forces ────────────────────────────────────────────────────
  maxSpeedIdle: 0.6, // m/s
  maxSpeedConga: 1.1, // m/s; followers can catch up faster than the leader moves
  approachSpeedFactor: 2.5, // recruits approaching a slot: up to maxSpeedConga × this
  approachForce: 8.0, // m/s², maxForce for approaching recruits
  leaderSpeed: 0.7, // m/s
  maxForce: 2.5, // m/s²; lower = more lag and wobble
  chaseStiffness: 6.0, // spring toward the rest gap behind the person ahead
  chaseDamping: 5.0, // damping on closing speed. Brief suggested 2.5; at 2.5 a long line accordions (string instability: jam fraction rose to 0.24 at the back). ≈ critically damped with chaseStiffness 6
  chaseDampingLateral: 0.3, // sideways relative-velocity damping, as a fraction of chaseDamping
  trailPullWeight: 0.2, // weak pull toward the ideal trail point; chase dominates
  trailPullBlocked: 1.0, // trail pull when a table blocks the line of sight ahead (chase is then aimed along the trail too)
  trailLookahead: 0.5, // m: a follower's trail target is at most this far ahead of their own trail position
  trailSampleSpacing: 0.05, // m
  wallMargin: 0.8, // m, soft wall repulsion range
  obstacleMargin: 0.5, // m, soft obstacle repulsion range
  leaderLookahead: 1.5, // m
  leaderTurnRate: 1.8, // rad/s, max heading change of a leader (a person, not a car, but not instant)
  leaderSteerGain: 3.0, // 1/s, how hard the leader corrects toward their desired velocity
  wanderRate: 0.5, // rad/√s, random-walk rate of the leader's wander heading (low jitter)
  leaderClearanceWeight: 3.0, // lookahead cost for heading toward walls/tables
  leaderBodyWeight: 2.0, // lookahead cost for heading into a line's bodies (own or another)
  leaderTurnWeight: 1.0, // cost for deviating from the wander heading
  formingSpeedFactor: 0.5, // a would-be leader on their own drifts at this × leaderSpeed
  crowdYield: 0.3, // how much idle bystanders push conga members (they mostly step aside instead)
  trailPruneMargin: 2.0, // m of trail kept behind the tail (joiners and splits use it)
  serpentineFraction: 0.25, // serpentine packing starts when a line is longer than this × floor perimeter
  serpentineLaneSpacing: 1.4, // m (at least) between serpentine lanes
  correctionIterations: 3, // hard overlap-correction passes per step. Brief suggested 2; a 20-min fullNight run hit 0.0201 m overlap with 2

  // ── Energy and formation ─────────────────────────────────────────────────
  energyMode: 'model', // 'model' | 'manual'
  energyManual: 0.5, // ε held in manual mode
  energyTimeConstant: 20, // s
  energyInitial: 0.3, // ε at t = 0 in model mode
  // Target ε = Σ weighted terms, clamped to 0..1. With these weights a full-energy
  // song on a well-filled floor targets ≈ 0.8 (formation hazard ≈ 0.03/s, so a
  // would-be leader every half minute or so), a mid song ≈ 0.55 (below Τc: no
  // formation), and the slow song ≈ 0.4 (below Τc − dissolveMargin: lines dissolve).
  energySongWeight: 0.55,
  energyDensityWeight: 0.2,
  energyDensityOptimum: 1.0, // people per m² of free floor that feels best
  energyDensityWidth: 0.8, // log-space width of the density sweet spot
  energyIntoxWeight: 0.4, // × mean intoxication
  energyCongaWeight: 0.15, // × fraction of energyCongaSaturation people in lines
  energyCongaSaturation: 15,
  energyFatigueWeight: 0.3, // × mean fatigue
  transitionDip: 0.25, // target dip right after a song change...
  transitionDipTime: 8, // ...fading linearly over this many seconds
  Tc: 0.5, // formation threshold Τc
  lambda: 0.15, // 1/s, formation hazard per unit ε above Τc
  formationTimeout: 8, // s a would-be leader spruiks alone before giving up
  maxFormedCongas: 1, // cap on lines started by formation (splits can exceed it)
  dissolveMargin: 0.15, // dissolve when ε < Τc − this
  dissolveRate: 0.2, // 1/s chance the tail leaves while dissolving

  // ── Spruiking and recruitment ────────────────────────────────────────────
  spruikReach: 1.5, // m at mean arm length
  tailSpruikReach: 1.2, // m, mainly behind and to the sides
  recruitBase: 0.1, // 1/s. Brief suggested 0.4; tuned down with the headless runner (milestone 6)
  memberSpruikFactor: 0.1, // ordinary members' bout spruiks are this persuasive relative to leader/tail
  pitchRate: 1.0, // 1/s, how often a spruiker "pitches" at each person in reach (see spruiking.js)
  dropoutResistFactor: 0.05, // recruitment multiplier while a drop-out resists
  resistStepAside: 0.12, // m. Each pitch someone turns down shifts their home this far out of the line's way (0 = off)
  resistStepRange: 0.9, // m. ...but only if they're this close to the spruiker, i.e. actually in the line's way. Further off they stay put (and stay in reach)
  spruikBoutMin: 1, // s
  spruikBoutMax: 4, // s
  spruikRestMin: 3, // s
  spruikRestMax: 15, // s
  recruitPatienceBase: 10, // s
  recruitPatienceRange: 20, // s, scaled by patience

  // ── Joining ──────────────────────────────────────────────────────────────
  joinReach: 2.0, // m: a break-in / gap slot must be this close to be worth going for
  tailJoinReach: 2.5, // m: how close the tail must pass before a waitForTail recruit goes for it
  joinAbandonReach: 4.0, // m: an approach is abandoned if the slot gets this far away
  latchRadius: 0.2, // m from the slot point at which a recruit takes hold
  arriveGain: 3.0, // 1/s: desired approach speed per metre still to go (arrive behaviour)
  approachResponse: 0.15, // s: time constant for matching the desired approach velocity
  gapWaitFraction: 0.4, // a waitForGap recruit falls back to waitForTail after this share of their patience

  // ── Fatigue and leaving ──────────────────────────────────────────────────
  fatigueRate: 0.01, // 1/s
  fatigueLimitBase: 0.6, // plus up to 0.4 scaled by patience
  songChangeLeaveChance: 0.1,
  fatigueRecovery: 0.02, // 1/s, fatigue lost per second out of a line
  clearDistance: 1.0, // m: a leaver/drop-out is clear once no member of their old line is this close...
  clearMaxTime: 5, // s: ...or after this long, whichever comes first
});

/**
 * Params that only make sense at reset (changing them mid-run would teleport
 * the world). applyChanges() rejects them; the UI will mark them "applies on reset".
 */
export const RESET_ONLY_PARAMS = Object.freeze(new Set(['floorWidth', 'floorHeight']));

/** @typedef {{ -readonly [K in keyof typeof DEFAULT_PARAMS]: (typeof DEFAULT_PARAMS)[K] }} Params */

/**
 * A fresh, mutable params object: defaults plus overrides. Unknown keys throw,
 * so a typo in a scenario or on the command line fails loudly.
 * @param {Partial<Params>} [overrides]
 * @returns {Params}
 */
export function makeParams(overrides = {}) {
  checkKeys(overrides);
  return /** @type {Params} */ ({ ...DEFAULT_PARAMS, ...overrides });
}

/**
 * Throws if any key isn't a known param.
 * @param {Record<string, unknown>} obj
 */
export function checkKeys(obj) {
  for (const key of Object.keys(obj)) {
    if (!Object.hasOwn(DEFAULT_PARAMS, key)) throw new Error(`Unknown param "${key}"`);
  }
}

/**
 * Convert a string (from the command line or a URL) to the type of the param's default.
 * @param {string} key
 * @param {string} raw
 * @returns {number | string | boolean}
 */
export function coerceParam(key, raw) {
  if (!Object.hasOwn(DEFAULT_PARAMS, key)) throw new Error(`Unknown param "${key}"`);
  const def = /** @type {Record<string, unknown>} */ (DEFAULT_PARAMS)[key];
  if (typeof def === 'number') {
    const n = Number(raw);
    if (!Number.isFinite(n)) throw new Error(`Param "${key}" needs a number, got "${raw}"`);
    return n;
  }
  if (typeof def === 'boolean') {
    if (raw !== 'true' && raw !== 'false') throw new Error(`Param "${key}" needs true/false, got "${raw}"`);
    return raw === 'true';
  }
  return raw;
}
