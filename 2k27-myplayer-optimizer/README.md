# 2k27-myplayer-optimizer

The reverse solver for the MyPLAYER builder. It takes a desired body range,
desired attribute goals and a cap-breaker count, then searches backwards through
the engine for the cheapest complete 99 OVR builds that contain those attributes.

It owns no game maths. Every ceiling, tether closure, Overall score and
cap-breaker ladder comes from [`../2k27-myplayer-engine/`](../2k27-myplayer-engine/).
Nothing in the engine is modified.

`solveReverse` is the only solver in the package.

## Quick start

Browser / any runtime (the engine is injected):

```js
import { createEngine } from '../2k27-myplayer-engine/index.js';
import { createOptimizer } from './2k27-myplayer-optimizer/index.js';

const engine = createEngine({ badges, bodyCaps, tethers, ovrWeights, tokenTables });
const optimizer = createOptimizer({ engine });

const result = optimizer.solveReverse({
  position: 'PG',
  height: { minInches: 75, maxInches: 75 },
  breakers: 7,
  goals: [
    { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
    { attribute: 'Ball Handle', mode: 'exact', value: 95 },
    { attribute: 'Steal', mode: 'atLeast', value: 94 },
  ],
  limit: 3,
});

console.log(result.status, result.best.ovr.overall); // feasible 99
console.log(result.best.cost);                         // { baseTotal, breakersUsed }
```

Node (the engine tables are loaded for you):

```js
import optimizer from './2k27-myplayer-optimizer/node.js';
```

The result's `best.build` is exactly the object the planner store accepts:

```js
store.loadBuild(result.best.build);
```

## Reverse solver (`solveReverse`)

`solveReverse` answers: given desired attributes, badges and a cap-breaker
budget, return the **cheapest** valid 99 OVR builds. Cost is the total base
rating `Σ ratings`, then the number of cap breakers used.

```js
const result = optimizer.solveReverse({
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
  badges: [{ badgeId: 35, tier: 'gold' }],   // Glove gold: Steal >= 93
  thresholds: [                              // pluggable takeover/animation hook
    {
      id: 'takeover-x',
      kind: 'takeover',
      requirements: [
        { attribute: 'Three-Point Shot', minimum: 92, operatorToNext: 'AND' },
        { attribute: 'Ball Handle', minimum: 85, operatorToNext: 'AND' },
      ],
    },
  ],
  limit: 3,
});

console.log(result.best.cost); // { baseTotal, breakersUsed }
```

### Request

| Field | Meaning |
|---|---|
| `position` | One of the engine positions, or `null` to search every legal position and auto-pick the position with the best badge slots/tokens. Defaults to `'PG'` when omitted. |
| `height` | `{ minInches, maxInches }`, an integer, or `null` for the full legal range. |
| `weight` | `{ minPounds, maxPounds }`, an integer, or `null`. Requires a height. |
| `wingspan` | `{ minInches, maxInches }`, an integer, or `null`. Requires a height. |
| `breakers` | Earned cap breakers, `0..28`. Default `0`. |
| `goals` | `[{ attribute, mode, value }]` with `mode` in `atLeast` / `exact` / `atMost`. |
| `badges` | `[{ badgeId, tier }]` or `[{ name, tier }]`. Badge tiers are checked on the **effective** (post-breaker) vector. |
| `thresholds` | `[{ id, kind, requirements }]` using the same `AND`/`OR` requirement-chain shape as badges. Empty requirements are always true. |
| `limit` | Number of distinct builds to return, `1..50` (default `5`). |
| `bodyPreference` | `'closestToMidpoint'` (default), `'shortest'` or `'tallest'`. |

Any axis set to `null` searches its whole legal window. With a `null` height,
`weight` and `wingspan` must also be `null`.

### Options

| Option | Default | Meaning |
|---|---:|---|
| `beamWidth` | `50` | Width of the beam over the constrained attributes. `0` runs the exact branch-and-bound. When omitted, the beam starts at `50` and widens through `150` and `500` if a truncated beam finds nothing. |
| `maxArchetypes` | `15` | Top archetypes by maximum possible score to search. `15` searches all. |
| `maxBodies` | `8` | Candidate bodies evaluated. |
| `maxNodes` | `5000000` | Total search-node budget. |
| `timeBudgetMs` | `30000` | Wall-clock budget (30 seconds). |
| `maxCombinations` | `64` | Cap on badge/threshold DNF combinations. |
| `thresholdEvaluator` | `null` | Optional `(effective, context) => boolean` callback for custom takeover/animation rules. |

