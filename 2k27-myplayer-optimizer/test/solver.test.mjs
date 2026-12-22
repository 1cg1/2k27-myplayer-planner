import test from 'node:test';
import assert from 'node:assert/strict';

import engine from '../../2k27-myplayer-engine/node.js';
import optimizer from '../node.js';

const sum = (values) => values.reduce((total, value) => total + value, 0);

const solve = (request, options = {}) => optimizer.solve(request, {
  onProgress: () => {},
  ...options,
});

const example = {
  position: 'PG',
  height: { minInches: 75, maxInches: 75 },
  breakers: 7,
  goals: [
    { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
    { attribute: 'Ball Handle', mode: 'exact', value: 95 },
    { attribute: 'Steal', mode: 'atLeast', value: 94 },
  ],
};

test('the example request reaches 99 with every goal met', () => {
  const result = solve(example);

  assert.ok(['optimal', 'feasible'].includes(result.status));
  assert.equal(result.ovr.overall, 99);
  assert.equal(result.build.body.heightInches, 75);
  assert.equal(result.goals.length, 3);
  assert.ok(result.goals.every((goal) => goal.met));
  assert.ok(result.breakers.used <= 7);

  const caps = engine.getCaps(
    result.build.position,
    result.build.body.heightInches,
    result.build.body.weightPounds,
    result.build.body.wingspanInches,
  );
  assert.equal(caps.legal, true);
  assert.ok(caps.ceilings[6] >= 95);
  assert.ok(caps.ceilings[13] >= 94);
});

test('exact goals land exactly and at-most goals are respected', () => {
  const exact = solve({
    position: 'PG',
    height: 75,
    breakers: 0,
    goals: [{ attribute: 'Three-Point Shot', mode: 'exact', value: 85 }],
  });
  assert.equal(exact.status, 'optimal');
  assert.equal(exact.goals[0].achieved, 85);

  const capped = solve({
    position: 'PG',
    height: 75,
    breakers: 3,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 90 },
      { attribute: 'Standing Dunk', mode: 'atMost', value: 30 },
    ],
  });
  assert.equal(capped.status, 'optimal');
  assert.ok(capped.goals.every((goal) => goal.met));
  assert.ok(capped.effective[3] <= 30);
});

test('an at-most target above every ceiling is trivially satisfied', () => {
  const result = solve({
    position: 'PG',
    height: 75,
    breakers: 0,
    goals: [{ attribute: 'Standing Dunk', mode: 'atMost', value: 70 }],
  });

  assert.equal(result.status, 'optimal');
  assert.equal(result.ovr.overall, 99);
  assert.ok(result.effective[3] <= 70);
});

test('a tether that forces an at-most attribute is reported', () => {
  const result = solve({
    position: 'PG',
    height: 75,
    breakers: 5,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
      { attribute: 'Mid-Range Shot', mode: 'atMost', value: 40 },
    ],
  });

  assert.equal(result.status, 'infeasible');
  assert.equal(result.diagnostics.reason, 'tether-conflict');
  assert.equal(result.build, null);
  assert.match(result.diagnostics.suggestions[0].message, /forced to/);
});

test('a target above every ceiling is reported before searching', () => {
  const result = solve({
    position: 'PG',
    height: 75,
    breakers: 28,
    goals: [{ attribute: 'Ball Handle', mode: 'exact', value: 99 }],
  });

  assert.equal(result.status, 'infeasible');
  assert.equal(result.diagnostics.reason, 'target-above-ceiling');
  assert.match(result.diagnostics.suggestions[0].message, /97 or less/);
});

