/**
 * Reverse solver behaviour.
 *
 * The public API exposes one solver. These tests cover body ranges, goal
 * modes, tether cascades, partial/infeasible outcomes and the search options.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import engine from '../../2k27-myplayer-engine/node.js';
import optimizer from '../node.js';
import {
  DEFAULT_MAX_NODES,
  DEFAULT_TIME_BUDGET_MS,
} from '../src/constants.js';

// Use the production time budget so results are not timing-truncated; tests
// that want a specific budget pass it explicitly.
const solve = (request, options = {}) => optimizer.solveReverse(request, options);

const example = {
  position: 'PG',
  height: { minInches: 75, maxInches: 75 },
  breakers: 7,
  goals: [
    { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
    { attribute: 'Ball Handle', mode: 'exact', value: 95 },
    { attribute: 'Steal', mode: 'atLeast', value: 94 },
  ],
  limit: 1,
};

test('the optimizer exposes only the reverse solver', () => {
  assert.equal(typeof optimizer.solveReverse, 'function');
  assert.equal(typeof optimizer.normalizeRequest, 'function');
  assert.equal(('solve' in optimizer), false);
});

test('default search budgets are generous', () => {
  assert.equal(DEFAULT_TIME_BUDGET_MS, 30000);
  assert.equal(DEFAULT_MAX_NODES, 5000000);
});

test('the example request reaches 99 with every goal met', () => {
  const result = solve(example);

  assert.ok(['optimal', 'feasible'].includes(result.status));
  assert.equal(result.best.ovr.overall, 99);
  assert.equal(result.best.build.body.heightInches, 75);
  assert.equal(result.best.goals.length, 3);
  assert.ok(result.best.goals.every((goal) => goal.met));
  assert.ok(result.best.cost.breakersUsed <= 7);
  assert.ok(result.best.validation.isLegal);
  assert.ok(result.best.validation.hits99);

  const caps = engine.getCaps(
    result.best.build.position,
    result.best.build.body.heightInches,
    result.best.build.body.weightPounds,
    result.best.build.body.wingspanInches,
  );
  assert.equal(caps.legal, true);
  assert.ok(caps.ceilings[6] >= 95);
  assert.ok(caps.ceilings[13] >= 94);
});

test('exact goals land exactly', () => {
  const exact = solve({
    position: 'PG',
    height: 75,
    weight: 198,
    wingspan: 76,
    breakers: 7,
    goals: [{ attribute: 'Three-Point Shot', mode: 'exact', value: 90 }],
    limit: 1,
  });

  assert.ok(exact.builds.length > 0);
  assert.equal(exact.best.effective[6], 90);
});

test('an at-most goal is respected in both base and effective vectors', () => {
  const capped = solve({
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
  });

  assert.ok(capped.builds.length > 0);
  assert.ok(capped.best.build.ratings[3] <= 30);
  assert.equal(capped.best.build.rungGains[3].length, 0);
  assert.ok(capped.best.effective[3] <= 30);
  assert.ok(capped.best.goals.every((goal) => goal.met));
});

test('an at-most goal leaves the tether rules legal', () => {
  const result = solve({
    position: 'PG',
    height: 75,
    weight: 198,
    wingspan: 76,
    breakers: 7,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 90 },
      { attribute: 'Mid-Range Shot', mode: 'atMost', value: 40 },
    ],
    limit: 1,
  });

  if (result.builds.length > 0) {
    const base = result.best.build.ratings;
    const caps = engine.getCaps(
      result.best.build.position,
      result.best.build.body.heightInches,
      result.best.build.body.weightPounds,
      result.best.build.body.wingspanInches,
    );
    const tether = engine.applyTethers(base, {
      heightInches: result.best.build.body.heightInches,
      ceilings: caps.ceilings,
    });
    assert.deepEqual(tether.attributes, base);
  } else {
    assert.equal(result.diagnostics.reason, 'tether-conflict');
  }
});

test('ranges choose a legal body inside the requested window', () => {
  const result = solve({
    position: 'PG',
    height: { minInches: 77, maxInches: 79 },
    weight: { minPounds: 200, maxPounds: 210 },
    wingspan: { minInches: 80, maxInches: 82 },
    breakers: 5,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 90 },
      { attribute: 'Ball Handle', mode: 'atLeast', value: 85 },
    ],
    limit: 1,
  });

  assert.ok(['optimal', 'feasible'].includes(result.status));
  const { heightInches, weightPounds, wingspanInches } = result.best.build.body;
  assert.ok(heightInches >= 77 && heightInches <= 79);
  assert.ok(weightPounds >= 200 && weightPounds <= 210);
  assert.ok(wingspanInches >= 80 && wingspanInches <= 82);

  const caps = engine.getCaps(
    result.best.build.position, heightInches, weightPounds, wingspanInches,
  );
  assert.equal(caps.legal, true);
});

test('infeasible requests return diagnostics and no builds', () => {
  const aboveCeiling = solve({
    position: 'PG',
    height: 75,
    breakers: 28,
    goals: [{ attribute: 'Ball Handle', mode: 'exact', value: 99 }],
  });

  assert.equal(aboveCeiling.status, 'infeasible');
  assert.equal(aboveCeiling.builds.length, 0);
  assert.equal(aboveCeiling.best, null);
  assert.equal(aboveCeiling.diagnostics.reason, 'target-above-ceiling');
  assert.ok(aboveCeiling.diagnostics.suggestions.length > 0);
});

test('a beam-truncated search is reported as bounded but not as a timeout', () => {
  const result = solve({
    position: 'PG',
    height: 75,
    weight: 198,
    wingspan: 76,
    breakers: 7,
    goals: [{ attribute: 'Three-Point Shot', mode: 'exact', value: 90 }],
    limit: 1,
  }, { maxArchetypes: 1 });

  assert.equal(result.quality, 'bounded');
  assert.ok(result.diagnostics.boundedBy.includes('beam')
    || result.diagnostics.boundedBy.includes('archetypes'));
  assert.notEqual(result.diagnostics.reason, 'time-budget');
});

test('a node-budget stop reports node-budget and a budget suggestion', () => {
  const result = solve(example, { maxNodes: 1, beamWidth: 0 });
  assert.equal(result.builds.length, 0);
  assert.equal(result.diagnostics.reason, 'node-budget');
  const message = result.diagnostics.suggestions[0].message;
  assert.match(message, /hit its budget/);
  assert.doesNotMatch(message, /maxNodes|timeBudgetMs/);
});

test('a time-budget stop reports time-budget', () => {
  const result = solve(example, { timeBudgetMs: 1 });
  assert.equal(result.builds.length, 0);
  assert.equal(result.diagnostics.reason, 'time-budget');
  assert.equal(result.diagnostics.boundedBy.includes('time-budget'), true);
});

test('identical requests and reordered goals produce identical builds', () => {
  const first = solve({ ...example, limit: 3 });
  const second = solve({ ...example, limit: 3 });
  const reordered = solve({
    ...example,
    limit: 3,
    goals: [...example.goals].reverse(),
  });

  assert.deepEqual(first.builds, second.builds);
  assert.deepEqual(first.builds, reordered.builds);
});

test('maxBodies bounds the search and is reported', () => {
  const result = solve({
    position: 'PG',
    height: { minInches: 75, maxInches: 79 },
    breakers: 4,
    goals: [{ attribute: 'Three-Point Shot', mode: 'atLeast', value: 85 }],
    limit: 1,
  }, { maxBodies: 3 });

  assert.equal(result.quality, 'bounded');
  assert.ok(result.diagnostics.counters.bodiesEnumerated > 3);
  assert.ok(result.diagnostics.counters.bodiesCandidate > 3);
});

test('an explicit maxNodes budget bounds the work', () => {
  const result = solve(example, { maxNodes: 20, beamWidth: 5 });
  // The budget is checked between beam levels, so one level of up to
  // `beamWidth` states may finish before the search stops.
  assert.ok(result.diagnostics.counters.nodes <= 20 + 5);
  assert.equal(result.quality, 'bounded');
  assert.ok(['optimal', 'feasible', 'infeasible'].includes(result.status));
});

test('a tight goal set that needs 9 breakers is found by widening the beam', () => {
  const goals = [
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
  ];
  const result = solve({
    position: 'PG', height: 78, breakers: 9, goals, limit: 1,
  }, { timeBudgetMs: 10000 });

  assert.ok(result.builds.length > 0, 'expected the widened beam to find the 9-breaker build');
  assert.ok(result.diagnostics.attempts.length > 1, 'expected the beam to widen');
  assert.equal(result.best.build.body.heightInches, 78);
  assert.equal(result.best.ovr.overall, 99);
  assert.ok(result.best.goals.every((goal) => goal.met));
});

test('an impossible breaker count reports the minimum breakers needed', () => {
  const goals = [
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
  ];
  const result = solve({
    position: 'PG', height: 78, breakers: 8, goals, limit: 1,
  }, { timeBudgetMs: 10000 });

  assert.equal(result.status, 'infeasible');
  assert.equal(result.builds.length, 0);
  assert.equal(result.diagnostics.reason, 'needs-more-breakers');
  assert.equal(result.diagnostics.minBreakersNeeded, 9);
  assert.match(result.diagnostics.suggestions[0].message, /need at least 9 cap breakers/);
  assert.doesNotMatch(result.diagnostics.suggestions[0].message, /ran out of time/);
});
