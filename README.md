# Conga Line Simulator

This simulator runs in the browser. On its dance floor, conga lines form, grow, jam, kink and dissolve. It's inspired by [Conga Line Mathematics](https://wiki.secretgeek.net/conga-line-mathematics).

It's written in plain JavaScript ES modules, with no dependencies and no build step. The design brief and working agreement are in [CLAUDE.md](CLAUDE.md).

## Running it

ES modules won't load from `file://`, so serve the folder over HTTP:

```
npx http-server . -c-1
```

Then open `http://localhost:8080`. (`python -m http.server 8080` works too.)

- **Keys:** Space plays or pauses, `.` steps one frame while paused, and `R` resets.
- **Click an idle dancer** to make them start a conga. This works running or paused. They become a would-be leader, just as if formation had picked them, and don't count against `maxFormedCongas`. If nobody joins within `formationTimeout`, they give up. Each click is logged in the change log, so saved runs replay it exactly.
- **The pause rule:** parameter sliders can only be changed while the sim is paused. Each change is recorded in the change log at the current step. Seed, scenario and dancer count take effect on Reset.
- **URL options:** `?scenario=breakIn&seed=3&dancers=120&p.Tc=0.55` sets the scenario, seed, dancer count and any parameter (`p.<name>=<value>`). `?debug` shows the button that adds a dancer at the tail.

## Scenarios

| Scenario | What it shows |
|---|---|
| `idleCrowd` | 150 idle dancers, with ε fixed by hand |
| `tables` | idle crowd with the default table layout |
| `singleLine` | a line of 20 touring the tables, with formation and recruitment off |
| `breakIn` | a recruit breaks into a tight line and causes a jam |
| `gapJoin` | a line with a deliberate gap passes a recruit waiting for a gap |
| `dyingLine` | a line nobody joins, which unravels from the back |
| `splitter` | a slow member opens a gap that splits the line |
| `merge` | a short line catches a longer line's tail |
| `longLine` | a line of 40 laid out in a snake, for testing serpentine packing |
| `fullNight` | everything on, with the music schedule running |

## Headless runner and tests

```
node headless.js --scenario <name> [--seed n] [--steps n] [--every n] [--dancers n]
                 [--param key=value ...] [--change step:key=value ...]
                 [--json] [--recipe run.json] [--save-recipe out.json]
node --test
```

- The runner checks invariants every step.
- Exit codes: 1 if an invariant breaks, 2 for bad arguments.

## Deploying

Every push to `main` runs [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml):

- It runs the tests, then publishes `index.html` and `src/` to GitHub Pages.
- If a test fails, nothing is deployed.
- There's no build step.

## Parameters

All parameters live in [src/params.js](src/params.js).

- **Units:** metres, seconds and radians. ε is floor energy, from 0 to 1.
- **Timestep:** the sim always advances in fixed steps of 1/60 s, and that is not a parameter.
- **Probabilities** are rates per second, multiplied by the timestep.
- **Personality traits:** dancers have enthusiasm, spruikiness, intoxication and patience, each from 0 to 1.
- **Applies on reset** means changing the parameter mid-run is rejected.
- **Affects new dancers** means dancers already on the floor keep their old values.

Two distances are derived per dancer, so they aren't parameters:
- **Rest gap** (`congaGap`): `2·dancerRadius + congaGrip·armLength`, about 0.47 m. This is how far a follower stands behind the person ahead.
- **Minimum gap** (`congaGapMin`): `2·dancerRadius`, about 0.36 m, which is bodies touching.

### Behaviour switches

| Parameter | Default | Meaning |
|---|---|---|
| `formationEnabled` | `true` | New lines can form when the floor's energy is high enough. |
| `recruitmentEnabled` | `true` | Spruikers can recruit idle dancers. |
| `leavingEnabled` | `true` | Controls fatigue, tail drop-outs, departures when the song changes, and lines dissolving. |
| `splitsEnabled` | `true` | Big gaps split a line in two. |
| `mergesEnabled` | `true` | A shorter line can join the tail of a longer one. |
| `serpentineEnabled` | `false` | A long line's leader packs it into back-and-forth lanes. It's off by default: it packs about 30% tighter, but the line crosses itself more often. |

