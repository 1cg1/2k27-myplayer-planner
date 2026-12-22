# 2k27-myplayer-optimizer

The reverse solver for the MyPLAYER builder. It takes a desired body range,
desired attribute goals and a cap-breaker count, then searches backwards through
the engine for the best complete 99 OVR build that contains those attributes.

It owns no game maths. Every ceiling, tether closure, Overall score and
cap-breaker ladder comes from [`../2k27-myplayer-engine/`](../2k27-myplayer-engine/).
Nothing in the engine is modified.

## Quick start

Browser / any runtime (the engine is injected):

```js
import { createEngine } from '../2k27-myplayer-engine/index.js';
import { createOptimizer } from './2k27-myplayer-optimizer/index.js';

const engine = createEngine({ badges, bodyCaps, tethers, ovrWeights, tokenTables });
const optimizer = createOptimizer({ engine });

const result = optimizer.solve({
  position: 'PG',
  height: { minInches: 75, maxInches: 75 },
  breakers: 7,
  goals: [
    { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
    { attribute: 'Ball Handle', mode: 'exact', value: 95 },
    { attribute: 'Steal', mode: 'atLeast', value: 94 },
  ],
});

console.log(result.status, result.ovr.overall); // optimal 99
```

Node (the engine tables are loaded for you):

```js
import optimizer from './2k27-myplayer-optimizer/node.js';
```

The result's `build` is exactly the object the planner store accepts:

```js
store.loadBuild(result.build);
```

## Reverse solver (`solveReverse`)

`solveReverse` answers the opposite question: given desired attributes, badges
and a cap-breaker budget, return the **cheapest** valid 99 OVR builds. Cost is
the total base rating `Σ ratings`, then the number of cap breakers used.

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

The body, breakers and attribute goals use the same shape as `solve`. In
addition:

| Field | Meaning |
|---|---|
| `badges` | `[{ badgeId, tier }]` or `[{ name, tier }]`. Badge tiers are checked on the **effective** (post-breaker) vector. |
| `thresholds` | `[{ id, kind, requirements }]` using the same `AND`/`OR` requirement-chain shape as badges. Empty requirements are always true. |
| `limit` | Number of distinct builds to return, `1..50` (default `5`). |

### Options

