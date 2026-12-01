// Named setups shared by the UI picker and the headless runner.
// Each scenario builds a Floor from a seed, a dancer count and param overrides.
// Scenario defaults sit under the caller's overrides, so --param always wins.

import { Floor } from './sim/floor.js';
import { defaultLayout, obstaclesFromJSON } from './sim/obstacles.js';

/** @typedef {import('./params.js').Params} Params */

/**
 * @typedef {object} Scenario
 * @property {string} description
 * @property {number} defaultDancerCount
 * @property {Partial<Params>} params scenario-specific param defaults
 * @property {'none' | 'default'} layout which tables to start with
 * @property {(floor: Floor) => void} [setup] populate the floor (dancers, lines)
 */

/** Params for scenarios that test one mechanism: everything else off, manual ε. */
const TEST_QUIET = {
  energyMode: 'manual',
  energyManual: 0.7,
  formationEnabled: false,
  recruitmentEnabled: false,
  leavingEnabled: false,
  splitsEnabled: false,
  mergesEnabled: false,
  serpentineEnabled: false,
};

/**
 * Make target a recruit of spruiker with a given plan (scenarios only; in
 * normal running, plans are chosen by joining.choosePlan).
 * @param {Floor} floor @param {import('./sim/dancer.js').Dancer} target
 * @param {import('./sim/dancer.js').Dancer} spruiker @param {import('./sim/dancer.js').JoinPlan} plan
 */
function forceRecruit(floor, target, spruiker, plan) {
  floor.recruit(target, spruiker);
  target.joinPlan = plan;
  target.recruitDeadline = floor.time + 30;
}

/**
 * A snake-shaped path (leader end first) through horizontal lanes joined by
 * semicircular U-turns. The first lane runs from xEnd (leader) to xStart.
 * @param {number} xLead x of the leader on the first lane
 * @param {number} xTurn x of the U-turns on the left
 * @param {number[]} ys lane y values, leader's lane first
 */
function snakePath(xLead, xTurn, ys) {
  const pts = [];
  const xRight = 12.5;
  for (let k = 0; k < ys.length; k++) {
    const y = ys[k];
    const leftward = k % 2 === 0; // walking back from the leader along the path
    const xa = k === 0 ? xLead : leftward ? xRight : xTurn;
    const xb = leftward ? xTurn : xRight;
    pts.push({ x: xa, y }, { x: xb, y });
    if (k < ys.length - 1) {
      // Semicircle from this lane to the next, bulging outward.
      const r = (ys[k + 1] - y) / 2;
      const cx = xb;
      const cy = y + r;
      const out = leftward ? -1 : 1;
      for (let i = 1; i < 8; i++) {
        const t = (i / 8) * Math.PI;
        pts.push({ x: cx + out * r * Math.sin(t), y: cy - r * Math.cos(t) });
      }
    }
  }
  return pts;
}

/** Waypoint loop round an empty floor (an ellipse), heading east along the bottom first. */
export function ovalRoute() {
  const pts = [];
  for (let a = 60; a > -300; a -= 30) {
    const r = (a * Math.PI) / 180;
    pts.push({ x: 7 + 5 * Math.cos(r), y: 5 + 3.2 * Math.sin(r) });
  }
  return pts;
}

/**
 * Give a line a waypoint loop, starting at the first waypoint that is ahead
 * of its leader (so the leader doesn't U-turn back into its own line).
 * @param {import('./sim/conga.js').Conga} line @param {{x: number, y: number}[]} route
 */
function setRoute(line, route) {
  const L = line.leader;
  const hx = Math.cos(line.heading);
  const hy = Math.sin(line.heading);
  let best = 0;
  let bestD = Infinity;
  route.forEach((w, i) => {
    const ahead = (w.x - L.pos.x) * hx + (w.y - L.pos.y) * hy;
    const d = Math.hypot(w.x - L.pos.x, w.y - L.pos.y);
    if (ahead > 0.5 && d < bestD) {
      bestD = d;
      best = i;
    }
  });
  line.route = route;
  line.routeIndex = best;
}

