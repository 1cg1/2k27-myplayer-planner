/**
 * Mounts the real panel layer against a minimal DOM shim and drives it.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import * as engine from '../../2k27-myplayer-engine/node.js';
import { createStore } from '../src/state/store.js';
import { mountPlanner } from '../src/ui/app.js';
import { createDom } from './dom-shim.mjs';

const IDX = engine.ATTRIBUTE_INDEX;

const KNOWN_99 = {
  position: 'PG',
  body: { heightInches: 73, weightPounds: 185, wingspanInches: 74 },
  ratings: [
    72, 75, 87, 30, 39, 84, 94, 99, 91, 90, 90,
    59, 85, 83, 57, 25, 40, 86, 80, 60, 75,
  ],
};

function mount(options) {
  const dom = createDom();
  globalThis.document = dom.document;
  const store = createStore(engine, options);
  const app = mountPlanner({ engine, store, document: dom.document });
  return { dom, store, app };
}

const rowsOf = (dom) => dom.ids.get('attributes-panel').findAll((node) => node.classList.contains('attr'));
const rowFor = (rows, name) => rows.find(
  (row) => row.find((node) => node.classList.contains('attr-name'))?.textContent === name,
);
const inRow = (row, className) => row.find((node) => node.classList.contains(className));

test('the page mounts every panel once', () => {
  const { dom } = mount({ position: 'PG', heightInches: 75, weightPounds: 198, wingspanInches: 78 });

  const rows = rowsOf(dom);
  assert.equal(rows.length, engine.ATTRIBUTE_COUNT);
  assert.ok(rows.every((row) => row.findAll((node) => node.classList.contains('rung')).length
    === engine.RUNG_COUNT));

  const positions = dom.ids.get('body-panel').findAll((node) => node.classList.contains('position'));
  assert.equal(positions.length, engine.POSITIONS.length);

  const ovr = dom.ids.get('ovr-card-mount').find((node) => node.classList.contains('ovr-value'));
  assert.equal(ovr.textContent, '25');

  const cards = dom.ids.get('badges-side').findAll((node) => node.classList.contains('badge'));
  assert.equal(cards.length, engine.getBadgeCatalog().length);

  const strip = dom.ids.get('attributes-panel').find((node) => node.classList.contains('token-strip'));
  assert.ok(strip);
});

test('dragging a slider updates its row and every linked row', () => {
  const { dom, store } = mount({
    position: 'PG', heightInches: 75, weightPounds: 198, wingspanInches: 78,
  });
  const rows = rowsOf(dom);

  const threeRow = rowFor(rows, 'Three-Point Shot');
  const range = inRow(threeRow, 'rating-range');
  range.value = '85';
  range.dispatch('input');

  assert.equal(store.getDerived().ratings[IDX['Three-Point Shot']], 85);
  assert.equal(store.getDerived().ratings[IDX['Mid-Range Shot']], 75);
  assert.equal(inRow(rowFor(rows, 'Mid-Range Shot'), 'rating-range').value, '75');
  assert.match(dom.ids.get('statusbar').textContent, /linked/);
});

test('the lock button pins a row and refuses the slider', () => {
  const { dom, store } = mount({
    position: 'PG', heightInches: 75, weightPounds: 198, wingspanInches: 78,
  });
  const rows = rowsOf(dom);
  const row = rowFor(rows, 'Close Shot');
  const lock = inRow(row, 'lock-btn');

  lock.dispatch('click');
  assert.equal(store.getState().locked[IDX['Close Shot']], true);
  assert.equal(lock.getAttribute('aria-pressed'), 'true');

  const range = inRow(row, 'rating-range');
  range.value = '40';
  range.dispatch('input');
  assert.equal(store.getDerived().ratings[IDX['Close Shot']], engine.RATING_MIN);
  assert.match(dom.ids.get('statusbar').textContent, /locked/);
});

test('position buttons switch the body and mark themselves pressed', () => {
  const { dom, store } = mount();
  const positions = dom.ids.get('body-panel').findAll((node) => node.classList.contains('position'));
  const centre = positions.find((node) => node.textContent === 'C');

  centre.dispatch('click');
  assert.equal(store.getState().position, 'C');
  assert.equal(centre.getAttribute('aria-pressed'), 'true');
});

test('breaker chips apply a rung on a 99 build and freeze the row', () => {
  const { dom, store } = mount();
  store.loadBuild(KNOWN_99);

  const rows = rowsOf(dom);
  const row = rowFor(rows, 'Close Shot');
  const chips = row.findAll((node) => node.classList.contains('rung'));
  assert.equal(chips[0].disabled, false);

  chips[0].dispatch('click');
  assert.equal(store.getDerived().rungsSpent[IDX['Close Shot']], 1);
  assert.equal(chips[0].getAttribute('aria-pressed'), 'true');
  assert.equal(inRow(row, 'rating-range').disabled, true);
  assert.match(inRow(row, 'attr-gain').textContent, /^\+/);
});

test('breaker chips below 99 OVR are disabled but marked pending', () => {
  const { dom } = mount();
  const row = rowFor(rowsOf(dom), 'Close Shot');
  const chips = row.findAll((node) => node.classList.contains('rung'));

  assert.ok(chips.every((chip) => chip.disabled === true));
  assert.ok(chips.some((chip) => chip.classList.contains('is-ovr-locked')));
});

test('badge filters hide cards outside the chosen discipline', () => {
  const { dom } = mount();
  const filters = dom.ids.get('badges-side').findAll((node) => node.classList.contains('filter'));
  const defense = filters.find((node) => node.textContent === 'Defense');
  defense.dispatch('click');

  const cards = dom.ids.get('badges-side').findAll((node) => node.classList.contains('badge'));
  const visible = cards.filter((card) => card.hidden === false);
  assert.ok(visible.length > 0);
  assert.ok(visible.every((card) => card.getAttribute('data-category') === 'Defense'));
});

test('reset restores the floor build in the DOM', () => {
  const { dom, store } = mount();
  store.loadBuild(KNOWN_99);
  store.toggleLock(0);

  const reset = dom.ids.get('statusbar').find((node) => node.id === 'reset');
  reset.dispatch('click');

  assert.equal(store.getDerived().ovr.overall, 25);
  const ovr = dom.ids.get('ovr-card-mount').find((node) => node.classList.contains('ovr-value'));
  assert.equal(ovr.textContent, '25');
  assert.ok(rowsOf(dom).every((row) => inRow(row, 'rating-range').value === String(engine.RATING_MIN)));
});
