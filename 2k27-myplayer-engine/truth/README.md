# Truth dataset

The files here are the frozen expected-output oracle for the engine. They were
generated once and are checked into the repository; normal development does not
need any other implementation to run the tests.

```bash
node test/truth.test.js
```

## Files

| File | Cases | Purpose |
|---|---:|---|
| `builds.json` | 6,040 | Valid builds with every derived value |
| `invalid.json` | 94 | Rejected bodies, over-budget spreads and malformed ratings |
| `edits.json` | 322 | Single-attribute edits, including refusals |

## Coverage

`builds.json` stores its coverage summary in the `coverage` field:

* every Overall value from 25 to 99, each with at least ten examples;
* all five positions and every legal height;
* all 15 archetypes, each with at least twenty examples;
* every badge and every reachable badge tier (212 badge/tier combinations);
* every tether rule that can physically fire (1,483 of 1,543 rules; the other
  60 can never fire because the target ceiling is too close to the source
  floor).

## `builds.json`

```jsonc
{
  "schemaVersion": 1,
  "engineVersion": "1.0.0",
  "seed": 20261106,
  "count": 6040,
  "attributeOrder": ["Close Shot", "..."],
  "positions": ["PG", "SG", "SF", "PF", "C"],
  "disciplines": ["Finishing", "Shooting", "Playmaking", "Defense", "Rebounding", "Physicals"],
  "ratingFloor": 25,
  "ratingCeiling": 99,
  "coverage": {
    "positions": { "PG": 1200 },
    "heights": { "75": 220 },
    "overall": { "25": 20, "99": 10 },
    "archetypes": { "0": 30 },
    "badges": { "17:bronze": 12 },
    "profiles": { "random-mid": 900 },
    "tetherRules": { "total": 1483, "exercised": 1483, "structurallyUnfireable": 60, "missing": [] },
    "unreachableBadgeTiers": []
  },
  "cases": [{
    "id": "build-00001",
    "profile": "random-mid",
    "position": "PG",
    "body": { "heightInches": 75, "weightPounds": 198, "wingspanInches": 78 },
    "ratings": [25, "..."],
    "expected": {
      "ceilings": [99, "..."],
      "tethered": [25, "..."],
      "deltas": [[5, 25, 75]],
      "overall": {
        "overall": 45,
        "detailed": 45.0,
        "rawScore": 45.0,
        "archetype": 6,
        "coreComplete": false,
        "reachable": true,
        "headroom": 54
      },
      "raisable": [true, false, "..."],
      "badges": [[17, "bronze", 1]],
      "tokens": [0, 0, 0, 0, 0, 0],
      "counts": [0, 0, 0, 0, 0, 0],
      "slots": [0, 0, 0, 0, 0, 0],
      "ladders": { "archetype": 6, "rungs": [[0, 0, 0, 0, 0], "..."] }
    }
  }]
}
```

* `ratings` is the raw input; every value is an integer in `25..ceiling`.
* `tethered` is the legal vector after clamping and tether closure.
* `deltas` is `[attributeIndex, from, to]` for every changed attribute.
* `overall.rawScore` is the best raw archetype score; it may be below or above 99.
* `overall.coreComplete` is the core completion flag, before the displayed 99
  promotion.
* `badges` is `[badgeId, tier, tokenCost]`; `tokenCost` is cumulative from bronze
  through the unlocked tier.
* `ladders.rungs` is 21 rows of 5 cap-breaker gains.

## `invalid.json`

```jsonc
{
  "schemaVersion": 1,
  "seed": 20261106,
  "count": 94,
  "cases": [{
    "id": "invalid-0001",
    "kind": "illegal-body" | "budget" | "non-integer-rating",
    "reason": "weight-too-high",
    "position": "PG",
    "body": { "heightInches": 75, "weightPounds": 226, "wingspanInches": 78 },
    "ratings": [25, "..."],
    "expected": {
      "capsLegal": false,
      "oracle": "null" | "accepted-false" | "throws-RangeError",
      "rejectionKind": "budget",
      "validationLegal": false
    }
  }]
}
```

The test asserts the rejection class, not a prose message: illegal bodies must
return `getCaps().legal === false`, over-budget vectors must fail
`validateBuild` with a build-budget issue, and a fractional rating must make
`calculateOVR` throw `RangeError` while `validateBuild` reports it without
throwing.

## `edits.json`

```jsonc
{
  "schemaVersion": 1,
  "seed": 20261106,
  "count": 322,
  "cases": [{
    "id": "edit-0001",
    "position": "PG",
    "body": { "heightInches": 75, "weightPounds": 198, "wingspanInches": 78 },
    "ratings": [25, "..."],
    "attributeIndex": 6,
    "value": 85,
    "locked": [],
    "expected": {
      "accepted": true,
      "rejection": null,
      "attributes": [25, "..."],
      "deltas": [[5, 25, 75]]
    }
  }]
}
```

`ratings` is the legal base vector the edit starts from. `locked` is a list of
attribute indices. On a refusal, `attributes` is `null` and `deltas` is empty.

## Regeneration

The dataset is deterministic for its seed and is not regenerated during normal
test runs. If the engine contract changes deliberately, regenerate it and
update the expected values together; never edit a single case by hand to make a
failing test pass.
