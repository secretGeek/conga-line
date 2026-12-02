// Control panel: play/pause/step/reset, seed/scenario/count, param sliders, debug toggles.
//
// The pause rule: parameter inputs are only enabled while paused. Edits go into
// app.pending and are applied (and logged) when Play or Step is pressed.
// Speed and debug toggles are always live: they never change the outcome.

import { DEFAULT_PARAMS } from '../params.js';
import { DEBUG_OPTIONS } from '../render/debug.js';

/**
 * Slider definitions. `note` marks params that only affect new dancers.
 * @type {{ key: string, label: string, min: number, max: number, step: number, note?: string, group: string }[]}
 */
export const SLIDERS = [
  { group: 'Energy', key: 'energyManual', label: 'ε (manual)', min: 0, max: 1, step: 0.01 },
  { group: 'Energy', key: 'Tc', label: 'Τc threshold', min: 0, max: 1, step: 0.01 },
  { group: 'Energy', key: 'lambda', label: 'λ formation hazard', min: 0, max: 1, step: 0.01 },
  { group: 'Recruitment', key: 'recruitBase', label: 'recruit base rate', min: 0, max: 2, step: 0.01 },
  { group: 'Recruitment', key: 'spruikReach', label: 'spruik reach (m)', min: 0.5, max: 3, step: 0.05 },
  { group: 'Jiggle', key: 'jiggleRadiusBase', label: 'radius base (m)', min: 0, max: 0.3, step: 0.005 },
  { group: 'Jiggle', key: 'jiggleRadiusEnergy', label: 'radius + ε (m)', min: 0, max: 0.3, step: 0.005 },
  { group: 'Jiggle', key: 'jiggleRateBase', label: 'rate base (Hz)', min: 0.1, max: 6, step: 0.1 },
  { group: 'Jiggle', key: 'jiggleRateEnergy', label: 'rate + ε (Hz)', min: 0, max: 6, step: 0.1 },
  { group: 'Following', key: 'chaseStiffness', label: 'chase stiffness', min: 0, max: 20, step: 0.1 },
  { group: 'Following', key: 'chaseDamping', label: 'chase damping', min: 0, max: 10, step: 0.1 },
  { group: 'Following', key: 'trailPullWeight', label: 'trail pull', min: 0, max: 2, step: 0.01 },
  { group: 'Following', key: 'congaGrip', label: 'conga grip', min: 0, max: 1, step: 0.01 },
  { group: 'Following', key: 'maxForce', label: 'max force (m/s²)', min: 0.5, max: 8, step: 0.1 },
  { group: 'Following', key: 'leaderSpeed', label: 'leader speed (m/s)', min: 0.1, max: 1.5, step: 0.05 },
  { group: 'Leaving', key: 'fatigueRate', label: 'fatigue rate (/s)', min: 0, max: 0.05, step: 0.001 },
  { group: 'Merging', key: 'selfMergeMinLength', label: 'self-merge min length', min: 5, max: 60, step: 1 },
  { group: 'Dancers', key: 'armLengthMean', label: 'arm length mean (m)', min: 0.15, max: 0.4, step: 0.005, note: 'affects new dancers' },
  { group: 'Dancers', key: 'armLengthSd', label: 'arm length sd (m)', min: 0, max: 0.08, step: 0.005, note: 'affects new dancers' },
  { group: 'Dancers', key: 'intoxicationMean', label: 'intoxication mean', min: 0, max: 1, step: 0.01, note: 'affects new dancers' },
];

/** Boolean feature switches shown as checkboxes (also params, also locked while running). */
export const TOGGLES = [
  ['formationEnabled', 'formation'],
  ['recruitmentEnabled', 'recruitment'],
  ['leavingEnabled', 'leaving & drop-outs'],
  ['splitsEnabled', 'splits'],
  ['mergesEnabled', 'merges'],
  ['selfMergeEnabled', 'self-merge (rings)'],
  ['serpentineEnabled', 'serpentine packing'],
];

