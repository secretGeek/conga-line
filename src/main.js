// Top-level wiring: sim + renderer + UI + game loop. The only module with globals.

import { DT, MAX_FRAME_DT, DEFAULT_PARAMS, coerceParam } from './params.js';
import { buildScenario, SCENARIOS } from './scenarios.js';
import { PRESETS } from './presets.js';
import { makeRecipe, floorFromRecipe, knownParams } from './recipe.js';
import { Renderer } from './render/renderer.js';
import { Stats } from './ui/stats.js';
import { Controls, bindKeys } from './ui/controls.js';
import { TableEditor } from './ui/editor.js';
import { LeaderPicker } from './ui/leaderPicker.js';

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('floor'));
const renderer = new Renderer(canvas);
const stats = new Stats(/** @type {HTMLElement} */ (document.getElementById('stats')));

// ── Initial settings, optionally from the URL: ?seed=5&scenario=fullNight&dancers=200&p.Tc=0.55
const query = new URLSearchParams(location.search);
const initialScenario = query.get('scenario') && SCENARIOS[query.get('scenario') ?? ''] ? /** @type {string} */ (query.get('scenario')) : 'fullNight';
/** @type {Record<string, any>} */
const urlParams = {};
for (const [k, v] of query) {
  if (!k.startsWith('p.')) continue;
  try {
    urlParams[k.slice(2)] = coerceParam(k.slice(2), v);
  } catch (e) {
    console.warn(`Ignoring URL param ${k}: ${/** @type {Error} */ (e).message}`);
  }
}

// Phones get a portrait floor (9 × 12 m) so it fills a tall, narrow screen.
// Same breakpoint as the CSS that moves the settings below the floor. Only at
// first load; explicit p.floorWidth / p.floorHeight in the URL win.
if (typeof matchMedia === 'function' && matchMedia('(max-width: 700px)').matches) {
  urlParams.floorWidth ??= 9;
  urlParams.floorHeight ??= 12;
}

