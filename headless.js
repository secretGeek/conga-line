#!/usr/bin/env node
// Run the simulation in Node with no rendering and print metrics.
//
//   node headless.js --scenario <name> [--seed <n>] [--steps <n>] [--every <n>]
//                    [--dancers <n>] [--param key=value ...] [--change step:key=value ...] [--json]
//
// --change applies a param change just before the given step runs, exactly as
// pausing at that step in the browser and adjusting a slider would.
// Exit code 1 if any invariant breaks (2 for bad arguments).

import { performance } from 'node:perf_hooks';
import { buildScenario, SCENARIOS } from './src/scenarios.js';
import { measure, checkInvariants } from './src/metrics.js';
import { coerceParam } from './src/params.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { floorFromRecipe, makeRecipe } from './src/recipe.js';

const USAGE = `usage: node headless.js --scenario <name> [--seed n] [--steps n] [--every n]
                        [--dancers n] [--param key=value ...] [--change step:key=value ...] [--json]
       node headless.js --recipe run.json [--steps n] [--every n] [--json]   (replay a saved run)
       add --save-recipe out.json to either form to save the run at the end
scenarios: ${Object.keys(SCENARIOS).join(', ')}`;

/** @param {string[]} argv */
function parseArgs(argv) {
  const opts = {
    scenario: '',
    seed: 1,
    steps: 600,
    every: 0,
    /** @type {number | undefined} */ dancers: undefined,
    /** @type {Record<string, any>} */ params: {},
    /** @type {Map<number, Record<string, any>>} */ changes: new Map(),
    json: false,
    recipe: '',
    saveRecipe: '',
    stepsGiven: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${arg} needs a value`);
      return argv[++i];
    };
    const int = (s) => {
      const n = Number(s);
      if (!Number.isInteger(n) || n < 0) throw new Error(`${arg} needs a non-negative integer, got "${s}"`);
      return n;
    };
    switch (arg) {
      case '--scenario': opts.scenario = next(); break;
      case '--seed': opts.seed = int(next()); break;
      case '--steps': opts.steps = int(next()); opts.stepsGiven = true; break;
      case '--recipe': opts.recipe = next(); break;
      case '--save-recipe': opts.saveRecipe = next(); break;
      case '--every': opts.every = int(next()); break;
      case '--dancers': opts.dancers = int(next()); break;
      case '--json': opts.json = true; break;
      case '--param': {
        const [key, raw] = splitOnce(next(), '=', '--param key=value');
        opts.params[key] = coerceParam(key, raw);
        break;
      }
      case '--change': {
        const [stepStr, kv] = splitOnce(next(), ':', '--change step:key=value');
        const [key, raw] = splitOnce(kv, '=', '--change step:key=value');
        const step = int(stepStr);
        const entry = opts.changes.get(step) ?? {};
        entry[key] = coerceParam(key, raw);
        opts.changes.set(step, entry);
        break;
      }
      case '--help': case '-h':
        console.log(USAGE);
        process.exit(0);
      default:
        throw new Error(`Unknown argument "${arg}"`);
    }
  }
  if (!opts.scenario && !opts.recipe) throw new Error('--scenario (or --recipe) is required');
  return opts;
}

/** @param {string} s @param {string} sep @param {string} form */
function splitOnce(s, sep, form) {
  const i = s.indexOf(sep);
  if (i <= 0) throw new Error(`Expected ${form}, got "${s}"`);
  return [s.slice(0, i), s.slice(i + 1)];
}

/** One-line text summary of a metrics snapshot. */
function formatLine(m, msPerStep) {
  const s = m.byState;
  const c = m.counters;
  const cg = m.congas;
  return [
    `step ${String(m.step).padStart(6)}`,
    `t=${m.time.toFixed(1).padStart(6)}s`,
    `ε=${m.energy.toFixed(2)}${m.song ? ` [${m.song.name} e${m.song.energy}]` : ''}`,
    `idle ${s.idle} rec ${s.recruited} conga ${s.conga} leave ${s.leaving} drop ${s.dropout}`,
    `lines=${cg.active}+${cg.forming}f [${cg.lengths.join(',')}] jam=[${cg.jamIndex.map((j) => j.toFixed(2)).join(',')}] gapMax=${cg.longestGap.toFixed(2)}`,
    `form=${c.formations}(${c.formationTimeouts}to) recr=${c.recruitments} fail=${c.failedSpruiks} joins=${c.joins.breakIn}/${c.joins.waitForGap}/${c.joins.waitForTail} fb=${c.fallbacks} gu=${c.giveUps}`,
    `drop=${c.dropouts} leave=${c.leaves} split=${c.splits} merge=${c.merges}`,
    `trailDev=${m.trailDeviation.mean.toFixed(3)}/${m.trailDeviation.max.toFixed(2)} pressed=${m.trailDeviation.pressedAgainstTables} cross=${m.trailDeviation.crossings}`,
    `ovl=${m.overlaps.count}/${m.overlaps.worstDepth.toFixed(3)}m`,
    `exc=${m.motion.idleExcursion.toFixed(3)}m`,
    `ms/step=${msPerStep.toFixed(3)}`,
  ].join('  ');
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`error: ${e.message}\n${USAGE}`);
    process.exit(2);
  }

  let floor;
  try {
    if (opts.recipe) {
      const recipe = JSON.parse(readFileSync(opts.recipe, 'utf8'));
      const built = floorFromRecipe(recipe);
      floor = built.floor;
      if (built.dropped.length) console.error(`warning: ignored unknown params ${built.dropped.join(', ')}`);
      if (!opts.stepsGiven && recipe.steps) opts.steps = recipe.steps;
      opts.scenario = recipe.scenario;
      opts.seed = recipe.seed;
    } else {
      floor = buildScenario(opts.scenario, { seed: opts.seed, dancerCount: opts.dancers, params: opts.params });
    }
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(2);
  }

  const samples = [];
  /** @type {{step: number, errors: string[]} | null} */
  let failure = null;
  let stepMs = 0;
  let windowMs = 0;
  let windowSteps = 0;

  const record = () => {
    const m = measure(floor);
    const ms = windowSteps ? windowMs / windowSteps : 0;
    if (opts.json) samples.push({ ...m, msPerStep: ms });
    else console.log(formatLine(m, ms));
    windowMs = 0;
    windowSteps = 0;
  };

  // Invariants hold at step 0 too (spawn bugs show up before any motion).
  const initialErrors = checkInvariants(floor);
  if (initialErrors.length) failure = { step: 0, errors: initialErrors };

  for (let i = 0; i < opts.steps && !failure; i++) {
    const change = opts.changes.get(floor.stepCount);
    if (change) floor.applyChanges(change);

    const t0 = performance.now();
    floor.update();
    const dt = performance.now() - t0;
    stepMs += dt;
    windowMs += dt;
    windowSteps++;

    const errors = checkInvariants(floor);
    if (errors.length) failure = { step: floor.stepCount, errors };
    else if (opts.every && floor.stepCount % opts.every === 0) record();
  }

  const final = measure(floor);
  const summary = {
    scenario: opts.scenario,
    seed: opts.seed,
    steps: floor.stepCount,
    params: opts.params,
    changeLog: floor.changeLog,
    msPerStep: floor.stepCount ? stepMs / floor.stepCount : 0,
    final,
    invariantsOk: !failure,
    failure,
  };

  if (opts.saveRecipe) writeFileSync(opts.saveRecipe, JSON.stringify(makeRecipe(floor), null, 2));
  if (opts.json) {
    console.log(JSON.stringify({ samples, summary }, null, 2));
  } else {
    console.log(`── summary: ${opts.scenario}, seed ${opts.seed}, ${floor.stepCount} steps ──`);
    console.log(formatLine(final, summary.msPerStep));
    if (floor.changeLog.length) console.log(`change log: ${JSON.stringify(floor.changeLog)}`);
    if (failure) {
      console.log(`INVARIANT BROKEN at step ${failure.step}:`);
      for (const e of failure.errors.slice(0, 20)) console.log(`  - ${e}`);
      if (failure.errors.length > 20) console.log(`  … and ${failure.errors.length - 20} more`);
    } else {
      console.log('invariants: ok');
    }
  }
  process.exit(failure ? 1 : 0);
}

main();