### Floor

| Parameter | Default | Meaning |
|---|---|---|
| `floorWidth` | 14 m | Floor width. Applies on reset. |
| `floorHeight` | 10 m | Floor height. Applies on reset. |

### Bodies and spacing

| Parameter | Default | Meaning |
|---|---|---|
| `dancerRadius` | 0.18 m | Body radius, used for drawing and collisions. It's closer to front-to-back depth than shoulder width, because conga spacing is front to back. |
| `leaderScale` | 1.25 | The leader is drawn this much larger. |
| `armLengthMean` | 0.27 m | Mean arm length. Arm length sets how far behind someone holds on, how far they can spruik, and how persuasive they are. Affects new dancers. |
| `armLengthSd` | 0.03 m | Spread of arm lengths, clamped to ±3 sd. Affects new dancers. |
| `personalSpaceIdle` | 0.6 m | Separation radius between dancers who aren't neighbours in a line. Also the cell size of the neighbour-lookup grid. |
| `personalSpaceConga` | 0.4 m | Separation radius between neighbours in a line, and between an approaching recruit and the two dancers either side of their slot. It sits above body contact but below the rest gap, so a line can compress without bodies overlapping. |
| `congaGrip` | 0.4 | Fraction of arm length used when holding the hips ahead (elbows bent). |
| `jamFraction` | 0.33 | A pair is jammed when their gap is in the lowest third of the range from minimum gap to rest gap. |
| `gapJoinThreshold` | 0.9 m | A spacing at least this big counts as a gap a recruit can step into. |
| `splitGap` | 2.0 m | A spacing this big, held for `splitDelay`, splits the line. |
| `splitDelay` | 1.5 s | How long a big gap must last before the line splits. This stops a brief stretch round a corner from splitting it. |

### Tail patience and drop-outs

| Parameter | Default | Meaning |
|---|---|---|
| `tailPatienceBase` | 20 s | How long a tail lasts with nobody joining behind them... |
| `tailPatienceRange` | 40 s | ...plus up to this much more, scaled by patience. |
| `sinkingFactor` | 0.6 | Each recent tail drop-out multiplies the next tail's patience by this (the "sinking feeling"). |
| `dropoutStreakHalfLife` | 30 s | Half-life of a line's streak count of recent drop-outs. |
| `dropoutResistTime` | 90 s | How long a drop-out strongly resists being recruited again (with random variation). |

### Merging

| Parameter | Default | Meaning |
|---|---|---|
| `mergeSightRange` | 4.0 m | How far a leader can spot another line's tail. Line of sight must not be blocked by a table. |
| `mergeChance` | 0.85 | Chance, once per sighting, that a shorter line's leader goes for a longer line's tail. |
| `mergeSpeedBoost` | 1.3 | A merging leader moves at `leaderSpeed ×` this, capped at `maxSpeedConga`. |
| `mergeArriveDistance` | 0.25 m | The lines join when the merging leader is this close to the slot behind the target tail. |
| `selfMergeEnabled` | false | Lets a long line's leader grab their own tail, closing the line into a ring. A ring (a "death-mill") has no leader or tail, is drawn in red, and nobody in it can leave: no drop-outs, fatigue, song-change departures or dissolving. A big banner announces each one. Recruits can break in or use gaps, and those waiting for the tail watch for a gap instead. Rings don't split or go looking for merges, but any line, whatever its length, can merge onto a ring's tail; the ring's head then takes hold of the newcomers' tail, so the ring grows. |
| `selfMergeMinLength` | 20 | A line needs at least this many people before its leader will go for their own tail. |
| `selfMergeChance` | 0.3 | Chance per sighting of their own tail that the leader goes for it. |
| `ringMakeRoomDistance` | 2 m | When a line merging into a ring gets this close to the slot behind the ring's tail, the ring's head drops back to make room. |
| `ringMakeRoomGap` | 1 m | How much further back the ring's head drops while making room. |
| `ringArriveDistance` | 0.6 m | How close a merging leader must get to the slot behind a ring's tail to latch on. Looser than `mergeArriveDistance`, because a ring's tail keeps circling. |
| `ringShapeStiffness` | 1.5 /s² | Pull on each ring member toward a circle sized to the line. Without it, a ring folds in on itself. |
| `mergeSightAngle` | 1.75 rad (about 100°) | A leader only spots tails within this angle either side of the way they are facing, not behind their back. |
| `mergeLostSightTime` | 2 s | Once a leader has decided to merge, the target tail can be out of sight this long (behind a table, or briefly out of range) before they give up. |
| `mergeTurnSpeedMin` | 0.3 | A merging leader facing away from the slot slows to this fraction of merge speed while turning round, instead of walking further away. |

