// The Floor owns the whole simulation state and advances it in fixed steps.
// DOM-free: runs identically in the browser and in Node.

import { DT, makeParams, checkKeys, RESET_ONLY_PARAMS } from '../params.js';
import { createStreams } from './rng.js';
import { Dancer } from './dancer.js';
import { Conga, isJammed } from './conga.js';
import { Trail } from './trail.js';
import { SpatialHash } from './spatialHash.js';
import { Music } from './music.js';
import { updateEnergy, maybeForm } from './energy.js';
import { updateSpruikBouts, runRecruitment } from './spruiking.js';
import { choosePlan, updateJoinPlans } from './joining.js';
import { updateLeaving } from './leaving.js';
import { updateSplits, updateMerges } from './splitMerge.js';
import { obstaclesFromJSON } from './obstacles.js';
import { computeForces, integrate, correctPositions } from './physics.js';

/** @typedef {import('../params.js').Params} Params */
/** @typedef {import('./vec.js').Vec} Vec */
/**
 * One entry per step at which anything was changed from outside the sim.
 * @typedef {{ step: number, changes: Partial<Params>, obstacles?: any[], actions?: ChangeLogAction[] }} ChangeLogEntry
 * @typedef {'addToTail' | { type: 'lead', id: number }} ChangeLogAction
 */

export class Floor {
  /**
   * @param {object} [opts]
   * @param {number} [opts.seed] master seed; every random stream derives from it
   * @param {Partial<Params>} [opts.params] overrides on top of DEFAULT_PARAMS
   * @param {string} [opts.scenario] name of the scenario that built this floor (for run recipes)
   * @param {number} [opts.dancerCount] requested dancer count (for run recipes)
   */
  constructor({ seed = 1, params = {}, scenario = '', dancerCount = 0 } = {}) {
    this.seed = seed >>> 0;
    this.scenario = scenario;
    this.dancerCount = dancerCount;
    /** @type {Params} live params; only changed via applyChanges() */
    this.params = makeParams(params);
    /** @type {Readonly<Params>} params as they were at reset, for replay */
    this.initialParams = Object.freeze({ ...this.params });

    this.width = this.params.floorWidth;
    this.height = this.params.floorHeight;

    this.rng = createStreams(this.seed);
    this.hash = new SpatialHash(this.width, this.height, this.params.personalSpaceIdle);

    /** @type {Dancer[]} always sorted by id (ids only ever increase) */
    this.dancers = [];
    /** @type {Conga[]} in creation (id) order */
    this.congas = [];
    /** @type {import('./obstacles.js').Obstacle[]} */
    this.obstacles = [];
    /** Layout at reset (JSON), for run recipes. @type {any[]} */
    this.initialObstacles = [];
    this.nextDancerId = 1;
    this.nextCongaId = 1;

    this.music = new Music(this.rng.music);
    /** Floor energy ε, 0..1. */
    this.energy = this.params.energyMode === 'manual' ? this.params.energyManual : this.params.energyInitial;
    this.energyTarget = this.energy;

    this.time = 0; // s
    this.stepCount = 0;
    /** @type {ChangeLogEntry[]} every mid-run change, so the run can be replayed exactly */
    this.changeLog = [];
    /** Change-log entries still to apply when replaying a saved run (sorted by step). @type {ChangeLogEntry[]} */
    this.schedule = [];

    /** Running totals for stats and headless metrics. */
    this.counters = {
      recruitments: 0,
      failedSpruiks: 0,
      formations: 0,
      formationTimeouts: 0,
      manualLeaders: 0, // idle dancers clicked into leading
      joins: { breakIn: 0, waitForGap: 0, waitForTail: 0 },
      fallbacks: 0,
      giveUps: 0,
      recruitFailures: 0, // recruiter's line vanished or recruiter left
      dropouts: 0,
      leaves: 0,
      songChangeLeaves: 0,
      dissolves: 0,
      splits: 0,
      merges: 0,
      mergeAttempts: 0,
      mergeGiveUps: 0,
      selfMerges: 0,
      ringsOpened: 0,
    };
    /** Diagnostics about the last step only. */
    this.stepStats = { tablePushes: 0 };
    /** Recent events for debug flashes. @type {{ type: string, time: number, pos: Vec, from?: Vec }[]} */
    this.events = [];
  }

  // ── Change log ─────────────────────────────────────────────────────────────

