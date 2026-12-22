/**
 * Human-readable engine fixtures.
 *
 * These are the small, memorable rules: a floor build, a tether, a badge
 * threshold, the 99 line, a cap-breaker ladder, slots and an edit refusal.
 *
 * Run with:  node test/unit.test.js
 */

import assert from 'node:assert/strict';

import {
  ATTRIBUTES,
  ATTRIBUTE_INDEX,
  RATING_MAX,
  RATING_MIN,
  RUNG_COUNT,
  allocateBadgeSlots,
  applyTethers,
  breakerGainMultiplier,
  calculateOVR,
  computeLadderGains,
  countBadgesByDiscipline,
  editAttribute,
  getAttributeGroups,
  getAvailableBadgeSlots,
  getBadgeCatalog,
  getBadgeNextSteps,
  getBadgeTokenCost,
  getBadgeTokens,
  getBadgeUnlocks,
  getBodyLimits,
  getCapBreakerLadders,
  getCaps,
  getPositionOptions,
  raisableAttributes,
  resolvePosition,
  validateBuild,
} from '../node.js';

const results = [];
const check = (name, fn) => {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log(`FAIL  ${name}\n      ${error.message.split('\n')[0]}`);
  }
};

const PG_BODY = { heightInches: 75, weightPounds: 198, wingspanInches: 78 };
const blank = () => ATTRIBUTES.map(() => RATING_MIN);
const named = (overrides) => {
  const ratings = blank();
  for (const [name, value] of Object.entries(overrides)) {
    ratings[ATTRIBUTE_INDEX[name]] = value;
  }
  return ratings;
};

const caps = getCaps('PG', PG_BODY.heightInches, PG_BODY.weightPounds, PG_BODY.wingspanInches);

check('1. A 6\'3" PG at the floor reads 25 OVR', () => {
  assert.equal(caps.legal, true);
  assert.deepEqual(caps.ceilings, [
    99, 99, 94, 51, 80, 96, 94, 99, 99, 97, 92,
    73, 99, 99, 63, 66, 66, 97, 96, 74, 99,
  ]);
  const ovr = calculateOVR(blank(), PG_BODY.heightInches, caps.ceilings);
  console.log(`      ceilings[3] = ${caps.ceilings[3]} · overall = ${ovr.overall}`);
  assert.equal(ovr.overall, 25);
  assert.equal(ovr.rawScore, Math.fround(25.000001907348633));
});

check('2. Three-Point 85 pulls Mid-Range to 75', () => {
  const tethered = applyTethers(named({ 'Three-Point Shot': 85 }), {
    heightInches: PG_BODY.heightInches,
    ceilings: caps.ceilings,
  });
  const mid = tethered.attributes[ATTRIBUTE_INDEX['Mid-Range Shot']];
  const ovr = calculateOVR(tethered.attributes, PG_BODY.heightInches, caps.ceilings);
  console.log(`      Mid-Range = ${mid}, Overall = ${ovr.overall}`);
  assert.equal(mid, 75);
  assert.equal(ovr.overall, 45);
  assert.ok(tethered.changes.some((change) => (
    change.attribute === 'Mid-Range Shot' && change.from === 25 && change.to === 75
  )));
});

check('3. Driving Dunk 60 unlocks Bronze Aerial Wizard', () => {
  const tethered = applyTethers(named({ 'Driving Dunk': 60 }), {
    heightInches: PG_BODY.heightInches,
    ceilings: caps.ceilings,
  }).attributes;
  const badge = getBadgeUnlocks(tethered, PG_BODY.heightInches)
    .find((entry) => entry.name === 'Aerial Wizard');
  console.log(`      tier = ${badge?.tier}, cost = ${badge?.tokenCost}`);
  assert.ok(badge);
  assert.equal(badge.tier, 'bronze');
  assert.equal(badge.tokenCost, 1);
});

