/**
 * GUI tests for Any-position search and cross-position badge comparison in
 * the optimizer panel.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import * as engine from '../../2k27-myplayer-engine/node.js';
import { formatHeight, formatWeight, formatWingspan } from '../src/format.js';
import { createOptimizerFor } from '../src/optimizer-adapter.js';
import { createStore } from '../src/state/store.js';
import { createOptimizerPanel } from '../src/ui/optimizer-panel.js';
import { createDom } from '../test/dom-shim.mjs';

const GOALS_610 = [
  { attribute: 'Driving Dunk', mode: 'atLeast', value: 87 },
  { attribute: 'Three-Point Shot', mode: 'atLeast', value: 80 },
  { attribute: 'Perimeter Defense', mode: 'atLeast', value: 82 },
  { attribute: 'Block', mode: 'atLeast', value: 84 },
  { attribute: 'Defensive Rebound', mode: 'atLeast', value: 85 },
];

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

const positionSelect = (dom) => mount(dom).find(
  (node) => node.tagName === 'SELECT'
    && node.getAttribute('aria-label') === 'Optimizer position',
);

const axis = (dom, id) => mount(dom).find(
  (node) => node.classList.contains('opt-axis') && node.getAttribute('data-axis') === id,
);

const ends = (node) => node.findAll((child) => child.classList.contains('opt-axis-end'));

test('position selector exposes Any (best badges) as default, round-trips null and positions, and derives union body windows', () => {
  const { dom, panel } = setup();
  const select = positionSelect(dom);

  const optionTexts = select.children.map((opt) => opt.textContent);
  assert.ok(optionTexts.includes('Any (best badges)'));
  assert.equal(select.value, 'ANY');
  assert.equal(panel.getRequest().position, null);

  panel.setRequest({ position: 'PG' });
  assert.equal(select.value, 'PG');
  assert.equal(panel.getRequest().position, 'PG');

  panel.setRequest({ position: null, height: 82 });
  assert.equal(panel.getRequest().position, null);
  assert.deepEqual(panel.getRequest().height, { minInches: 82, maxInches: 82 });

  // Height window covers 5'9" through 7'4" across all positions.
  const [minHeightEnd, maxHeightEnd] = ends(axis(dom, 'height'));
  assert.equal(minHeightEnd.textContent, formatHeight(69));
  assert.equal(maxHeightEnd.textContent, formatHeight(88));

  // At 6'10" (82"), SF/PF/C union weight is 200-285 lb and wingspan is 82-88".
  const [minWeightEnd, maxWeightEnd] = ends(axis(dom, 'weight'));
  assert.equal(minWeightEnd.textContent, formatWeight(200));
  assert.equal(maxWeightEnd.textContent, formatWeight(285));
  const [minSpanEnd, maxSpanEnd] = ends(axis(dom, 'wingspan'));
  assert.equal(minSpanEnd.textContent, formatWingspan(82));
  assert.equal(maxSpanEnd.textContent, formatWingspan(88));

  const hint = mount(dom).find((node) => node.classList.contains('opt-hint'));
  assert.match(hint.textContent, /positions: SF, PF, C/);

  // Switching back to a specific position clamps the height window to that position.
  select.value = 'PG';
  select.dispatch('change');
  assert.equal(panel.getRequest().position, 'PG');
  assert.equal(panel.getRequest().height.maxInches, 79);
});

test('specific-position solve highlights a better legal position and applies it to the builder', () => {
  const { dom, store, panel } = setup();
  panel.setRequest({
    position: 'SF',
    height: 82,
    weight: 230,
    wingspan: 85,
    breakers: 5,
    goals: GOALS_610,
  });

  const result = panel.solveNow();
  assert.ok(result.builds.length > 0);
  assert.equal(result.best.build.position, 'SF');
  assert.equal(result.best.positions.hasBetterPosition, true);
  assert.equal(result.best.positions.best, 'C');

  const positionsWrap = mount(dom).find((node) => node.classList.contains('opt-positions'));
  assert.equal(positionsWrap.hidden, false);

  const callout = mount(dom).find((node) => node.classList.contains('opt-pos-callout'));
  assert.equal(callout.hidden, false);
  assert.match(callout.textContent, /Better at C/);
  assert.match(callout.textContent, /\+1 slot/);
  assert.match(callout.textContent, /Defense \+1 slot/);

  const rows = mount(dom).findAll((node) => node.classList.contains('opt-pos-row'));
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.map((row) => row.getAttribute('data-position')),
    ['C', 'PF', 'SF'],
  );

  const costLine = mount(dom).find((node) => node.classList.contains('opt-cost-line'));
  assert.match(costLine.textContent, /19 slots/);
  assert.match(costLine.textContent, /48 tokens/);

  const status = mount(dom).find((node) => node.classList.contains('opt-status'));
  assert.match(status.textContent, /better badges at C/);

  // Clicking the callout apply button loads the identical build at C into the store.
  const calloutApply = mount(dom).find((node) => node.classList.contains('opt-pos-callout-apply'));
  assert.equal(calloutApply.disabled, false);
  calloutApply.dispatch('click');

  const derivedC = store.getDerived();
  const stateC = store.getState();
  assert.equal(stateC.position, 'C');
  assert.equal(derivedC.ovr.overall, 99);
  assert.equal(derivedC.tokenTotal, 50);
  assert.equal(derivedC.liveSlots.reduce((a, b) => a + b, 0), 20);
  assert.deepEqual(derivedC.ratings, result.best.build.ratings);
  assert.deepEqual(derivedC.effectiveRatings, result.best.effective);

  // Clicking a specific position row button switches to PF with the identical build.
  const pfApply = rows
    .find((row) => row.getAttribute('data-position') === 'PF')
    .find((node) => node.classList.contains('opt-pos-apply'));
  pfApply.dispatch('click');

  assert.equal(store.getState().position, 'PF');
  assert.equal(store.getDerived().tokenTotal, 49);
  assert.equal(store.getDerived().liveSlots.reduce((a, b) => a + b, 0), 20);
});

test('Any-position solve auto-selects the top badge position and shows the comparison without a warning callout', () => {
  const { dom, store, panel } = setup();
  panel.setRequest({
    position: null,
    height: 82,
    weight: 230,
    wingspan: 85,
    breakers: 5,
    goals: GOALS_610,
  });

  const result = panel.solveNow();
  assert.ok(result.builds.length > 0);
  assert.equal(result.best.build.position, 'C');
  assert.equal(result.best.positions.hasBetterPosition, false);

  const head = mount(dom).find((node) => node.classList.contains('opt-result-head'));
  assert.match(head.textContent, /99 OVR · C 6'10"/);

  const positionsWrap = mount(dom).find((node) => node.classList.contains('opt-positions'));
  assert.equal(positionsWrap.hidden, false);

  const callout = mount(dom).find((node) => node.classList.contains('opt-pos-callout'));
  assert.equal(callout.hidden, true);

  const note = mount(dom).find((node) => node.classList.contains('opt-positions-note'));
  assert.match(note.textContent, /C auto-selected/);

  const apply = mount(dom).find((node) => node.classList.contains('opt-apply'));
  apply.dispatch('click');
  assert.equal(store.getState().position, 'C');
  assert.equal(store.getDerived().tokenTotal, 50);
  assert.equal(store.getDerived().liveSlots.reduce((a, b) => a + b, 0), 20);
});

test('single-position builds hide the position comparison section', () => {
  const { dom, panel } = setup();
  panel.setRequest({
    position: 'PG',
    height: 69,
    weight: 165,
    wingspan: 72,
    breakers: 5,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 90 },
      { attribute: 'Ball Handle', mode: 'atLeast', value: 90 },
    ],
  });

  const result = panel.solveNow();
  assert.ok(result.builds.length > 0);
  assert.equal(result.best.positions.legalCount, 1);

  const positionsWrap = mount(dom).find((node) => node.classList.contains('opt-positions'));
  assert.equal(positionsWrap.hidden, true);
});