  /** @param {Partial<ChangeLogEntry>} patch */
  #log(patch) {
    const last = this.changeLog[this.changeLog.length - 1];
    let entry = last && last.step === this.stepCount ? last : null;
    if (!entry) {
      entry = { step: this.stepCount, changes: {} };
      this.changeLog.push(entry);
    }
    Object.assign(entry.changes, patch.changes ?? {});
    if (patch.obstacles) entry.obstacles = patch.obstacles;
    if (patch.actions) entry.actions = [...(entry.actions ?? []), ...patch.actions];
  }

  /**
   * Apply parameter changes at the current step and record them in the change
   * log. Only call between steps (the UI only allows it while paused).
   * Repeated changes at one step merge into one entry.
   * @param {Partial<Params>} changes
   */
  applyChanges(changes) {
    checkKeys(changes);
    for (const key of Object.keys(changes)) {
      if (RESET_ONLY_PARAMS.has(key)) throw new Error(`Param "${key}" can only change on reset`);
    }
    if (Object.keys(changes).length === 0) return;
    Object.assign(this.params, changes);
    this.#log({ changes });
  }

  /**
   * Replace the obstacle layout mid-run (editor). Logged like a param change, so
   * replays reproduce it. Anyone now inside a table is pushed out by the next
   * step's position correction.
   * @param {any[]} layoutJson
   */
  setObstacles(layoutJson) {
    const json = structuredClone(layoutJson);
    this.obstacles = obstaclesFromJSON(json);
    this.#log({ obstacles: json });
  }

  /** Apply one change-log entry (replay). @param {ChangeLogEntry} entry */
  applyLogEntry(entry) {
    if (Object.keys(entry.changes).length) this.applyChanges(entry.changes);
    if (entry.obstacles) this.setObstacles(entry.obstacles);
    for (const a of entry.actions ?? []) {
      if (a === 'addToTail') this.debugAddToTail();
      else if (typeof a === 'object' && a.type === 'lead') this.startCongaWith(a.id);
      else throw new Error(`Unknown change-log action "${a}"`);
    }
  }

  // ── Bookkeeping ───────────────────────────────────────────────────────────

  /**
   * Record a short-lived event for debug display. Positions are copied.
   * @param {string} type @param {Vec} pos @param {Vec} [from]
   */
  addEvent(type, pos, from) {
    this.events.push({ type, time: this.time, pos: { x: pos.x, y: pos.y }, from: from ? { x: from.x, y: from.y } : undefined });
  }

  /** Floor area not covered by tables (m²), for density. */
  freeArea() {
    let a = this.width * this.height;
    for (const o of this.obstacles) a -= o.kind === 'circle' ? Math.PI * o.r * o.r : 4 * o.hw * o.hh;
    return Math.max(1, a);
  }

  // ── Dancers ───────────────────────────────────────────────────────────────

  /**
   * Add a dancer at pos with personality drawn from the spawn stream.
   * @param {Vec} pos
   * @returns {Dancer}
   */
  addDancer(pos) {
    const d = new Dancer(this.nextDancerId++, pos, this.rng.spawn, this.params);
    this.dancers.push(d);
    return d;
  }

  /**
   * Is pos a legal spawn point: inside the walls with a margin, clear of tables
   * and at least minSpacing from everyone already placed?
   * @param {Vec} pos @param {number} minSpacing
   */
  isFreeSpot(pos, minSpacing) {
    const r = this.params.dancerRadius;
    const wallGap = r + 0.05;
    if (pos.x < wallGap || pos.x > this.width - wallGap || pos.y < wallGap || pos.y > this.height - wallGap) return false;
    for (const o of this.obstacles) if (o.signedDistance(pos) < r + 0.1) return false;
    for (const d of this.dancers) {
      const dx = d.pos.x - pos.x;
      const dy = d.pos.y - pos.y;
      if (dx * dx + dy * dy < minSpacing * minSpacing) return false;
    }
    return true;
  }

  /**
   * Scatter n idle dancers by rejection sampling. Spacing starts generous and
   * shrinks if the floor is too full to place everyone (300 on 140 m² is fine).
   * @param {number} n
   * @param {{ x0?: number, y0?: number, x1?: number, y1?: number }} [region] optional sub-rectangle
   */
  spawnCrowd(n, region = {}) {
    const rng = this.rng.spawn;
    const { x0 = 0, y0 = 0, x1 = this.width, y1 = this.height } = region;
    let spacing = Math.max(2 * this.params.dancerRadius + 0.05, this.params.personalSpaceIdle * 0.95);
    let placed = 0;
    let failures = 0;
    while (placed < n) {
      const pos = { x: rng.range(x0, x1), y: rng.range(y0, y1) };
      if (this.isFreeSpot(pos, spacing)) {
        this.addDancer(pos);
        placed++;
        failures = 0;
      } else if (++failures > 2000) {
        spacing *= 0.95;
        failures = 0;
        if (spacing < 2 * this.params.dancerRadius) throw new Error(`Floor too full to place ${n} dancers`);
      }
    }
  }

  /**
   * Return a dancer to plain idle, anchored where they stand.
   * @param {Dancer} d
   */
  becomeIdle(d) {
    d.state = 'idle';
    d.home.x = d.pos.x;
    d.home.y = d.pos.y;
    d.facing = d.heading;
    d.jigHeading = 0;
    d.joinPlan = null;
    d.recruitedBy = null;
    d.approach = null;
    d.clearingFrom = null;
    d.spruiking = false;
    d.tailTime = 0;
    d.tailPatienceLimit = Infinity;
  }

  // ── Lines ─────────────────────────────────────────────────────────────────

  /**
   * A would-be leader starts spruiking: a forming line of one.
   * @param {Dancer} leader @param {'formation' | 'scenario' | 'manual'} [origin]
   */
  formConga(leader, origin = 'formation') {
    leader.joinPlan = null;
    leader.recruitedBy = null;
    leader.approach = null;
    const c = new Conga(this.nextCongaId++, leader, this.time, origin);
    c.wander = leader.heading;
    this.congas.push(c);
    if (origin === 'formation') {
      this.counters.formations++;
      this.addEvent('formation', leader.pos);
    }
    this.syncTail(c);
    return c;
  }

  /**
   * Tail patience for whoever is now the tail: base + range·patience, shrunk by
   * the sinking feeling (sinkingFactor ^ dropoutStreak).
   * @param {Conga} c
   */
  tailPatienceFor(c) {
    const p = this.params;
    const t = c.tail;
    return (p.tailPatienceBase + p.tailPatienceRange * t.patience) * p.sinkingFactor ** c.dropoutStreak;
  }

  /**
   * Call after any membership change. If the tail changed, the new tail starts
   * a fresh tailTime with patience set from the line's current streak. A
   * forming line's leader-who-is-also-tail never gets tail fatigue.
   * @param {Conga} c
   */
  syncTail(c) {
    if (!c.tail) return;
    if (c.status === 'forming' || c.ring) {
      // Nobody is the tail of a forming line or a ring: no tail fatigue.
      c.tail.tailTime = 0;
      c.tail.tailPatienceLimit = Infinity;
      c.knownTail = c.tail;
      return;
    }
    if (c.knownTail !== c.tail) {
      c.tail.tailTime = 0;
      c.tail.tailPatienceLimit = this.tailPatienceFor(c);
      c.knownTail = c.tail;
    }
  }

  /**
   * Take d out of their line, handling promotion, tail change and a line
   * dropping to one. d's new state is set by the caller afterwards.
   * @param {Dancer} d
   */
  detach(d) {
    const c = /** @type {Conga} */ (d.conga);
    c.remove(d);
    if (c.length === 0) {
      this.#dropConga(c);
      return;
    }
    if (c.length === 1 && c.status === 'active') {
      // A line of one isn't a conga: the last member goes back to idle.
      this.dissolveConga(c);
      return;
    }
    c.reproject(this.params);
    this.syncTail(c);
  }

  /** Break a line up: everyone left in it returns to idle. @param {Conga} c @param {boolean} [count] */
  dissolveConga(c, count = true) {
    for (const m of c.dissolve()) this.becomeIdle(m);
    if (count) this.counters.dissolves++;
    this.#dropConga(c);
  }

  /** @param {Conga} c */
  #dropConga(c) {
    const i = this.congas.indexOf(c);
    if (i >= 0) this.congas.splice(i, 1);
    for (const o of this.congas) {
      if (o.mergeTarget === c) o.mergeTarget = null;
      o.sighted.delete(c.id);
    }
  }

  /**
   * Build an active line of n new dancers in a straight row: leader at (x, y)
   * facing `heading`, everyone else behind at their own rest gap. Used by
   * scenarios. The trail starts as a straight line from behind the tail to the leader.
   * @param {number} n @param {number} x @param {number} y @param {number} heading
   * @param {number[]} [extraGaps] optional extra spacing (m) in front of member i (index into the line)
   */
  placeLine(n, x, y, heading, extraGaps = []) {
    const L = 0.6 * n + 4; // long enough for any arm lengths and extra gaps
    return this.placeLineOnPath(n, [{ x, y }, { x: x - Math.cos(heading) * L, y: y - Math.sin(heading) * L }], extraGaps);
  }

  /**
   * Build an active line along a polyline, leader at path[0], each member at
   * their own rest gap further along the path. The trail is the path itself
   * (reversed so it runs tail → leader), extended trailPruneMargin past the tail.
   * @param {number} n @param {Vec[]} path leader first; must be long enough
   * @param {number[]} [extraGaps] optional extra spacing (m) in front of member i
   */
  placeLineOnPath(n, path, extraGaps = []) {
    const p = this.params;
    const route = Trail.fromPoints([...path].reverse()); // s increases toward the leader
    const end = route.lastS;
    const dir = route.tangentAt(end);
    const heading = Math.atan2(dir.y, dir.x);
    const leader = this.addDancer(path[0]);
    leader.heading = heading;
    const c = this.formConga(leader, 'scenario');
    c.heading = heading;
    c.wander = heading;
    let s = end;
    for (let i = 1; i < n; i++) {
      const d = this.addDancer(path[0]); // personality first, so arm length is known
      s -= d.congaGap(p) + (extraGaps[i] ?? 0);
      if (s < route.firstS) throw new Error('placeLineOnPath: path too short');
      const q = route.pointAt(s);
      const t = route.tangentAt(s);
      d.pos.x = d.home.x = q.x;
      d.pos.y = d.home.y = q.y;
      d.heading = Math.atan2(t.y, t.x);
      c.appendTail(d);
    }
    c.status = n >= 2 ? 'active' : 'forming';
    // Dense trail from trailPruneMargin behind the tail (or the path's start) to the leader.
    const dense = new Trail();
    for (let u = Math.max(route.firstS, s - p.trailPruneMargin); u < end; u += p.trailSampleSpacing) {
      const q = route.pointAt(u);
      dense.push(q.x, q.y);
    }
    dense.push(path[0].x, path[0].y);
    c.trail = dense;
    c.reproject(p);
    c.knownTail = null;
    this.syncTail(c);
    return c;
  }

  /** Could this dancer be clicked into leading? Same pool formation picks from. @param {Dancer} d */
  canLead(d) {
    return d.state === 'idle' && !d.clearingFrom;
  }

  /**
   * Leon's hand on the floor: make an idle dancer a would-be leader (a forming
   * line of one), as if formation had picked them. From there the normal rules
   * apply: they spruik, recruit, and give up after formationTimeout if nobody
   * joins. Origin 'manual', so it doesn't count against maxFormedCongas.
   * Logged in the change log so the run stays replayable.
   * @param {number} id
   * @returns {Conga | null} null if there's no such dancer or they aren't idle
   */
  startCongaWith(id) {
    const d = this.dancers.find((x) => x.id === id);
    if (!d || !this.canLead(d)) return null;
    const c = this.formConga(d, 'manual');
    this.counters.manualLeaders++;
    this.addEvent('formation', d.pos);
    this.#log({ actions: [{ type: 'lead', id }] });
    return c;
  }

  /**
   * Debug/testing only (milestone 5): put a new dancer straight onto the back
   * of a line. Logged in the change log so runs stay replayable.
   * @param {Conga} [c] defaults to the first active line
   */
  debugAddToTail(c) {
    c ??= this.congas.find((x) => x.status === 'active') ?? this.congas[0];
    if (!c) return null;
    const p = this.params;
    const t = c.tail;
    const back = c.trail.pointAt(t.trailS - t.congaGap(p));
    const d = this.addDancer(back);
    d.heading = t.heading;
    c.appendTail(d);
    c.dropoutStreak = 0; // someone joined the back: the line is clearly alive
    c.status = 'active';
    c.reproject(p);
    this.syncTail(c);
    this.#log({ actions: ['addToTail'] });
    return d;
  }

  /** Per step, after integration: sample leaders into trails, re-project followers, prune. */
  updateTrails() {
    const p = this.params;
    for (const c of this.congas) {
      const t = c.trail;
      const L = c.leader;
      L.trailS = t.sampleLeader(L.pos, p.trailSampleSpacing);
      for (let d = L.behind; d; d = d.behind) d.trailS = t.project(d.pos, d.trailS, 1.0, 0.1);
      t.pruneBefore(c.tail.trailS - p.trailPruneMargin);
    }
  }

  /**
   * Successful spruik: target becomes a recruit with a join plan and a deadline.
   * @param {Dancer} target @param {Dancer} spruiker
   */
  recruit(target, spruiker) {
    const p = this.params;
    target.state = 'recruited';
    target.recruitedBy = spruiker;
    target.recruitedAt = this.time;
    target.recruitDeadline = this.time + p.recruitPatienceBase + p.recruitPatienceRange * target.patience;
    target.joinPlan = choosePlan(target, /** @type {Conga} */ (spruiker.conga), this);
    target.planTime = 0;
    target.approach = null;
    target.home.x = target.pos.x;
    target.home.y = target.pos.y;
    this.counters.recruitments++;
    this.addEvent('recruit', target.pos, spruiker.pos);
  }

  /** jamIndex = share of adjacent pairs that are jammed (see isJammed). */
  updateJamIndex() {
    const p = this.params;
    for (const c of this.congas) {
      let pairs = 0;
      let jammed = 0;
      for (let d = c.leader.behind; d; d = d.behind) {
        const a = /** @type {Dancer} */ (d.ahead);
        pairs++;
        if (isJammed(d, Math.hypot(d.pos.x - a.pos.x, d.pos.y - a.pos.y), p)) jammed++;
      }
      c.jamIndex = pairs ? jammed / pairs : 0;
    }
  }

  /** A forming leader nobody joined within formationTimeout gives up. */
  formationTimeouts() {
    const p = this.params;
    for (const c of [...this.congas]) {
      if (c.status !== 'forming' || this.time - c.createdAt < p.formationTimeout) continue;
      const leader = c.leader;
      // Don't abandon a recruit who is on their way.
      if (this.dancers.some((d) => d.state === 'recruited' && d.recruitedBy === leader)) continue;
      this.counters.formationTimeouts++;
      this.addEvent('formationTimeout', leader.pos);
      this.dissolveConga(c, false); // a timeout isn't a dissolving line
    }
  }

  // ── Step ──────────────────────────────────────────────────────────────────

  /**
   * Advance one fixed step. `dt` exists for the brief's update(dt) signature, but
   * callers always pass DT: the sim is only deterministic at a fixed step.
   * @param {number} [dt]
   */
  update(dt = DT) {
    // Replaying a saved run: apply anything logged for this step first, exactly
    // as the original pause-and-change did.
    while (this.schedule.length && this.schedule[0].step <= this.stepCount) {
      this.applyLogEntry(/** @type {ChangeLogEntry} */ (this.schedule.shift()));
    }
    const p = this.params;
    const now = (this.stepCount + 1) * dt;
    if (this.events.length && this.time - this.events[0].time > 1.5) {
      this.events = this.events.filter((e) => this.time - e.time <= 1.5);
    }

    // 1. music → energy
    this.music.update(dt, now);
    updateEnergy(this, dt);

    // 2. spruiking & recruitment → join plans → formation
    this.hash.build(this.dancers);
    updateSpruikBouts(this, dt);
    if (p.recruitmentEnabled) runRecruitment(this, dt, (t, s) => this.recruit(t, s));
    updateJoinPlans(this, dt);
    maybeForm(this, dt);
    this.formationTimeouts();

    // 3. steering (from a snapshot) → integrate → position correction
    computeForces(this);
    integrate(this, dt);
    correctPositions(this);

    // 4. trail update
    this.updateTrails();
    this.updateJamIndex();
    // 5. splits → merges
    updateSplits(this, dt);
    updateMerges(this, dt);
    // 6. drop-outs → leaving → dissolving → resistance expiry
    updateLeaving(this, dt);

    this.stepCount++;
    // Derived from the step count rather than accumulated, so it never drifts.
    this.time = this.stepCount * dt;
  }

  /** Run n fixed steps. @param {number} n */
  run(n) {
    for (let i = 0; i < n; i++) this.update(DT);
  }
}
