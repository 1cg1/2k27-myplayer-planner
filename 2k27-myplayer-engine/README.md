# 2k27-myplayer-engine

A dependency-free JavaScript engine for NBA 2K MyPLAYER builds. It takes a body
(position, height, weight, wingspan) and 21 attribute ratings and answers:

* is the body legal, and what are its attribute ceilings?
* which ratings must move because of tether rules?
* what is the Overall Potential, including the 99 promotion and the 98 band?
* which badges are unlocked, at which tier, for how many tokens?
* how many badge tokens and slots does the build earn?
* how many cap-breaker rungs does each attribute have?
* is the build legal, complete, and what does a single edit change?

It contains only the builder maths. There is no UI, no optimizer, no state
store, no share-code codec and no build-name lookup.

## Quick start

```js
import { createEngine } from './2k27-myplayer-engine/index.js';

const engine = createEngine({
  badges,       // data/badges.json
  bodyCaps,     // data/body_caps.json
  tethers,      // data/tethers.json
  ovrWeights,   // data/ovr_weights.json
  tokenTables,  // data/token_tables.json
});

const caps = engine.getCaps('PG', 75, 198, 78);
const { attributes } = engine.applyTethers(
  [25, 25, 25, 25, 25, 25, 85, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25],
  { heightInches: 75, ceilings: caps.ceilings },
);
const overall = engine.calculateOVR(attributes, 75, caps.ceilings);
console.log(overall.overall); // 45
```

In Node the data is loaded for you:

```js
import {
  ATTRIBUTES, ATTRIBUTE_INDEX, applyTethers, calculateOVR, getCaps,
} from './2k27-myplayer-engine/node.js';
```

`index.js` performs no I/O. It runs in Node, a browser, a worker or an inlined
page. `node.js` is the only file that reads the JSON tables.

## Layout

```
2k27-myplayer-engine/
├── index.js              createEngine(data) — portable core
├── node.js               Node entry; loads ./data and re-exports the API
├── src/
│   ├── constants.js      ratings, disciplines, badge tiers, rung count
│   ├── float.js          deterministic compensated sum and banker's rounding
│   ├── ratings.js        rating normalisation, validation and clamping
│   ├── context.js        data validation and lookup tables
│   ├── body.js           caps, body windows, position resolution, groups
│   ├── tethers.js        tether closure and downward cascade
│   ├── scoring.js        archetype scoring and core Overall
│   ├── edit.js           single-attribute edit rules
│   ├── overall.js        displayed Overall and raisable mask
│   ├── breakers.js       cap-breaker ladders
│   ├── badges.js         badge unlocks, catalog and requirement chains
│   ├── tokens.js         token tables, counts, slot pool and live slots
│   └── validation.js     whole-build validation
├── data/                 the five engine tables
├── truth/                frozen expected-output dataset
└── test/
    ├── unit.test.js      small, readable rule fixtures
    └── truth.test.js     full dataset replay
```

## Core rules

### Body and ceilings

A body is legal for a position when its height exists in that position's list,
its weight and wingspan fall inside that height's windows, and a ceiling row
exists for the exact `height/weight/wingspan` key. Ceilings belong to the body
and never change when ratings or cap breakers change.

### Tethers

A tether rule is `{ target, source, maxDelta }` and means:

```
rating[target] - rating[source] <= maxDelta
```

Raising a target can force its source up; lowering a source can force its
target down. Both operations run transitively to a fixed point, clamped to the
rating floor and the body ceilings.

### Overall Potential

For each of the 15 archetypes at the build's height:

```
score(archetype) = sum(weight_i * curve_i[rating_i]) / sum(weight_i)
ovr(archetype)   = linear map of score through the height calibration
rawScore         = max over the 15 archetypes
```

The displayed Overall follows two rules:

* **Reachable** means `rawScore <= 99`. A spread projecting 99.03 is not
  reachable and displays **98**, not 99.
* **99 is a promotion.** A reachable build is displayed as 99 when its rounded
  score reaches 99, or when nothing can be raised any more. Every remaining +1
  must either break a tether or leave the reachable band.

The scoring sum uses compensated addition and round-to-odd float32 rounding, so
the result is stable across JavaScript runtimes. A one-ULP difference can flip
the final `floor()`.

### Cap breakers

A ladder has five rungs. Each rung adds rating points toward the attribute's
hard limit; the gain shrinks as the rating rises (25 → 15, 60 → 9, 75 → 6,
85 → 4, 99 → 1). A rung never takes the rating past its limit.