/** @type {Record<string, Scenario>} */
export const SCENARIOS = {
  idleCrowd: {
    description: '150 dancers, no congas, manual ε.',
    defaultDancerCount: 150,
    layout: 'none',
    params: { energyMode: 'manual', energyManual: 0.5, formationEnabled: false },
    setup(floor) {
      floor.spawnCrowd(floor.dancerCount);
    },
  },
  tables: {
    description: 'Idle crowd plus the default table layout.',
    defaultDancerCount: 150,
    layout: 'default',
    params: { energyMode: 'manual', energyManual: 0.5, formationEnabled: false },
    setup(floor) {
      floor.spawnCrowd(floor.dancerCount);
    },
  },
  singleLine: {
    description: 'One active line of 20 led round the tables, with an idle crowd. Formation, recruitment and leaving off.',
    defaultDancerCount: 60, // idle bystanders, in addition to the 20 in the line
    layout: 'default',
    params: {
      energyMode: 'manual',
      energyManual: 0.7,
      formationEnabled: false,
      recruitmentEnabled: false,
      leavingEnabled: false,
      splitsEnabled: false,
      mergesEnabled: false,
    },
    setup(floor) {
      const line = floor.placeLine(20, 10.6, 1.2, 0); // along the top, heading east
      setRoute(line, tableTourRoute());
      floor.spawnCrowd(floor.dancerCount);
    },
  },
  breakIn: {
    description: 'A tight line of 12 passing a recruit whose plan is breakIn, with no gap available. Watch the jam.',
    defaultDancerCount: 0,
    layout: 'none',
    params: { ...TEST_QUIET },
    setup(floor) {
      const line = floor.placeLine(12, 7.0, 8.2, 0);
      setRoute(line, ovalRoute());
      // The recruit stands beside the line, level with its middle, and is recruited by the member opposite.
      const member = [...line.members()][5];
      const r = floor.addDancer({ x: member.pos.x, y: member.pos.y - 0.9 });
      forceRecruit(floor, r, member, 'breakIn');
      floor.spawnCrowd(floor.dancerCount);
    },
  },
  gapJoin: {
    description: 'A line of 14 with a deliberate ~1.5 m gap passing a waitForGap recruit.',
    defaultDancerCount: 0,
    layout: 'none',
    params: { ...TEST_QUIET },
    setup(floor) {
      const extra = [];
      extra[8] = 1.0; // 1 m extra spacing in front of member 8
      const line = floor.placeLine(14, 8.6, 8.2, 0, extra);
      setRoute(line, ovalRoute());
      // Recruit beside the gap, recruited by the member just behind it.
      const ms = [...line.members()];
      const mx = (ms[7].pos.x + ms[8].pos.x) / 2;
      const r = floor.addDancer({ x: mx, y: ms[7].pos.y - 1.0 });
      forceRecruit(floor, r, ms[8], 'waitForGap');
      floor.spawnCrowd(floor.dancerCount);
    },
  },
  dyingLine: {
    description: 'A line of 15 that nobody can join (recruitment off). Watch tail drop-outs speed up: the sinking feeling.',
    defaultDancerCount: 40,
    layout: 'none',
    params: { ...TEST_QUIET, leavingEnabled: true, fatigueRate: 0.002 },
    setup(floor) {
      const line = floor.placeLine(15, 9.5, 8.2, 0);
      setRoute(line, ovalRoute());
      floor.spawnCrowd(floor.dancerCount);
    },
  },
  splitter: {
    description: 'A line of 16 whose 11th member is slow for the first 8 s, opening a gap that splits the line.',
    defaultDancerCount: 0,
    layout: 'none',
    params: { ...TEST_QUIET, splitsEnabled: true },
    setup(floor) {
      const line = floor.placeLine(16, 9.0, 8.2, 0);
      setRoute(line, ovalRoute());
      const slow = [...line.members()][10];
      slow.speedCap = 0.2;
      slow.speedCapUntil = 8;
      floor.spawnCrowd(floor.dancerCount);
    },
  },
  merge: {
    description: 'A short line (4) behind a long line (10), with the long line’s tail in sight.',
    defaultDancerCount: 0,
    layout: 'none',
    params: { ...TEST_QUIET, mergesEnabled: true },
    setup(floor) {
      const long = floor.placeLine(10, 9.5, 8.2, 0);
      setRoute(long, ovalRoute());
      // The short line is following the same path ~2.5 m behind the long line's tail.
      const short = floor.placeLine(4, long.tail.pos.x - 2.5, 8.2, 0);
      setRoute(short, ovalRoute()); // until it spots the long line's tail
      floor.spawnCrowd(floor.dancerCount);
    },
  },
  longLine: {
    description: 'A line of 40 laid out in an S across the floor, with serpentine packing on (milestone 11).',
    defaultDancerCount: 30,
    layout: 'none',
    params: { ...TEST_QUIET, serpentineEnabled: true },
    setup(floor) {
      // Leader on the top lane heading east; the body snakes back and down
      // through three more lanes with rounded U-turns (sharp corners would put bodies too close).
      floor.placeLineOnPath(40, snakePath(10.5, 2.0, [4.0, 5.6, 7.2, 8.8]));
      floor.spawnCrowd(floor.dancerCount, { y0: 0, y1: 3.1 });
    },
  },
  fullNight: {
    description: 'Everything on, music schedule running. The real thing.',
    defaultDancerCount: 150,
    layout: 'default',
    params: { energyMode: 'model' },
    setup(floor) {
      floor.spawnCrowd(floor.dancerCount);
    },
  },
};