### Result

```js
{
  status,        // 'optimal' | 'feasible' | 'infeasible'
  quality,       // 'exhaustive' | 'bounded'
  builds: [{
    build,       // loadBuild-ready { position, body, ratings, rungGains, breakerBudget }
    effective,   // number[21] after the breaker overlay
    ovr,         // overall, rawScore, roundedScore, isComplete, isPromoted, headroom
    cost,        // { baseTotal, breakersUsed }
    goals,       // per-goal base, effective, fromBreakers, met
    badges,      // desired badge tiers with met + requirements
    thresholds,  // desired thresholds with met
    unlockedBadges,
    badgeSummary,// base-build tokens, tokenTotal, liveSlots, liveSlotTotal, allocatedSlots, baseBadgeCounts
    positions,   // cross-position badge comparison for this exact body + base ratings
    validation,  // { isLegal, hits99, issues }
  }],
  best,          // builds[0] or null
  diagnostics,   // quality, reason, suggestions, minBreakersNeeded, boundedBy, attempts, counters, elapsedMs
}
```

### Cross-position badge comparison (`src/reverse/positions.js`)

In the engine, ceilings, tethers, Overall scores, cap-breaker ladders and
unlocked badge tiers depend only on body dimensions and ratings, whereas badge
tokens and badge slots also depend on position. Every returned build is
therefore evaluated across every position that legally accepts its exact body
and base ratings:

* `badgeSummary` reports the active position's `tokens`, `tokenTotal`,
  `liveSlots`, `liveSlotTotal`, `allocatedSlots`, `allocatedSlotTotal` and
  `baseBadgeCounts`.
* `positions` reports `current`, `requested`, `best`, `bestPositions`,
  `legalCount`, `hasBetterPosition`, `hasDisciplineTradeoffs`,
  `hasDifferences`, and a best-first `options` array with per-position totals
  and per-discipline `liveSlotDelta` / `tokenDelta` relative to `current`.
* Legal positions are ranked by `liveSlotTotal` descending, then `tokenTotal`
  descending, keeping `requested` ahead on an exact total tie.
* When `position` is `null` (**Any**), body enumeration searches the union of
  legal bodies across all positions and each returned build automatically sets
  `build.position` to `positions.best`. When a specific `position` is
  requested, `build.position` stays at that position while `positions` flags
  any legal position that earns more slots, more tokens or discipline gains.

`diagnostics.boundedBy` lists what capped the search (`beam`, `time-budget`,
`node-budget`, `archetypes`, `combinations`, `bodies`) and `diagnostics.attempts`
logs each beam width that was tried. `diagnostics.minBreakersNeeded` is set when
the requested cap-breaker count is too low and a higher count is reachable.

### How it works

1. **Option tables.** For each body and archetype, every attribute gets a list
   of `(baseRating, rungCount, effectiveRating)` options. The rung count is the
   minimum needed to satisfy that attribute's effective requirement, so the
   non-linear ladder jumps are baked in and no rung is wasted.
2. **Badge/threshold DNF.** Each requirement chain is converted into a small
   set of effective-rating lower-bound vectors. Badges are checked against
   their height window and tier requirements.
3. **Tether-aware search.** The constrained attributes are searched with
   tether domain propagation, score bounds, a fractional-knapsack lower bound
   on the base total, and a budget-constrained score upper bound. The
   unconstrained board is completed by a tether-aware, gain-ranked saturation
   pass that keeps the rest of the board as lean as the 99 rule allows.
4. **Exact verification.** Every accepted build is re-checked through
   `applyTethers`, `calculateOVR`, `getCapBreakerLadders`, the effective
   overlay, goals, badges, thresholds and `validateBuild`. Invalid builds are
   never returned.
5. **Ranking.** Builds are deduped by body + base vector and ranked by
   `baseTotal`, then `breakersUsed`, then `liveSlotTotal` descending, then
   `tokenTotal` descending, then deterministic tie-breakers.

The default beam mode is fast in the browser and reports `quality: 'bounded'`.
When a beam is truncated and finds nothing, the solver automatically retries at
wider beams (`150`, `500`) before giving up, so tight goal sets are not missed
by the narrow default beam. Explicitly passing `beamWidth` disables that
widening and runs exactly the width you request. Set `beamWidth: 0` for the
exhaustive branch-and-bound; it reports `quality: 'exhaustive'` when it
finishes without hitting a budget.

## Goal modes

Goals are evaluated on the **effective** vector, after the post-99 breaker
overlay.