/**
 * @typedef {object} App
 * @property {boolean} running
 * @property {number} speed
 * @property {number} seed
 * @property {string} scenario
 * @property {number} dancerCount
 * @property {Record<string, any>} pending param edits made while paused
 * @property {import('../sim/floor.js').Floor} floor
 * @property {import('../render/renderer.js').Renderer} renderer
 * @property {Record<string, {description: string, defaultDancerCount: number}>} scenarios
 * @property {() => void} togglePlay
 * @property {() => void} step
 * @property {() => void} reset
 * @property {(key: string, value: any) => void} setParam
 * @property {(changes: Partial<App>) => void} setResetOption
 * @property {(name: string) => void} [applyPreset]
 * @property {Record<string, any>} [presets]
 * @property {Record<string, () => void>} [actions] extra buttons (save/load/share/editor)
 * @property {Record<string, () => void>} [debugActions] testing-only buttons that change the sim (paused only, logged)
 * @property {import('./editor.js').TableEditor} [editor] drag-to-place table editor
 */

/** @param {string} tag @param {Record<string, any>} [attrs] @param {(Node | string)[]} [kids] */
function el(tag, attrs = {}, kids = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) e.setAttribute(k, v);
  }
  for (const c of kids) e.append(c);
  return e;
}

/** Format a slider value for display. @param {number} v @param {number} step */
function fmt(v, step) {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step)));
  return Number(v).toFixed(decimals);
}

