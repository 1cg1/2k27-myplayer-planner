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

function setup() {
  const dom = createDom();
  globalThis.document = dom.document;

  const store = createStore(engine);
  const optimizer = createOptimizerFor(engine);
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

test('the fill policy defaults to max desired', () => {
  const { panel } = setup();
  assert.equal(panel.getRequest().fill, 'focus');

  panel.setRequest(EXAMPLE);
  assert.equal(panel.getRequest().fill, 'focus');

  panel.setRequest({ ...EXAMPLE, fill: 'balanced' });
  assert.equal(panel.getRequest().fill, 'balanced');
});

test('the fill menu offers max desired, max total and balanced', () => {
  const { dom, panel } = setup();
  const select = mount(dom).find((node) => (
    node.tagName === 'SELECT' && node.getAttribute('aria-label') === 'Fill policy'
  ));
  assert.ok(select);

  const values = select.findAll((node) => node.tagName === 'OPTION')
    .map((option) => option.value);
  assert.deepEqual(values, ['focus', 'total', 'balanced']);
  assert.equal(select.value, 'focus');

  select.value = 'total';
  assert.equal(panel.getRequest().fill, 'total');

  select.value = 'balanced';
  assert.equal(panel.getRequest().fill, 'balanced');

  select.value = 'focus';
  assert.equal(panel.getRequest().fill, 'focus');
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

test('solving then applying loads a complete build into the store', () => {
  const { dom, store, panel } = setup();
  panel.setRequest(EXAMPLE);

  const result = panel.solveNow();
  assert.ok(result);
  assert.equal(result.solver, 'reverse');
  assert.equal(result.best.ovr.overall, 99);
  assert.equal(panel.getRequest().fill, 'focus');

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
  assert.equal(result.solver, 'reverse');
  assert.equal(result.status, 'infeasible');
  assert.equal(result.best, null);
  assert.equal(result.builds.length, 0);

  const apply = mount(dom).find((node) => node.classList.contains('opt-apply'));
  assert.equal(apply.disabled, true);

  const diagnostics = mount(dom).find((node) => node.classList.contains('opt-diagnostics'));
  assert.match(diagnostics.textContent, /target-above-ceiling/);
  assert.equal(diagnostics.hidden, false);
});

test('a focus solve runs the reverse solver and applies the cheapest build', () => {
  const { dom, store, panel } = setup();
  panel.setRequest({ ...EXAMPLE, fill: 'focus' });

  const result = panel.solveNow();
  assert.equal(result.solver, 'reverse');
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

  const apply = mount(dom).find((node) => node.classList.contains('opt-apply'));
  assert.equal(apply.disabled, false);
  apply.dispatch('click');
  assert.equal(store.getDerived().ovr.overall, 99);
});

test('the fill selector keeps the heuristic solver available', () => {
  const { dom, panel } = setup();
  panel.setRequest({ ...EXAMPLE, fill: 'total' });

  const result = panel.solveNow();
  assert.equal(result.solver, undefined);
  assert.equal(result.ovr.overall, 99);
  assert.equal(result.policy, 'total');
  assert.ok(result.build);
  assert.ok(result.alternatives.length >= 0);

  const head = mount(dom).find((node) => node.classList.contains('opt-result-head'));
  assert.match(head.textContent, /99 OVR/);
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