check('4. Illegal bodies are rejected, not thrown', () => {
  const illegalWeight = getCaps('PG', 75, 235, 78);
  const illegalHeight = getCaps('C', 75, 198, 78);
  const unknown = getCaps('XX', 75, 198, 78);
  console.log(`      ${illegalWeight.reason}`);
  assert.equal(illegalWeight.legal, false);
  assert.equal(illegalHeight.legal, false);
  assert.equal(unknown.legal, false);
  assert.match(illegalWeight.reason, /Allowed weight 170-225/);
});

check('5. applyTethers is idempotent and respects ceilings', () => {
  const first = applyTethers(named({ 'Standing Dunk': 80 }), {
    heightInches: PG_BODY.heightInches,
    ceilings: caps.ceilings,
  }).attributes;
  const second = applyTethers(first, {
    heightInches: PG_BODY.heightInches,
    ceilings: caps.ceilings,
  }).attributes;
  assert.deepEqual(second, first);
  first.forEach((value, index) => {
    assert.ok(value <= caps.ceilings[index]);
    assert.ok(value >= RATING_MIN);
  });
});

check('6. A badge tier rises at its threshold', () => {
  const tierAt = (dunk) => {
    const tethered = applyTethers(named({ 'Driving Dunk': dunk }), {
      heightInches: PG_BODY.heightInches,
      ceilings: caps.ceilings,
    }).attributes;
    const badge = getBadgeUnlocks(tethered, PG_BODY.heightInches)
      .find((entry) => entry.name === 'Aerial Wizard');
    return badge?.tier ?? null;
  };
  console.log(`      59 -> ${tierAt(59)} · 60 -> ${tierAt(60)} · 75 -> ${tierAt(75)}`);
  assert.equal(tierAt(59), null);
  assert.equal(tierAt(60), 'bronze');
  assert.notEqual(tierAt(75), 'bronze');
});

check('7. The 99 build sits under the line and is complete', () => {
  const body = { heightInches: 73, weightPounds: 185, wingspanInches: 74 };
  const ratings = [72, 75, 87, 30, 39, 84, 94, 99, 91, 90, 90, 59, 85, 83, 57, 25, 40, 86, 80, 60, 75];
  const bodyCaps = getCaps('PG', body.heightInches, body.weightPounds, body.wingspanInches);
  const ovr = calculateOVR(ratings, body.heightInches, bodyCaps.ceilings);
  console.log(`      raw = ${ovr.rawScore.toFixed(6)}, overall = ${ovr.overall}`);
  assert.equal(ovr.overall, 99);
  assert.equal(ovr.detailed, 99);
  assert.equal(ovr.isComplete, true);
  assert.equal(ovr.isPromoted, true);
  assert.equal(ovr.headroom, 0);
  assert.ok(ovr.rawScore < 99);
});

check('8. A 99.06 projection displays 98', () => {
  const ratings = [99, 99, 25, 25, 39, 96, 94, 71, 65, 90, 80, 25, 46, 25, 25, 39, 25, 76, 65, 49, 54];
  const ovr = calculateOVR(ratings, PG_BODY.heightInches, caps.ceilings);
  console.log(`      raw = ${ovr.rawScore.toFixed(6)}, overall = ${ovr.overall}`);
  assert.ok(ovr.rawScore >= 99 && ovr.rawScore < 100);
  assert.equal(ovr.overall, 98);
  assert.equal(ovr.detailed, Math.fround(98.999992));
  assert.equal(ovr.reachable, false);
  assert.equal(ovr.isComplete, false);
  assert.equal(ovr.headroom, null);
});

check('9. Everything at its ceiling is over budget', () => {
  const result = validateBuild({
    position: 'PG',
    body: PG_BODY,
    attributes: caps.ceilings,
  });
  console.log(`      overall = ${result.overall.overall}, legal = ${result.isLegal}`);
  assert.equal(result.overall.overall, 99);
  assert.equal(result.overall.isComplete, false);
  assert.equal(result.isLegal, false);
  assert.match(result.issues[0], /build budget/);
});

