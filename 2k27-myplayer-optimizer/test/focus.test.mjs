/**
 * The goals-first fill policy.
 *
 * Focus spends the 99 score budget on the desired attributes first and on as
 * few other attributes as the saturation rule allows. These tests pin the
 * objective, both goal strategies and the fact that a target is never lowered
 * silently.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import engine from '../../2k27-myplayer-engine/node.js';
import optimizer from '../node.js';

const solve = (request) => optimizer.solve(request, { onProgress: () => {} });
const sum = (values) => values.reduce((total, value) => total + value, 0);

/** Three-Point Shot, Ball Handle, Steal. */
const WANTED = [6, 9, 13];

const wantedSum = (ratings) => WANTED.reduce((total, index) => total + ratings[index], 0);
const otherSum = (ratings) => ratings.reduce(
  (total, rating, index) => total + (WANTED.includes(index) ? 0 : rating),
  0,
);

const threeGoals = [
  { attribute: 'Three-Point Shot', mode: 'atLeast', value: 88 },
  { attribute: 'Ball Handle', mode: 'atLeast', value: 88 },
  { attribute: 'Steal', mode: 'atLeast', value: 88 },
];

test('focus is an accepted fill policy', () => {
  const request = optimizer.normalizeRequest({
    position: 'PG',
    height: 75,
    fill: 'focus',
  });
  assert.equal(request.fill, 'focus');
  assert.equal(request.priorities, null);
});

test('focus spends the budget on the desired attributes, not the board', () => {
  const fixed = {
    position: 'PG',
    height: 77,
    weight: 225,
    wingspan: 81,
    breakers: 7,
    goals: threeGoals,
  };

  const focus = solve({ ...fixed, fill: 'focus' });
  const total = solve({ ...fixed, fill: 'total' });

  assert.equal(focus.status, 'optimal');
  assert.equal(total.status, 'optimal');
  assert.equal(focus.ovr.overall, 99);
  assert.equal(total.ovr.overall, 99);

  // The desired attributes get more points and the rest of the board fewer.
  assert.ok(wantedSum(focus.build.ratings) > wantedSum(total.build.ratings));
  assert.ok(otherSum(focus.build.ratings) < otherSum(total.build.ratings));

  // The engine still sees a legal, complete build.
  const check = engine.validateBuild({
    position: focus.build.position,
    body: focus.build.body,
    attributes: focus.build.ratings,
    requireOverall99: true,
  });
  assert.equal(check.hits99, true, check.issues.join('; '));
});

test('focus raises each desired attribute to its ceiling when the budget allows', () => {
  const result = solve({
    position: 'PG',
    height: { minInches: 75, maxInches: 77 },
    breakers: 7,
    fill: 'focus',
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 90 },
      { attribute: 'Ball Handle', mode: 'atLeast', value: 90 },
      { attribute: 'Steal', mode: 'atLeast', value: 88 },
    ],
  });

  assert.equal(result.status, 'optimal');
  assert.equal(result.ovr.overall, 99);
  assert.equal(result.focus.strategy, 'independent');

  for (const goal of result.goals) {
    assert.ok(goal.met);
    assert.ok(goal.achieved >= goal.target);
    assert.equal(goal.achieved, goal.ceiling, `${goal.attribute} should hit its ceiling`);
  }

  assert.ok(result.focus.goals.every((goal) => goal.kind === 'ceiling'));
});

test('focus levels the desired set when the budget cannot hold every ceiling', () => {
  const result = solve({
    position: 'PG',
    height: 77,
    weight: 225,
    wingspan: 81,
    breakers: 7,
    fill: 'focus',
    goals: [
      'Close Shot', 'Driving Layup', 'Driving Dunk', 'Mid-Range Shot',
      'Three-Point Shot', 'Free Throw', 'Pass Accuracy',
    ].map((attribute) => ({ attribute, mode: 'atLeast', value: 88 })),
  });

  assert.equal(result.status, 'optimal');
  assert.equal(result.ovr.overall, 99);
  assert.equal(result.focus.strategy, 'levelled');
  assert.ok(result.focus.levelSteps > 0);
  assert.ok(result.goals.every((goal) => goal.met));
});

test('the forced remainder still reaches 99 and stays lean', () => {
  const request = {
    position: 'PG',
    height: 75,
    wingspan: { minInches: 76, maxInches: 77 },
    breakers: 7,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
      { attribute: 'Ball Handle', mode: 'exact', value: 95 },
      { attribute: 'Steal', mode: 'atLeast', value: 94 },
    ],
  };

  const focus = solve({ ...request, fill: 'focus' });
  const total = solve({ ...request, fill: 'total' });
  const atFloor = (ratings) => ratings.filter((rating) => rating === engine.RATING_MIN).length;

  assert.equal(focus.ovr.overall, 99);
  assert.equal(total.ovr.overall, 99);

  // The 99 promotion needs a saturated build, so something outside the goals
  // must carry score. The lean part is that focus parks strictly more of the
  // board at the floor and spends less in total outside the goals.
  assert.ok(focus.build.ratings.some((rating) => rating > engine.RATING_MIN));
  assert.ok(atFloor(focus.build.ratings) > atFloor(total.build.ratings));
  assert.ok(otherSum(focus.build.ratings) < otherSum(total.build.ratings));
});

test('an unreachable target is reported, never lowered silently', () => {
  const result = solve({
    position: 'PG',
    height: 75,
    breakers: 4,
    fill: 'focus',
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 98 },
      { attribute: 'Ball Handle', mode: 'atLeast', value: 97 },
      { attribute: 'Steal', mode: 'atLeast', value: 95 },
    ],
  });

  assert.equal(result.status, 'partial');
  assert.ok(result.build);

  const missed = result.goals.filter((goal) => !goal.met);
  assert.ok(missed.length > 0);
  for (const goal of missed) {
    assert.ok(goal.achieved < goal.target);
    assert.equal(typeof goal.achieved, 'number');
  }

  // The diagnostics say what the budget really allows.
  assert.ok(result.diagnostics.focus);
  assert.ok(result.diagnostics.focus.goals.length === result.goals.length);
  assert.ok(
    result.diagnostics.suggestions.some((entry) => entry.kind === 'focus-maximum'),
  );
  assert.match(
    result.diagnostics.suggestions.find((entry) => entry.kind === 'focus-maximum').message,
    /reached/,
  );
});

test('focus is deterministic and ignores goal order', () => {
  const base = {
    position: 'PG',
    height: { minInches: 75, maxInches: 77 },
    breakers: 7,
    fill: 'focus',
    goals: threeGoals,
  };

  const first = solve(base);
  const second = solve(base);
  const reordered = solve({ ...base, goals: threeGoals.slice().reverse() });
  const reorderedTwice = solve({ ...base, goals: threeGoals.slice().reverse() });

  assert.deepEqual(first.build, second.build);
  assert.deepEqual(first.build, reordered.build);
  assert.deepEqual(reordered.build, reorderedTwice.build);
  assert.ok(sum(first.build.ratings) > 0);
});
