/**
 * The optimizer must never hand out a build the engine rejects, and the planner
 * store must reproduce the effective vector and OVR exactly.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import engine from '../../2k27-myplayer-engine/node.js';
import optimizer from '../node.js';
import { createStore } from '../../2k27-myplayer-planner-gui/src/state/store.js';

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
    fill: 'total',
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
    // One breaker short of the 99 build: a partial result must not pretend the
    // post-99 overlay applies.
    position: 'PG',
    height: 75,
    breakers: 4,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 98 },
      { attribute: 'Ball Handle', mode: 'atLeast', value: 97 },
      { attribute: 'Steal', mode: 'atLeast', value: 95 },
    ],
  },
  {
    // Goals-first: the desired attributes are maximised and the rest of the
    // board is kept as lean as the 99 saturation rule allows.
    position: 'PG',
    height: { minInches: 75, maxInches: 77 },
    breakers: 7,
    fill: 'focus',
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 90 },
      { attribute: 'Ball Handle', mode: 'atLeast', value: 90 },
      { attribute: 'Steal', mode: 'atLeast', value: 88 },
    ],
  },
];

function effectiveFromBuild(build, ceilings, engineInstance) {
  return build.ratings.map((rating, index) => (
    Math.min(ceilings[index], rating + (build.rungGains[index] ?? []).reduce((a, b) => a + b, 0))
  ));
}

for (const [index, request] of requests.entries()) {
  test(`contract: request ${index + 1} is engine-valid and store-round-trips`, () => {
    const result = optimizer.solve(request, { onProgress: () => {} });
    assert.ok(result.build, `${result.status} should still return a build`);

    const { build } = result;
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

    // 2. A complete result really hits 99.
    if (result.status === 'optimal' || result.status === 'feasible') {
      const complete = engine.validateBuild({
        position: build.position,
        body: build.body,
        attributes: build.ratings,
        requireOverall99: true,
      });
      assert.equal(complete.hits99, true, complete.issues.join('; '));
      assert.equal(result.ovr.overall, 99);
      assert.ok(result.goals.every((goal) => goal.met));
    }

    // 3. Breaker arrays are frozen ladder gains inside the earned budget.
    assert.equal(build.breakerBudget, request.breakers);
    const used = build.rungGains.reduce((total, gains) => total + gains.length, 0);
    assert.ok(used <= build.breakerBudget);
    build.rungGains.forEach((gains) => {
      assert.ok(gains.length <= engine.RUNG_COUNT);
      assert.ok(gains.every((gain) => Number.isInteger(gain) && gain > 0));
    });

    // 4. The overlay matches the returned effective vector.
    assert.deepEqual(
      effectiveFromBuild(build, caps.ceilings, engine),
      result.effective,
    );

    // 5. The planner store loads it and agrees.
    const store = createStore(engine);
    assert.equal(store.loadBuild(build).accepted, true);
    const derived = store.getDerived();
    assert.deepEqual(derived.ratings, build.ratings);
    assert.deepEqual(derived.effectiveRatings, result.effective);
    assert.equal(derived.ovr.overall, result.ovr.overall);
  });
}

test('contract: every goal is satisfied by the returned effective vector', () => {
  const result = optimizer.solve(requests[0], { onProgress: () => {} });
  const byIndex = new Map(result.goals.map((goal) => [goal.index, goal]));

  for (const goal of byIndex.values()) {
    const effective = result.effective[goal.index];
    if (goal.mode === 'atLeast') assert.ok(effective >= goal.target);
    if (goal.mode === 'exact') assert.equal(effective, goal.target);
    if (goal.mode === 'atMost') assert.ok(effective <= goal.target);
  }
});