check('10. Cap-breaker multipliers shrink as ratings rise', () => {
  const row = [25, 60, 75, 85, 99].map((rating) => `${rating}:${breakerGainMultiplier(rating)}`);
  console.log(`      ${row.join('  ')}`);
  assert.deepEqual(
    [25, 60, 75, 85, 99].map(breakerGainMultiplier),
    [15, 9, 6, 4, 1],
  );
  let previous = Infinity;
  for (let rating = RATING_MIN; rating <= RATING_MAX; rating++) {
    const value = breakerGainMultiplier(rating);
    assert.ok(value <= previous);
    previous = value;
  }
});

check('11. Ladders add rating points and stop at the limit', () => {
  const ladders = getCapBreakerLadders(named({ 'Three-Point Shot': 80 }), 75, caps.ceilings);
  const threePoint = ladders.ladders[ATTRIBUTE_INDEX['Three-Point Shot']];
  const limit = caps.ceilings[ATTRIBUTE_INDEX['Three-Point Shot']];
  console.log(`      3PT 80/${limit} -> [${threePoint.join(',')}]`);
  assert.equal(RUNG_COUNT, 5);
  assert.equal(threePoint.length, 5);
  assert.deepEqual(threePoint, [1, 1, 1, 1, 1]);
  assert.ok(80 + threePoint.reduce((sum, value) => sum + value, 0) <= limit);

  const short = computeLadderGains(Array(21).fill(6), 3, 90, 92);
  assert.equal(short.reduce((sum, value) => sum + value, 0), 2);
});

