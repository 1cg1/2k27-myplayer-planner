/**
 * Replays the frozen truth dataset against the engine.
 *
 * The dataset is the expected-output oracle. Every case is checked exactly:
 * ceilings, tether closure, Overall fields, raisable mask, badges, tokens,
 * counts, slots, ladders and edit outcomes.
 *
 * Run with:  node test/truth.test.js
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import * as engine from '../node.js';

const readTruth = (name) => JSON.parse(
  readFileSync(fileURLToPath(new URL(`../truth/${name}`, import.meta.url)), 'utf8'),
);

const builds = readTruth('builds.json');
const invalid = readTruth('invalid.json');
const edits = readTruth('edits.json');

assert.equal(builds.schemaVersion, 1, 'builds schema version');
assert.equal(invalid.schemaVersion, 1, 'invalid schema version');
assert.equal(edits.schemaVersion, 1, 'edits schema version');
assert.deepEqual(builds.attributeOrder, engine.ATTRIBUTES, 'stored attribute order');

let checked = 0;
let failed = 0;

function compare(label, expected, actual) {
  try {
    assert.deepStrictEqual(actual, expected);
  } catch (error) {
    failed++;
    console.error(`FAIL ${label}`);
    console.error(error.message);
    process.exit(1);
  }
}

function checkCase(testCase) {
  const { position, body, ratings, expected } = testCase;
  const label = `${testCase.id} ${testCase.profile} ${position} `
    + `${body.heightInches}/${body.weightPounds}/${body.wingspanInches}`;

  const caps = engine.getCaps(
    position,
    body.heightInches,
    body.weightPounds,
    body.wingspanInches,
  );
  assert.equal(caps.legal, true, `${label}: body must be legal`);
  compare(`${label} ceilings`, expected.ceilings, caps.ceilings);

  const tether = engine.applyTethers(ratings, {
    heightInches: body.heightInches,
    ceilings: caps.ceilings,
  });
  compare(`${label} tethered`, expected.tethered, tether.attributes);
  compare(
    `${label} deltas`,
    expected.deltas,
    tether.changes.map((change) => [
      engine.ATTRIBUTE_INDEX[change.attribute],
      change.from,
      change.to,
    ]),
  );

  const ovr = engine.calculateOVR(
    tether.attributes,
    body.heightInches,
    caps.ceilings,
  );
  compare(`${label} overall`, expected.overall, {
    overall: ovr.overall,
    detailed: ovr.detailed,
    rawScore: ovr.rawScore,
    archetype: ovr.archetype,
    coreComplete: ovr.isComplete,
    reachable: ovr.reachable,
    headroom: ovr.headroom,
  });
  assert.equal(
    ovr.isPromoted,
    expected.overall.overall === engine.RATING_MAX,
    `${label}: display 99 must match the promotion flag`,
  );

  const raisable = engine.raisableAttributes(
    tether.attributes,
    body.heightInches,
    caps.ceilings,
  );
  compare(`${label} raisable`, expected.raisable, raisable);

  const badges = engine.getBadgeUnlocks(tether.attributes, body.heightInches)
    .map((badge) => [badge.badgeId, badge.tier, badge.tokenCost])
    .sort((left, right) => left[0] - right[0]);
  compare(`${label} badges`, expected.badges, badges);

  const tokens = engine.getBadgeTokens(tether.attributes, body.heightInches, position);
  compare(`${label} tokens`, expected.tokens, tokens);
  const counts = engine.countBadgesByDiscipline(tether.attributes, body.heightInches);
  compare(`${label} counts`, expected.counts, counts);
  const slots = engine.allocateBadgeSlots(tokens, counts);
  compare(`${label} slots`, expected.slots, slots);

  const ladders = engine.getCapBreakerLadders(
    tether.attributes,
    body.heightInches,
    caps.ceilings,
  );
  compare(`${label} ladder archetype`, expected.ladders.archetype, ladders.archetype);
  compare(`${label} ladders`, expected.ladders.rungs, ladders.ladders);

  const validation = engine.validateBuild({
    position,
    body,
    attributes: ratings,
    requireOverall99: false,
  });
  assert.equal(validation.isLegal, true, `${label}: validateBuild must be legal`);
  assert.equal(
    validation.hits99,
    expected.overall.overall === engine.RATING_MAX
      && expected.overall.coreComplete === true,
    `${label}: hits99 must match the stored core completion`,
  );
  compare(`${label} validation counts`, expected.counts, validation.badgeCounts);

  checked++;
}

for (const testCase of builds.cases) checkCase(testCase);

for (const testCase of invalid.cases) {
  const label = `${testCase.id} ${testCase.kind} ${testCase.position} `
    + `${testCase.body.heightInches}/${testCase.body.weightPounds}/${testCase.body.wingspanInches}`;

  const caps = engine.getCaps(
    testCase.position,
    testCase.body.heightInches,
    testCase.body.weightPounds,
    testCase.body.wingspanInches,
  );
  assert.equal(caps.legal, testCase.expected.capsLegal, `${label}: caps legality`);

  if (testCase.kind === 'non-integer-rating') {
    assert.throws(
      () => engine.calculateOVR(
        testCase.ratings,
        testCase.body.heightInches,
        caps.ceilings,
      ),
      RangeError,
      `${label}: calculateOVR must reject a fractional rating`,
    );
  }

  const validation = engine.validateBuild({
    position: testCase.position,
    body: testCase.body,
    attributes: testCase.ratings,
    requireOverall99: false,
  });
  assert.equal(validation.isLegal, false, `${label}: validateBuild must reject`);
  if (testCase.kind === 'budget') {
    assert.ok(
      validation.issues.some((issue) => /build budget/i.test(issue)),
      `${label}: budget issue must be named`,
    );
  }
  if (testCase.kind === 'non-integer-rating') {
    assert.equal(validation.overall, null, `${label}: no Overall for a bad vector`);
  }

  checked++;
}

for (const editCase of edits.cases) {
  const label = `${editCase.id} ${editCase.position} attribute ${editCase.attributeIndex}`
    + ` -> ${editCase.value}`;
  const ceilings = engine.getCaps(
    editCase.position,
    editCase.body.heightInches,
    editCase.body.weightPounds,
    editCase.body.wingspanInches,
  ).ceilings;
  const locked = engine.ATTRIBUTES.map((_, index) => editCase.locked.includes(index));

  const result = engine.editAttribute(
    editCase.ratings,
    editCase.attributeIndex,
    editCase.value,
    {
      heightInches: editCase.body.heightInches,
      ceilings,
      locked,
    },
  );

  compare(`${label} accepted`, editCase.expected.accepted, result.accepted);
  compare(`${label} rejection`, editCase.expected.rejection, result.rejection);
  if (editCase.expected.accepted) {
    compare(`${label} attributes`, editCase.expected.attributes, result.attributes);
    compare(
      `${label} deltas`,
      editCase.expected.deltas,
      result.attributes
        .map((value, index) => [index, editCase.ratings[index], value])
        .filter(([, from, to]) => from !== to),
    );
  }

  checked++;
}

const coverage = builds.coverage;
const coveredOveralls = Object.keys(coverage.overall).length;
const coveredArchetypes = Object.keys(coverage.archetypes).length;

console.log(
  `PASS  ${builds.cases.length} builds, ${invalid.cases.length} invalid cases `
    + `and ${edits.cases.length} edits (${checked} checks)`,
);
console.log(
  `      coverage: ${coveredOveralls}/75 Overall values, `
    + `${coveredArchetypes}/15 archetypes, `
    + `${Object.keys(coverage.badges).length} badge tiers, `
    + `${coverage.tetherRules.exercised}/${coverage.tetherRules.total} fireable tether rules`,
);
if (failed > 0) process.exitCode = 1;