/** @type {import('./ui/controls.js').App & { overrides: Record<string, any>, layout: any[] | null }} */
const app = {
  running: false,
  speed: 1, // multiplies fixed steps per real second; never changes the outcome
  seed: Number(query.get('seed') ?? 1) >>> 0,
  scenario: initialScenario,
  dancerCount: query.has('dancers') ? Math.max(0, Math.min(400, Number(query.get('dancers')) | 0)) : SCENARIOS[initialScenario].defaultDancerCount,
  /** Param edits made while paused, applied on Play/Step. */
  pending: {},
  /** Every param the user has set, re-applied on Reset (on top of the scenario's defaults). */
  overrides: { ...urlParams },
  /** Table layout from the editor or a loaded file, used on Reset (null = scenario's own). */
  layout: null,
  floor: /** @type {any} */ (null),
  renderer,
  scenarios: SCENARIOS,
  presets: PRESETS,

  togglePlay() {
    if (!app.running) applyPending();
    hideWelcome(); // the welcome overlay only shows until the first Play
    app.running = !app.running;
    accumulator = 0;
    controls.refresh();
  },

  step() {
    if (app.running) return;
    applyPending();
    app.floor.update(DT);
    controls.refresh();
  },

  reset() {
    app.floor = buildFloor();
    setFloorAspect(app.floor);
    app.pending = {};
    app.running = false; // after Reset: paused at step 0
    accumulator = 0;
    editor.select(-1);
    controls.refresh();
  },

  setParam(key, value) {
    if (app.running) return; // pause rule (inputs are disabled anyway)
    app.overrides[key] = value;
    if (app.floor.params[key] === value) delete app.pending[key];
    else app.pending[key] = value;
    controls.refresh();
  },

  setResetOption(changes) {
    if (app.running) return;
    if (changes.scenario && changes.scenario !== app.scenario) {
      // A new scenario brings its own dancer count and tables unless the user changes them after.
      app.dancerCount = SCENARIOS[changes.scenario].defaultDancerCount;
      app.layout = null;
    }
    Object.assign(app, changes);
    controls.refresh();
  },

  applyPreset(name) {
    if (app.running) return;
    const preset = PRESETS[name];
    for (const [k, v] of Object.entries(preset.params)) app.setParam(k, v);
    app.dancerCount = preset.dancerCount;
    controls.refresh();
    flash(`Preset "${name}": params apply on Play; ${preset.dancerCount} dancers on Reset.`);
  },

  actions: {
    'Save params': () => download('conga-params.json', { format: 'conga-params', params: { ...app.floor.params, ...app.pending } }),
    'Load params': () =>
      pickJson((data) => {
        if (data?.format !== 'conga-params') throw new Error('Not a params file');
        const { kept, dropped } = knownParams(data.params);
        for (const [k, v] of Object.entries(kept)) app.setParam(k, v);
        flash(`Loaded params${dropped.length ? ` (ignored unknown: ${dropped.join(', ')})` : ''}. They apply on Play.`);
      }),
    'Save tables': () => download('conga-tables.json', { format: 'conga-layout', obstacles: app.floor.obstacles.map((o) => o.toJSON()) }),
    'Load tables': () =>
      pickJson((data) => {
        if (data?.format !== 'conga-layout') throw new Error('Not a table layout file');
        editor.commit(data.obstacles);
        flash('Loaded table layout (logged at this step; also used on Reset).');
      }),
    'Save run': () => download(`conga-run-seed${app.floor.seed}.json`, makeRecipe(app.floor)),
    'Load run': () =>
      pickJson((data) => {
        const { floor, dropped } = floorFromRecipe(data);
        app.floor = floor;
        setFloorAspect(floor);
        app.seed = floor.seed;
        app.scenario = floor.scenario;
        app.dancerCount = floor.dancerCount;
        app.overrides = { ...floor.params };
        app.layout = data.obstacles;
        app.pending = {};
        app.running = false;
        controls.refresh();
        flash(`Loaded run: replays ${data.changeLog.length} logged change(s) as it plays${dropped.length ? ` (ignored unknown: ${dropped.join(', ')})` : ''}.`);
      }),
    'Copy share link': () => {
      const u = new URL(location.href);
      u.search = '';
      u.searchParams.set('seed', String(app.seed));
      u.searchParams.set('scenario', app.scenario);
      u.searchParams.set('dancers', String(app.dancerCount));
      for (const [k, v] of Object.entries(app.overrides)) {
        if (v !== DEFAULT_PARAMS[/** @type {keyof typeof DEFAULT_PARAMS} */ (k)]) u.searchParams.set(`p.${k}`, String(v));
      }
      navigator.clipboard?.writeText(u.href).then(
        () => flash('Share link copied (seed, scenario, dancer count and changed params).'),
        () => window.prompt('Copy this link:', u.href),
      );
    },
  },
};

function buildFloor() {
  return buildScenario(app.scenario, { seed: app.seed, dancerCount: app.dancerCount, params: app.overrides, obstacles: app.layout ?? undefined });
}

/** Apply paused edits at the current step; the Floor logs them for replay. */
function applyPending() {
  if (Object.keys(app.pending).length) app.floor.applyChanges(app.pending);
  app.pending = {};
}

/** @param {string} name @param {any} data */
function download(name, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Ask for a JSON file (paused only) and hand its parsed contents to fn. @param {(data: any) => void} fn */
function pickJson(fn) {
  if (app.running) {
    flash('Pause first: loading changes the simulation.');
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      fn(JSON.parse(await file.text()));
    } catch (e) {
      flash(`Couldn't load ${file.name}: ${/** @type {Error} */ (e).message}`);
    }
  };
  input.click();
}

const toast = /** @type {HTMLElement} */ (document.getElementById('toast'));
let toastTimer = 0;
/** @param {string} msg */
function flash(msg) {
  toast.textContent = msg;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toast.hidden = true), 4000);
}

// Testing aids that change the sim. Hidden unless the URL has ?debug (they bypass recruitment).
if (query.has('debug')) {
  app.debugActions = {
    'Add dancer at tail': () => {
      if (app.running) return;
      applyPending();
      app.floor.debugAddToTail();
      controls.refresh();
    },
  };
}

app.floor = buildFloor();
setFloorAspect(app.floor);
const editor = new TableEditor(canvas, app, () => controls.refresh());
app.editor = editor;
// Click an idle dancer to make them lead. Paused edits are applied first so the
// change log records them before the click, in the order they happened.
new LeaderPicker(canvas, app, {
  before: applyPending,
  after: (msg) => {
    flash(msg);
    controls.refresh();
  },
});
const controls = new Controls(/** @type {HTMLElement} */ (document.getElementById('controls')), app);
// Statistics sit straight after the buttons, inside the controls.
{
  const heading = document.getElementById('statsHeading');
  controls.statsSlot.append(...(heading ? [heading] : []), document.getElementById('stats'));
}
bindKeys(app);

