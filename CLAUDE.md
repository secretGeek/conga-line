Every single prompt should be appended verbatim to the file `prompts.md`, numbered sequentially, immediately and with no exceptions, regardless of whether any code change is needed. After appending, you MUST read back the end of `prompts.md` to verify the new prompt truly appears at the end of the file in the correct position. Never insert a prompt earlier in the file.

Every prompt goes to prompts.md 


# Conga Line Simulator

A browser-based simulation of a dance floor where conga lines form, grow, jam, kink and dissolve. Inspired by [Conga Line Mathematics](https://wiki.secretgeek.net/conga-line-mathematics).

This file is the project brief and working agreement for Claude Code. Read it fully before doing anything.

---

## How to work with Leon

- **Work one milestone at a time.** At the end of each milestone, stop, summarise what was built, say how to see it running, list any open decisions, and **wait for Leon's go-ahead** before starting the next.
- Ask before adding any dependency, build tool or framework. The default answer is no.
- If something in this brief is wrong, contradictory or a bad idea, say so plainly rather than working around it.
- Leon is fluent in JavaScript, C#, SQL and PowerShell. No need to explain language basics. Do explain the physics and tuning choices.
- Keep prose short. Bullet points are preferred in summaries.
- **Verify with the headless runner, not by guessing.** You can't watch the canvas, so check each milestone's "done when" criteria by running the relevant scenario headless and reading the metrics (see Headless mode and scenarios). Report the numbers in your milestone summary. Say plainly which criteria still need Leon's eyes on the canvas.

---

## Tech stack

- **Plain JavaScript (ES modules)**, no framework, no bundler.
- **HTML `<canvas>` 2D** for rendering.
- **JSDoc type annotations** on public functions and classes (gives editor type-checking without TypeScript).
- Run locally with any static server, e.g. `npx http-server .` or `npx serve .`.
- **Tests:** Node's built-in runner (`node --test`). No test framework dependency.
- Simulation code must be **DOM-free** so it can be tested in Node. Only `render/` and `ui/` may touch the DOM.

---

## Core principles

1. **Units are metres and seconds.** All simulation state is in SI units. Pixels exist only in the renderer, via a `pixelsPerMetre` scale computed to fit the floor in the canvas.
2. **Continuous space.** Positions and velocities are floats. Nothing snaps to a grid. The spatial hash (below) is purely a neighbour-lookup acceleration structure and must never affect motion.
3. **Fixed timestep.** Simulation advances in fixed `DT = 1/60` s steps via an accumulator. Rendering is decoupled. Clamp frame delta to 0.25 s to avoid spiral-of-death.
4. **Deterministic.** All randomness comes from a seeded PRNG (mulberry32). Same seed + same parameters = identical run. Never call `Math.random()` in sim code.
   - **Separate random streams per subsystem**, each derived from the master seed (e.g. hash of seed + stream name): `spawn`, `jiggle`, `music`, `formation`, `spruik`, `join`, `leave`, `steerNoise`. Changing the rules in one subsystem then doesn't reshuffle the others: same seed, same crowd layout, even after spruiking rules change.
   - **Process dancers in a stable order** (by `id`), and make `neighbours()` return results in a stable order, so nothing depends on hash-map iteration order.
   - **Parameter changes only happen while paused** (see Controls), so each one lands at a known step number. A run is fully described by: seed + scenario + parameters at reset + a **change log** of `{step, changes}` entries. Keep that log in the Floor; it makes any run replayable exactly, and it can be exported with a saved run (milestone 11).
5. **Tunable.** Every physical constant lives in one `params.js` object, editable from the UI while paused (see Controls).
6. **Two-phase update.** Within a step, compute every dancer's steering force from the same snapshot of positions and velocities first, then integrate everyone. Never let a dancer who has already moved this step affect another dancer's force in the same step.

---

## Project structure

```
/index.html
/headless.js         // run the sim in Node and print metrics (see Headless mode)
/src/
  main.js            // wires sim, renderer, UI, game loop
  scenarios.js       // named setups for testing and tuning (shared by UI and headless)
  metrics.js         // measurements of a running Floor (DOM-free)
  params.js          // all tunable constants with defaults + comments
  sim/
    vec.js           // small 2D vector helpers (pure functions on {x,y})
    rng.js           // mulberry32 seeded PRNG + helpers (range, gaussian, pick)
    spatialHash.js   // uniform-grid neighbour lookup
    dancer.js        // Dancer class
    conga.js         // Conga class (linked list + leader trail)
    trail.js         // polyline with cumulative arc length, projection
    obstacles.js     // static obstacles (tables etc.): shapes, distance queries
    floor.js         // Floor: dancers, congas, obstacles, energy, update(dt)
    steering.js      // steering behaviours (jiggle, separate, walls, obstacles, chase, trail-pull)
    spruiking.js     // spruik bouts, recruitment attempts
    joining.js       // join plans for recruited dancers
    energy.js        // floor energy model + formation hazard
    music.js         // song schedule: BPM, energy, transitions
  render/
    renderer.js      // canvas drawing, camera/scale
    dancerSprite.js  // body, arms, spruik animations
    debug.js         // debug overlays
  ui/
    controls.js      // play/pause/step, seed, sliders, toggles
    stats.js         // live readouts
/test/
  *.test.js
```

---

## Data model

### Dancer
- `id`
- `pos {x,y}`, `vel {x,y}`, `heading` (radians)
- `state`: `'idle' | 'recruited' | 'conga' | 'leaving' | 'dropout'`. Leaders and tails are in state `'conga'`; their role comes from `isLeader` / `isTail` (below), never from a separate state, so promotions, splits and merges have only one thing to keep right.
- `armLength`: metres, varies per dancer (see params). Affects drawing, spruik reach and spruik success, and how far behind the person ahead they hold on.
- `tailTime`: seconds spent as the tail since someone last joined behind them
- `tailPatienceLimit`: how long this dancer will last as tail; set when they become the tail (see Leaving: the sinking feeling)
- `recruitResistUntil`: sim time before which this dancer strongly resists recruitment (set on dropping out)
- `home {x,y}`: anchor point idle dancers jiggle around (see Idle behaviour)
- `conga`: reference to the Conga they belong to, or `null`
- `ahead`, `behind`: neighbouring Dancers in the line (doubly linked list), or `null`
- `trailS`: this dancer's projected arc-length position along the conga trail (conga members only)
- `spruiking`: boolean, whether they are currently spruiking
- `spruikTimer`: time left in the current spruik bout or rest
- `joinPlan`: for recruited dancers, `'breakIn' | 'waitForGap' | 'waitForTail'`, plus `recruitedBy`, `recruitedAt`
- Personality, each 0..1, drawn from the seeded RNG at spawn:
  - `enthusiasm`: susceptibility to being recruited; likelihood to lead
  - `spruikiness`: how often and how persuasively they spruik while in a line
  - `intoxication`: adds steering noise, lowers patience, raises break-in tendency
  - `patience`: how long they stay in a line before tiring; also how long they will wait for a gap or the tail
- `fatigue`: accumulates while dancing in a conga
- Derived roles (computed, not stored): `isLeader` (`conga.leader === this`), `isTail` (`conga.tail === this`)

### Conga
- `status`: `'forming' | 'active'`. A would-be leader on their own is a Conga of length 1 with status `forming`. It becomes `active` when the first joiner latches on. **Only a `forming` conga may have length 1**; an `active` conga that drops to one member is dissolved.
- `leader`, `tail` (Dancers); `length` (count). In a forming conga the leader is also the tail, but spruiks as a leader (arms) and has no tail fatigue.
- `trail`: the leader's path history (see Trail)
- `createdAt`, `jamIndex` (current compression measure)
- `dropoutStreak`: how many tail drop-outs this line has had recently (a decaying float, not an integer count)
- Methods: `appendTail(d)`, `insertAfter(existing, d)` (break-in, O(1) splice), `remove(d)`, `promoteLeader()`, `dissolve()`, `gaps()` (adjacent pairs with their current spacing), `splitAfter(d)` (returns a new Conga led by `d.behind`), `absorb(otherConga)` (attach another whole line behind this tail)

### Trail
- Polyline of leader positions sampled every `trailSampleSpacing` metres (not every tick), with cumulative arc length per point.
- `project(pos, hintS)` → nearest arc-length `s` near a hint (local search, not global, so a kinked line doesn't snap across itself).
- `pointAt(s)` → position on the trail.
- Prune points behind the tail (plus a margin).
- `slice(fromS, toS)` → a new Trail holding that stretch, with arc lengths re-based. Used by splits.
- `append(otherTrail, joinPoints)` → extends this trail with a short connecting segment then the other trail, re-basing its arc lengths. Used by merges.
- **Whenever line membership changes** (split, merge, break-in, gap join, tail join), re-project the `trailS` of every affected member onto their line's current trail before the next steering step.

### Obstacle
- Static shapes: circles (round tables, pillars) and axis-aligned or rotated rectangles (long tables, the bar, the DJ booth).
- `signedDistance(pos)` and `closestPoint(pos)` for avoidance; `intersectsSegment(a, b)` for line-of-sight checks.
- Floor layout includes a default set of obstacles; editable later (see Milestone 11).

### Floor
- `width`, `height` in metres (default 14 × 10)
- `dancers[]`, `congas[]`, `obstacles[]`, `energy` (ε), `music`, `time`
- `update(dt)` runs the step pipeline in this order:
  1. music → energy
  2. spruiking & recruitment → join plans (including retargeting) → formation
  3. steering forces for everyone (from a snapshot) → integrate everyone → position correction (body overlaps, obstacles, walls)
  4. trail update (append leader samples, project `trailS`, prune)
  5. splits → merges (sighting, then `absorb` on arrival)
  6. tail drop-outs → other leaving → dissolving → drop-out resistance expiry
  7. metrics

---

## Physics

Reynolds-style steering: each behaviour returns a desired force; forces are weighted, summed, clamped to `maxForce`, integrated into velocity, clamped to `maxSpeed`, integrated into position. Semi-implicit Euler is fine.

### Default parameters (starting points, tune freely)

| Param | Default | Notes |
|---|---|---|
| `dancerRadius` | 0.18 m | body radius for drawing + collision. Deliberately closer to front-to-back body depth than shoulder width, because conga spacing is front-to-back |
| `leaderScale` | 1.25 | leader drawn this much larger |
| `armLengthMean` | 0.27 m | per-dancer arm length, drawn from a normal distribution... |
| `armLengthSd` | 0.03 m | ...with this spread, clamped to ±3 sd |
| `personalSpaceIdle` | 0.6 m | separation radius when idle |
| `personalSpaceConga` | 0.40 m | separation radius between adjacent conga members: above body contact, below rest spacing, so compression can happen without overlap |
| `congaGrip` | 0.4 | fraction of arm length used when holding the hips ahead (elbows bent) |
| `congaGap` | derived | rest distance to the person ahead = `2·dancerRadius + congaGrip·armLength` of the follower. Roughly 0.47 m on average. **Not a param**; computed per dancer |
| `congaGapMin` | derived | = `2·dancerRadius` (0.36 m): bodies touching. Hard minimum, enforced by position correction |
| `jamFraction` | 0.33 | a pair is jammed when its gap is in the lowest third of the range between `congaGapMin` and its `congaGap` |
| `gapJoinThreshold` | 0.9 m | a spacing at least this big counts as a "gap" a recruit can step into |
| `splitGap` | 2.0 m | a spacing this big, held for `splitDelay`, splits the line in two |
| `splitDelay` | 1.5 s | stops brief stretches (e.g. round a tight corner) from causing splits |
| `tailPatienceBase` | 20 s | how long a tail lasts with nobody joining behind, before... |
| `tailPatienceRange` | 40 s | ...plus up to this much more, scaled by `patience` |
| `sinkingFactor` | 0.6 | each recent drop-out multiplies the next tail's patience by this |
| `dropoutStreakHalfLife` | 30 s | how fast a line "forgets" its recent drop-outs |
| `dropoutResistTime` | 90 s | how long a drop-out resists recruitment (± random variation) |
| `mergeSightRange` | 4.0 m | how far a leader can spot another line's tail |
| `mergeChance` | 0.85 | chance a shorter line's leader goes for a spotted longer line's tail |
| `jiggleRadiusBase` | 0.08 m | typical idle jiggle excursion at ε = 0 |
| `jiggleRadiusEnergy` | 0.12 m | extra excursion added at ε = 1 |
| `jiggleRateBase` | 2.0 Hz | jitter frequency at ε = 0 |
| `jiggleRateEnergy` | 2.0 Hz | extra frequency added at ε = 1 |
| `homeStiffness` | 4.0 | spring pulling an idle dancer back to `home` |
| `homeRelax` | 0.2 /s | how fast `home` drifts toward where a jostled dancer actually is |
| `maxSpeedIdle` | 0.6 m/s | |
| `maxSpeedConga` | 1.1 m/s | followers can catch up faster than the leader moves |
| `approachSpeedFactor` | 2.5 | recruits **approaching** their slot dash at up to `maxSpeedConga × approachSpeedFactor` (about 2.75 m/s; range 2–3 is sensible). Real recruits hurry to grab a passing gap |
| `approachForce` | 8.0 m/s² | `maxForce` for approaching recruits, so they can actually reach that speed (and stop) within a step or two of a slot, rather than taking over a second at the normal `maxForce` |
| `leaderSpeed` | 0.7 m/s | roughly constant, per the wiki |
| `mergeSpeedBoost` | 1.3 | a merging leader moves at `leaderSpeed × mergeSpeedBoost` (capped at `maxSpeedConga`) so it can actually catch the target tail |
| `maxForce` | 2.5 m/s² | lower = more lag and wobble |
| `chaseStiffness` | 6.0 | spring constant toward rest gap |
| `chaseDamping` | 2.5 | damping on relative velocity |
| `trailPullWeight` | 0.2 | **weak** pull toward ideal trail point. Chase dominates |
| `trailPullBlocked` | 1.0 | trail pull weight when an obstacle blocks the straight line to the person ahead |
| `trailSampleSpacing` | 0.05 m | |
| `wallMargin` | 0.8 m | soft wall repulsion range |
| `obstacleMargin` | 0.5 m | soft obstacle repulsion range |
| `leaderLookahead` | 1.5 m | how far ahead the leader checks for walls and obstacles |
| `correctionIterations` | 2 | position-correction passes per step for body overlaps |

### Behaviour parameters (starting points, tune freely)

| Param | Default | Notes |
|---|---|---|
| `energyMode` | `'model'` | `'model'` or `'manual'`. Manual holds ε at `energyManual`, for testing and tuning |
| `energyManual` | 0.5 | ε used in manual mode |
| `energyTimeConstant` | 20 s | how quickly ε moves toward its target |
| `Tc` | 0.6 | formation threshold Τc |
| `lambda` | 0.15 /s | formation hazard rate λ per unit of ε above Τc |
| `formationTimeout` | 8 s | how long a would-be leader spruiks alone before giving up |
| `maxFormedCongas` | 1 | cap on lines started by formation (splits can exceed it) |
| `dissolveMargin` | 0.15 | lines start dissolving when ε < Τc − `dissolveMargin` |
| `dissolveRate` | 0.2 /s | per-second chance the tail leaves while dissolving |
| `spruikReach` | 1.5 m | arm-waver reach at mean arm length |
| `tailSpruikReach` | 1.2 m | tail body-spruik reach, mainly behind and to the sides |
| `recruitBase` | 0.4 /s | base recruitment rate in the recruitment formula |
| `dropoutResistFactor` | 0.05 | recruitment multiplier for drop-outs still resisting |
| `spruikBoutMin` / `spruikBoutMax` | 1 s / 4 s | length of a member's spruik bout |
| `spruikRestMin` / `spruikRestMax` | 3 s / 15 s | rest between bouts, shortened by higher `spruikiness` |
| `recruitPatienceBase` | 10 s | how long a recruit waits to join, before... |
| `recruitPatienceRange` | 20 s | ...plus up to this much more, scaled by `patience` |
| `fatigueRate` | 0.01 /s | fatigue gained per second in a line (tail fatigue is separate) |
| `fatigueLimitBase` | 0.6 | fatigue at which a member leaves, plus up to 0.4 more scaled by `patience` |
| `songChangeLeaveChance` | 0.1 | chance each member leaves at a song transition |

All of these live in `params.js` with the physics parameters. These are guesses, to be tuned with the headless runner.

### Behaviours

- **Jiggle (idle and recruited):** dancers mostly dance on the spot. Each has a `home` anchor. Steering = spring toward `home` plus a smoothly varying random force (an Ornstein–Uhlenbeck process, i.e. jitter with some memory, not white noise). Excursion and frequency rise with floor energy ε:
  - `radius = jiggleRadiusBase + jiggleRadiusEnergy·ε`
  - `rate = jiggleRateBase + jiggleRateEnergy·ε`
  - When a dancer is jostled (by separation or a passing conga), `home` relaxes toward their actual position at `homeRelax`, so the crowd shuffles to make room rather than fighting back to fixed spots. Over time this gives slow, natural crowd drift: "on the spot, more or less".
  - Heading also jiggles a little (people turn while dancing).
- **Separate:** repel from neighbours inside personal space, strength rising as distance falls. Use `personalSpaceConga` between adjacent members of the same line, **and between an approaching recruit and the two dancers either side of their target slot** (otherwise the recruit could never get close enough to latch on). Use `personalSpaceIdle` otherwise.
- **Position correction (hard):** after integrating, push apart any two bodies closer than `2·dancerRadius` (equal and opposite, `correctionIterations` passes), then push anyone out of tables and back inside the walls. Soft separation does the visible work; this only guarantees nobody overlaps in a dense crowd.
- **Walls:** soft repulsion inside `wallMargin`. No hard bounce.
- **Obstacles:** soft repulsion inside `obstacleMargin` using `signedDistance`. Plus the hard position correction so nobody ever ends up inside a table.
- **Chase (followers):** damped spring toward a point `congaGap` (from the follower's own arm length) behind the person ahead (along the vector from them to me). Force = `k·(dist − gap)·dir − c·(v_me − v_ahead)`. This produces lag, overshoot and compression.
- **Trail pull (followers):** weak attraction toward `trail.pointAt(ahead.trailS − congaGap)`. Keeps the line's shape through turns without making it rigid. **Mostly chase, lightly trail.** If an obstacle blocks the straight line to the person ahead, raise the weight to `trailPullBlocked` so followers go around the table the way the leader did instead of cutting the corner through it.
- **Leader steering:** low-jitter wander at `leaderSpeed`, lookahead avoidance of walls and obstacles (weave around tables), and avoidance of its own line's body (don't steer into members further back). When merging (see Splits and merges), the leader instead steers to a point `congaGap` behind the target line's tail, at the boosted merge speed.
- **Intoxication:** adds noise to the steering force, proportional to `intoxication`.

### Neighbour lookup
- Uniform spatial hash with cell size around `personalSpaceIdle` (the common short-range query). Rebuilt each step.
- Expose `neighbours(pos, r)` so callers don't care about the implementation. Queries with a larger `r` (spruik reach) simply check more cells.
- **Don't use the hash for very long-range checks.** Merge sighting loops over the few lines' tails directly instead of making the grid's cells huge.
- Target: 300 dancers at 60 fps on a normal laptop.

---

## Behaviour model

### Floor energy ε (0..1)
- Moves toward a target each step with a time constant (not instant).
- Target rises with: song energy, crowd density, mean intoxication, and existing congas (they're infectious).
- Target falls with: song transitions (brief dip), fatigue, a very empty or very packed floor.
- ε also scales idle jiggle (see Jiggle).
- `energyMode: 'manual'` bypasses the model and holds ε at `energyManual`. Scenarios that test something other than energy use manual mode so results don't wander with the music.

### Formation (improves on the wiki's ε > Τc, probability ρc)
Rather than a single probability, use a **hazard rate**: when ε > Τc, the chance of a conga forming in a step is `λ·(ε − Τc)·dt`. This gives realistic waiting times and scales with how far above threshold the floor is.
- Pick the would-be leader weighted by `enthusiasm`. They start spruiking immediately.
- The line only becomes a conga once someone is **recruited** and joins (the first joiner, per the wiki). If nobody is recruited within `formationTimeout`, the would-be leader gives up and returns to idle.
- Cap on congas **started by formation**: `maxFormedCongas`. Splits can still create extra lines beyond the cap.

### Spruiking and recruitment
**Non-conga dancers only ever join after being spruiked to. Successful spruiking is called recruitment.**

Who spruiks:
- **Leader:** spruiks continuously, by waving arms.
- **Tail (the person at the back):** spruiks continuously, with the body and backside rather than the arms (see Rendering).
- **Other conga members:** spruik in occasional bouts. Placeholder rule: alternate random bout lengths (`spruikBoutMin`–`spruikBoutMax`) and rest lengths (`spruikRestMin`–`spruikRestMax`), with shorter rests for higher `spruikiness`. **These rules will be refined later**, so keep them isolated in `spruiking.js` behind a small interface.

Recruitment:
- Each spruiker has a reach. Arm-wavers reach `spruikReach`, scaled by `armLength / armLengthMean`. The tail's body-spruik reaches `tailSpruikReach`, mainly behind and to the sides, and doesn't depend on arm length.
- Each second an idle dancer is within reach of an active spruiker, recruitment succeeds with probability per second `p = recruitBase · spruiker.spruikiness · armFactor · target.enthusiasm · f(ε)`, multiplied by `dt`. Only `idle` and `dropout` dancers can be recruited; a dancer already recruited can't be recruited again by someone else.
  - `armFactor = (armLength / armLengthMean)^2` for arm-wavers (so long arms help noticeably), 1 for the tail's body-spruik.
  - Most attempts fail: tune so recruitment is noticeable but not a stampede.
- Drop-outs (see below) are nearly impossible to recruit until `recruitResistUntil` passes: multiply their `p` by `dropoutResistFactor`.
- A recruited dancer gets `state = 'recruited'`, chooses a join plan, and keeps jiggling until they act on it.
- Recruitment wears off: if a recruit hasn't joined within `recruitPatienceBase + recruitPatienceRange · patience`, they return to idle.

### Joining (recruited dancers only)
On recruitment, the dancer picks a **join plan**, weighted by personality and circumstance:

1. **Break in immediately** (`breakIn`): step into the line between two members right away. Much more likely if there is a gap (spacing ≥ `gapJoinThreshold`) within reach, and more likely with high `intoxication` and low `patience`. Uses `insertAfter`. Breaking in where there is no real gap is allowed but rare, and is the main cause of conga-jams.
2. **Wait for a gap** (`waitForGap`): keep jiggling in place and watch the line pass. When a gap (spacing ≥ `gapJoinThreshold`) passes within reach, step into it.
3. **Wait for the tail** (`waitForTail`): let the whole line pass, then fall in behind the tail and join at the back. The standard, polite way to join.

For all plans: the recruit must physically reach their slot before switching to conga steering (approach first, then latch on). While approaching they dash at up to `maxSpeedConga × approachSpeedFactor` with `approachForce`, and use conga spacing with the dancers either side of their slot (see Separate). Use an **arrive** behaviour (slow down as the slot gets close, matching the slot's velocity), so a fast approach doesn't overshoot the slot or slam into the line. Once latched on, they switch to normal conga speed and force limits. If their target gap closes or the line moves out of reach, they may fall back to the next plan or give up as patience runs out.

**Which line a recruit is heading for.** A recruit doesn't hold a reference to a Conga, because lines split, merge and dissolve. Each step, their target line is **whichever line `recruitedBy` is in now**:
- Recruiter's line split: follow the recruiter into whichever part they ended up in.
- Recruiter's line merged: the target is the combined line.
- Recruiter left the line, dropped out, or the line dissolved: the recruitment fails and the recruit returns to idle.
- A recruit already approaching a specific gap re-checks that the gap still exists each step (see fallback above).

### Splits and merges
**Splits**
- If any adjacent pair's spacing exceeds `splitGap` for longer than `splitDelay`, the line splits there with `splitAfter`.
- The front part keeps its leader and gets a new tail (who starts tail-spruiking). The back part becomes a new conga: the first dancer behind the gap becomes its leader (larger, brighter, spruiking). Its trail is the slice of the old trail from the new leader back to its tail (`trail.slice`), so its followers have a path to follow from the first step; new samples are appended from there.
- A back part of one person isn't a conga: they return to idle.
- Large gaps come naturally from slow recruits, leavers splicing out, followers stuck behind tables, and drop-outs. Don't create them artificially.

**Merges**
- A leader whose line is **shorter** than another line, and who can see that line's tail (within `mergeSightRange`, line of sight not blocked by a table), usually goes for it: decide once per sighting with `mergeChance`.
- While merging, the leader stops wandering and steers for the slot behind the target tail at `leaderSpeed × mergeSpeedBoost`. Their own line follows as normal.
- When the leader reaches the slot, call `absorb`. The combined trail is the longer line's trail, a short connecting segment, then the shorter line's trail (`trail.append`). the shorter line becomes the back of the longer one. The old leader becomes an ordinary member (arms on hips, normal size), the old tail of the longer line is no longer the tail, and the shorter line's tail is now the tail of the combined line.
- A merge counts as someone joining the tail, so it resets `tailTime` for the longer line's former tail (they stop being the tail anyway).
- If the target line moves out of sight, or grows shorter than the merging line, give up and resume wandering.
- Lines of equal length don't merge. Forming congas neither merge nor get merged into.
- After `absorb`: the combined line's `dropoutStreak` is 0 (it just gained people), the combined tail keeps their `tailTime`, and their `tailPatienceLimit` is recalculated with the zero streak.

### Conga-jams
- Emerge naturally from chase physics when a break-in or a sharp leader turn compresses spacing. **Do not script them.**
- A pair is **jammed** when `gap < congaGapMin + jamFraction · (congaGap − congaGapMin)`, using the follower's own `congaGap`. (A threshold relative to the squeeze room; a plain fraction of `congaGap` could fall below body contact and never trigger.)
- `jamIndex` = proportion of adjacent pairs that are jammed. Show it in stats; colour jammed links in debug view.
- Jams should resolve over time as the line moves on and opens up. If they don't, that's a tuning bug.

### Kinking and space-filling
- When the line is long relative to free floor area, the leader should prefer tighter serpentine turns, packing the line into less space (the wiki mentions Hilbert-like space-filling paths).
- Start simple: a back-and-forth (boustrophedon) bias when the line's length exceeds a fraction of floor perimeter. A Hilbert-curve target path is a stretch goal.

### Leaving and dissolving
- **Being the tail is tiring.** The tail's `tailTime` counts up and resets to 0 whenever anyone joins behind them (which also makes them no longer the tail). When `tailTime` exceeds their `tailPatienceLimit`, the tail **drops out**:
  - `state = 'dropout'`, they step away from the line, and the person ahead becomes the new tail (with a fresh `tailTime`).
  - `recruitResistUntil = time + dropoutResistTime` (with some random variation). They jiggle like an idle dancer but are drawn in the drop-out colour, and strongly resist recruitment.
  - When the resistance wears off, they become ordinary idle dancers again.
  - Note this can cascade: a line nobody joins slowly shrinks from the back. That's intended.
- **The sinking feeling.** Someone who becomes the tail because the person behind them dropped out is more anxious than a tail who has been at the back all along. They think the line might be breaking up.
  - Each tail drop-out adds 1 to the line's `dropoutStreak`. The streak decays with `dropoutStreakHalfLife`, and resets to 0 the moment anyone joins the tail (recruit or merge): the line is clearly alive again.
  - When anyone becomes the tail: `tailPatienceLimit = (tailPatienceBase + tailPatienceRange · patience) · sinkingFactor ^ dropoutStreak`.
  - So the first drop-out leaves the next tail with 60% of normal patience, the second with 36%, and so on. A line nobody joins unravels **faster and faster** from the back, unless a recruit arrives and breaks the spell.
  - Becoming the tail for other reasons (a split, the tail leaving from general fatigue or a song change) uses the current streak but doesn't add to it. Only tail drop-outs feed the sinking feeling.
  - Debug: show the line's `dropoutStreak` next to its tail bar.
- Other members gain `fatigue` at `fatigueRate` and leave when it exceeds `fatigueLimitBase + 0.4 · patience`, or at a song change with chance `songChangeLeaveChance`. Leaving mid-line splices them out; the people either side close the gap via chase physics (a gap that recruits can use).
- When a leaving dancer is clear of the line, they return to idle and set a new `home` where they are.
- If the leader leaves, the next member is promoted. If the tail leaves, the one ahead becomes the tail (and starts tail-spruiking).
- If ε falls below `Tc − dissolveMargin`, lines dissolve tail first: each second, the tail leaves with chance `dissolveRate` (as an ordinary leaver, not a drop-out). If ε recovers, dissolving stops.
- A line of one is no longer a conga: its last member returns to idle.

### Music
- A simple schedule of songs: duration, BPM, energy 0..1. Loops.
- Transitions cause a brief ε dip and a chance of departures.
- BPM drives the timing of cosmetic animations (bob, arm waves, tail wiggle), and optionally a subtle step-pulse in conga forward speed (1-2-3-kick).

---

## Rendering & UI

### Dancers
Every dancer is a **circle body with two arms**: straight line segments sticking out from opposite sides of the circle (left and right, perpendicular to `heading`), each the dancer's own `armLength` long. The variation in arm length should be just visible.

| Role | Look |
|---|---|
| Idle | neutral grey body, arms relaxed (angled slightly down/back) |
| Recruited | idle grey with a coloured outline or tint, so you can see who's about to join |
| Conga member | conga colour (one hue per conga); arms forward toward the person ahead (hands on hips) |
| Leader | **larger** (`leaderScale`) and **brighter**, in its own colour |
| Tail | its own distinct colour |
| Leaving | faded |
| Drop-out | its own colour (e.g. a tired, desaturated blue), fading back toward idle grey as their recruitment resistance wears off |

Spruiking animations (render only, timed to BPM):
- **Arm-waving** (leader always; other members during spruik bouts): arms swing up and out in an oscillating wave. Members who are spruiking release the hips of the person ahead with their arms while waving; physically they stay in line.
- **Tail body-spruik**: the tail's body sways side to side and their rear wiggles. Draw it as a lateral render-only oscillation of the body, plus a small exaggerated hip-wiggle mark behind them. Arms stay on the hips of the person ahead.

### Other drawing
- Obstacles drawn as tables: filled shapes in a muted colour, beneath dancers.
- Conga links drawn as lines between adjacent members; red when jammed.
- Cosmetic bob and spruik animations are render-only offsets. They **never** alter sim positions.
- Debug toggles: velocity vectors, separation radii, jiggle `home` anchors, spruik reach circles, recruitment events (brief flash), join plan labels, the leader trail, trail targets, spatial hash cells, jam links.
- **Controls and the pause rule:**
  - **Play/Pause** toggle. **While running, all parameter sliders are disabled** (visibly greyed out).
  - While paused, sliders can be changed. Pressing Play applies the changes and **carries on seamlessly from the same moment**: no reset, nobody moves, the world just continues under the new rules. The changes are added to the change log at the current step.
  - **Step** (advance one fixed step) is available only while paused.
  - **Reset** restarts from t = 0 using the current seed, scenario, dancer count and slider values, and clears the change log. Available running or paused. After a Reset the sim is **paused at step 0**, so Leon can look (and adjust) before pressing Play.
  - Keyboard: Space = play/pause, `.` = step, `R` = reset.
  - Seed, scenario and dancer count can only be changed while paused, and only take effect on Reset (show a small "applies on reset" note).
  - Always available, even while running: speed multiplier and debug toggles. They don't change the simulation's outcome (the speed multiplier only changes how many fixed steps run per frame).
  - Some changes need care when applied mid-run. For example, changing `armLengthMean` or `armLengthSd` changes the distribution for **new** dancers only; existing dancers keep their arms. Mark any slider like this with "affects new dancers" in its label.
- An energy model/manual switch with its own ε slider (both locked while running, like other params).
- Sliders for the key params (at least: Τc, λ, recruitment base rate, jiggle radius/rate, `chaseStiffness`, `chaseDamping`, `trailPullWeight`, `congaGrip`, `maxForce`), and a scenario picker.
- Debug also shows: each tail's `tailTime` as a small bar, gaps building toward a split (link turns orange, then splits), and a merging leader's target.
- Stats: ε, Τc, song name/BPM, number of congas, longest line, recruits waiting (by plan), recruitments/min, drop-outs, splits, merges, jamIndex, sim time, fps.
- Canvas resizes with the window; floor fits with letterboxing; scale recomputed.

---

## Headless mode and scenarios

### Headless runner
`node headless.js --scenario <name> --seed <n> --steps <n> [--every <n>] [--param key=value ...] [--change step:key=value ...]`
- `--change` applies a parameter change at a given step, exactly as a pause-and-adjust in the browser would.
- Runs the same sim code as the browser, with no rendering.
- Prints metrics every `--every` steps and a summary at the end, as plain text or `--json`.
- Exit code non-zero if an invariant is broken (see below), so it can be used in tests.

### Metrics (`metrics.js`)
- Overlaps: count and worst depth of any two bodies overlapping; anyone inside a table or outside the floor.
- Conga: number of lines (forming/active), lengths, jamIndex per line, longest gap, splits, merges.
- People: counts by state, recruitments, failed spruiks, drop-outs, join plan outcomes (succeeded, fell back, gave up).
- Motion: mean idle excursion from `home`, mean speed by state, follower deviation from the trail.
- Energy: ε over time, formations.
- Performance: ms per step.

### Invariants (checked every step in headless and tests)
- Linked list integrity: `ahead`/`behind` agree, `leader.ahead` and `tail.behind` are null, `length` matches, every member's `conga` points back.
- Only forming congas have length 1.
- No dancer inside an obstacle or outside the floor. Body overlap within a small tolerance.
- No NaN positions or velocities.
- Every conga member's `state` is `'conga'`, and every dancer in state `'conga'` belongs to exactly one line.
- Every active line has a trail covering its leader to its tail.

### Scenarios (`scenarios.js`)
Named setups, each a function that builds a Floor. Available from the UI picker and the headless runner. Add them as the milestones need them:
- `idleCrowd`: 150 dancers, no congas, manual ε.
- `tables`: idle crowd plus the default table layout.
- `singleLine`: one active line of 20 led round the tables. Formation and recruitment off.
- `breakIn`: a tight line passing a recruit with plan `breakIn` and no gap available.
- `gapJoin`: a line with a deliberate gap passing a `waitForGap` recruit.
- `dyingLine`: a line of 15 with recruitment off, to watch tail drop-outs and the sinking feeling.
- `splitter`: a line with a slow member that opens a large gap.
- `merge`: a short line and a long line whose tail is in sight.
- `fullNight`: everything on, music schedule running. The real thing.

---

## Milestones

Stop after each one and wait for Leon.

1. **Skeleton.** `index.html`, game loop with fixed timestep, `vec`, `rng` (with named streams), `params`, empty floor drawn to scale in metres. `headless.js`, `metrics.js` and `scenarios.js` stubs, with the invariant checker. Tests for `vec`, `rng` determinism and stream independence.
   *Done when:* a correctly scaled floor renders and resizes; `node headless.js --scenario idleCrowd --steps 600` runs; `node --test` passes.
2. **Idle crowd.** Dancers spawn with personalities and arm lengths; jiggle around `home`, separation, walls; spatial hash; circle-and-arms sprite; play/pause/step/reset/seed controls with the pause rule (sliders disabled while running); change log; hard position correction for body overlaps; a manual ε slider (the energy model comes in milestone 4, and manual mode stays available after that).
   *Done when:* 150 dancers jiggle on the spot, more vigorously as the ε slider rises, never overlap; same seed reproduces the same run; pausing, changing ε and playing continues without a jump; a test confirms that replaying seed + change log gives identical positions to the original run; 300 dancers hold 60 fps.
3. **Obstacles.** Obstacle shapes, a default layout with a few tables, rendering, idle avoidance, spawning outside obstacles. Tests for the distance and segment queries.
   *Done when:* nobody ever ends up inside a table; idle dancers near tables jiggle naturally around them.
4. **Energy & formation.** Music schedule, ε model with the model/manual switch, hazard-based formation, would-be leader who spruiks. Stats panel. (Nobody can join yet; would-be leaders time out.)
   *Done when:* would-be leaders appear sometimes but not constantly, more often on high-energy songs.
5. **Following.** Conga linked list, trail with arc-length projection, chase + trail-pull (including the blocked-line-of-sight boost), leader steering with obstacle lookahead. For testing only, a debug button that adds dancers at the tail.
   *Done when:* a line of 20+ follows the leader through turns and around tables smoothly, with visible lag and slight wobble but no tangling or corner-cutting through tables.
6. **Spruiking & recruitment.** Spruik bouts, leader and tail continuous spruiking, recruitment rule, `recruited` state, all spruik animations and role colours. Remove the debug add-to-tail button from normal use.
   *Done when:* congas grow only through recruitment; failed and successful spruiks are both visible in debug.
7. **Join plans.** `breakIn`, `waitForGap`, `waitForTail`, approach-then-latch, fallback and give-up.
   *Done when:* all three plans can be seen happening, including a `waitForTail` recruit catching a moving tail; recruits who wait too long drift back to idle.
8. **Jams.** jamIndex, jammed-link rendering, tuning until jams form on break-ins and resolve on their own.
   *Done when:* in the `breakIn` scenario, jamIndex rises after the break-in and returns near zero within about 10 s.
9. **Leaving & dissolving.** Tail fatigue and drop-outs (with resistance and colour), general fatigue, song-change departures, leader and tail promotion, ε-driven breakup, `home` reset for leavers.
   *Done when:* a line nobody joins visibly shrinks from the back, faster as each drop-out adds to the sinking feeling; a single recruit at the tail stops the unravelling; drop-outs ignore spruikers for a good while.
10. **Splits & merges.** Split detection with delay, new leader and trail for the back part, merge sighting, merge steering, `absorb`. Tests for `splitAfter`, `absorb`, `trail.slice` and `trail.append`.
    *Done when:* a long gap splits a line into two working congas whose followers keep following smoothly from the first step; a short line catches up with and joins a longer one's tail, and the combined line follows one continuous trail.
11. **Polish & tuning.** Serpentine packing when long, param presets (e.g. "Quiet wedding", "Packed nightclub"), save/load params, obstacle layouts and run recipes as JSON, simple drag-to-place obstacle editor, share a seed via URL query string.

Stretch ideas (only if Leon asks): Hilbert-curve leader paths; a text-adventure mode from one dancer's point of view (from the wiki).

---

## Coding conventions

- Small modules, pure functions where practical. Vectors as plain `{x, y}` objects; avoid allocating new vectors in hot loops where it matters (offer `out` parameters).
- No globals except the top-level wiring in `main.js`.
- Comments explain *why*, especially for physics choices and tuning values.
- Every probability is expressed **per second** and multiplied by `dt`, so behaviour doesn't change with the timestep.
- Each milestone adds its scenarios, metrics and invariant checks along with the feature, not afterwards.
- Rules that Leon expects to refine later (spruiking bouts, recruitment odds, join-plan weights) live in their own modules behind small, clearly named functions so they are easy to swap.
- Don't commit or push unless Leon asks.
