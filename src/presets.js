// Named parameter presets. Each sets some params (applied like slider edits:
// while paused, logged on Play) and a dancer count (applies on Reset).

/** @typedef {{ description: string, dancerCount: number, params: Partial<import('./params.js').Params> }} Preset */

/** @type {Record<string, Preset>} */
export const PRESETS = {
  'Quiet wedding': {
    description: 'Sixty guests, mostly sober, gentle music. Lines are rare and short.',
    dancerCount: 60,
    params: {
      intoxicationMean: 0.15,
      energySongWeight: 0.5,
      recruitBase: 0.06,
      leaderSpeed: 0.55,
      Tc: 0.62,
      maxFormedCongas: 1,
      songChangeLeaveChance: 0.15,
    },
  },
  'Office party': {
    description: 'A hundred colleagues, moderately merry. Plenty of break-ins.',
    dancerCount: 100,
    params: {
      intoxicationMean: 0.4,
      recruitBase: 0.1,
      leaderSpeed: 0.7,
      maxFormedCongas: 1,
      songChangeLeaveChance: 0.2,
    },
  },
  'Packed nightclub': {
    description: 'A full floor, loud and tipsy. Two lines can start; splits and merges are common.',
    dancerCount: 280,
    params: {
      intoxicationMean: 0.5,
      energySongWeight: 0.6,
      recruitBase: 0.14,
      leaderSpeed: 0.8,
      maxFormedCongas: 2,
      Tc: 0.58,
    },
  },
};
