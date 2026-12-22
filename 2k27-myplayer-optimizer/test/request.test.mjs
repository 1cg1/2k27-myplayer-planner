import test from 'node:test';
import assert from 'node:assert/strict';

import optimizer from '../node.js';

const base = { position: 'PG', height: { minInches: 75, maxInches: 75 } };

test('weight and wingspan require a height', () => {
  assert.throws(
    () => optimizer.normalizeRequest({ position: 'PG', weight: 200 }),
    /weight cannot be set without a height/,
  );
  assert.throws(
    () => optimizer.normalizeRequest({ position: 'PG', wingspan: 80 }),
    /wingspan cannot be set without a height/,
  );
});

test('goals are validated and sorted by attribute index', () => {
  const request = optimizer.normalizeRequest({
    ...base,
    goals: [
      { attribute: 'Steal', mode: 'atLeast', value: 80 },
      { attribute: 'Three-Point Shot', mode: 'exact', value: 90 },
    ],
  });
  assert.deepEqual(
    request.goals.map((goal) => goal.attribute),
    ['Three-Point Shot', 'Steal'],
  );
  assert.deepEqual(
    request.goals.map((goal) => goal.index),
    [6, 13],
  );
});

test('unknown attributes, modes and duplicates are rejected', () => {
  assert.throws(
    () => optimizer.normalizeRequest({
      ...base,
      goals: [{ attribute: 'Nope', mode: 'atLeast', value: 50 }],
    }),
    /unknown goal attribute/,
  );
  assert.throws(
    () => optimizer.normalizeRequest({
      ...base,
      goals: [{ attribute: 'Steal', mode: 'roughly', value: 50 }],
    }),
    /mode must be one of/,
  );
  assert.throws(
    () => optimizer.normalizeRequest({
      ...base,
      goals: [
        { attribute: 'Steal', mode: 'atLeast', value: 50 },
        { attribute: 'Steal', mode: 'atMost', value: 60 },
      ],
    }),
    /duplicate goal/,
  );
});

test('out-of-range values are rejected', () => {
  assert.throws(
    () => optimizer.normalizeRequest({ ...base, breakers: 29 }),
    /breakers must be an integer/,
  );
  assert.throws(
    () => optimizer.normalizeRequest({ ...base, fill: 'cheapest' }),
    /fill must be one of/,
  );
  assert.throws(
    () => optimizer.normalizeRequest({
      ...base,
      goals: [{ attribute: 'Steal', mode: 'atLeast', value: 100 }],
    }),
    /between 25 and 99/,
  );
  assert.throws(
    () => optimizer.normalizeRequest({
      ...base,
      goals: [{ attribute: 'Steal', mode: 'atLeast', value: 50.5 }],
    }),
    /integer rating/,
  );
});

test('defaults are applied', () => {
  const request = optimizer.normalizeRequest(base);
  assert.equal(request.fill, 'balanced');
  assert.equal(request.breakerPolicy, 'useAll');
  assert.equal(request.breakers, 0);
  assert.deepEqual(request.goals, []);
  assert.equal(request.bodyPreference, 'closestToMidpoint');
});