`startFrom: 'rating'` (default) walks from the current rating to the ceiling.
`startFrom: 'ceiling'` walks from the ceiling to 99.

Cap breakers are an overlay: they move the value a row shows, but they never
feed the Overall, the 100-point build budget, badge tokens or badge slots.

### Badges, tokens and slots

A badge tier is an attribute-requirement chain. Rows are folded left to right
using the operator on the previous row; `unattainable` rows are false. The
highest tier whose chain is true is the unlocked tier.

The token cost of a tier is cumulative: equipping silver also requires bronze,
so the reported cost is the sum from bronze through the unlocked tier.

Tokens are earned per discipline from the ratings, height and position. Slots
come from a blend of the badge-count share (60%) and the token share (40%),
rounded half-to-even and distributed from a shared 20-slot pool.

`allocateBadgeSlots` is the full-pool allocation. `getAvailableBadgeSlots` is
the live display figure: it never invents slots for badges the build has not
unlocked, and only trims when the blend overshoots 20.

### Edits

`editAttribute` applies one slider-style change in this order:

```
range -> lock -> ceiling -> downward cascade -> tether closure
-> 100-point budget -> moved locks -> linked target -> admission
```

The admission rule is the "over budget" refusal: a change that raises anything
must leave the build reachable, and a completed build may not be raised at all.
A raise that would cross the raw-99 line is refused even when it is still below
the 100-point whole-build budget.

## API

All ratings can be passed as a `number[21]` array in attribute order or as an
object keyed by attribute name. Validation-oriented functions require integer
ratings in `25..99` and throw `RangeError` otherwise.

### Constants

| Export | Meaning |
|---|---|
| `ATTRIBUTES` | canonical 21 attribute names |
| `ATTRIBUTE_INDEX` | name → index |
| `POSITIONS` | `PG, SG, SF, PF, C` |
| `DISCIPLINES` | `Finishing, Shooting, Playmaking, Defense, Rebounding, Physicals` |
| `ATTRIBUTE_DISCIPLINE` | discipline per attribute index |
| `BADGE_TIERS` | `bronze, silver, gold, hall_of_fame` |
| `RATING_MIN` / `RATING_MAX` | `25` / `99` |
| `RUNG_COUNT` | `5` |
| `ATTRIBUTE_COUNT` | `21` |

### Body

#### `getCaps(position, heightInches, weightPounds, wingspanInches)`

Returns `{ legal, reason, position, body, ceilings, ratingFloor,
tetherRuleCount, defaultBody? }`. It never throws for an illegal body; branch
on `legal`.

#### `getBodyLimits(position, heightInches)`

Returns `{ weight, wingspan, heights, minHeightInches, maxHeightInches,
defaultHeightInches }`, or `null`.

#### `getPositionOptions(position)`

Returns `{ position, heights, minHeightInches, maxHeightInches,
defaultHeightInches }`, or `null`.

#### `resolvePosition(body, preferredPosition?)`

Returns the position string. Throws `RangeError` when the body is illegal for
the preferred position or matches no position.

#### `getAttributeGroups()`

Returns `[{ discipline, attributes: [{ name, index, discipline }] }]`.

### Ratings and tethers

#### `applyTethers(ratings, { heightInches, ceilings?, body? })`

Clamps to ceilings, enforces every tether rule, and returns:

```js
{ attributes: number[21], changes: [{ attribute, from, to }] }
```

#### `propagateTetherReduction(ratings, loweredIndex, heightInches)`

The downward-only cascade. Returns a new vector.

#### `editAttribute(ratings, attributeIndex, value, options)`

`options` is `{ heightInches, ceilings?, body?, locked?, admission? }`.
`locked` is a `boolean[21]`. Returns:

```js
{ accepted: true, attributes: number[21], rejection: null }
{ accepted: false, attributes: number[21],
  rejection: { kind: 'invalid'|'locked'|'ceiling'|'budget'|'linked', attribute } }
```

### Overall

#### `calculateOVR(ratings, heightInches, ceilings?)`

Returns:

```js
{
  overall,          // displayed Overall, 25..99
  detailed,         // displayed fraction; 99 only when promoted
  rawScore,         // raw best archetype score, may exceed 99
  bestScore,        // best score clamped to 25..99
  archetype,        // best archetype index
  bestArchetype,    // best clamped archetype index
  roundedScore,     // availability-rounded score
  reachable,        // rawScore <= 99
  isComplete,       // core completion: reachable and roundedScore >= 99
  isPromoted,       // displayed 99
  headroom,         // points to 99, 0 at 99, null past the line
  raisable,         // boolean[21] when the promotion scan ran, else null
}
```