test('breaker count decides between a partial and a complete build', () => {
  const goals = [
    { attribute: 'Three-Point Shot', mode: 'atLeast', value: 98 },
    { attribute: 'Ball Handle', mode: 'atLeast', value: 97 },
    { attribute: 'Steal', mode: 'atLeast', value: 95 },
  ];

  const none = solve({ position: 'PG', height: 75, breakers: 0, goals });
  const four = solve({ position: 'PG', height: 75, breakers: 4, goals });
  const five = solve({ position: 'PG', height: 75, breakers: 5, goals });

  assert.equal(none.status, 'partial');
  assert.equal(none.ovr.overall, 98);
  assert.ok(none.build);
  assert.ok(none.goals.some((goal) => !goal.met));

  assert.equal(four.status, 'partial');
  assert.equal(four.ovr.overall, 98);
  // Breakers are post-99 only: a 98 build cannot apply them, so the base is
  // reported and at least one goal is genuinely short.
  assert.equal(four.breakers.used, 0);
  assert.ok(four.goals.some((goal) => !goal.met));

  assert.equal(five.status, 'optimal');
  assert.equal(five.ovr.overall, 99);
  assert.equal(five.breakers.used, 5);
});

test('max-total volume is at least the balanced volume on one body', () => {
  const fixed = {
    position: 'PG',
    height: 75,
    weight: 225,
    wingspan: 77,
    breakers: 7,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
      { attribute: 'Ball Handle', mode: 'exact', value: 95 },
      { attribute: 'Steal', mode: 'atLeast', value: 94 },
    ],
  };

  const balanced = solve({ ...fixed, fill: 'balanced' });
  const total = solve({ ...fixed, fill: 'total' });

  assert.equal(balanced.ovr.overall, 99);
  assert.equal(total.ovr.overall, 99);
  assert.ok(sum(total.effective) >= sum(balanced.effective));
  assert.notDeepEqual(total.effective, balanced.effective);
});

test('the minimal breaker policy spends no more than use-all', () => {
  const fixed = {
    position: 'PG',
    height: 75,
    weight: 225,
    wingspan: 77,
    breakers: 7,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
      { attribute: 'Ball Handle', mode: 'exact', value: 95 },
      { attribute: 'Steal', mode: 'atLeast', value: 94 },
    ],
  };

  const useAll = solve({ ...fixed, breakerPolicy: 'useAll' });
  const minimal = solve({ ...fixed, breakerPolicy: 'minimal' });

  assert.equal(useAll.ovr.overall, 99);
  assert.equal(minimal.ovr.overall, 99);
  assert.ok(minimal.breakers.used <= useAll.breakers.used);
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
  });

  assert.ok(['optimal', 'feasible'].includes(result.status));
  const { heightInches, weightPounds, wingspanInches } = result.build.body;
  assert.ok(heightInches >= 77 && heightInches <= 79);
  assert.ok(weightPounds >= 200 && weightPounds <= 210);
  assert.ok(wingspanInches >= 80 && wingspanInches <= 82);

  const caps = engine.getCaps(
    result.build.position, heightInches, weightPounds, wingspanInches,
  );
  assert.equal(caps.legal, true);
});

test('identical requests and reordered goals produce identical builds', () => {
  const first = solve(example);
  const second = solve(example);
  const reordered = solve({ ...example, goals: [...example.goals].reverse() });

  assert.deepEqual(first.build, second.build);
  assert.deepEqual(first.goals, second.goals);
  assert.deepEqual(first.build, reordered.build);
});

test('abort stops the search and still returns a bounded result', () => {
  const result = solve(example, { shouldAbort: () => true });
  assert.equal(result.quality, 'bounded');
  assert.ok(['partial', 'infeasible'].includes(result.status));
});

test('maxBodies bounds the search and is reported', () => {
  const result = solve({
    position: 'PG',
    height: { minInches: 75, maxInches: 79 },
    breakers: 4,
    goals: [{ attribute: 'Three-Point Shot', mode: 'atLeast', value: 85 }],
  }, { maxBodies: 3 });

  assert.equal(result.quality, 'bounded');
  assert.ok(result.diagnostics.counters.bodiesCandidate > 3);
  assert.ok(result.diagnostics.counters.bodiesEvaluated <= 3 + 8);
});
