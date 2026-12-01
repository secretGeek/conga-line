// The DJ's set: a looping schedule of songs, each with duration, BPM and energy.
// BPM drives cosmetic animation timing; energy feeds the floor-energy model;
// transitions cause a brief energy dip and a chance of departures.

/** @typedef {{ name: string, duration: number, bpm: number, energy: number }} Song */

/** Default set (~18 minutes, then loops). Names are generic on purpose. */
export const DEFAULT_SONGS = /** @type {readonly Song[]} */ (
  Object.freeze([
    { name: 'Warm-up groove', duration: 150, bpm: 104, energy: 0.45 },
    { name: 'Disco stomper', duration: 180, bpm: 120, energy: 0.8 },
    { name: 'Latin conga anthem', duration: 200, bpm: 126, energy: 1.0 },
    { name: 'Slow dance', duration: 160, bpm: 72, energy: 0.15 },
    { name: 'Party pop', duration: 180, bpm: 118, energy: 0.85 },
    { name: 'Big-band swing', duration: 170, bpm: 140, energy: 0.7 },
  ])
);

export class Music {
  /**
   * @param {import('./rng.js').Rng} rng the `music` stream (picks the starting song and offset)
   * @param {readonly Song[]} [songs]
   */
  constructor(rng, songs = DEFAULT_SONGS) {
    this.songs = songs;
    this.index = rng.int(0, songs.length);
    // Start part-way into the first song so runs don't all begin on a transition.
    this.songTime = rng.range(0, songs[this.index].duration * 0.5);
    /** True during the single step in which a new song started. */
    this.justChanged = false;
    /** Sim time of the last transition (−∞ before the first). */
    this.lastChangeAt = -Infinity;
  }

  get song() {
    return this.songs[this.index];
  }

  get bpm() {
    return this.song.bpm;
  }

  get energy() {
    return this.song.energy;
  }

  get name() {
    return this.song.name;
  }

  /** @param {number} dt @param {number} now sim time after this step */
  update(dt, now) {
    this.songTime += dt;
    this.justChanged = false;
    if (this.songTime >= this.song.duration) {
      this.songTime -= this.song.duration;
      this.index = (this.index + 1) % this.songs.length;
      this.justChanged = true;
      this.lastChangeAt = now;
    }
  }
}