// Resize the backing store whenever the canvas's box changes (window resize, panel changes).
new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();

// Fixed-timestep loop: real time fills an accumulator, the sim drains it in DT
// chunks, rendering happens once per frame regardless of how many steps ran.
let accumulator = 0;
let last = performance.now();

/** @param {number} now */
function frame(now) {
  const realDt = Math.min((now - last) / 1000, MAX_FRAME_DT);
  last = now;
  stats.tick(realDt);

  if (app.running) {
    accumulator += realDt * app.speed;
    while (accumulator >= DT) {
      app.floor.update(DT);
      accumulator -= DT;
    }
  }

  checkDeathMill(app.floor);
  renderer.draw(app.floor);
  stats.render(app.floor);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ── Welcome overlay (first load only) ───────────────────────────────────────
const welcome = document.getElementById('welcome');
{
  // Split the title into per-letter spans so each one dances on its own beat.
  const title = document.getElementById('welcomeTitle');
  const text = title.textContent;
  const lines = (title.getAttribute('data-lines') ?? text).split('|');
  title.textContent = '';
  title.setAttribute('aria-label', text);
  const colours = ['#ffd23f', '#ff5fa2', '#5ff2ff', '#9dff6b', '#ff9f43', '#c58bff'];
  let i = 0;
  lines.forEach((lineText, n) => {
    // One block per line; the last line ("conga?") is the big one.
    const line = document.createElement('span');
    line.className = n === lines.length - 1 ? 'line big' : 'line';
    for (const ch of lineText) {
      const s = document.createElement('span');
      s.textContent = ch === ' ' ? ' ' : ch;
      s.setAttribute('aria-hidden', 'true');
      s.style.color = colours[i % colours.length];
      s.style.animationDelay = `${-(i * 0.11) % 0.9}s`;
      line.append(s);
      i++;
    }
    title.append(line);
  });
  document.getElementById('welcomePlay').addEventListener('click', () => {
    if (!app.running) app.togglePlay();
  });
}
function hideWelcome() {
  welcome.hidden = true;
}

// ── Hamburger: shows/hides the settings panel (hidden by default) ───────────
{
  const toggle = document.getElementById('menuToggle');
  const settings = document.getElementById('settings');
  toggle?.addEventListener('click', () => {
    const show = settings.hidden;
    settings.hidden = !show;
    toggle.setAttribute('aria-expanded', String(show));
    toggle.setAttribute('aria-label', show ? 'Hide settings' : 'Show settings');
  });
}

/** Narrow screens size the floor's box to the floor's shape (CSS reads this), so it fills the full width. */
function setFloorAspect(floor) {
  document.body.style?.setProperty?.('--floor-aspect', `${floor.width} / ${floor.height}`);
}

// ── Death-mill banner: whenever a self-merge closes a line into a ring ──────
const deathMill = document.getElementById('deathMill');
let millFloor = null;
let millsSeen = 0;
let millTimer = 0;
/** @param {any} floor */
function checkDeathMill(floor) {
  if (floor !== millFloor) {
    // New floor (Reset or load): don't announce rings it already has.
    millFloor = floor;
    millsSeen = floor.counters.selfMerges;
    return;
  }
  if (floor.counters.selfMerges <= millsSeen) return;
  millsSeen = floor.counters.selfMerges;
  if (!deathMill) return;
  // Rebuild the heading so its animation restarts from the top every time.
  deathMill.textContent = '';
  const h = document.createElement('h2');
  h.setAttribute('aria-label', 'Conga death-mill activated');
  for (const [word, cls] of [['Conga', ''], ['Death-mill', 'mid'], ['Activated', '']]) {
    const s = document.createElement('span');
    s.textContent = word;
    if (cls) s.className = cls;
    h.append(s);
  }
  deathMill.append(h);
  deathMill.hidden = false;
  clearTimeout(millTimer);
  millTimer = setTimeout(() => (deathMill.hidden = true), 3500);
}
