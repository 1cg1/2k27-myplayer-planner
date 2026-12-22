/**
 * Store and engine integration tests. Run with:
 *
 *   cd 2k27-myplayer-planner-gui && npm test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import * as engine from '../../2k27-myplayer-engine/node.js';
import { createStore } from '../src/state/store.js';

const IDX = engine.ATTRIBUTE_INDEX;
const BODY = {
  position: 'PG', heightInches: 75, weightPounds: 198, wingspanInches: 78,
};

// A known completed build at PG 6'1" 185 lb 6'2" span.
const KNOWN_99 = {
  position: 'PG',
  body: { heightInches: 73, weightPounds: 185, wingspanInches: 74 },
  ratings: [
    72, 75, 87, 30, 39, 84, 94, 99, 91, 90, 90,
    59, 85, 83, 57, 25, 40, 86, 80, 60, 75,
  ],
};

const makeStore = (options = BODY) => createStore(engine, options);
const totalRungs = (derived) => derived.rungsSpent.reduce((total, value) => total + value, 0);

test('a fresh store is a legal floor build', () => {
  const store = makeStore();
  const derived = store.getDerived();

  assert.equal(derived.ovr.overall, 25);
  assert.ok(derived.ratings.every((rating) => rating === engine.RATING_MIN));
  assert.equal(derived.rungStates.length, engine.ATTRIBUTE_COUNT);
  assert.ok(derived.rungStates.every((states) => states.length === engine.RUNG_COUNT));
  assert.equal(derived.caps.legal, true);
  assert.equal(store.getStatus().tone, 'info');
});

test('raising a tether target drags its source up and reports the cascade', () => {
  const store = makeStore();
  const result = store.setRating(IDX['Three-Point Shot'], 85);

  assert.equal(result.accepted, true);
  const derived = store.getDerived();
  assert.equal(derived.ratings[IDX['Three-Point Shot']], 85);
  assert.equal(derived.ratings[IDX['Mid-Range Shot']], 75);
  assert.match(store.getStatus().message, /linked/);
});

test('lowering a tether source cascades its target down', () => {
  const store = makeStore();
  store.setRating(IDX['Three-Point Shot'], 85);
  assert.equal(store.getDerived().ratings[IDX['Mid-Range Shot']], 75);

  const result = store.setRating(IDX['Mid-Range Shot'], 50);
  assert.equal(result.accepted, true);
  const derived = store.getDerived();
  assert.equal(derived.ratings[IDX['Mid-Range Shot']], 50);
  assert.equal(derived.ratings[IDX['Three-Point Shot']], 60);
});

test('a locked attribute refuses a direct edit', () => {
  const store = makeStore();
  const index = IDX['Mid-Range Shot'];
  store.toggleLock(index);
  assert.equal(store.getState().locked[index], true);

  const result = store.setRating(index, 60);
  assert.equal(result.accepted, false);
  assert.match(store.getStatus().message, /locked/);
  assert.equal(store.getDerived().ratings[index], engine.RATING_MIN);
});

test('a lock also blocks a tether cascade into it', () => {
  const store = makeStore();
  store.toggleLock(IDX['Mid-Range Shot']);

  const result = store.setRating(IDX['Three-Point Shot'], 85);
  assert.equal(result.accepted, false);
  assert.match(store.getStatus().message, /locked/);
  assert.equal(store.getDerived().ratings[IDX['Three-Point Shot']], engine.RATING_MIN);
});

test('the body ceiling clips a slider value', () => {
  const store = makeStore();
  const index = IDX.Block;
  const cap = store.getDerived().ceilings[index];
  assert.ok(cap < engine.RATING_MAX);

  const result = store.setRating(index, engine.RATING_MAX);
  assert.equal(result.accepted, true);
  assert.equal(store.getDerived().effectiveRatings[index], cap);
});

test('cap breakers are refused below 99 OVR', () => {
  const store = makeStore();
  const result = store.setRungCount(0, 1);

  assert.equal(result.accepted, false);
  assert.match(store.getStatus().message, /99 OVR/);
});

test('a completed build accepts breakers without moving OVR or tokens', () => {
  const store = makeStore();
  assert.equal(store.loadBuild(KNOWN_99).accepted, true);

  const before = store.getDerived();
  assert.equal(before.ovr.overall, 99);
  assert.equal(before.maxed, true);

  const index = IDX['Close Shot'];
  const baseRating = before.ratings[index];
  const firstGain = before.ladders[index][0];
  const tokensBefore = before.tokenTotal;

  assert.ok(firstGain > 0);
  store.setBreakerBudget(5);
  const applied = store.setRungCount(index, 1);
  assert.equal(applied.accepted, true);

  const after = store.getDerived();
  assert.equal(after.rungsSpent[index], 1);
  assert.equal(after.breakerPoints[index], firstGain);
  assert.equal(after.effectiveRatings[index], Math.min(after.ceilings[index], baseRating + firstGain));
  // breakers are an overlay: the base vector, OVR and token total do not move
  assert.equal(after.ratings[index], baseRating);
  assert.equal(after.ovr.overall, 99);
  assert.equal(after.tokenTotal, tokensBefore);
});

test('a completed build refuses any raise', () => {
  const store = makeStore();
  store.loadBuild(KNOWN_99);
  const derived = store.getDerived();
  const open = derived.ratings.findIndex((rating, index) => rating < derived.ceilings[index]);
  assert.ok(open >= 0);

  const result = store.setRating(open, derived.ratings[open] + 1);
  assert.equal(result.accepted, false);
  assert.match(store.getStatus().message, /already 99 OVR/);
});

test('the breaker budget caps how many rungs are applied', () => {
  const store = makeStore();
  store.loadBuild(KNOWN_99);
  store.setBreakerBudget(1);

  const index = IDX['Close Shot'];
  const result = store.setRungCount(index, engine.RUNG_COUNT);
  assert.equal(result.accepted, true);
  assert.equal(store.getDerived().rungsSpent[index], 1);

  const lowered = store.setBreakerBudget(0);
  assert.equal(lowered.accepted, false);
  assert.match(store.getStatus().message, /release 1 first/i);
});

test('releasing breakers restores exactly the base value', () => {
  const store = makeStore();
  store.loadBuild(KNOWN_99);
  const index = IDX['Close Shot'];
  const baseRating = store.getDerived().ratings[index];

  store.setRungCount(index, 2);
  assert.equal(store.getDerived().rungsSpent[index], 2);
  assert.ok(store.getDerived().effectiveRatings[index] > baseRating);

  const released = store.releaseAllRungs();
  assert.equal(released.accepted, true);
  const after = store.getDerived();
  assert.equal(totalRungs(after), 0);
  assert.equal(after.effectiveRatings[index], baseRating);
  assert.equal(after.ovr.overall, 99);
});

test('badges, tokens and the badge board come from the engine', () => {
  const store = makeStore();
  store.loadBuild(KNOWN_99);
  const derived = store.getDerived();

  assert.ok(derived.badges.length > 0);
  assert.equal(derived.badgeBoard.length, engine.getBadgeCatalog().length);
  assert.ok(derived.tokenTotal > 0);
  assert.ok(derived.liveSlots.length === engine.DISCIPLINES.length);
  assert.ok(derived.badgeBoard.every((entry) => Array.isArray(entry.requirements)));
  assert.ok(derived.badgeBoard.some((entry) => entry.heightBlocked));
});

test('changing position fits the body into the new legal window', () => {
  const store = makeStore();
  store.loadBuild(KNOWN_99);

  const result = store.setPosition('C');
  assert.equal(result.accepted, true);

  const state = store.getState();
  const derived = store.getDerived();
  const limits = derived.bodyLimits;
  const options = derived.positionOptions;

  assert.equal(derived.caps.legal, true);
  assert.ok(options.heights.includes(state.body.heightInches));
  assert.ok(state.body.heightInches >= options.minHeightInches);
  assert.ok(state.body.heightInches <= options.maxHeightInches);
  assert.ok(state.body.weightPounds >= limits.weight.min);
  assert.ok(state.body.weightPounds <= limits.weight.max);
  assert.ok(state.body.wingspanInches >= limits.wingspan.min);
  assert.ok(state.body.wingspanInches <= limits.wingspan.max);
});

test('reset returns a clean floor build', () => {
  const store = makeStore();
  store.loadBuild(KNOWN_99);
  store.toggleLock(0);
  store.setRungCount(0, 1);

  const result = store.reset();
  assert.equal(result.accepted, true);

  const derived = store.getDerived();
  assert.ok(derived.ratings.every((rating) => rating === engine.RATING_MIN));
  assert.ok(derived.locked.every((value) => value === false));
  assert.equal(totalRungs(derived), 0);
  assert.equal(derived.ovr.overall, 25);
});

test('loadBuild rejects a vector with invalid ratings', () => {
  const store = makeStore();
  const ratings = engine.ATTRIBUTES.map(() => engine.RATING_MIN - 1);

  const result = store.loadBuild({ ...KNOWN_99, ratings });
  assert.equal(result.accepted, false);
  assert.match(store.getStatus().message, /invalid ratings/);
});

test('subscribers receive a snapshot on every accepted change', () => {
  const store = makeStore();
  const seen = [];
  const unsubscribe = store.subscribe((snapshot) => seen.push(snapshot));

  store.setRating(IDX['Close Shot'], 40);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].derived.ratings[IDX['Close Shot']], 40);

  unsubscribe();
  store.setRating(IDX['Close Shot'], 45);
  assert.equal(seen.length, 1);
});
