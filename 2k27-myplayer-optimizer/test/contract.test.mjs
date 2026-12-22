/**
 * The optimizer must never hand out a build the engine rejects, and the planner
 * store must reproduce the effective vector and OVR exactly.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import engine from '../../2k27-myplayer-engine/node.js';
import optimizer from '../node.js';
import { createStore } from '../../2k27-myplayer-planner-gui/src/state/store.js';

// Keep the contract suite fast; the production default is 30 seconds.
const solve = (request, options = {}) => optimizer.solveReverse(request, { timeBudgetMs: 1500, ...options });

const requests = [
  {
    position: 'PG',
    height: 75,
    breakers: 7,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
      { attribute: 'Ball Handle', mode: 'exact', value: 95 },
      { attribute: 'Steal', mode: 'atLeast', value: 94 },
    ],
  },
  {
    position: 'SG',
    height: { minInches: 76, maxInches: 78 },
    weight: { minPounds: 200, maxPounds: 215 },
    breakers: 4,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 88 },
      { attribute: 'Perimeter Defense', mode: 'atLeast', value: 85 },
      { attribute: 'Standing Dunk', mode: 'atMost', value: 40 },
    ],
  },
  {
    position: 'PG',
    height: 75,
    breakers: 5,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 98 },
      { attribute: 'Ball Handle', mode: 'atLeast', value: 97 },
      { attribute: 'Steal', mode: 'atLeast', value: 95 },
    ],
  },
  {
    position: 'C',
    height: { minInches: 82, maxInches: 84 },
    breakers: 3,
    goals: [
      { attribute: 'Standing Dunk', mode: 'atLeast', value: 85 },
      { attribute: 'Defensive Rebound', mode: 'atLeast', value: 85 },
    ],
  },
  {
    position: 'PG',
    height: { minInches: 75, maxInches: 77 },
    breakers: 7,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 90 },
      { attribute: 'Ball Handle', mode: 'atLeast', value: 90 },
      { attribute: 'Steal', mode: 'atLeast', value: 88 },
    ],
  },
];

function effectiveFromBuild(build, ceilings) {
  return build.ratings.map((rating, index) => (
    Math.min(ceilings[index], rating + (build.rungGains[index] ?? []).reduce((a, b) => a + b, 0))
  ));
}

for (const [index, request] of requests.entries()) {
  test(`contract: request ${index + 1} is engine-valid and store-round-trips`, () => {
    const result = solve({ ...request, limit: 1 });
    assert.ok(result.builds.length > 0, `expected a build for request ${index + 1}`);

    const { build } = result.best;
    const caps = engine.getCaps(
      build.position,
      build.body.heightInches,
      build.body.weightPounds,
      build.body.wingspanInches,
    );
    assert.equal(caps.legal, true);

    // 1. The base vector is a legal, budget-respecting build.
    const legal = engine.validateBuild({
      position: build.position,
      body: build.body,
      attributes: build.ratings,
      requireOverall99: false,
    });
    assert.equal(legal.isLegal, true, legal.issues.join('; '));

    // 2. Every returned build is a complete 99.
    assert.equal(result.best.ovr.overall, 99);
    assert.ok(result.best.goals.every((goal) => goal.met));

    // 3. Breaker arrays are frozen ladder gains inside the earned budget.
    assert.equal(build.breakerBudget, request.breakers);
    const used = build.rungGains.reduce((total, gains) => total + gains.length, 0);
    assert.ok(used <= build.breakerBudget);
    assert.equal(used, result.best.cost.breakersUsed);
    build.rungGains.forEach((gains) => {
      assert.ok(gains.length <= engine.RUNG_COUNT);
      assert.ok(gains.every((gain) => Number.isInteger(gain) && gain > 0));
    });

    // 4. The overlay matches the returned effective vector.
    assert.deepEqual(
      effectiveFromBuild(build, caps.ceilings),
      result.best.effective,
    );

    // 5. The planner store loads it and agrees.
    const store = createStore(engine);
    assert.equal(store.loadBuild(build).accepted, true);
    const derived = store.getDerived();
    assert.deepEqual(derived.ratings, build.ratings);
    assert.deepEqual(derived.effectiveRatings, result.best.effective);
    assert.equal(derived.ovr.overall, result.best.ovr.overall);
  });
}

test('contract: every goal is satisfied by the returned effective vector', () => {
  const result = solve({ ...requests[0], limit: 1 });
  const byIndex = new Map(result.best.goals.map((goal) => [goal.index, goal]));

  for (const goal of byIndex.values()) {
    const effective = result.best.effective[goal.index];
    if (goal.mode === 'atLeast') assert.ok(effective >= goal.target);
    if (goal.mode === 'exact') assert.equal(effective, goal.target);
    if (goal.mode === 'atMost') assert.ok(effective <= goal.target);
  }
});

test('contract: top-K builds are all engine-valid and ranked by cost', () => {
  const result = solve({ ...requests[0], limit: 3 });
  assert.ok(result.builds.length > 0);

  for (const record of result.builds) {
    const validation = engine.validateBuild({
      position: record.build.position,
      body: record.build.body,
      attributes: record.build.ratings,
      requireOverall99: true,
    });
    assert.equal(validation.isLegal, true, validation.issues.join('; '));
    assert.equal(validation.hits99, true);
  }

  for (let index = 1; index < result.builds.length; index++) {
    const previous = result.builds[index - 1];
    const current = result.builds[index];
    const ordered = previous.cost.baseTotal < current.cost.baseTotal
      || (previous.cost.baseTotal === current.cost.baseTotal
        && previous.cost.breakersUsed <= current.cost.breakersUsed);
    assert.equal(ordered, true, 'builds must be ranked by base total then breakers');
  }
});

test('contract: normalizeRequest round-trips a reverse request', () => {
  const request = optimizer.normalizeRequest({
    ...requests[0],
    badges: [{ badgeId: 35, tier: 'gold' }],
    limit: 2,
  });

  assert.equal(request.position, 'PG');
  assert.equal(request.limit, 2);
  assert.equal(request.badges.length, 1);
  assert.equal(request.badges[0].badgeId, 35);
});