| Option | Default | Meaning |
|---|---:|---|
| `beamWidth` | `50` | Width of the beam over the constrained attributes. `0` runs the exact branch-and-bound. |
| `maxArchetypes` | `3` | Top archetypes by maximum possible score to search. `15` searches all. |
| `maxBodies` | `8` | Candidate bodies evaluated. |
| `maxNodes` | `200000` | Total search-node budget. |
| `timeBudgetMs` | `1500` | Wall-clock budget. |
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
    validation,  // { isLegal, hits99, issues }
  }],
  best,          // builds[0] or null
  diagnostics,   // quality, reason, suggestions, counters, elapsedMs
}
```

### How it works

1. **Seed.** The existing heuristic solver runs first and its result is
   re-validated through the same forward-builder checks. This gives the exact
   search a real upper bound.
2. **Option tables.** For each body and archetype, every attribute gets a list
   of `(baseRating, rungCount, effectiveRating)` options. The rung count is the
   minimum needed to satisfy that attribute's effective requirement, so the
   non-linear ladder jumps are baked in and no rung is wasted.
3. **Badge/threshold DNF.** Each requirement chain is converted into a small
   set of effective-rating lower-bound vectors. Badges are checked against
   their height window and tier requirements.
4. **Tether-aware search.** The constrained attributes are searched with
   tether domain propagation, score bounds, a fractional-knapsack lower bound
   on the base total, and a budget-constrained score upper bound. The
   unconstrained board is completed by the existing tether-aware `focus` fill.
5. **Exact verification.** Every accepted build is re-checked through
   `applyTethers`, `calculateOVR`, `getCapBreakerLadders`, the effective
   overlay, goals, badges, thresholds and `validateBuild`. Invalid builds are
   never returned.
6. **Ranking.** Builds are deduped by body + base vector and ranked by
   `baseTotal`, then `breakersUsed`, then deterministic tie-breakers.

The default beam mode is fast in the browser and reports `quality: 'bounded'`.
Set `beamWidth: 0` and `maxArchetypes: 15` for the exhaustive branch-and-bound;
it reports `quality: 'exhaustive'` when it finishes without hitting a budget.

## Request

```js
{
  position: 'PG',                         // required, one of the engine positions
  height: { minInches: 75, maxInches: 77 },   // or a number, or null for the full range
  weight: { minPounds: 190, maxPounds: 220 }, // optional; requires a height
  wingspan: { minInches: 76, maxInches: 80 }, // optional; requires a height
  // Any axis set to null searches its whole legal window. The planner GUI's
  // "Any" axis sends null; with a null height, weight and wingspan must be null.
  breakers: 7,                            // earned cap breakers, 0..28
  goals: [
    { attribute: 'Three-Point Shot', mode: 'atLeast', value: 95 },
    { attribute: 'Ball Handle', mode: 'exact', value: 95 },
    { attribute: 'Standing Dunk', mode: 'atMost', value: 45 },
  ],
  fill: 'balanced',                       // 'balanced' | 'total' | 'priorities' | 'focus'
  priorities: { Defense: 1.5 },           // only for the priorities fill
  breakerPolicy: 'useAll',                // 'useAll' | 'minimal'
  bodyPreference: 'closestToMidpoint',    // 'shortest' | 'tallest'
  allowGoalOvershoot: false,              // ignored by the focus fill
}
```

### Goal modes

Goals are evaluated on the **effective** vector, after the post-99 breaker
overlay.

| Mode | Meaning | Fill behaviour |
|---|---|---|
| `atLeast` | effective rating `>= value` | hard minimum; the filler prefers not to push past the target, so spare budget goes elsewhere |
| `exact` | effective rating `== value` | hard minimum and cap; breakers are used to land exactly |
| `atMost` | base and effective rating `<= value` | hard cap; no breakers are spent on the attribute |

An `atLeast` soft cap is relaxed only when the rest of the body cannot reach 99
without spending there, and the result reports `overshoot: true`.

Under the `focus` fill the soft cap does not exist: an `atLeast` target is a
floor and the solver raises the attribute as far as the 99 budget allows, up to
its body ceiling. `exact` and `atMost` keep their hard meaning.

### Fill policies

| Policy | What it does |
|---|---|
| `balanced` | Water-fill the base to a uniform level, then saturate the discrete remainder. Maximises the lowest attributes first. This is the API default. |
| `total` | Take the cheapest marginal point first using a pre-computed cost table. Maximises the sum of effective ratings. |
| `priorities` | Same as total, with per-attribute or per-discipline weights from `priorities`. |
| `focus` | Spend the budget on the desired attributes first and keep the rest of the board as lean as the rules allow. See below. The planner GUI defaults to this policy. |

### The focus policy

`focus` answers "I want these attributes maxed, everything else as low as
possible". The 99 promotion requires a *saturated* build — the engine refuses any
raise that would push the raw score past 99, so the leftover budget cannot be
avoided, only minimised. Focus therefore works in three phases:

1. **Independent max.** Each desired attribute is raised to its own body ceiling,
   in engine attribute order, using a binary search on the accepted value (the
   engine's `editAttribute` is monotone in the requested value, so the search is
   exact). If every desired attribute reaches its ceiling, that is the answer.
2. **Levelling fallback.** If the budget cannot hold every ceiling, the desired
   set is solved again from the closed lower bounds by giving the lowest desired
   attribute the next point, so the wanted attributes end as even as the budget
   allows.
3. **Forced remainder.** The rest of the board is saturated by *highest* score
   gain per point, which needs the fewest points for the score the 99 rule
   forces and therefore leaves the most attributes at the floor.

The result reports which strategy was used (`focus.strategy`, `focus.levelSteps`)
and, per desired attribute, the value reached, its body ceiling and whether the
ceiling or the score budget stopped it (`focus.goals[].kind` =
`ceiling` | `budget` | `target`).

Focus ignores `priorities` and `allowGoalOvershoot`, and it is the only policy
that spends spare cap breakers on the desired attributes before touching the
rest of the board. An unreachable target is reported with its real maximum rather
than lowered silently.

### Breaker policies

| Policy | What it does |
|---|---|
| `useAll` (default) | Spend the breakers needed to make the goals fit, then convert expensive base points into breaker points and refill the freed budget. Extra rungs are distributed at the end. |
| `minimal` | Spend only the rungs required to reach the goals. Spare breakers are left untouched. |

## Result

```js
{
  status,        // 'optimal' | 'feasible' | 'partial' | 'infeasible'
  quality,       // 'exhaustive' | 'bounded'
  policy,        // the fill policy that produced this result
  build,         // { position, body, ratings, rungGains, breakerBudget } | null
  effective,     // number[21] after breakers
  goals,         // [{ attribute, mode, target, achieved, effective, ceiling, base,
                 //    fromBreakers, met }]
  ovr,           // { overall, rawScore, roundedScore, isComplete, isPromoted, headroom }
  breakers,      // { used, remaining, byAttribute }
  alternatives,  // up to 3 other bodies, each with a loadBuild-ready build
  focus,         // null, or { strategy, levelSteps, capped, goals } for the focus fill
  diagnostics,
}
```

A partial build shows the **base** vector with no breaker overlay: cap breakers
only apply after the build reaches 99 OVR, which is exactly what the planner
store enforces. A partial result's `breakers.used` is therefore 0, and the
diagnostics explain what is missing.

`diagnostics` carries the concrete reason for a partial or infeasible result:

* `target-above-ceiling` — no legal body can reach a target; includes the
  maximum ceiling found.
* `over-budget` — the goals cost more than the 99 line; suggests the number of
  breakers needed.
* `tether-conflict` — a tether forces an at-most attribute above its cap.
* `cannot-reach-99` — the caps leave too little room for the filler.
* `goal-miss` — the closest build and the goals it still misses.

The closest miss is always trimmed back to a **legal** reachable vector, so the
optimizer never hands the store an over-budget build.

## How it works

### 1. A 99 build is a maximal spread

The engine promotes a reachable build to 99 when no single legal `+1` can be
accepted. The optimizer therefore does not try to hit an exact score: it builds
a tether-closed lower-bound vector and fills until the engine refuses every
remaining raise.

### 2. Body candidates

Height fixes the score surface and the tether rules. Weight and wingspan only
change ceilings, so:

* sample a deterministic set of weights and spans per legal height;
* deduplicate identical ceiling vectors;
* drop bodies dominated by a componentwise-greater ceiling vector;
* drop bodies that cannot host a goal;
* rank the survivors and cap the fully evaluated set.

### 3. Goal bounds and feasibility

`atLeast`/`exact` goals become lower bounds; `exact` and `atMost` also become
hard upper bounds. The lower bounds are closed through `applyTethers`. If the
closed score is under 99, the goals fit the budget. If a tether pushes an
at-most attribute above its cap, the body is infeasible.

### 4. Breaker financing

When the goal bounds are over the 99 line, the solver lowers an expensive goal
and restores its effective rating with rungs. It tries each goal and each
reduction depth, reads the exact ladder from the engine *after* lowering (a
breaker at a ceiling has zero gain), and picks the move with the most score
saved per rung. This repeats until the closure fits or the breaker budget is
exhausted.

### 5. Fill and verify

* `balanced` binary-searches the highest uniform level whose closed vector is
  still reachable, then saturates one point at a time.
* `total`/`priorities` take the cheapest marginal point first.
* `focus` raises the desired attributes to their ceilings first, falls back to
  levelling when the budget cannot hold every ceiling, then saturates the
  remainder by highest gain per point.
* Every raise goes through `editAttribute(..., { admission: { preComplete: false } })`,
  so the engine's tether closure and raw-99 refusal remain the authority.
* The final base is re-scored with ceilings; `calculateOVR(...).overall` must be
  99, and the effective vector must satisfy every goal.

### 6. Use-all compression

On the best complete body, the solver lowers an `atLeast` goal by one, adds a
rung and refills the freed budget. A move survives only when the policy score
strictly improves and every goal and the 99 OVR still verify. This is what makes
more cap breakers produce a visibly better build.

## Performance

* Balanced solves are usually a few milliseconds per body.
* The max-total marginal table costs about 50 ms per height and is cached.
* Focus costs about seven engine calls per desired attribute for the ceiling
  search, so it is close to a `total` solve per body.
* Bodies that need financing are solved only for the best few candidates.
* `maxBodies` (default 96) and `shouldAbort` bound the search. `quality` is
  `bounded` when a cap or abort stopped the exhaustive search.

Requests are deterministic: identical requests, and goal lists in any order,
produce identical builds.

## CLI

```bash
node tools/optimize.mjs request.json
cat request.json | node tools/optimize.mjs
```

Progress is written to stderr; stdout is the result JSON.

## Tests

```bash
node --test test tests
```

* `request.test.mjs` — normalisation and validation.
* `solver.test.mjs` — the example, goal modes, policies, ranges, determinism,
  abort and search bounds.
* `focus.test.mjs` — the goals-first objective, both focus strategies, the lean
  remainder, an unreachable target and determinism.
* `contract.test.mjs` — every returned build is engine-legal, complete results
  hit 99, breaker arrays are valid, and the planner store round-trips the
  effective vector and OVR exactly.
* `tests/reverse-solver.test.mjs` — non-linear cap-breaker financing beating the
  greedy focus build, tether cascades, badges on the effective vector, exact and
  at-most goals, top-K ranking, determinism, the pluggable threshold hook,
  infeasible diagnostics, exact mode and the browser budget.

## Deliberate limitations

* The default reverse-solver mode is a bounded-width beam over the constrained
  attributes; it reports `quality: 'bounded'`. Set `beamWidth: 0` and
  `maxArchetypes: 15` for the exhaustive branch-and-bound.
* Takeovers and animations have no engine data yet. They can be supplied through
  the declarative `thresholds` hook or a `thresholdEvaluator` callback.
* Badge-tier and token optimisation is not an objective for the original fill
  policies; the reverse solver supports badge-tier goals on the effective vector.
* The GUI runs the solve synchronously (after a paint frame). A Web Worker is a
  later pass for very wide body ranges.