/**
 * A closed, non-self-crossing waypoint loop round the room that turns 90°
 * tightly round each corner table of the default layout (≈1.2 m from the
 * table's centre, so ≈0.5 m of clearance for a body). A follower who cut any
 * of these corners would go straight through the table.
 */
export function tableTourRoute() {
  const R = 1.2;
  /** @param {number} cx @param {number} cy @param {number[]} degs */
  const arc = (cx, cy, degs) => degs.map((a) => ({ x: cx + R * Math.cos((a * Math.PI) / 180), y: cy + R * Math.sin((a * Math.PI) / 180) }));
  return [
    ...arc(11.8, 2.4, [-90, -45, 0]), // top-right corner (screen y points down)
    ...arc(11.8, 7.6, [0, 45, 90]), // bottom-right
    ...arc(2.2, 7.6, [90, 135, 180]), // bottom-left
    ...arc(2.2, 2.4, [180, 225, 270]), // top-left
  ];
}

/**
 * Build a Floor for a named scenario.
 * @param {string} name
 * @param {object} [opts]
 * @param {number} [opts.seed]
 * @param {number} [opts.dancerCount] defaults to the scenario's own count
 * @param {Partial<Params>} [opts.params]
 * @param {any[]} [opts.obstacles] saved layout (JSON) replacing the scenario's own
 * @returns {Floor}
 */
export function buildScenario(name, { seed = 1, dancerCount, params = {}, obstacles } = {}) {
  const scenario = SCENARIOS[name];
  if (!scenario) {
    throw new Error(`Unknown scenario "${name}". Known: ${Object.keys(SCENARIOS).join(', ')}`);
  }
  const floor = new Floor({
    seed,
    scenario: name,
    dancerCount: dancerCount ?? scenario.defaultDancerCount,
    params: { ...scenario.params, ...params },
  });
  floor.obstacles = obstacles ? obstaclesFromJSON(obstacles) : scenario.layout === 'default' ? defaultLayout(floor.width, floor.height) : [];
  floor.initialObstacles = floor.obstacles.map((o) => o.toJSON());
  scenario.setup?.(floor);
  return floor;
}
