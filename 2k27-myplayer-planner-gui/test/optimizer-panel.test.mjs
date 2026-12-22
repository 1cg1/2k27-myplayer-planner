/**
 * Drives the optimizer panel against the real engine and the real store.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import * as engine from '../../2k27-myplayer-engine/node.js';
import { formatWingspan } from '../src/format.js';
import { createOptimizerFor } from '../src/optimizer-adapter.js';
import { createStore } from '../src/state/store.js';
import { mountPlanner } from '../src/ui/app.js';
import { createOptimizerPanel } from '../src/ui/optimizer-panel.js';
import { createDom } from './dom-shim.mjs';

const EXAMPLE = {
  position: 'PG',
  height: { minInches: 75, maxInches: 75 },
  // 95 Three-Point / 94 Steal only fit a 76"–77" span at 6'3".
  wingspan: { minInches: 76, maxInches: 77 },
  breakers: 7,
  goals: [
    { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
    { attribute: 'Ball Handle', mode: 'exact', value: 95 },
    { attribute: 'Steal', mode: 'atLeast', value: 94 },
  ],
};

function setup(override = null) {
  const dom = createDom();
  globalThis.document = dom.document;

  const store = createStore(engine);
  // Uses the optimizer package's production defaults so results are not
  // timing-truncated by a test-only budget.
  const optimizer = override ?? createOptimizerFor(engine);
  const panel = createOptimizerPanel({ engine, store, optimizer });
  dom.ids.get('optimizer-panel').append(panel.el);
  panel.render(store.snapshot());

  return { dom, store, panel };
}

const mount = (dom) => dom.ids.get('optimizer-panel');

const axis = (dom, id) => mount(dom).find(
  (node) => node.classList.contains('opt-axis') && node.getAttribute('data-axis') === id,
);

const bars = (node) => node.findAll((child) => child.classList.contains('opt-axis-bar'));
const sliders = (node) => node.findAll((child) => child.classList.contains('opt-slider'));
const ends = (node) => node.findAll((child) => child.classList.contains('opt-axis-end'));

const modeButton = (node, text) => node.find(
  (child) => child.tagName === 'BUTTON'
    && child.classList.contains('opt-mode-option')
    && child.textContent === text,
);

function goalRow(dom, name) {
  return mount(dom).find((node) => {
    if (!node.classList.contains('opt-attr')) return false;
    const label = node.find((child) => child.classList.contains('opt-attr-name'));
    return label?.textContent === name;
  });
}

function goalMap(goals) {
  return Object.fromEntries(goals.map((goal) => [
    goal.attribute,
    { mode: goal.mode, value: goal.value },
  ]));
}

test('the planner mounts the optimizer panel with all 21 attribute rows', () => {
  const dom = createDom();
  globalThis.document = dom.document;
  const store = createStore(engine);
  mountPlanner({ engine, store, document: dom.document });

  assert.ok(mount(dom).find((node) => node.classList.contains('optimizer-content')));
  assert.ok(mount(dom).find((node) => node.classList.contains('opt-solve')));
  assert.equal(mount(dom).findAll((node) => node.classList.contains('optimizer-content')).length, 1);
  assert.equal(mount(dom).findAll((node) => node.classList.contains('opt-attr')).length, 21);
  assert.equal(mount(dom).findAll((node) => node.classList.contains('opt-axis')).length, 3);
});

test('the top-bar button expands the panel and the missing optimizer is explained', () => {
  const dom = createDom();
  globalThis.document = dom.document;
  const store = createStore(engine);
  mountPlanner({ engine, store, document: dom.document });

  const panel = mount(dom);
  const toggle = dom.ids.get('optimizer-open');
  assert.ok(panel);
  assert.ok(toggle);

  assert.ok(!panel.open);
  toggle.dispatch('click');
  assert.equal(panel.open, true);

  const solve = panel.find((node) => node.classList.contains('opt-solve'));
  assert.equal(solve.disabled, true);
  assert.match(
    panel.find((node) => node.classList.contains('opt-status')).textContent,
    /unavailable/,
  );
});

test('the optimizer panel markup starts collapsed', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const details = html.match(/<details[^>]*id="optimizer-panel"[^>]*>/)?.[0] ?? '';
  assert.ok(details);
  assert.doesNotMatch(details, /\sopen(?=[\s>])/);
});

test('the form round-trips a request', () => {
  const { panel } = setup();
  panel.setRequest(EXAMPLE);
  const request = panel.getRequest();

  assert.equal(request.position, 'PG');
  assert.deepEqual(request.height, { minInches: 75, maxInches: 75 });
  assert.equal(request.weight, null);
  assert.deepEqual(request.wingspan, { minInches: 76, maxInches: 77 });
  assert.equal(request.breakers, 7);
  assert.equal(request.goals.length, EXAMPLE.goals.length);
  assert.deepEqual(goalMap(request.goals), goalMap(EXAMPLE.goals));
});

test('the panel has a single reverse-solver form without fill or breaker policy', () => {
  const { dom, panel } = setup();
  const selectors = mount(dom).findAll((node) => node.tagName === 'SELECT')
    .map((node) => node.getAttribute('aria-label'));
  assert.equal(selectors.includes('Fill policy'), false);
  assert.equal(selectors.includes('Breaker policy'), false);

  const request = panel.getRequest();
  assert.equal(('fill' in request), false);
  assert.equal(('breakerPolicy' in request), false);
  assert.equal(request.position, 'PG');
  assert.ok(Array.isArray(request.goals));
});

test('a blank goal value is skipped and clearing a value removes the goal', () => {
  const { dom, panel } = setup();
  panel.setRequest({
    position: 'PG',
    height: 75,
    goals: [{ attribute: 'Steal', mode: 'exact', value: 94 }],
  });

  assert.equal(panel.getRequest().goals.length, 1);

  const row = goalRow(dom, 'Steal');
  const input = row.find((node) => node.classList.contains('opt-goal-value'));
  assert.equal(input.value, '94');

  input.value = '';
  input.dispatch('change');
  assert.equal(panel.getRequest().goals.length, 0);
});

test('the body axes start on any', () => {
  const { dom, panel } = setup();
  const request = panel.getRequest();
  assert.equal(request.height, null);
  assert.equal(request.weight, null);
  assert.equal(request.wingspan, null);

  for (const id of ['height', 'weight', 'wingspan']) {
    const node = axis(dom, id);
    assert.equal(modeButton(node, 'Any').getAttribute('aria-pressed'), 'true');
    assert.equal(bars(node)[0].hidden, true);
    assert.equal(bars(node)[1].hidden, true);
    assert.match(
      node.find((child) => child.classList.contains('opt-axis-value')).textContent,
      /Any/,
    );
  }
});

test('Any height locks weight and wingspan until a height is chosen', () => {
  const { dom, panel } = setup();
  const heightAxis = axis(dom, 'height');
  const weightAxis = axis(dom, 'weight');
  assert.equal(modeButton(weightAxis, 'Exact').disabled, true);

  modeButton(heightAxis, 'Exact').dispatch('click');
  assert.equal(modeButton(weightAxis, 'Exact').disabled, false);

  modeButton(weightAxis, 'Exact').dispatch('click');
  const weight = panel.getRequest().weight;
  assert.equal(weight.minPounds, weight.maxPounds);

  modeButton(heightAxis, 'Any').dispatch('click');
  const request = panel.getRequest();
  assert.equal(request.height, null);
  assert.equal(request.weight, null);
  assert.equal(request.wingspan, null);
  assert.equal(modeButton(weightAxis, 'Exact').disabled, true);
});

test('Exact and Range reveal the sliders on a body axis', () => {
  const { dom, panel } = setup();
  const options = engine.getPositionOptions('PG');
  panel.setRequest({ position: 'PG', height: options.minHeightInches });

  const heightAxis = axis(dom, 'height');
  assert.equal(bars(heightAxis)[0].hidden, false);
  assert.equal(bars(heightAxis)[1].hidden, true);

  const before = panel.getRequest().height;
  assert.equal(before.minInches, before.maxInches);

  modeButton(heightAxis, 'Range').dispatch('click');
  assert.equal(bars(heightAxis)[1].hidden, false);
  assert.equal(sliders(heightAxis)[1].disabled, false);

  const [, maxSlider] = sliders(heightAxis);
  maxSlider.value = String(Math.min(Number(maxSlider.max), options.minHeightInches + 2));
  maxSlider.dispatch('input');

  const after = panel.getRequest().height;
  assert.ok(after.maxInches > after.minInches);
  assert.equal(after.minInches, options.minHeightInches);
});

test('dragging one range thumb never rescales or moves the other', () => {
  const { dom, panel } = setup();
  const options = engine.getPositionOptions('PG');
  panel.setRequest({
    position: 'PG',
    height: {
      minInches: options.minHeightInches,
      maxInches: options.minHeightInches + 4,
    },
  });

  const [minSlider, maxSlider] = sliders(axis(dom, 'height'));
  const scaleMin = maxSlider.min;
  const scaleMax = maxSlider.max;
  const maxValue = Number(maxSlider.value);

  minSlider.value = String(Number(minSlider.value) + 2);
  minSlider.dispatch('input');

  assert.equal(minSlider.min, scaleMin);
  assert.equal(minSlider.max, scaleMax);
  assert.equal(maxSlider.min, scaleMin);
  assert.equal(maxSlider.max, scaleMax);
  assert.equal(Number(maxSlider.value), maxValue);
  assert.equal(Number(minSlider.value), maxValue - 2);
});

test('an incoming height range switches the axis back to range mode', () => {
  const { dom, panel } = setup();
  const options = engine.getPositionOptions('PG');
  panel.setRequest({
    position: 'PG',
    height: {
      minInches: options.minHeightInches,
      maxInches: options.maxHeightInches,
    },
  });

  const heightAxis = axis(dom, 'height');
  assert.equal(bars(heightAxis)[1].hidden, false);
  assert.deepEqual(panel.getRequest().height, {
    minInches: options.minHeightInches,
    maxInches: options.maxHeightInches,
  });
});

test('changing the height re-derives the wingspan window and clamps a span', () => {
  const { dom, panel } = setup();
  const options = engine.getPositionOptions('PG');
  panel.setRequest({ position: 'PG', height: options.minHeightInches });
  modeButton(axis(dom, 'wingspan'), 'Exact').dispatch('click');

  const target = options.maxHeightInches;
  const heightSlider = sliders(axis(dom, 'height'))[0];
  heightSlider.value = String(target);
  heightSlider.dispatch('input');

  const limits = engine.getBodyLimits('PG', target);
  const [minEnd, maxEnd] = ends(axis(dom, 'wingspan'));
  assert.equal(minEnd.textContent, formatWingspan(limits.wingspan.min));
  assert.equal(maxEnd.textContent, formatWingspan(limits.wingspan.max));

  const request = panel.getRequest();
  assert.equal(request.height.minInches, target);
  assert.equal(request.height.maxInches, target);
  assert.ok(request.wingspan.minInches >= limits.wingspan.min);
  assert.ok(request.wingspan.maxInches <= limits.wingspan.max);
});

test('focus targets the height control', () => {
  const { dom, panel } = setup();
  panel.focus();
  assert.equal(dom.document.activeElement, modeButton(axis(dom, 'height'), 'Exact'));

  panel.setRequest({ position: 'PG', height: 75 });
  panel.focus();
  assert.equal(dom.document.activeElement, sliders(axis(dom, 'height'))[0]);
});

test('clicking optimize marks the button busy with a spinner before solving', async () => {
  const { dom, panel } = setup();
  panel.setRequest(EXAMPLE);

  const solve = mount(dom).find((node) => node.classList.contains('opt-solve'));
  const spinner = solve.find((node) => node.classList.contains('opt-spinner'));

  solve.dispatch('click');

  // The busy state must be visible before the deferred synchronous solve runs.
  assert.equal(spinner.hidden, false);
  assert.equal(solve.disabled, true);
  assert.equal(solve.classList.contains('is-busy'), true);
  assert.equal(solve.getAttribute('aria-busy'), 'true');
  assert.equal(
    mount(dom).find((node) => node.classList.contains('optimizer-content')).getAttribute('aria-busy'),
    'true',
  );
  assert.match(
    mount(dom).find((node) => node.classList.contains('opt-status')).textContent,
    /Optimizing/,
  );

  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(spinner.hidden, true);
  assert.equal(solve.disabled, false);
  assert.equal(solve.classList.contains('is-busy'), false);
  assert.equal(solve.getAttribute('aria-busy'), 'false');
  assert.match(
    mount(dom).find((node) => node.classList.contains('opt-status')).textContent,
    /Found/,
  );
});

test('a thrown solve error clears the busy spinner and shows the message', async () => {
  const failing = {
    solveReverse() {
      throw new Error('boom');
    },
    normalizeRequest() {
      return {};
    },
  };
  const { dom, panel } = setup(failing);
  panel.setRequest(EXAMPLE);

  const solve = mount(dom).find((node) => node.classList.contains('opt-solve'));
  const spinner = solve.find((node) => node.classList.contains('opt-spinner'));

  solve.dispatch('click');
  assert.equal(spinner.hidden, false);
  assert.equal(solve.disabled, true);

  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(spinner.hidden, true);
  assert.equal(solve.disabled, false);
  assert.equal(solve.classList.contains('is-busy'), false);
  const status = mount(dom).find((node) => node.classList.contains('opt-status'));
  assert.match(status.textContent, /boom/);
  assert.equal(status.dataset.tone, 'error');
});

test('repeated optimize clicks while busy do not start another solve', async () => {
  const { dom, panel } = setup();
  panel.setRequest(EXAMPLE);

  const solve = mount(dom).find((node) => node.classList.contains('opt-solve'));
  solve.dispatch('click');
  assert.equal(solve.disabled, true);
  // A second click while solving must be ignored (button is disabled, guard).
  solve.dispatch('click');
  assert.equal(panel.getResult(), null);

  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(solve.disabled, false);
});

test('solving then applying loads a complete build into the store', () => {
  const { dom, store, panel } = setup();
  panel.setRequest(EXAMPLE);

  const result = panel.solveNow();
  assert.ok(result);
  assert.equal(result.best.ovr.overall, 99);
  assert.equal(('solver' in result), false);

  const head = mount(dom).find((node) => node.classList.contains('opt-result-head'));
  assert.match(head.textContent, /99 OVR/);

  const apply = mount(dom).find((node) => node.classList.contains('opt-apply'));
  assert.equal(apply.disabled, false);
  apply.dispatch('click');

  const derived = store.getDerived();
  assert.equal(derived.ovr.overall, 99);
  assert.equal(
    derived.rungsSpent.reduce((total, value) => total + value, 0),
    result.best.cost.breakersUsed,
  );
  assert.equal(
    mount(dom).find((node) => node.classList.contains('opt-status')).dataset.tone,
    'success',
  );
});

test('an impossible target shows diagnostics and hides the apply action', () => {
  const { dom, panel } = setup();
  panel.setRequest({
    position: 'PG',
    height: 75,
    breakers: 28,
    goals: [{ attribute: 'Ball Handle', mode: 'exact', value: 99 }],
  });

  const result = panel.solveNow();
  assert.equal(result.status, 'infeasible');
  assert.equal(result.best, null);
  assert.equal(result.builds.length, 0);

  const apply = mount(dom).find((node) => node.classList.contains('opt-apply'));
  assert.equal(apply.disabled, true);

  const diagnostics = mount(dom).find((node) => node.classList.contains('opt-diagnostics'));
  assert.match(diagnostics.textContent, /above every legal body ceiling/);
  assert.equal(diagnostics.hidden, false);
});

test('too few cap breakers shows the minimum-breakers message', () => {
  const { dom, panel } = setup();
  panel.setRequest({
    position: 'PG',
    height: 78,
    breakers: 8,
    goals: [
      { attribute: 'Driving Dunk', mode: 'atLeast', value: 93 },
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 90 },
      { attribute: 'Pass Accuracy', mode: 'atLeast', value: 86 },
      { attribute: 'Ball Handle', mode: 'atLeast', value: 91 },
      { attribute: 'Speed With Ball', mode: 'atLeast', value: 86 },
      { attribute: 'Steal', mode: 'atLeast', value: 90 },
      { attribute: 'Perimeter Defense', mode: 'atLeast', value: 90 },
      { attribute: 'Speed', mode: 'atLeast', value: 87 },
      { attribute: 'Agility', mode: 'atLeast', value: 81 },
      { attribute: 'Vertical', mode: 'atLeast', value: 75 },
    ],
  });

  const result = panel.solveNow();
  assert.equal(result.status, 'infeasible');
  assert.equal(result.diagnostics.reason, 'needs-more-breakers');
  assert.equal(result.diagnostics.minBreakersNeeded, 9);

  const status = mount(dom).find((node) => node.classList.contains('opt-status'));
  assert.match(status.textContent, /need at least 9 cap breakers/);
  assert.doesNotMatch(status.textContent, /ran out of time/);
  const diagnostics = mount(dom).find((node) => node.classList.contains('opt-diagnostics'));
  assert.match(diagnostics.textContent, /need at least 9 cap breakers/);
});

test('a solve returns the cheapest build and applies it', () => {
  const { dom, store, panel } = setup();
  panel.setRequest(EXAMPLE);

  const result = panel.solveNow();
  assert.ok(result.builds.length > 0);
  assert.equal(result.best.ovr.overall, 99);
  assert.ok(['exhaustive', 'bounded'].includes(result.quality));
  assert.ok(result.best.cost.baseTotal > 0);

  // Every desired attribute reaches at least its target, and the build is a
  // legal 99 through the engine's own validation.
  for (const goal of result.best.goals) {
    assert.ok(goal.met);
    assert.ok(goal.effective >= goal.target);
  }
  const bestBuild = result.best.build;
  const check = engine.validateBuild({
    position: bestBuild.position,
    body: bestBuild.body,
    attributes: bestBuild.ratings,
    requireOverall99: true,
  });
  assert.equal(check.hits99, true);

  const goalItems = mount(dom).findAll((node) => node.classList.contains('opt-goal-result'));
  assert.equal(goalItems.length, result.best.goals.length);
  assert.ok(goalItems.every((node) => node.classList.contains('is-met')));

  const costLine = mount(dom).find((node) => node.classList.contains('opt-cost-line'));
  assert.equal(costLine.hidden, false);
  assert.match(costLine.textContent, /base total/);

  const apply = mount(dom).find((node) => node.classList.contains('opt-apply'));
  assert.equal(apply.disabled, false);
  apply.dispatch('click');
  assert.equal(store.getDerived().ovr.overall, 99);
});

test('an alternative can be applied to the builder', () => {
  const { dom, store, panel } = setup();
  panel.setRequest({ ...EXAMPLE, limit: 3 });
  const result = panel.solveNow();
  assert.ok(result.builds.length > 1);

  const altSelect = mount(dom).find((node) => node.classList.contains('opt-alternatives'));
  altSelect.value = '0';
  const altApply = mount(dom).find((node) => node.classList.contains('opt-apply-alt'));
  assert.equal(altApply.disabled, false);
  altApply.dispatch('click');

  const alternative = result.builds[1];
  const derived = store.getDerived();
  assert.equal(derived.ovr.overall, alternative.ovr.overall);
});