| Mode | Meaning |
|---|---|
| `atLeast` | effective rating `>= value` |
| `exact` | effective rating `== value`; breakers are used to land exactly |
| `atMost` | base and effective rating `<= value`; no breakers are spent on the attribute |

## Body candidates

Height fixes the score surface and the tether rules. Weight and wingspan only
change ceilings, so:

* sample a deterministic set of weights and spans per legal height;
* deduplicate identical ceiling vectors;
* drop bodies dominated by a componentwise-greater ceiling vector;
* drop bodies that cannot host a goal;
* rank the survivors and cap the fully evaluated set.

## Infeasible and bounded results

When no valid build is found, `builds` is empty, `best` is `null`, and
`diagnostics` carries the reason and a suggestion:

* `target-above-ceiling` — no legal body can reach a target.
* `tether-conflict` — a tether forces an at-most attribute over its cap.
* `badge-unavailable` — a requested badge's height window excludes every body.
* `threshold-unavailable` — a threshold requirement chain is unsatisfiable.
* `no-legal-body` — the requested body range has no legal body.
* `needs-more-breakers` — no build exists with the requested breakers, but a
  higher count works. `diagnostics.minBreakersNeeded` reports the smallest
  count the probe found.
* `time-budget` — the wall-clock budget ran out before a valid build was found.
* `node-budget` — the node budget ran out before a valid build was found.
* `search-coverage` — the beam/archetype/body caps left no valid build and
  more breakers did not help; narrow the body range or relax targets.
* `no-valid-build` — the search completed without finding a valid build.

`quality: 'bounded'` means a budget, beam or archetype/body cap stopped the
search; `quality: 'exhaustive'` means the search finished without hitting one.
Beam truncation no longer reports `time-budget`, so an infeasible request is
never mislabelled as a timeout.

## Performance

* A representative request usually solves in a few seconds in Node.
* `maxBodies` (default `8`), `maxArchetypes`, `maxNodes` and `timeBudgetMs`
  bound the search. The default wall-clock budget is **30 seconds**, which
  gives wide body/archetype searches room to finish.
* Requests are deterministic: identical requests, and goal lists in any order,
  produce identical builds.

## CLI

```bash
node tools/optimize.mjs request.json
cat request.json | node tools/optimize.mjs
```

The CLI runs `solveReverse` and writes the result JSON to stdout.

## Tests

```bash
node --test test/contract.test.mjs test/focus.test.mjs test/request.test.mjs test/solver.test.mjs tests/reverse-solver.test.mjs tests/position-badges.test.mjs
# or: npm test
```

* `request.test.mjs` — normalisation and validation of body ranges, goals,
  badges, thresholds and defaults.
* `solver.test.mjs` — the example request, goal modes, infeasible diagnostics,
  ranges, determinism, budget bounds and the single-solver public API.
* `focus.test.mjs` — desired attributes met with a lean remainder, top-K cost
  ranking, unreachable goals and determinism.
* `contract.test.mjs` — every returned build is engine-legal and complete,
  breaker arrays are valid, and the planner store round-trips the effective
  vector and OVR exactly.
* `tests/reverse-solver.test.mjs` — non-linear cap-breaker financing, tether
  cascades, badges on the effective vector, exact and at-most goals, top-K
  ranking, determinism, the pluggable threshold hook, infeasible diagnostics,
  exhaustive mode and the browser budget.
* `tests/position-badges.test.mjs` — `position: null` (Any) request
  normalisation and body union enumeration, cross-position badge slot/token
  evaluation (`evaluateBuildPositions`), discipline trade-off reporting,
  equal-cost badge tie-breaking and store round-trips when applying a better
  position.

## Deliberate limitations

* The default beam mode reports `quality: 'bounded'`. It widens automatically
  from `50` through `150` and `500` when a narrow beam finds nothing; set
  `beamWidth: 0` explicitly for the exhaustive branch-and-bound.
* Takeovers and animations have no engine data yet. They can be supplied through
  the declarative `thresholds` hook or a `thresholdEvaluator` callback.
* Badge-tier goals are supported on the effective vector, and cross-position
  badge slots/tokens are evaluated on every returned build (auto-selected for
  `position: null` and used as an equal-cost tie-breaker), while total base
  rating remains the primary cost objective.
* The GUI runs the solve synchronously on the main thread, so the Optimize
  spinner is marked busy before the solve starts and the browser repaints once
  the solve returns. A Web Worker is a later pass for keeping the animation
  smooth during very long searches.