### Idle jiggle

Idle and recruited dancers dance on the spot around a home anchor. The random force has some memory (an Ornstein–Uhlenbeck process), so it isn't white noise.

| Parameter | Default | Meaning |
|---|---|---|
| `jiggleRadiusBase` | 0.08 m | Typical distance from home at ε = 0. |
| `jiggleRadiusEnergy` | 0.12 m | Extra distance from home at ε = 1. |
| `jiggleRateBase` | 2.0 Hz | Jiggle frequency at ε = 0. |
| `jiggleRateEnergy` | 2.0 Hz | Extra frequency at ε = 1. |
| `homeStiffness` | 4.0 /s² | Spring pulling an idle dancer back to home. |
| `homeDriftSpeed` | 0.03 m/s | Typical speed the jiggle home wanders at, so idle dancers drift around the floor over minutes. 0 keeps the home fixed. |
| `homeDriftTime` | 8 s | How long the drift keeps roughly one direction before changing. |
| `homeRelax` | 0.2 /s | How fast home drifts toward where a jostled dancer actually is, so the crowd makes room instead of pushing back. |
| `jiggleDamping` | 2.0 /s | Velocity damping for idle dancers. With `homeStiffness` 4 this is about critically damped. |
| `jiggleForceGain` | 1.0 | Strength of the random jiggle force, as a multiple of home stiffness × jiggle radius. Tuned so the average distance from home is about the jiggle radius. |
| `headingJiggle` | 0.35 rad | Spread (sd) of the wobble in an idle dancer's facing direction. |
| `intoxicationMean` | 0.25 | Mean intoxication of new dancers. The distribution is skewed, so most are only mildly tipsy. Affects new dancers. |

### Soft forces and noise

| Parameter | Default | Meaning |
|---|---|---|
| `separationForce` | 3.0 m/s² | Push between two dancers whose personal spaces fully overlap, falling to 0 at the edge of personal space. |
| `wallForce` | 4.0 m/s² | Push away from a wall when touching it, falling to 0 at `wallMargin`. |
| `obstacleForce` | 4.0 m/s² | Push away from a table when touching it, falling to 0 at `obstacleMargin`. |
| `intoxNoise` | 1.5 m/s² | Spread (sd) of random steering noise at intoxication 1. It scales with intoxication. |
| `wallMargin` | 0.8 m | Distance from a wall at which the push starts. |
| `obstacleMargin` | 0.5 m | Distance from a table at which the push starts. |
| `crowdYield` | 0.3 | How much idle bystanders push line members, compared with a full push. They mostly step aside instead. |
| `correctionIterations` | 3 | Passes per step that push apart bodies still overlapping after the soft forces. The brief suggested 2, but a 20-minute run overlapped slightly with 2. |

### Speeds and forces

| Parameter | Default | Meaning |
|---|---|---|
| `maxSpeedIdle` | 0.6 m/s | Speed cap for idle, recruited and leaving dancers. |
| `maxSpeedConga` | 1.1 m/s | Speed cap in a line. It's above the leader's speed so followers can catch up. |
| `leaderSpeed` | 0.7 m/s | The leader's cruising speed. |
| `maxForce` | 2.5 m/s² | Cap on steering acceleration. Lower means more lag and wobble. |
| `approachSpeedFactor` | 2.5 | A recruit dashing to their slot can reach `maxSpeedConga ×` this (about 2.75 m/s). |
| `approachForce` | 8.0 m/s² | Force cap for an approaching recruit, so they can reach that speed and stop in time. |

