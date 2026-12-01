// Floor energy ε (0..1) and the formation hazard.
//
// ε relaxes toward a target with time constant energyTimeConstant (first-order
// lag), so the floor warms up and cools down rather than jumping with each song.

/** @typedef {import('./floor.js').Floor} Floor */

/**
 * Crowd-density contribution, 0..1: best at energyDensityOptimum people/m² of
 * free floor, falling off (log-normally) when the floor is very empty or packed.
 * @param {Floor} floor
 */
export function densityTerm(floor) {
  const p = floor.params;
  const n = floor.dancers.length;
  if (n === 0) return 0;
  const density = n / floor.freeArea();
  const z = Math.log(density / p.energyDensityOptimum) / p.energyDensityWidth;
  return Math.exp(-0.5 * z * z);
}

/**
 * The value ε is heading for. Every term is exposed so the stats panel and
 * headless runner can show why the floor is (or isn't) buzzing.
 * @param {Floor} floor
 */
export function energyTarget(floor) {
  const p = floor.params;
  const ds = floor.dancers;
  let intox = 0;
  let fatigue = 0;
  let inLines = 0;
  for (const d of ds) {
    intox += d.intoxication;
    fatigue += d.fatigue;
    if (d.state === 'conga') inLines++;
  }
  const n = Math.max(1, ds.length);
  const song = floor.music ? floor.music.energy : 0.5;
  const sinceChange = floor.music ? floor.time - floor.music.lastChangeAt : Infinity;
  const dip = sinceChange < p.transitionDipTime ? p.transitionDip * (1 - sinceChange / p.transitionDipTime) : 0;
  const terms = {
    song: p.energySongWeight * song,
    density: p.energyDensityWeight * densityTerm(floor),
    intoxication: p.energyIntoxWeight * (intox / n),
    // Congas are infectious: the more people in lines, the more the floor buzzes (saturating).
    congas: p.energyCongaWeight * Math.min(1, inLines / p.energyCongaSaturation),
    fatigue: -p.energyFatigueWeight * (fatigue / n),
    transition: -dip,
  };
  const target = Math.max(0, Math.min(1, Object.values(terms).reduce((a, b) => a + b, 0)));
  return { target, terms };
}

/** Step ε. Manual mode holds it at energyManual. @param {Floor} floor @param {number} dt */
export function updateEnergy(floor, dt) {
  const p = floor.params;
  if (p.energyMode === 'manual') {
    floor.energy = p.energyManual;
    floor.energyTarget = p.energyManual;
    return;
  }
  const { target } = energyTarget(floor);
  floor.energyTarget = target;
  // Exact first-order lag (timestep-independent).
  floor.energy += (target - floor.energy) * (1 - Math.exp(-dt / p.energyTimeConstant));
}

/**
 * Formation hazard rate (per second): λ·(ε − Τc) above threshold, else 0.
 * A hazard rate rather than a per-step probability gives exponential waiting
 * times that scale with how far above threshold the floor is.
 * @param {Floor} floor
 */
export function formationRate(floor) {
  const p = floor.params;
  return floor.energy > p.Tc ? p.lambda * (floor.energy - p.Tc) : 0;
}

/**
 * Maybe start a would-be leader this step. Uses the `formation` stream.
 * Draws one number per eligible step (plus one to pick a leader on success),
 * so the stream only advances when formation is actually possible.
 * @param {Floor} floor @param {number} dt
 */
export function maybeForm(floor, dt) {
  const p = floor.params;
  if (!p.formationEnabled) return;
  const formed = floor.congas.filter((c) => c.origin === 'formation').length;
  if (formed >= p.maxFormedCongas) return;
  const rate = formationRate(floor);
  if (rate <= 0) return;
  const rng = floor.rng.formation;
  if (!rng.chance(rate * dt)) return;
  const candidates = floor.dancers.filter((d) => d.state === 'idle' && !d.clearingFrom);
  const leader = rng.weightedPick(candidates, (d) => d.enthusiasm);
  if (leader) floor.formConga(leader);
}