Without `ceilings`, the result has no promotion and `isComplete` is false.

#### `raisableAttributes(ratings, heightInches, ceilings, preComplete?)`

Returns `boolean[21]`: would a single +1 be accepted by `editAttribute`?

### Cap breakers

#### `getCapBreakerLadders(ratings, heightInches, ceilings?, { startFrom })`

Returns `{ archetype, ladders: number[21][5] }`.

#### `computeLadderGains(archetypeWeightRow, attributeIndex, start, limit)`

Raw five-rung step function.

#### `breakerGainMultiplier(rating)`

The gain multiplier at a rating.

### Read-only data accessors

These expose tables the engine already owns. They do not change any rule or
calculation; solvers use them to build exact option tables and score bounds.

#### `getTetherRules(heightInches)`

Returns the tether rule array for a height. Throws `RangeError` for an unknown
height.

#### `getArchetypeWeights(heightInches)`

Returns the 15 archetype weight rows (21 weights each) for a height.

#### `getScoringData(heightInches)`

Returns `{ weightCurves, weightedAverageOrder, calibration, archetypeWeights }`
for a height.

### Badges

#### `getBadgeUnlocks(ratings, heightInches)`

Returns every badge in the height window with at least one tier unlocked:

```js
{ badgeId, name, description, category, tier, bestTier, requirements,
  tokenCost, numTiersUnlocked, tiers }
```

#### `getBadgeCatalog()`

Every badge with its height window and raw tier rules.

#### `getBadgeTokenCost(badge, tier, heightInches)`

Cumulative cost from bronze through `tier`, or `null`.

#### `countBadgesByDiscipline(ratings, heightInches)`

`number[6]` in discipline order.

#### `getBadgeNextSteps(ratings, heightInches, limit = 5)`

Single-attribute upgrades that would unlock another tier, cheapest first.

#### `requirementsMet(requirements, ratings)`

Evaluates one requirement chain.

### Tokens and slots

#### `getBadgeTokens(ratings, heightInches, position)`

`number[6]` tokens in discipline order.

#### `allocateBadgeSlots(tokens, badgeCounts?)`

Full 20-slot pool allocation; sums to 20 or all zero.

#### `getAvailableBadgeSlots(tokens, badgeCounts?)`

Live display slots; each in `[0, min(count, maximum)]`, never topped up.

### Validation

#### `validateBuild({ position?, body, attributes, requireOverall99? })`

Returns:

```js
{ valid, isLegal, hits99, issues, warnings, position, caps, attributes,
  tetherChanges, rawSatisfiesTethers, overall, badges, badgeCounts }
```

`isLegal` covers body, rating, tether and 100-point budget validity. `valid`
also requires a complete 99 unless `requireOverall99` is `false`.

#### `evaluateBuild(build)`

`validateBuild({ ...build, requireOverall99: false })`.

## Data

The engine needs five JSON tables. Each is plain JSON and contains its own
`attributeOrder` or equivalent.

| File | Contents |
|---|---|
| `data/badges.json` | 53 badges, 4 tiers, requirement rows and per-tier token costs |
| `data/body_caps.json` | legal bodies per position and 9,485 ceiling rows |
| `data/tethers.json` | tether rules per height |
| `data/ovr_weights.json` | weight curves, 15 archetypes per height, calibration |
| `data/token_tables.json` | run-length encoded token curves per position and height |

## Tests

```bash
cd 2k27-myplayer-engine
npm test
```

`test/unit.test.js` covers the small rules: floor build, tether, badge
threshold, 99 line, 98 band, cap-breaker multipliers, slots, cumulative token
cost, locks, body windows and malformed ratings.

`test/truth.test.js` replays the frozen dataset in `truth/`: 6,040 valid builds,
94 invalid cases and 322 edits. The dataset is the expected-output oracle and
does not need any other implementation to run.

## Deliberate limitations

* badge **allocation** (which badges to equip, synergy/fuse pairing) is not
  modelled;
* animations and takeovers are outside the engine;
* share codes and build names are outside the engine;
* `allocateBadgeSlots` deliberately fills the whole 20-slot pool, which can
  concentrate slots on sparse builds; use `getAvailableBadgeSlots` for a live
  display figure.
