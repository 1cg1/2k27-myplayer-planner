/**
 * Read-only data accessors used by the reverse solver.
 *
 * These expose tables the engine already owns; they must not change any rule.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import engine from '../node.js';

test('getTetherRules returns the height rule set', () => {
  const rules = engine.getTetherRules(75);
  assert.ok(Array.isArray(rules));
  assert.ok(rules.length > 0);
  for (const rule of rules) {
    assert.equal(Number.isInteger(rule.targetIndex), true);
    assert.equal(Number.isInteger(rule.sourceIndex), true);
    assert.equal(Number.isInteger(rule.maxDelta), true);
  }
});

test('getArchetypeWeights returns 15 rows of 21 weights', () => {
  const rows = engine.getArchetypeWeights(75);
  assert.equal(rows.length, 15);
  for (const row of rows) {
    assert.equal(row.length, 21);
    assert.ok(row.every((value) => Number.isFinite(value)));
  }
});

test('getScoringData exposes curves, order, calibration and weights', () => {
  const data = engine.getScoringData(75);
  assert.equal(data.weightCurves.length, 21);
  assert.ok(data.weightCurves.every((curve) => curve.length === 75));
  assert.equal(data.weightedAverageOrder.length, 21);
  assert.equal(data.archetypeWeights.length, 15);
  assert.equal(data.calibration.overallMin, 25);
  assert.equal(data.calibration.overallMax, 99);
  assert.ok(data.calibration.scoreMax > data.calibration.scoreMin);
  assert.deepEqual(data.archetypeWeights, engine.getArchetypeWeights(75));
});

test('unknown heights throw RangeError', () => {
  assert.throws(() => engine.getTetherRules(1), RangeError);
  assert.throws(() => engine.getArchetypeWeights(1), RangeError);
  assert.throws(() => engine.getScoringData(1), RangeError);
});

test('the accessors do not change the forward builder', () => {
  const caps = engine.getCaps('PG', 75, 198, 76);
  const ratings = new Array(21).fill(25);
  ratings[6] = 90;
  const before = engine.calculateOVR(ratings, 75, caps.ceilings);
  engine.getTetherRules(75);
  engine.getArchetypeWeights(75);
  engine.getScoringData(75);
  const after = engine.calculateOVR(ratings, 75, caps.ceilings);
  assert.deepEqual(after, before);
});
