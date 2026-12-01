// Run recipes: everything needed to replay a run exactly.
//   seed + scenario + dancer count + params at reset + layout at reset + change log
// DOM-free (used by the browser's Save/Load run and by `headless.js --recipe`).

import { buildScenario } from './scenarios.js';
import { DEFAULT_PARAMS } from './params.js';

/** @typedef {import('./sim/floor.js').Floor} Floor */

export const RECIPE_FORMAT = 'conga-run';
export const RECIPE_VERSION = 1;

/**
 * @param {Floor} floor
 * @returns {object} plain JSON
 */
export function makeRecipe(floor) {
  return {
    format: RECIPE_FORMAT,
    version: RECIPE_VERSION,
    seed: floor.seed,
    scenario: floor.scenario,
    dancerCount: floor.dancerCount,
    params: { ...floor.initialParams },
    obstacles: floor.initialObstacles,
    changeLog: structuredClone(floor.changeLog),
    steps: floor.stepCount,
  };
}

/**
 * Keep only params this version knows about (older files may have extras);
 * returns the dropped keys so callers can warn.
 * @param {Record<string, any>} params
 */
export function knownParams(params) {
  /** @type {Record<string, any>} */
  const kept = {};
  const dropped = [];
  for (const [k, v] of Object.entries(params ?? {})) {
    if (Object.hasOwn(DEFAULT_PARAMS, k)) kept[k] = v;
    else dropped.push(k);
  }
  return { kept, dropped };
}

/**
 * Rebuild a run at step 0 with its change log scheduled, so stepping it
 * reproduces the original exactly.
 * @param {any} recipe
 * @returns {{ floor: Floor, dropped: string[] }}
 */
export function floorFromRecipe(recipe) {
  if (recipe?.format !== RECIPE_FORMAT) throw new Error('Not a conga run recipe (format should be "conga-run")');
  const { kept, dropped } = knownParams(recipe.params);
  const floor = buildScenario(recipe.scenario, {
    seed: recipe.seed,
    dancerCount: recipe.dancerCount,
    params: kept,
    obstacles: recipe.obstacles,
  });
  floor.schedule = structuredClone(recipe.changeLog ?? []).map((/** @type {any} */ e) => ({
    ...e,
    changes: knownParams(e.changes).kept,
  }));
  return { floor, dropped };
}
