// Smoke test: run the real renderer against a mock 2D context for every
// scenario, with every debug overlay on. Catches runtime errors in drawing code
// (which otherwise only show up in the browser). It can't judge how it looks.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Renderer } from '../src/render/renderer.js';
import { SCENARIOS, buildScenario } from '../src/scenarios.js';

function mockContext() {
  let calls = 0;
  const target = {};
  const ctx = new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (prop === 'calls') return calls;
      return (...args) => {
        calls++;
        for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) throw new Error(`non-finite arg to ${String(prop)}`);
      };
    },
    set(t, prop, v) {
      t[prop] = v;
      return true;
    },
  });
  return ctx;
}

for (const name of Object.keys(SCENARIOS)) {
  test(`renderer draws scenario ${name} with all debug overlays`, () => {
    const ctx = mockContext();
    const canvas = /** @type {any} */ ({ getContext: () => ctx });
    const r = new Renderer(canvas);
    r.cssW = 1200;
    r.cssH = 800;
    for (const k of Object.keys(r.debug)) r.debug[k] = true;
    const f = buildScenario(name, { seed: 1 });
    for (let i = 0; i < 4; i++) {
      r.draw(f);
      f.run(150);
    }
    r.draw(f);
    assert.ok(ctx.calls > 0);
  });
}
