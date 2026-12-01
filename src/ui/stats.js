// Live readouts.

/** @typedef {import('../sim/floor.js').Floor} Floor */

export class Stats {
  /** @param {HTMLElement} el */
  constructor(el) {
    this.el = el;
    this.fps = 0;
    this.lastText = '';
    /** (sim time, recruitments) samples for a sliding one-minute rate. @type {[number, number][]} */
    this.recruitSamples = [];
    /** @type {Floor | null} */
    this.floor = null;
  }

  /** Exponentially smoothed fps from real frame times. @param {number} frameSeconds */
  tick(frameSeconds) {
    if (frameSeconds > 0) {
      const inst = 1 / frameSeconds;
      this.fps = this.fps ? this.fps * 0.9 + inst * 0.1 : inst;
    }
  }

  /** Recruitments in the last 60 s of sim time (or the rate so far, scaled, early on). @param {Floor} floor */
  recruitsPerMinute(floor) {
    if (this.floor !== floor) {
      this.floor = floor;
      this.recruitSamples = [];
    }
    const s = this.recruitSamples;
    const now = floor.time;
    if (!s.length || s[s.length - 1][0] !== now) s.push([now, floor.counters.recruitments]);
    while (s.length > 2 && now - s[1][0] >= 60) s.shift();
    if (s.length < 2 || now - s[0][0] <= 0) return 0;
    return ((s[s.length - 1][1] - s[0][1]) / (now - s[0][0])) * 60;
  }

  /** @param {Floor} floor */
  render(floor) {
    const c = floor.counters;
    const active = floor.congas.filter((x) => x.status === 'active');
    const forming = floor.congas.length - active.length;
    const longest = active.reduce((m, x) => Math.max(m, x.length), 0);
    const waiting = { breakIn: 0, waitForGap: 0, waitForTail: 0 };
    for (const d of floor.dancers) if (d.state === 'recruited' && d.joinPlan) waiting[d.joinPlan]++;
    const jam = active.length ? Math.max(...active.map((x) => x.jamIndex)) : 0;
    const p = floor.params;

    const rows = [
      ['ε', `${floor.energy.toFixed(2)} → ${floor.energyTarget.toFixed(2)}${p.energyMode === 'manual' ? ' (manual)' : ''}`],
      ['Τc', `${p.Tc.toFixed(2)}${active.length && floor.energy < p.Tc - p.dissolveMargin ? ' · lines dissolving' : ''}`],
      ['song', p.energyMode === 'manual' ? '—' : `${floor.music.name} · ${floor.music.bpm} bpm · e ${floor.music.energy.toFixed(2)}`],
      ['congas', `${active.length} active${forming ? ` + ${forming} forming` : ''}`],
      ['longest line', String(longest)],
      ['recruits waiting', `${waiting.breakIn} break-in · ${waiting.waitForGap} gap · ${waiting.waitForTail} tail`],
      ['recruits/min', this.recruitsPerMinute(floor).toFixed(1)],
      ['formations', `${c.formations} (${c.formationTimeouts} gave up)`],
      ['drop-outs', String(c.dropouts)],
      ['splits / merges', `${c.splits} / ${c.merges}`],
      ['jamIndex (max)', jam.toFixed(2)],
      ['sim time', `${floor.time.toFixed(1)} s (step ${floor.stepCount})`],
      ['fps', this.fps.toFixed(0)],
    ];
    const text = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    // Only touch the DOM when something visible changed.
    if (text !== this.lastText) {
      this.el.innerHTML = text;
      this.lastText = text;
    }
  }
}