export class Controls {
  /** @param {HTMLElement} root @param {App} app */
  constructor(root, app) {
    this.app = app;
    /** Elements disabled while running. @type {(HTMLInputElement | HTMLSelectElement | HTMLButtonElement)[]} */
    this.locked = [];
    /** @type {Map<string, { input: HTMLInputElement, out?: HTMLElement, step?: number }>} */
    this.paramInputs = new Map();

    // ── Transport ──
    this.playBtn = el('button', { class: 'primary', title: 'Space', onclick: () => app.togglePlay() }, ['Play']);
    this.stepBtn = el('button', { title: '.', onclick: () => app.step() }, ['Step']);
    const resetBtn = el('button', { title: 'R', onclick: () => app.reset() }, ['Reset']);
    this.speedSel = el('select', { onchange: () => (app.speed = Number(this.speedSel.value)) });
    for (const s of [0.25, 0.5, 1, 2, 4, 8, 16]) this.speedSel.append(el('option', { value: s, ...(s === app.speed ? { selected: '' } : {}) }, [`${s}×`]));
    root.append(el('div', { class: 'row' }, [this.playBtn, this.stepBtn, resetBtn, el('label', { class: 'speed' }, ['speed ', this.speedSel])]));
    this.statusLine = el('div', { class: 'status' });
    root.append(this.statusLine);
    /** Where main.js puts the statistics (straight after the buttons). */
    this.statsSlot = el('div');
    root.append(this.statsSlot);
    /** Sections in build order; appended at the end in display order. @type {Record<string, HTMLElement>} */
    const sections = {};

    // ── Reset options ──
    const resetBox = el('fieldset', {}, [el('legend', {}, ['Room ', el('span', { class: 'note' }, ['applies on reset'])])]);
    this.scenarioSel = el('select', { onchange: () => app.setResetOption({ scenario: this.scenarioSel.value }) });
    for (const name of Object.keys(app.scenarios)) {
      this.scenarioSel.append(el('option', { value: name, title: app.scenarios[name].description }, [name]));
    }
    this.seedInput = el('input', { type: 'number', min: 0, step: 1, onchange: () => app.setResetOption({ seed: Number(this.seedInput.value) >>> 0 }) });
    this.countInput = el('input', { type: 'number', min: 0, max: 400, step: 1, onchange: () => app.setResetOption({ dancerCount: Math.max(0, Math.min(400, Number(this.countInput.value) | 0)) }) });
    resetBox.append(
      el('label', { class: 'field' }, ['scenario', this.scenarioSel]),
      el('label', { class: 'field' }, ['seed', this.seedInput]),
      el('label', { class: 'field' }, ['dancers', this.countInput]),
    );
    this.scenarioDesc = el('div', { class: 'note' });
    resetBox.append(this.scenarioDesc);
    if (app.presets) {
      const presetSel = el('select', {
        onchange: () => {
          if (presetSel.value) app.applyPreset?.(presetSel.value);
          presetSel.value = '';
        },
      });
      presetSel.append(el('option', { value: '' }, ['— choose —']));
      for (const name of Object.keys(app.presets)) presetSel.append(el('option', { value: name }, [name]));
      resetBox.append(el('label', { class: 'field' }, ['preset', presetSel]));
      this.locked.push(presetSel);
    }
    this.locked.push(this.scenarioSel, this.seedInput, this.countInput);
    sections.room = resetBox;

    // ── Params ──
    const paramBox = el('fieldset', {}, [el('legend', {}, ['Parameters ', el('span', { class: 'note' }, ['edit while paused'])])]);
    this.modeSel = el('select', { onchange: () => app.setParam('energyMode', this.modeSel.value) });
    for (const m of ['model', 'manual']) this.modeSel.append(el('option', { value: m }, [m]));
    paramBox.append(el('label', { class: 'field' }, ['energy mode', this.modeSel]));
    this.locked.push(this.modeSel);

    let group = '';
    for (const s of SLIDERS) {
      if (!(s.key in DEFAULT_PARAMS)) continue;
      if (s.group !== group) {
        group = s.group;
        paramBox.append(el('div', { class: 'group' }, [group]));
      }
      const out = el('output');
      const input = /** @type {HTMLInputElement} */ (
        el('input', {
          type: 'range',
          min: s.min,
          max: s.max,
          step: s.step,
          oninput: () => {
            out.textContent = fmt(input.value, s.step);
            app.setParam(s.key, Number(input.value));
          },
        })
      );
      paramBox.append(
        el('label', { class: 'slider' }, [
          el('span', {}, [s.label, s.note ? el('span', { class: 'note' }, [` (${s.note})`]) : '']),
          out,
          input,
        ]),
      );
      this.paramInputs.set(s.key, { input, out, step: s.step });
      this.locked.push(input);
    }
    const toggles = el('div', { class: 'toggles' });
    for (const [key, label] of TOGGLES) {
      if (!(key in DEFAULT_PARAMS)) continue;
      const input = /** @type {HTMLInputElement} */ (el('input', { type: 'checkbox', onchange: () => app.setParam(key, input.checked) }));
      toggles.append(el('label', {}, [input, ` ${label}`]));
      this.paramInputs.set(key, { input });
      this.locked.push(input);
    }
    if (toggles.childElementCount) {
      paramBox.append(el('div', { class: 'group' }, ['Behaviours']), toggles);
    }
    sections.params = paramBox;

    // ── Extra actions (save/load etc.) ──
    if (app.actions && Object.keys(app.actions).length) {
      const box = el('fieldset', {}, [el('legend', {}, ['Files & sharing'])]);
      const row = el('div', { class: 'row wrap' });
      for (const [label, fn] of Object.entries(app.actions)) row.append(el('button', { onclick: fn }, [label]));
      box.append(row);
      sections.files = box;
    }

    // ── Table editor (paused only; edits are logged) ──
    if (app.editor) {
      const ed = app.editor;
      const box = el('fieldset', {}, [el('legend', {}, ['Tables ', el('span', { class: 'note' }, ['edit while paused'])])]);
      const toggle = /** @type {HTMLInputElement} */ (el('input', { type: 'checkbox', onchange: () => ed.setEnabled(toggle.checked) }));
      box.append(el('label', {}, [toggle, ' edit tables (drag to move, Delete to remove)']));
      const row = el('div', { class: 'row wrap', style: 'margin-top:6px' });
      const buttons = [
        el('button', { onclick: () => ed.add('circle') }, ['+ round']),
        el('button', { onclick: () => ed.add('rect') }, ['+ long']),
        el('button', { onclick: () => ed.rotate() }, ['rotate 15°']),
        el('button', { onclick: () => ed.remove() }, ['delete']),
      ];
      row.append(...buttons);
      box.append(row, el('div', { class: 'note' }, ['Changes are logged at the current step and kept for Reset.']));
      this.locked.push(toggle, .../** @type {HTMLButtonElement[]} */ (buttons));
      this.editorButtons = buttons;
      this.editorToggle = toggle;
      sections.tables = box;
    }

    // ── Visualizers (always live) ──
    const dbg = el('fieldset', {}, [el('legend', {}, ['Visualizers'])]);
    const dbgGrid = el('div', { class: 'toggles' });
    for (const [key, label] of DEBUG_OPTIONS) {
      const input = /** @type {HTMLInputElement} */ (
        el('input', { type: 'checkbox', ...(app.renderer.debug[key] ? { checked: '' } : {}), onchange: () => (app.renderer.debug[key] = input.checked) })
      );
      dbgGrid.append(el('label', {}, [input, ` ${label}`]));
    }
    dbg.append(dbgGrid);
    if (app.debugActions) {
      const row = el('div', { class: 'row wrap', style: 'margin-top:6px' });
      for (const [label, fn] of Object.entries(app.debugActions)) {
        const b = el('button', { onclick: fn }, [label]);
        row.append(b);
        this.locked.push(b);
      }
      dbg.append(row);
    }
    sections.visualizers = dbg;

    // Display order: buttons, statistics, visualizers, parameters, room, tables, files.
    for (const k of ['visualizers', 'params', 'room', 'tables', 'files']) if (sections[k]) root.append(sections[k]);

    this.refresh();
  }