### Following

| Parameter | Default | Meaning |
|---|---|---|
| `chaseStiffness` | 6.0 /s² | Spring pulling a follower toward the rest gap behind the person ahead. |
| `chaseDamping` | 5.0 /s | Damping on how fast a follower closes on the person ahead. The brief suggested 2.5, but then long lines accordioned. With `chaseStiffness` 6 this is about critically damped. |
| `chaseDampingLateral` | 0.3 | Sideways damping, as a fraction of `chaseDamping`. Keeping it weak lets the line sway. |
| `trailPullWeight` | 0.2 | Weak pull toward the follower's ideal point on the leader's trail. Chasing the person ahead does most of the work. |
| `trailPullBlocked` | 1.0 | Trail pull when a table blocks the view of the person ahead. The follower then also chases along the trail, so they go round the table rather than through it. |
| `trailLookahead` | 0.5 m | A follower's trail target is at most this far ahead of their own place on the trail, so a stretched follower isn't dragged across a corner. |
| `trailSampleSpacing` | 0.05 m | The leader's path is recorded as a point every this many metres. |
| `trailPruneMargin` | 2.0 m | How much trail is kept behind the tail. Joiners and splits use it. |

### Leader steering

| Parameter | Default | Meaning |
|---|---|---|
| `leaderLookahead` | 1.5 m | How far ahead the leader checks for walls, tables and bodies. |
| `leaderTurnRate` | 1.8 rad/s | Fastest the leader can turn. |
| `leaderSteerGain` | 3.0 /s | How hard the leader corrects toward the velocity they want. |
| `wanderRate` | 0.5 rad/√s | How fast the leader's wander direction randomly drifts. |
| `leaderClearanceWeight` | 3.0 | Cost of heading toward walls or tables when the leader chooses a direction. |
| `leaderBodyWeight` | 2.0 | Cost of heading into the bodies of any line, including their own. |
| `leaderTurnWeight` | 1.0 | Cost of turning away from the wander direction. |
| `formingSpeedFactor` | 0.5 | A would-be leader on their own drifts at `leaderSpeed ×` this. |
| `serpentineFraction` | 0.25 | With serpentine packing on, it starts when the line is longer than this × the floor's perimeter. |
| `serpentineLaneSpacing` | 1.4 m | Minimum spacing between serpentine lanes. |

### Energy and formation

ε moves toward a target made of weighted terms, clamped to 0–1. With these weights:

| Floor | Target ε | What happens |
|---|---|---|
| Full-energy song, well-filled floor | about 0.8 | Lines form |
| Mid-energy song | about 0.55 | No new lines |
| Slow song | about 0.4 | Lines dissolve |

| Parameter | Default | Meaning |
|---|---|---|
| `energyMode` | `'model'` | `'model'` runs the energy model. `'manual'` holds ε at `energyManual`. |
| `energyManual` | 0.5 | ε held in manual mode. |
| `energyTimeConstant` | 20 s | How quickly ε moves toward its target. |
| `energyInitial` | 0.3 | ε at the start, in model mode. |
| `energySongWeight` | 0.55 | Weight of the current song's energy. |
| `energyDensityWeight` | 0.2 | Weight of how comfortably full the floor is. |
| `energyDensityOptimum` | 1.0 /m² | Number of people per square metre of free floor that feels best. |
| `energyDensityWidth` | 0.8 | How wide the density sweet spot is (on a log scale). A very empty or very packed floor lowers energy. |
| `energyIntoxWeight` | 0.4 | Weight of mean intoxication. |
| `energyCongaWeight` | 0.15 | Weight of people already in lines (congas are infectious)... |
| `energyCongaSaturation` | 15 | ...growing until this many people are in lines, then capped. |
| `energyFatigueWeight` | 0.3 | Mean fatigue lowers the target by this weight. |
| `transitionDip` | 0.25 | Drop in the target right after a song change... |
| `transitionDipTime` | 8 s | ...fading out over this long. |
| `Tc` | 0.2 | Formation threshold Τc. Lines can only form above it. |
| `lambda` | 0.15 /s | Formation hazard: the chance per second of a new line is `lambda × (ε − Tc)`. |
| `formationTimeout` | 8 s | How long a would-be leader spruiks alone before giving up. |
| `maxFormedCongas` | 1 | Cap on lines started by formation. Splits can still go over it. |
| `dissolveMargin` | 0.15 | Lines start dissolving when ε drops below `Tc −` this. |
| `dissolveRate` | 0.2 /s | Chance per second that the tail leaves while a line is dissolving. |

