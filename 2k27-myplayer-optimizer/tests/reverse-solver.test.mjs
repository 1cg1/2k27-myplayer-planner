/**
 * Reverse solver tests.
 *
 * The solver must finance non-linear cap-breaker ladders, respect tethers,
 * evaluate badges on the effective vector, and never return a build the
 * engine's forward builder rejects.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import engine from '../../2k27-myplayer-engine/node.js';
import optimizer from '../node.js';
import { createStore } from '../../2k27-myplayer-planner-gui/src/state/store.js';
import { DEFAULT_MAX_NODES } from '../src/constants.js';

// Keep the suite fast; the production default time budget is 30 seconds.
const solve = (request, options = {}) => optimizer.solveReverse(request, { timeBudgetMs: 1500, ...options });

const baseRequest = {
  position: 'PG',
  height: 75,
  weight: 198,
  wingspan: 76,
  breakers: 7,
  goals: [
    { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
    { attribute: 'Ball Handle', mode: 'exact', value: 95 },
    { attribute: 'Steal', mode: 'atLeast', value: 94 },
  ],
  limit: 3,
};

const sum = (values) => values.reduce((total, value) => total + value, 0);

function effectiveFromBuild(build, ceilings) {
  return build.ratings.map((rating, index) => (
    Math.min(ceilings[index], rating + sum(build.rungGains[index] ?? []))
  ));
}

function assertBuildIsValid(build, request) {
  const { body, position, ratings, rungGains, breakerBudget } = build;
  const caps = engine.getCaps(
    position,
    body.heightInches,
    body.weightPounds,
    body.wingspanInches,
  );
  assert.equal(caps.legal, true);

  const tethered = engine.applyTethers(ratings, {
    heightInches: body.heightInches,
    ceilings: caps.ceilings,
  });
  assert.deepEqual(tethered.attributes, ratings, 'base vector must be tether-legal');

  const ovr = engine.calculateOVR(ratings, body.heightInches, caps.ceilings);
  assert.equal(ovr.overall, 99);

  const validation = engine.validateBuild({
    position,
    body,
    attributes: ratings,
    requireOverall99: true,
  });
  assert.equal(validation.isLegal, true, validation.issues.join('; '));
  assert.equal(validation.hits99, true);

  const used = rungGains.reduce((total, gains) => total + gains.length, 0);
  assert.ok(used <= breakerBudget);
  assert.equal(breakerBudget, request.breakers);
  rungGains.forEach((gains) => {
    assert.ok(gains.length <= engine.RUNG_COUNT);
    assert.ok(gains.every((gain) => Number.isInteger(gain) && gain > 0));
  });

  const effective = effectiveFromBuild(build, caps.ceilings);
  for (const goal of request.goals) {
    const index = goal.index ?? engine.ATTRIBUTE_INDEX[goal.attribute];
    const value = effective[index];
    if (goal.mode === 'atLeast') assert.ok(value >= goal.value);
    if (goal.mode === 'exact') assert.equal(value, goal.value);
    if (goal.mode === 'atMost') assert.ok(value <= goal.value);
  }

  return { caps, effective, ovr };
}

test('non-linear cap-breaker financing lowers the base total', () => {
  const result = solve(baseRequest);
  assert.ok(['optimal', 'feasible'].includes(result.status));
  assert.ok(result.builds.length > 0);

  const best = result.best;
  assert.equal(best.ovr.overall, 99);
  assert.ok(best.goals.every((goal) => goal.met));
  assert.equal(best.cost.baseTotal, sum(best.build.ratings));

  // The optimal build leaves a target low in the base and covers it with
  // breakers. Steal is the classic case: base 79 + five rungs = 94.
  assert.ok(
    best.goals.some((goal) => goal.fromBreakers > 0 && goal.base < goal.target),
    'expected at least one goal financed by cap breakers',
  );
  assert.ok(
    best.build.rungGains.some((gains) => gains.length === engine.RUNG_COUNT),
    'expected a five-rung cap-breaker dump on one attribute',
  );

  // A build with the same goals and no breakers cannot sit as low in the base.
  const zeroBreakers = solve({ ...baseRequest, breakers: 0 });
  if (zeroBreakers.builds.length > 0) {
    assert.ok(
      best.cost.baseTotal <= zeroBreakers.best.cost.baseTotal,
      'more breakers should not increase the cheapest base total',
    );
  }
});

test('every returned build passes the forward builder and store round-trip', () => {
  const result = solve(baseRequest);
  assert.ok(result.builds.length > 0);

  for (const record of result.builds) {
    const { caps, effective } = assertBuildIsValid(record.build, baseRequest);
    assert.deepEqual(record.effective, effective);
    assert.equal(record.cost.baseTotal, sum(record.build.ratings));
    assert.equal(
      record.cost.breakersUsed,
      record.build.rungGains.reduce((total, gains) => total + gains.length, 0),
    );

    const store = createStore(engine);
    assert.equal(store.loadBuild(record.build).accepted, true);
    const derived = store.getDerived();
    assert.deepEqual(derived.ratings, record.build.ratings);
    assert.deepEqual(derived.effectiveRatings, record.effective);
    assert.equal(derived.ovr.overall, 99);
  }
});

test('linked-attribute tether cascades are respected', () => {
  const request = {
    position: 'PG',
    height: 75,
    weight: 198,
    wingspan: 76,
    breakers: 7,
    goals: [{ attribute: 'Driving Layup', mode: 'atLeast', value: 90 }],
    limit: 2,
  };
  const result = solve(request);
  assert.ok(result.builds.length > 0);

  for (const record of result.builds) {
    assertBuildIsValid(record.build, request);
    const base = record.build.ratings;
    // Driving Layup (1) - Ball Handle (9) <= 10 at height 75.
    assert.ok(base[1] - base[9] <= 10, 'tether rule must hold on the base vector');
    assert.ok(record.effective[1] >= 90);
  }
});

test('badge thresholds are evaluated on the effective vector', () => {
  const request = {
    ...baseRequest,
    badges: [{ badgeId: 35, tier: 'gold' }], // Glove gold: Steal >= 93
    limit: 1,
  };
  const result = solve(request);
  assert.ok(result.builds.length > 0);

  const best = result.best;
  assertBuildIsValid(best.build, request);
  assert.ok(best.effective[13] >= 93);
  assert.equal(best.badges[0].met, true);
  assert.ok(best.unlockedBadges.some((badge) => badge.badgeId === 35 && badge.tier === 'gold'));

  // The base can sit below the badge threshold; the effective vector unlocks it.
  assert.ok(best.build.ratings[13] < 93);
  assert.ok(best.build.rungGains[13].length > 0);
});

test('exact and at-most goals are enforced', () => {
  const exactRequest = {
    position: 'PG',
    height: 75,
    weight: 198,
    wingspan: 76,
    breakers: 7,
    goals: [{ attribute: 'Three-Point Shot', mode: 'exact', value: 90 }],
    limit: 1,
  };
  const exact = solve(exactRequest);
  assert.ok(exact.builds.length > 0);
  assertBuildIsValid(exact.best.build, exactRequest);
  assert.equal(exact.best.effective[6], 90);

  const cappedRequest = {
    position: 'PG',
    height: 75,
    weight: 198,
    wingspan: 76,
    breakers: 7,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 90 },
      { attribute: 'Standing Dunk', mode: 'atMost', value: 30 },
    ],
    limit: 1,
  };
  const capped = solve(cappedRequest);
  assert.ok(capped.builds.length > 0);
  assertBuildIsValid(capped.best.build, cappedRequest);
  assert.ok(capped.best.build.ratings[3] <= 30);
  assert.equal(capped.best.build.rungGains[3].length, 0);
  assert.ok(capped.best.effective[3] <= 30);
});

test('top-K builds are distinct and ranked by base total then breakers', () => {
  const result = solve({ ...baseRequest, limit: 3 });
  assert.ok(result.builds.length <= 3);
  assert.ok(result.builds.length > 0);

  const keys = new Set();
  for (let index = 0; index < result.builds.length; index++) {
    const record = result.builds[index];
    const key = `${record.build.body.heightInches}/${record.build.body.weightPounds}/${record.build.body.wingspanInches}|${record.build.ratings.join(',')}`;
    assert.equal(keys.has(key), false, 'builds must be distinct');
    keys.add(key);

    if (index > 0) {
      const previous = result.builds[index - 1];
      const ordered = previous.cost.baseTotal < record.cost.baseTotal
        || (previous.cost.baseTotal === record.cost.baseTotal
          && previous.cost.breakersUsed <= record.cost.breakersUsed);
      assert.equal(ordered, true, 'builds must be ranked by cost');
    }
  }
});

test('identical requests and reordered goals/badges are deterministic', () => {
  const first = solve(baseRequest);
  const second = solve(baseRequest);
  const reordered = solve({
    ...baseRequest,
    goals: [...baseRequest.goals].reverse(),
  });

  assert.deepEqual(first.builds, second.builds);
  assert.deepEqual(first.builds, reordered.builds);
});

test('pluggable thresholds work declaratively and through a callback', () => {
  const declarativeRequest = {
    position: 'PG',
    height: 75,
    weight: 198,
    wingspan: 76,
    breakers: 7,
    goals: [{ attribute: 'Three-Point Shot', mode: 'atLeast', value: 90 }],
    thresholds: [{
      id: 'takeover-x',
      kind: 'takeover',
      requirements: [
        { attribute: 'Three-Point Shot', minimum: 92, operatorToNext: 'AND' },
        { attribute: 'Ball Handle', minimum: 85, operatorToNext: 'AND' },
      ],
    }],
    limit: 1,
  };
  const declarative = solve(declarativeRequest);
  assert.ok(declarative.builds.length > 0);
  assertBuildIsValid(declarative.best.build, declarativeRequest);
  assert.ok(declarative.best.effective[6] >= 92);
  assert.ok(declarative.best.effective[9] >= 85);
  assert.equal(declarative.best.thresholds[0].met, true);

  const callback = solve({
    position: 'PG',
    height: 75,
    weight: 198,
    wingspan: 76,
    breakers: 7,
    goals: [{ attribute: 'Three-Point Shot', mode: 'atLeast', value: 90 }],
    limit: 1,
  }, {
    thresholdEvaluator: (effective) => effective[6] >= 91 && effective[9] >= 80,
  });
  assert.ok(callback.builds.length > 0);
  assert.ok(callback.best.effective[6] >= 91);
  assert.ok(callback.best.effective[9] >= 80);
});

test('infeasible requests report a concrete reason', () => {
  const aboveCeiling = solve({
    position: 'PG',
    height: 75,
    weight: 198,
    wingspan: 76,
    breakers: 7,
    goals: [{ attribute: 'Three-Point Shot', mode: 'atLeast', value: 99 }],
    limit: 1,
  });
  assert.equal(aboveCeiling.status, 'infeasible');
  assert.equal(aboveCeiling.diagnostics.reason, 'target-above-ceiling');

  const tetherConflict = solve({
    position: 'PG',
    height: 75,
    weight: 198,
    wingspan: 76,
    breakers: 5,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
      { attribute: 'Mid-Range Shot', mode: 'atMost', value: 40 },
    ],
    limit: 1,
  });
  assert.equal(tetherConflict.status, 'infeasible');
  assert.equal(tetherConflict.diagnostics.reason, 'tether-conflict');

  const catalog = engine.getBadgeCatalog();
  const tallBadge = catalog.find((badge) => badge.minHeightInches > 75);
  assert.ok(tallBadge, 'expected a badge with a minimum height above 75');
  const badgeUnavailable = solve({
    position: 'PG',
    height: 75,
    weight: 198,
    wingspan: 76,
    breakers: 7,
    goals: [],
    badges: [{ badgeId: tallBadge.badgeId, tier: 'bronze' }],
    limit: 1,
  });
  assert.equal(badgeUnavailable.status, 'infeasible');
  assert.equal(badgeUnavailable.diagnostics.reason, 'badge-unavailable');
});

test('exact mode is exhaustive and still returns valid builds', { timeout: 15000 }, () => {
  const result = solve(baseRequest, {
    beamWidth: 0,
    maxArchetypes: 15,
    maxBodies: 1,
  });
  assert.equal(result.quality, 'exhaustive');
  assert.equal(result.status, 'optimal');
  assert.ok(result.builds.length > 0);
  for (const record of result.builds) {
    assertBuildIsValid(record.build, baseRequest);
  }
});

test('representative requests stay within the browser budget', () => {
  const result = solve({
    position: 'PG',
    height: 75,
    breakers: 7,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
      { attribute: 'Ball Handle', mode: 'exact', value: 95 },
      { attribute: 'Steal', mode: 'atLeast', value: 94 },
    ],
    limit: 3,
  });
  assert.ok(result.builds.length > 0);
  assert.ok(result.diagnostics.elapsedMs < 5000);
  assert.ok(result.diagnostics.counters.nodes <= DEFAULT_MAX_NODES);
});
