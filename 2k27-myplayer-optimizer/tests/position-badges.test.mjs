/**
 * Position badge-economy comparison and Any-position reverse optimization tests.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import engine from '../../2k27-myplayer-engine/node.js';
import optimizer from '../node.js';
import { createStore } from '../../2k27-myplayer-planner-gui/src/state/store.js';
import { evaluateBuildPositions } from '../src/reverse/positions.js';
import { compareRecords } from '../src/reverse/search.js';

const sum = (values) => values.reduce((total, value) => total + value, 0);

const GOALS_610 = [
  { attribute: 'Driving Dunk', mode: 'atLeast', value: 87 },
  { attribute: 'Three-Point Shot', mode: 'atLeast', value: 80 },
  { attribute: 'Perimeter Defense', mode: 'atLeast', value: 82 },
  { attribute: 'Block', mode: 'atLeast', value: 84 },
  { attribute: 'Defensive Rebound', mode: 'atLeast', value: 85 },
];

test('normalizeRequest accepts null for Any position and keeps PG as default', () => {
  const defaulted = optimizer.normalizeRequest({ height: 75 });
  assert.equal(defaulted.position, 'PG');

  const anyPos = optimizer.normalizeRequest({ position: null, height: 82 });
  assert.equal(anyPos.position, null);

  assert.throws(
    () => optimizer.normalizeRequest({ position: 'G', height: 75 }),
    /unknown position/,
  );
});

test('evaluateBuildPositions detects an extra Defense badge slot at SF vs PF on a 6\'10 build', () => {
  // 6'10" 210 lb 82" span: legal at SF and PF (not C, whose min weight is 215).
  const body = { heightInches: 82, weightPounds: 210, wingspanInches: 82 };
  const caps = engine.getCaps('SF', body.heightInches, body.weightPounds, body.wingspanInches);
  assert.equal(caps.legal, true);

  // Real engine build where SF earns 19 live slots / 38 tokens (+1 Defense slot,
  // +1 Defense token, +1 Finishing token) compared to PF's 18 live slots / 36 tokens.
  const ratings = [
    63, 75, 85, 77, 88, 68, 67, 89, 68, 66, 71,
    62, 83, 62, 65, 78, 70, 80, 73, 74, 65,
  ];

  const sfTokens = engine.getBadgeTokens(ratings, body.heightInches, 'SF');
  const pfTokens = engine.getBadgeTokens(ratings, body.heightInches, 'PF');
  const counts = engine.countBadgesByDiscipline(ratings, body.heightInches);
  const sfLive = engine.getAvailableBadgeSlots(sfTokens, counts);
  const pfLive = engine.getAvailableBadgeSlots(pfTokens, counts);

  assert.equal(sum(sfLive) - sum(pfLive), 1);
  assert.equal(sfLive[3] - pfLive[3], 1);
  assert.equal(sum(sfTokens) - sum(pfTokens), 2);

  const evaluated = evaluateBuildPositions({
    engine,
    body,
    ratings,
    requestedPosition: 'PF',
  });

  assert.ok(evaluated);
  assert.equal(evaluated.selectedPosition, 'PF');
  assert.equal(evaluated.positions.legalCount, 2);
  assert.equal(evaluated.positions.best, 'SF');
  assert.equal(evaluated.positions.hasBetterPosition, true);
  assert.equal(evaluated.positions.hasDifferences, true);

  const sfOption = evaluated.positions.options.find((opt) => opt.position === 'SF');
  const pfOption = evaluated.positions.options.find((opt) => opt.position === 'PF');
  assert.equal(sfOption.isBest, true);
  assert.equal(sfOption.isRecommended, true);
  assert.equal(sfOption.gainsMoreTotal, true);
  assert.equal(sfOption.strictlyBetter, true);
  assert.equal(sfOption.tokenDelta, 2);
  assert.equal(sfOption.liveSlotDelta, 1);
  assert.deepEqual(
    sfOption.disciplineDeltas.map((delta) => ({
      discipline: delta.discipline,
      liveSlotDelta: delta.liveSlotDelta,
      tokenDelta: delta.tokenDelta,
    })),
    [
      { discipline: 'Finishing', liveSlotDelta: 0, tokenDelta: 1 },
      { discipline: 'Defense', liveSlotDelta: 1, tokenDelta: 1 },
    ],
  );
  assert.equal(pfOption.isCurrent, true);
  assert.deepEqual(pfOption.disciplineDeltas, []);

  // With requestedPosition: null (Any), SF is auto-selected.
  const anyEvaluated = evaluateBuildPositions({
    engine,
    body,
    ratings,
    requestedPosition: null,
  });
  assert.equal(anyEvaluated.selectedPosition, 'SF');
  assert.equal(anyEvaluated.positions.hasBetterPosition, false);
  assert.equal(anyEvaluated.positions.hasDisciplineTradeoffs, false);
  assert.equal(anyEvaluated.positions.hasDifferences, true);
});

test('evaluateBuildPositions reports discipline trade-offs even when total slots and tokens tie', () => {
  // 6'10" 210 lb 85" span: SF and PF both earn 20 live slots and 22 tokens,
  // trading +1 Finishing token at SF for +1 Defense token at PF.
  const body = { heightInches: 82, weightPounds: 210, wingspanInches: 85 };
  const ratings = [
    69, 73, 65, 66, 74, 66, 60, 70, 72, 55, 54,
    70, 64, 58, 73, 60, 66, 59, 57, 54, 68,
  ];

  const evaluated = evaluateBuildPositions({
    engine,
    body,
    ratings,
    requestedPosition: 'SF',
  });

  assert.equal(evaluated.selectedPosition, 'SF');
  assert.equal(evaluated.positions.best, 'SF');
  assert.deepEqual(evaluated.positions.bestPositions, ['SF', 'PF']);
  assert.equal(evaluated.positions.hasBetterPosition, false);
  assert.equal(evaluated.positions.hasDisciplineTradeoffs, true);
  assert.equal(evaluated.positions.hasDifferences, true);

  const pfOption = evaluated.positions.options.find((opt) => opt.position === 'PF');
  assert.equal(pfOption.tokenDelta, 0);
  assert.equal(pfOption.liveSlotDelta, 0);
  assert.equal(pfOption.hasDisciplineGain, true);
  assert.deepEqual(
    pfOption.disciplineDeltas.map((delta) => ({
      discipline: delta.discipline,
      tokenDelta: delta.tokenDelta,
    })),
    [
      { discipline: 'Finishing', tokenDelta: -1 },
      { discipline: 'Defense', tokenDelta: 1 },
    ],
  );
});

test('evaluateBuildPositions handles single-position bodies and exact ties cleanly', () => {
  const shortBody = { heightInches: 69, weightPounds: 165, wingspanInches: 72 };
  const caps = engine.getCaps('PG', 69, 165, 72);
  const ratings = engine.ATTRIBUTES.map(() => engine.RATING_MIN);
  ratings[6] = 85;
  const tethered = engine.applyTethers(ratings, {
    heightInches: 69,
    ceilings: caps.ceilings,
  }).attributes;

  const single = evaluateBuildPositions({
    engine,
    body: shortBody,
    ratings: tethered,
    requestedPosition: 'PG',
  });
  assert.equal(single.selectedPosition, 'PG');
  assert.equal(single.positions.legalCount, 1);
  assert.equal(single.positions.hasBetterPosition, false);
  assert.equal(single.positions.hasDifferences, false);

  // On a tie in total live slots and total tokens, requestedPosition stays first.
  const floorBody = { heightInches: 75, weightPounds: 198, wingspanInches: 76 };
  const floorRatings = engine.ATTRIBUTES.map(() => engine.RATING_MIN);
  const tied = evaluateBuildPositions({
    engine,
    body: floorBody,
    ratings: floorRatings,
    requestedPosition: 'SG',
  });
  assert.equal(tied.selectedPosition, 'SG');
  assert.equal(tied.positions.best, 'SG');
  assert.equal(tied.positions.hasBetterPosition, false);
  assert.deepEqual(tied.positions.bestPositions, ['SG', 'PG']);
});

test('compareRecords prefers more live slots then more tokens when cost ties', () => {
  const baseRecord = (position, liveSlotTotal, tokenTotal) => ({
    build: {
      position,
      body: { heightInches: 82, weightPounds: 230, wingspanInches: 85 },
      ratings: engine.ATTRIBUTES.map(() => 25),
      rungGains: engine.ATTRIBUTES.map(() => []),
      breakerBudget: 5,
    },
    ovr: { rawScore: 98.9 },
    cost: { baseTotal: 1488, breakersUsed: 5 },
    badgeSummary: { liveSlotTotal, tokenTotal },
  });

  const moreSlots = baseRecord('PF', 20, 49);
  const fewerSlots = baseRecord('SF', 19, 52);
  assert.ok(compareRecords(moreSlots, fewerSlots) < 0);

  const moreTokens = baseRecord('C', 20, 50);
  const fewerTokens = baseRecord('PF', 20, 49);
  assert.ok(compareRecords(moreTokens, fewerTokens) < 0);

  // Lower base total still wins over more badge tokens.
  const cheaper = {
    ...fewerSlots,
    cost: { baseTotal: 1487, breakersUsed: 5 },
  };
  assert.ok(compareRecords(cheaper, moreTokens) < 0);
});

test('solveReverse with a specific position reports better legal positions for the exact build', () => {
  const result = optimizer.solveReverse({
    position: 'SF',
    height: 82,
    weight: 230,
    wingspan: 85,
    breakers: 5,
    goals: GOALS_610,
    limit: 3,
  });

  assert.ok(result.builds.length > 0);
  const best = result.best;
  assert.equal(best.build.position, 'SF');
  assert.equal(best.ovr.overall, 99);
  assert.equal(best.positions.requested, 'SF');
  assert.equal(best.positions.current, 'SF');
  assert.equal(best.positions.legalCount, 3);
  assert.equal(best.positions.hasBetterPosition, true);
  assert.equal(best.positions.best, 'C');

  const cOption = best.positions.options.find((opt) => opt.position === 'C');
  const pfOption = best.positions.options.find((opt) => opt.position === 'PF');
  const sfOption = best.positions.options.find((opt) => opt.position === 'SF');

  assert.equal(sfOption.liveSlotTotal, 19);
  assert.equal(pfOption.liveSlotTotal, 20);
  assert.equal(cOption.liveSlotTotal, 20);
  assert.ok(cOption.liveSlotDelta > 0);
  assert.ok(cOption.tokenDelta > 0);
  assert.ok(
    cOption.disciplineDeltas.some(
      (delta) => delta.discipline === 'Defense' && delta.liveSlotDelta === 1,
    ),
    'expected Defense +1 live slot at C vs SF',
  );

  // Switching the returned build to the recommended position stays legal,
  // hits 99 OVR and round-trips through the store with the exact reported slots/tokens.
  const switchedBuild = { ...best.build, position: best.positions.best };
  const check = engine.validateBuild({
    position: switchedBuild.position,
    body: switchedBuild.body,
    attributes: switchedBuild.ratings,
    requireOverall99: true,
  });
  assert.equal(check.isLegal, true);
  assert.equal(check.hits99, true);

  const store = createStore(engine);
  assert.equal(store.loadBuild(switchedBuild).accepted, true);
  const derived = store.getDerived();
  assert.equal(derived.ovr.overall, 99);
  assert.equal(derived.tokenTotal, cOption.tokenTotal);
  assert.deepEqual(derived.liveSlots, cOption.liveSlots);
  assert.deepEqual(derived.effectiveRatings, best.effective);
});

test('solveReverse with position: null searches legal positions and picks the best badge payout', () => {
  const first = optimizer.solveReverse({
    position: null,
    height: 82,
    weight: 230,
    wingspan: 85,
    breakers: 5,
    goals: GOALS_610,
    limit: 3,
  });
  const reordered = optimizer.solveReverse({
    position: null,
    height: 82,
    weight: 230,
    wingspan: 85,
    breakers: 5,
    goals: [...GOALS_610].reverse(),
    limit: 3,
  });

  assert.ok(first.builds.length > 0);
  assert.deepEqual(first.builds, reordered.builds);

  const best = first.best;
  assert.equal(best.build.position, 'C');
  assert.equal(best.positions.requested, null);
  assert.equal(best.positions.current, 'C');
  assert.equal(best.positions.best, 'C');
  assert.equal(best.positions.hasBetterPosition, false);
  assert.equal(best.badgeSummary.liveSlotTotal, 20);
  assert.equal(best.badgeSummary.tokenTotal, 50);

  // SF-only body (6'10" 205 lb) is also discoverable under position: null.
  const sfOnly = optimizer.solveReverse({
    position: null,
    height: 82,
    weight: 205,
    wingspan: 84,
    breakers: 5,
    goals: [
      { attribute: 'Three-Point Shot', mode: 'atLeast', value: 80 },
      { attribute: 'Perimeter Defense', mode: 'atLeast', value: 80 },
    ],
    limit: 1,
  });
  assert.ok(sfOnly.builds.length > 0);
  assert.equal(sfOnly.best.build.position, 'SF');
  assert.equal(sfOnly.best.positions.legalCount, 1);
});