### Spruiking and recruitment

Recruitment happens through "pitches". Each spruiker pitches to each idle dancer in reach about `pitchRate` times a second. Each pitch succeeds with probability `recruitBase × spruikiness × armFactor × enthusiasm × ε / pitchRate`, where:
- `armFactor = (armLength / armLengthMean)²` for arm-wavers, and 1 for the tail.
- Pitches from ordinary members, as opposed to the leader or tail, are multiplied by `memberSpruikFactor`.

| Parameter | Default | Meaning |
|---|---|---|
| `spruikReach` | 1.5 m | Reach of an arm-waving spruiker of mean arm length. Scales with arm length. |
| `tailSpruikReach` | 1.2 m | Reach of the tail's body-spruik, mainly behind and to the sides. Not affected by arm length. |
| `recruitBase` | 0.1 /s | Base recruitment rate. The brief suggested 0.4, but lines snowballed to 100+ people. |
| `memberSpruikFactor` | 0.1 | How persuasive ordinary members' spruik bouts are, compared with the leader and tail. |
| `pitchRate` | 1.0 /s | How often a spruiker pitches to each person in reach. |
| `dropoutResistFactor` | 0.05 | Recruitment chance multiplier for drop-outs who are still resisting. |
| `resistStepAside` | 0.12 m | Each pitch someone turns down moves their home anchor this far out of the line's way; they walk there via the jiggle spring. Someone in front of the spruiker steps sideways, not forwards. 0 turns it off. |
| `resistStepRange` | 0.9 m | Only people this close to the spruiker step aside. Further away, they stay put and stay in spruik reach. |
| `spruikBoutMin` | 1 s | Shortest spruik bout by an ordinary member. |
| `spruikBoutMax` | 4 s | Longest spruik bout. |
| `spruikRestMin` | 3 s | Shortest rest between bouts. |
| `spruikRestMax` | 15 s | Longest rest between bouts. Higher spruikiness shortens rests. |
| `recruitPatienceBase` | 10 s | How long a recruit waits to join before going back to idle... |
| `recruitPatienceRange` | 20 s | ...plus up to this much more, scaled by patience. |

### Joining

| Parameter | Default | Meaning |
|---|---|---|
| `joinReach` | 2.0 m | A slot to break into, or a gap, must be this close to be worth going for. |
| `tailJoinReach` | 2.5 m | How close the tail must pass before a recruit waiting for the tail goes for it. |
| `joinAbandonReach` | 4.0 m | A recruit gives up on a slot that gets this far away. |
| `latchRadius` | 0.2 m | A recruit latches on once this close to their slot. |
| `arriveGain` | 3.0 /s | How fast an approaching recruit wants to go per metre still to go, so they slow down as they arrive. |
| `approachResponse` | 0.15 s | How quickly an approaching recruit matches the velocity they want. |
| `gapWaitFraction` | 0.4 | A recruit waiting for a gap switches to waiting for the tail once this share of their patience has passed. |

### Fatigue and leaving

| Parameter | Default | Meaning |
|---|---|---|
| `fatigueRate` | 0.01 /s | Fatigue gained per second in a line. Tails are exempt, because they have their own patience instead. |
| `fatigueLimitBase` | 0.6 | A member leaves when fatigue passes this, plus up to 0.4 more scaled by patience. |
| `songChangeLeaveChance` | 0.1 | Chance each member leaves when the song changes. |
| `fatigueRecovery` | 0.02 /s | Fatigue lost per second while out of a line. |
| `clearDistance` | 1.0 m | A leaver or drop-out returns to normal once no member of their old line is this close... |
| `clearMaxTime` | 5 s | ...or after this long, whichever comes first. |
