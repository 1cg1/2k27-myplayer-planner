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
    () => optimizer.normalizeRequest({ ...base, limit: 51 }),
    /limit must be an integer 1\.\.50/,
  );
  assert.throws(
    () => optimizer.normalizeRequest({ ...base, limit: 0 }),
    /limit must be an integer 1\.\.50/,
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

test('badges and thresholds are normalized', () => {
  const request = optimizer.normalizeRequest({
    ...base,
    badges: [{ name: 'Glove', tier: 'gold' }],
    thresholds: [{
      id: 'takeover-x',
      kind: 'takeover',
      requirements: [
        { attribute: 'Three-Point Shot', minimum: 92, operatorToNext: 'AND' },
      ],
    }],
  });

  assert.equal(request.badges.length, 1);
  assert.equal(request.badges[0].name, 'Glove');
  assert.equal(request.badges[0].tier, 'gold');
  assert.equal(request.thresholds.length, 1);
  assert.equal(request.thresholds[0].id, 'takeover-x');
  assert.equal(request.thresholds[0].requirements[0].attributeIndex, 6);
});

test('unknown badges and invalid tiers are rejected', () => {
  assert.throws(
    () => optimizer.normalizeRequest({ ...base, badges: [{ name: 'Nope', tier: 'gold' }] }),
    /unknown badge/,
  );
  assert.throws(
    () => optimizer.normalizeRequest({ ...base, badges: [{ name: 'Glove', tier: 'mythic' }] }),
    /tier must be one of/,
  );
});

test('defaults are applied', () => {
  const request = optimizer.normalizeRequest(base);
  assert.equal(request.breakers, 0);
  assert.deepEqual(request.goals, []);
  assert.equal(request.bodyPreference, 'closestToMidpoint');
  assert.equal(request.limit, 5);
  assert.deepEqual(request.badges, []);
  assert.deepEqual(request.thresholds, []);
  assert.equal(('fill' in request), false);
  assert.equal(('breakerPolicy' in request), false);
});
