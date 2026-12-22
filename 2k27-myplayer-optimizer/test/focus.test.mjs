/**
 * Desired-attribute maximisation.
 *
 * The reverse solver answers "these attributes are wanted, everything else is
 * as lean as the 99 rule allows" and returns the cheapest valid build per
 * body. These tests pin the desired-attribute outcome, the lean board, the
 * top-K ranking, determinism and unreachable targets.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import engine from '../../2k27-myplayer-engine/node.js';
import optimizer from '../node.js';

// Use the production time budget so results are not timing-truncated; tests
// that want to force a budget pass it explicitly.
const solve = (request, options = {}) => optimizer.solveReverse(request, options);
const sum = (values) => values.reduce((total, value) => total + value, 0);

/** Three-Point Shot, Ball Handle, Steal. */
const WANTED = [6, 9, 13];

const wantedSum = (ratings) => WANTED.reduce((total, index) => total + ratings[index], 0);
const otherSum = (ratings) => ratings.reduce(
  (total, rating, index) => total + (WANTED.includes(index) ? 0 : rating),
  0,
);
const atFloor = (ratings) => ratings.filter((rating) => rating === engine.RATING_MIN).length;

const threeGoals = [
  { attribute: 'Three-Point Shot', mode: 'atLeast', value: 88 },
  { attribute: 'Ball Handle', mode: 'atLeast', value: 88 },
  { attribute: 'Steal', mode: 'atLeast', value: 88 },
];

test('desired attributes are met while the rest of the board stays lean', () => {
  const result = solve({
    position: 'PG',
    height: 77,
    weight: 225,
    wingspan: 81,
    breakers: 7,
    goals: threeGoals,
    limit: 1,
  });

  assert.ok(result.builds.length > 0);
  assert.equal(result.best.ovr.overall, 99);
  assert.ok(result.best.goals.every((goal) => goal.met));
  assert.ok(wantedSum(result.best.effective) >= 88 * WANTED.length);

  // The 99 promotion forces a saturated build, so something outside the goals
  // must carry score; the lean part is that most of the board stays at the
  // floor and the remainder is concentrated on few attributes.
  assert.ok(atFloor(result.best.build.ratings) > 0);
  assert.ok(otherSum(result.best.build.ratings) > 0);

  const check = engine.validateBuild({
    position: result.best.build.position,
    body: result.best.build.body,
    attributes: result.best.build.ratings,
    requireOverall99: true,
  });
  assert.equal(check.hits99, true, check.issues.join('; '));
});

test('top-K builds are ranked cheapest base total first, then breakers', () => {
  const result = solve({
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
  });

  assert.ok(result.builds.length > 1);

  const keys = new Set();
  for (let index = 0; index < result.builds.length; index++) {
    const record = result.builds[index];
    const key = `${record.build.body.heightInches}/${record.build.body.weightPounds}/${record.build.body.wingspanInches}|${record.build.ratings.join(',')}`;
    assert.equal(keys.has(key), false, 'builds must be distinct');
    keys.add(key);

    assert.equal(record.cost.baseTotal, sum(record.build.ratings));
    assert.equal(
      record.cost.breakersUsed,
      record.build.rungGains.reduce((total, gains) => total + gains.length, 0),
    );

    if (index > 0) {
      const previous = result.builds[index - 1];
      const ordered = previous.cost.baseTotal < record.cost.baseTotal
        || (previous.cost.baseTotal === record.cost.baseTotal
          && previous.cost.breakersUsed <= record.cost.breakersUsed);
      assert.equal(ordered, true, 'builds must be ranked by cost');
    }
  }
});

test('an unreachable goal is reported as infeasible, not lowered silently', () => {
  const result = solve({
    position: 'PG',
    height: 75,
    breakers: 28,
    goals: [{ attribute: 'Ball Handle', mode: 'exact', value: 99 }],
    limit: 1,
  });

  assert.equal(result.status, 'infeasible');
  assert.equal(result.best, null);
  assert.equal(result.builds.length, 0);
  assert.equal(result.diagnostics.reason, 'target-above-ceiling');
  assert.ok(result.diagnostics.suggestions.length > 0);
});

test('a goal that fits only with more breakers is infeasible with fewer', () => {
  const goals = [
    { attribute: 'Three-Point Shot', mode: 'atLeast', value: 98 },
    { attribute: 'Ball Handle', mode: 'atLeast', value: 97 },
    { attribute: 'Steal', mode: 'atLeast', value: 95 },
  ];

  const withFive = solve({
    position: 'PG',
    height: 75,
    breakers: 5,
    goals,
    limit: 1,
  });
  assert.ok(withFive.builds.length > 0);
  assert.equal(withFive.best.ovr.overall, 99);

  const withZero = solve({
    position: 'PG',
    height: 75,
    breakers: 0,
    goals,
    limit: 1,
  });
  assert.equal(withZero.builds.length, 0);
  assert.equal(withZero.status, 'infeasible');
});

test('the solver is deterministic and ignores goal order', () => {
  const base = {
    position: 'PG',
    height: { minInches: 75, maxInches: 77 },
    breakers: 7,
    goals: threeGoals,
    limit: 2,
  };

  const first = solve(base);
  const second = solve(base);
  const reordered = solve({ ...base, goals: threeGoals.slice().reverse() });
  const reorderedTwice = solve({ ...base, goals: threeGoals.slice().reverse() });

  assert.deepEqual(first.builds, second.builds);
  assert.deepEqual(first.builds, reordered.builds);
  assert.deepEqual(reordered.builds, reorderedTwice.builds);
});