  /** Bring every input in line with app state. Call after play/pause/reset/param edits. */
  refresh() {
    const { app } = this;
    const running = app.running;
    this.playBtn.textContent = running ? 'Pause' : 'Play';
    this.stepBtn.disabled = running;
    for (const e of this.locked) e.disabled = running;
    if (this.editorButtons) for (const b of this.editorButtons) b.disabled = running || !this.editorToggle?.checked;
    document.body.classList.toggle('running', running);

    this.scenarioSel.value = app.scenario;
    this.seedInput.value = String(app.seed);
    this.countInput.value = String(app.dancerCount);
    this.scenarioDesc.textContent = app.scenarios[app.scenario]?.description ?? '';

    const params = { ...app.floor.params, ...app.pending };
    this.modeSel.value = params.energyMode;
    for (const [key, { input, out, step }] of this.paramInputs) {
      const v = params[key];
      if (input.type === 'checkbox') input.checked = Boolean(v);
      else {
        input.value = String(v);
        if (out && step) out.textContent = fmt(v, step);
      }
    }
    const nPending = Object.keys(app.pending).length;
    const resetDiff = app.seed !== app.floor.seed || app.scenario !== app.floor.scenario || app.dancerCount !== app.floor.dancerCount;
    this.statusLine.textContent = running
      ? 'Running — pause to edit parameters.'
      : [
          'Paused.',
          nPending ? `${nPending} change(s) apply on Play/Step.` : '',
          resetDiff ? 'Run options apply on Reset.' : '',
        ].filter(Boolean).join(' ');
  }
}

/**
 * Keyboard: Space = play/pause, '.' = step, R = reset. Ignored while typing in an input.
 * @param {App} app
 */
export function bindKeys(app) {
  window.addEventListener('keydown', (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    if (t && (t.tagName === 'INPUT' && t.getAttribute('type') !== 'range' && t.getAttribute('type') !== 'checkbox')) return;
    if (t && (t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') {
      e.preventDefault();
      // A focused button would also "click" on Space; drop focus so it toggles once.
      if (t && t.tagName === 'BUTTON') t.blur();
      app.togglePlay();
    } else if (e.key === '.') {
      app.step();
    } else if (e.key === 'r' || e.key === 'R') {
      app.reset();
    }
  });
}