check('12. The slot pool fills 20; live slots follow the badges', () => {
  const tethered = applyTethers(named({ 'Three-Point Shot': 70, 'Ball Handle': 70 }), {
    heightInches: PG_BODY.heightInches,
    ceilings: caps.ceilings,
  }).attributes;
  const tokens = getBadgeTokens(tethered, PG_BODY.heightInches, 'PG');
  const counts = [0, 5, 1, 0, 0, 0];
  const pool = allocateBadgeSlots(tokens, counts);
  const live = getAvailableBadgeSlots(tokens, counts);
  console.log(`      pool ${JSON.stringify(pool)} · live ${JSON.stringify(live)}`);
  assert.deepEqual(pool, [0, 10, 10, 0, 0, 0]);
  assert.deepEqual(live, [0, 5, 1, 0, 0, 0]);
  assert.equal(pool.reduce((sum, value) => sum + value, 0), 20);
  assert.deepEqual(allocateBadgeSlots([0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]), [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(getAvailableBadgeSlots([0, 4, 2, 0, 0, 0], [0, 1, 0, 0, 0, 0]), [0, 1, 0, 0, 0, 0]);
});

check('13. Badge token cost is cumulative through the tier', () => {
  const staticMiddy = getBadgeCatalog().find((badge) => badge.badgeId === 55);
  console.log(`      Static Middy at 82": bronze ${getBadgeTokenCost(staticMiddy, 'bronze', 82)}, `
    + `silver ${getBadgeTokenCost(staticMiddy, 'silver', 82)}`);
  assert.equal(getBadgeTokenCost(staticMiddy, 'bronze', 82), 2);
  assert.equal(getBadgeTokenCost(staticMiddy, 'silver', 82), 4);
});

check('14. Lowering a linked source cascades downward', () => {
  const start = applyTethers(named({ 'Three-Point Shot': 85 }), {
    heightInches: PG_BODY.heightInches,
    ceilings: caps.ceilings,
  }).attributes;
  const result = editAttribute(start, ATTRIBUTE_INDEX['Three-Point Shot'], 40, {
    heightInches: PG_BODY.heightInches,
    ceilings: caps.ceilings,
  });
  const mid = result.attributes[ATTRIBUTE_INDEX['Mid-Range Shot']];
  console.log(`      3PT 85 -> 40 pulls Mid-Range ${start[ATTRIBUTE_INDEX['Mid-Range Shot']]} -> ${mid}`);
  assert.equal(result.accepted, true);
  assert.equal(mid, 65);
});

check('15. A locked attribute blocks edits and tether cascades', () => {
  const start = applyTethers(named({ 'Three-Point Shot': 85 }), {
    heightInches: PG_BODY.heightInches,
    ceilings: caps.ceilings,
  }).attributes;
  const midIndex = ATTRIBUTE_INDEX['Mid-Range Shot'];
  const locked = blank().map((_, index) => index === midIndex);

  const direct = editAttribute(start, midIndex, 80, {
    heightInches: PG_BODY.heightInches,
    ceilings: caps.ceilings,
    locked,
  });
  const cascade = editAttribute(start, ATTRIBUTE_INDEX['Three-Point Shot'], 90, {
    heightInches: PG_BODY.heightInches,
    ceilings: caps.ceilings,
    locked,
  });
  console.log(`      direct ${direct.rejection.kind}, cascade ${cascade.rejection.kind}`);
  assert.equal(direct.accepted, false);
  assert.equal(direct.rejection.kind, 'locked');
  assert.equal(cascade.accepted, false);
  assert.equal(cascade.rejection.kind, 'locked');
});

check('16. Body helpers expose the legal windows', () => {
  const limits = getBodyLimits('PG', 75);
  const options = getPositionOptions('C');
  const groups = getAttributeGroups();
  console.log(`      PG weight ${limits.weight.min}-${limits.weight.max}, `
    + `wingspan ${limits.wingspan.min}-${limits.wingspan.max}`);
  assert.deepEqual(limits.weight, { min: 170, max: 225, default: 198 });
  assert.deepEqual(limits.wingspan, { min: 75, max: 81, default: 78 });
  assert.equal(limits.heights.length, 11);
  assert.equal(limits.defaultHeightInches, 75);
  assert.ok(options.heights.includes(83));
  assert.equal(groups.length, 6);
  assert.equal(groups.reduce((sum, group) => sum + group.attributes.length, 0), 21);
  assert.equal(resolvePosition(PG_BODY), 'PG');
});

check('17. The badge catalog keeps height windows', () => {
  const catalog = getBadgeCatalog();
  const paint = catalog.find((badge) => badge.name === 'Paint Patroller');
  console.log(`      ${catalog.length} badges; Paint Patroller ${paint.minHeightInches}-${paint.maxHeightInches}`);
  assert.equal(catalog.length, 53);
  assert.equal(paint.minHeightInches, 77);
  assert.equal(paint.maxHeightInches, 88);
});

check('18. Badge next steps are single upgrades sorted by cost', () => {
  const steps = getBadgeNextSteps(named({ 'Driving Dunk': 55, 'Standing Dunk': 60 }), 75, 4);
  console.log(`      ${steps.map((step) => `${step.name} ${step.attribute} ${step.shortfall}`).join('; ')}`);
  assert.ok(steps.length > 0);
  for (const step of steps) assert.ok(step.shortfall > 0);
  assert.ok(steps[0].shortfall <= steps.at(-1).shortfall);
});

check('19. Malformed ratings are reported, not thrown', () => {
  const ratings = blank();
  ratings[0] = 25.5;
  const validation = validateBuild({
    position: 'PG',
    body: PG_BODY,
    attributes: ratings,
    requireOverall99: false,
  });
  console.log(`      legal = ${validation.isLegal}, overall = ${validation.overall}`);
  assert.equal(validation.isLegal, false);
  assert.equal(validation.overall, null);
  assert.throws(
    () => calculateOVR(ratings, PG_BODY.heightInches, caps.ceilings),
    RangeError,
  );
});

check('20. Raisable masks are all false on a complete build', () => {
  const body = { heightInches: 73, weightPounds: 185, wingspanInches: 74 };
  const ratings = [72, 75, 87, 30, 39, 84, 94, 99, 91, 90, 90, 59, 85, 83, 57, 25, 40, 86, 80, 60, 75];
  const bodyCaps = getCaps('PG', body.heightInches, body.weightPounds, body.wingspanInches);
  const mask = raisableAttributes(ratings, body.heightInches, bodyCaps.ceilings);
  console.log(`      raisable count = ${mask.filter(Boolean).length}`);
  assert.equal(mask.length, 21);
  assert.equal(mask.some(Boolean), false);
});

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) process.exitCode = 1;
