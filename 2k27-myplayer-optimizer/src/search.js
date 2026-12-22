/**
 * Per-body solve.
 *
 *   bounds -> tether closure -> breaker financing -> fill -> verify
 *   -> bounded overshoot repair -> optional compression
 *
 * Every hard decision is checked against the engine. The solver only uses the
 * engine's public API, so the builder rules stay in one place.
 */

import {
  MAX_COMPRESSION_MOVES,
  MAX_FINANCING_ITERATIONS,
} from './constants.js';
import {
  compareFocusKeys,
  focusKey,
  levelGoals,
  raiseGoalsToCeiling,
} from './focus.js';
import {
  closeLower, deriveBounds, overallOf, scoreOf,
} from './bounds.js';
import {
  distributeRungs,
  effectiveFor,
  effectiveVector,
  gainFor,
  laddersFor,
  planFinancing,
  repairCounts,
  totalRungs,
} from './breakers.js';
import { fillBuild } from './fill.js';

const sum = (values) => values.reduce((total, value) => total + value, 0);
const zeros = (engine) => engine.ATTRIBUTES.map(() => 0);

function goalStatuses(engine, base, ceilings, ladders, counts, goals) {
  return goals.map((goal) => {
    const index = goal.index;
    const count = counts[index] ?? 0;
    const effective = effectiveFor(base[index], ceilings[index], ladders[index], count);
    const met = goal.mode === 'atMost'
      ? base[index] <= goal.value
      : goal.mode === 'exact'
        ? effective === goal.value
        : effective >= goal.value;

    return {
      attribute: goal.attribute,
      index,
      mode: goal.mode,
      target: goal.value,
      achieved: goal.mode === 'atMost' ? base[index] : effective,
      effective,
      ceiling: ceilings[index],
      base: base[index],
      fromBreakers: gainFor(ladders[index], count),
      met,
    };
  });
}

function policyKey(engine, effective, policy, priorities, goals = []) {
  const total = sum(effective);
  const minimum = Math.min(...effective);

  if (policy === 'focus') return focusKey(engine, { effective, goals });

  if (policy === 'balanced') {
    const sorted = effective.slice().sort((left, right) => left - right);
    return { sorted, value: sorted[0], min: minimum, sum: total };
  }

  if (policy === 'priorities') {
    const value = effective.reduce(
      (running, rating, index) => running + rating * (priorities?.[index] ?? 1),
      0,
    );
    return { value, min: minimum, sum: total };
  }

  return { value: total, min: minimum, sum: total };
}

function compareSorted(left, right) {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index++) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

/** Positive when `left` is the better result for the chosen policy. */
export function compareResults(left, right, policy) {
  if (left.complete !== right.complete) return left.complete ? 1 : -1;
  if (left.goalsMet !== right.goalsMet) return left.goalsMet - right.goalsMet;
  if (left.ovr.overall !== right.ovr.overall) return left.ovr.overall - right.ovr.overall;

  if (policy === 'balanced') {
    const sorted = compareSorted(left.policyKey.sorted, right.policyKey.sorted);
    if (sorted !== 0) return sorted;
  } else if (policy === 'focus') {
    const focus = compareFocusKeys(left.policyKey, right.policyKey);
    if (focus !== 0) return focus;
  } else if (left.policyKey.value !== right.policyKey.value) {
    return left.policyKey.value - right.policyKey.value;
  }

  if (left.policyKey.sum !== right.policyKey.sum) return left.policyKey.sum - right.policyKey.sum;
  if (left.policyKey.min !== right.policyKey.min) return left.policyKey.min - right.policyKey.min;
  if (left.breakersUsed !== right.breakersUsed) return right.breakersUsed - left.breakersUsed;
  return right.order - left.order;
}

/**
 * Upper bound for a fill. Hard caps are always kept; at-least targets are a
 * soft cap unless the caller asks for an overshoot. A goal financed by
 * breakers keeps its lowered base.
 */
function computeFillTop({
  engine, request, ceilings, bounds, base, ladders, counts,
  allowOvershoot = false, relaxFinanced = false, focus = false,
}) {
  const top = ceilings.map((ceiling, index) => Math.min(ceiling, bounds.hardUpper[index]));

  for (const goal of request.goals) {
    const index = goal.index;
    const count = counts[index] ?? 0;
    const effective = effectiveFor(base[index], ceilings[index], ladders[index], count);

    if (goal.mode === 'atMost') {
      if (base[index] > goal.value) return null;
      top[index] = Math.min(top[index], goal.value);
      continue;
    }

    if (goal.mode === 'exact') {
      if (effective !== goal.value) return null;
      top[index] = Math.min(top[index], base[index] < goal.value ? base[index] : goal.value);
      continue;
    }

    if (effective < goal.value) return null;

    // Focus treats an at-least target as a floor: the attribute may rise all the
    // way to its body ceiling, so there is no soft cap to apply here.
    if (focus) continue;

    if (base[index] < goal.value && !relaxFinanced) {
      top[index] = Math.min(top[index], base[index]);
    } else if (!allowOvershoot) {
      top[index] = Math.min(top[index], goal.value);
    }
  }

  return top;
}

function makeResult({
  engine, request, candidate, order, base, counts, ladders, bounds,
  policy, overshoot = false, fillSteps = 0, status = null, reason = null,
  focus = null,
}) {
  const heightInches = candidate.body.heightInches;
  const ceilings = candidate.ceilings;
  const ovr = overallOf({
    engine, ratings: base, heightInches, ceilings,
  });

  // Cap breakers are a post-99 overlay. A build that did not reach 99 cannot
  // apply them in the planner store, so report the base vector instead.
  const appliedCounts = ovr.overall === engine.RATING_MAX ? counts : zeros(engine);
  const effective = effectiveVector(base, ceilings, ladders, appliedCounts);
  const goals = goalStatuses(engine, base, ceilings, ladders, appliedCounts, request.goals);
  const goalsMet = goals.filter((goal) => goal.met).length;
  const complete = goalsMet === request.goals.length && ovr.overall === engine.RATING_MAX;

  return {
    status: status ?? (complete ? 'complete' : 'partial'),
    complete,
    order,
    position: candidate.position,
    body: candidate.body,
    heightInches,
    ceilings,
    base,
    counts: appliedCounts,
    ladders,
    bounds,
    effective,
    goals,
    goalsMet,
    ovr,
    breakersUsed: totalRungs(appliedCounts),
    policyKey: policyKey(engine, effective, policy, request.priorities, request.goals),
    overshoot,
    fillSteps,
    focus,
    reason,
  };
}

function partialReason(engine, request, base, ceilings, ladders, counts, ovr) {
  const goals = goalStatuses(engine, base, ceilings, ladders, counts, request.goals);
  const missed = goals.filter((goal) => !goal.met);
  if (missed.length > 0) {
    return {
      kind: 'goal-miss',
      goals: missed.map((goal) => ({
        attribute: goal.attribute,
        mode: goal.mode,
        target: goal.target,
        achieved: goal.achieved,
      })),
    };
  }
  if (ovr.overall < engine.RATING_MAX) {
    return { kind: 'cannot-reach-99', overall: ovr.overall, rawScore: ovr.rawScore };
  }
  return { kind: 'not-complete' };
}

function finishCandidate({
  engine, request, candidate, order, closure, counts, bounds, oracle,
}) {
  const heightInches = candidate.body.heightInches;
  const ceilings = candidate.ceilings;
  const policy = request.fill;

  let ladders = laddersFor(engine, closure, heightInches, ceilings);
  let repaired = repairCounts({
    engine,
    base: closure,
    ceilings,
    ladders,
    counts,
    goals: request.goals,
    budget: request.breakers,
  });
  if (!repaired) {
    return makeResult({
      engine,
      request,
      candidate,
      order,
      base: closure,
      counts,
      ladders,
      bounds,
      policy,
      status: 'partial',
      reason: { kind: 'goals-unreachable' },
    });
  }
  counts = repaired;

  let base = closure;
  let fillStart = closure;
  let focus = null;

  if (policy === 'focus') {
    // Phase A: push every desired attribute to its own ceiling.
    const individual = raiseGoalsToCeiling(engine, {
      heightInches,
      ceilings,
      hardUpper: bounds.hardUpper,
      base: closure,
      goals: request.goals,
    });

    let chosen = { ratings: individual.ratings, steps: 0, capped: false };
    let strategy = 'independent';

    if (individual.short.length > 0) {
      // The budget cannot hold every ceiling, so fall back to levelling and
      // start again from the closed lower bounds: Phase A is order-biased.
      const levelled = levelGoals(engine, {
        heightInches,
        ceilings,
        hardUpper: bounds.hardUpper,
        base: closure,
        goals: request.goals,
      });
      chosen = { ratings: levelled.ratings, steps: levelled.steps, capped: levelled.capped };
      strategy = 'levelled';
    }

    base = chosen.ratings;
    fillStart = base;
    ladders = laddersFor(engine, base, heightInches, ceilings);

    // A raised base needs fewer rungs than the plan, so recompute the minimum.
    const minimal = repairCounts({
      engine,
      base,
      ceilings,
      ladders,
      counts: zeros(engine),
      goals: request.goals,
      budget: request.breakers,
    });
    if (!minimal) {
      return makeResult({
        engine,
        request,
        candidate,
        order,
        base,
        counts: zeros(engine),
        ladders,
        bounds,
        policy,
        status: 'partial',
        reason: { kind: 'goals-unreachable' },
      });
    }
    counts = minimal;

    focus = {
      strategy,
      levelSteps: strategy === 'levelled' ? chosen.steps : 0,
      capped: Boolean(chosen.capped),
    };
  }

  let fillTop = computeFillTop({
    engine,
    request,
    ceilings,
    bounds,
    base,
    ladders,
    counts,
    allowOvershoot: request.allowGoalOvershoot,
    focus: policy === 'focus',
  });
  if (!fillTop) {
    return makeResult({
      engine,
      request,
      candidate,
      order,
      base,
      counts,
      ladders,
      bounds,
      policy,
      status: 'partial',
      reason: { kind: 'goals-unreachable' },
    });
  }

  const fill = fillBuild({
    engine,
    heightInches,
    ceilings,
    start: fillStart,
    fillTop,
    hardUpper: bounds.hardUpper,
    policy,
    marginal: oracle.marginal,
    priorities: request.priorities,
  });

  if (fill.overBudget) {
    return makeResult({
      engine,
      request,
      candidate,
      order,
      base: fillStart,
      counts,
      ladders,
      bounds,
      policy,
      status: 'over-budget',
      reason: { kind: 'over-budget' },
    });
  }

  base = fill.ratings;
  let fillSteps = fill.steps;
  ladders = laddersFor(engine, base, heightInches, ceilings);
  repaired = repairCounts({
    engine,
    base,
    ceilings,
    ladders,
    counts,
    goals: request.goals,
    budget: request.breakers,
  });

  if (!repaired) {
    return makeResult({
      engine,
      request,
      candidate,
      order,
      base,
      counts,
      ladders,
      bounds,
      policy,
      status: 'partial',
      reason: { kind: 'goals-unreachable' },
    });
  }
  counts = repaired;

  let ovr = overallOf({
    engine, ratings: base, heightInches, ceilings,
  });
  let complete = repaired
    && goalStatuses(engine, base, ceilings, ladders, counts, request.goals)
      .every((goal) => goal.met)
    && ovr.overall === engine.RATING_MAX;

  let overshoot = false;

  // The soft at-least caps can squeeze the build below 99. Relax them, in two
  // steps: first keep financed goals frozen, then release those too. Focus has
  // no soft cap to relax, so there is nothing to retry there.
  if (!complete && repaired && policy !== 'focus') {
    for (const relaxFinanced of [false, true]) {
      const relaxedTop = computeFillTop({
        engine,
        request,
        ceilings,
        bounds,
        base,
        ladders,
        counts,
        allowOvershoot: true,
        relaxFinanced,
      });
      if (!relaxedTop) continue;

      const relaxedFill = fillBuild({
        engine,
        heightInches,
        ceilings,
        start: base,
        fillTop: relaxedTop,
        hardUpper: bounds.hardUpper,
        policy,
        marginal: oracle.marginal,
        priorities: request.priorities,
      });
      if (relaxedFill.overBudget) continue;

      const trialBase = relaxedFill.ratings;
      const trialLadders = laddersFor(engine, trialBase, heightInches, ceilings);
      const trialCounts = repairCounts({
        engine,
        base: trialBase,
        ceilings,
        ladders: trialLadders,
        counts,
        goals: request.goals,
        budget: request.breakers,
      });
      if (!trialCounts) continue;

      const trialOvr = overallOf({
        engine, ratings: trialBase, heightInches, ceilings,
      });
      const trialGoals = goalStatuses(
        engine, trialBase, ceilings, trialLadders, trialCounts, request.goals,
      );

      if (trialGoals.every((goal) => goal.met) && trialOvr.overall === engine.RATING_MAX) {
        base = trialBase;
        ladders = trialLadders;
        counts = trialCounts;
        ovr = trialOvr;
        fillSteps += relaxedFill.steps;
        overshoot = request.goals.some((goal) => (
          goal.mode === 'atLeast' && base[goal.index] > goal.value
        ));
        complete = true;
        break;
      }
    }
  }

  if (policy === 'focus') {
    // Raising a desired attribute past its target is the point of the policy,
    // not a warning, so report it against the final vector.
    overshoot = request.goals.some((goal) => (
      goal.mode === 'atLeast' && base[goal.index] > goal.value
    ));
  }

  const result = makeResult({
    engine,
    request,
    candidate,
    order,
    base,
    counts,
    ladders,
    bounds,
    policy,
    overshoot,
    fillSteps,
    status: complete ? null : 'partial',
    focus,
    reason: complete ? null : partialReason(engine, request, base, ceilings, ladders, counts, ovr),
  });

  return result;
}

/**
 * Lower ratings until the base is reachable again. Used only for the closest
 * miss when a request cannot reach 99: an over-budget vector is not a legal
 * build the player can actually use.
 */
function trimToReachable({
  engine, heightInches, ceilings, base,
}) {
  let ratings = base.slice();
  let score = scoreOf({ engine, ratings, heightInches });
  let guard = 0;

  while (score >= engine.RATING_MAX + 1 && guard < 400) {
    guard += 1;
    let best = null;
    let bestScore = score;

    for (let index = 0; index < ratings.length; index++) {
      if (ratings[index] <= engine.RATING_MIN) continue;

      const lowered = ratings.slice();
      lowered[index] -= 1;
      const cascaded = engine.propagateTetherReduction(lowered, index, heightInches);
      const closed = engine.applyTethers(cascaded, { heightInches, ceilings }).attributes;
      const nextScore = scoreOf({ engine, ratings: closed, heightInches });

      if (nextScore < bestScore) {
        bestScore = nextScore;
        best = closed;
      }
    }

    if (!best) break;
    ratings = best;
    score = bestScore;
  }

  return ratings;
}

function overBudgetResult({
  engine, request, candidate, order, closure, counts, bounds, reason,
}) {
  const heightInches = candidate.body.heightInches;
  const ceilings = candidate.ceilings;
  const base = trimToReachable({
    engine, heightInches, ceilings, base: closure,
  });
  const ladders = laddersFor(engine, base, heightInches, ceilings);
  const repaired = repairCounts({
    engine,
    base,
    ceilings,
    ladders,
    counts,
    goals: request.goals,
    budget: request.breakers,
  });

  return makeResult({
    engine,
    request,
    candidate,
    order,
    base,
    counts: repaired ?? zeros(engine),
    ladders,
    bounds,
    policy: request.fill,
    status: 'over-budget',
    reason: { ...reason, trimmed: true },
  });
}

/**
 * Build a result for one body, financing first when the goals alone are over
 * the 99 line.
 */
export function evaluateCandidate({
  engine, request, candidate, oracle, order, stats,
}) {
  const heightInches = candidate.body.heightInches;
  const ceilings = candidate.ceilings;

  const bounds = deriveBounds({
    engine,
    goals: request.goals,
    ceilings,
    overshootGoals: request.fill === 'focus',
  });
  if (!bounds.ok) {
    return {
      status: 'infeasible',
      complete: false,
      order,
      candidate,
      reason: bounds,
    };
  }

  const closed = closeLower({
    engine,
    lower: bounds.lower,
    hardUpper: bounds.hardUpper,
    heightInches,
    ceilings,
  });
  if (closed.conflict) {
    return {
      status: 'infeasible',
      complete: false,
      order,
      candidate,
      reason: {
        kind: 'tether-conflict',
        ...closed.conflict,
        changes: closed.changes,
      },
    };
  }

  let closure = closed.attributes;
  let counts = zeros(engine);
  let ladders = laddersFor(engine, closure, heightInches, ceilings);

  let repaired = repairCounts({
    engine,
    base: closure,
    ceilings,
    ladders,
    counts,
    goals: request.goals,
    budget: request.breakers,
  });
  if (!repaired) {
    return {
      status: 'infeasible',
      complete: false,
      order,
      candidate,
      reason: { kind: 'goals-unreachable' },
    };
  }
  counts = repaired;

  let iterations = 0;
  let lastScore = scoreOf({ engine, ratings: closure, heightInches });

  while (lastScore > engine.RATING_MAX) {
    if (iterations >= MAX_FINANCING_ITERATIONS || totalRungs(counts) >= request.breakers) {
      return overBudgetResult({
        engine,
        request,
        candidate,
        order,
        closure,
        counts,
        bounds,
        reason: {
          kind: 'over-budget',
          rawScore: lastScore,
          usedRungs: totalRungs(counts),
          neededRungs: totalRungs(counts) + 1,
        },
      });
    }

    const plan = planFinancing({
      engine,
      heightInches,
      ceilings,
      hardUpper: bounds.hardUpper,
      goals: request.goals,
      closure,
      counts,
      budget: request.breakers,
    });

    if (!plan) {
      return overBudgetResult({
        engine,
        request,
        candidate,
        order,
        closure,
        counts,
        bounds,
        reason: {
          kind: 'over-budget',
          rawScore: lastScore,
          usedRungs: totalRungs(counts),
          neededRungs: totalRungs(counts) + 1,
        },
      });
    }

    closure = plan.closure;
    counts = plan.counts;
    ladders = plan.ladders;
    iterations += 1;
    lastScore = scoreOf({ engine, ratings: closure, heightInches });
    if (stats) stats.financingMoves += 1;
  }

  return finishCandidate({
    engine,
    request,
    candidate,
    order,
    closure,
    counts,
    bounds,
    oracle,
  });
}

/**
 * Convert expensive base points into breaker points and refill the freed
 * budget. Only accepted moves that improve the policy key survive.
 */
export function compressResult({
  engine, request, oracle, result,
}) {
  if (!result.complete || request.breakerPolicy !== 'useAll') return result;

  const ceilings = result.ceilings;
  const heightInches = result.heightInches;
  const focus = request.fill === 'focus';
  const bounds = deriveBounds({
    engine,
    goals: request.goals,
    ceilings,
    overshootGoals: focus,
  });
  if (!bounds.ok) return result;

  let current = result;

  for (let move = 0; move < MAX_COMPRESSION_MOVES; move++) {
    let improved = null;

    for (const goal of request.goals) {
      if (goal.mode !== 'atLeast') continue;

      const index = goal.index;
      if (current.counts[index] >= engine.RUNG_COUNT) continue;
      if (current.base[index] <= engine.RATING_MIN) continue;

      let trialBase = current.base.slice();
      trialBase[index] -= 1;
      trialBase = engine.propagateTetherReduction(trialBase, index, heightInches);

      const trialLadders = laddersFor(engine, trialBase, heightInches, ceilings);
      let count = current.counts[index];
      let effective = effectiveFor(
        trialBase[index],
        ceilings[index],
        trialLadders[index],
        count,
      );

      while (
        effective < goal.value
        && count < engine.RUNG_COUNT
        && totalRungs(current.counts) + (count + 1 - current.counts[index]) <= request.breakers
      ) {
        count += 1;
        effective = effectiveFor(
          trialBase[index],
          ceilings[index],
          trialLadders[index],
          count,
        );
      }
      if (effective < goal.value) continue;

      const trialCounts = current.counts.slice();
      trialCounts[index] = count;

      const repaired = repairCounts({
        engine,
        base: trialBase,
        ceilings,
        ladders: trialLadders,
        counts: trialCounts,
        goals: request.goals,
        budget: request.breakers,
      });
      if (!repaired) continue;

      let trialTop = computeFillTop({
        engine,
        request,
        ceilings,
        bounds,
        base: trialBase,
        ladders: trialLadders,
        counts: repaired,
        allowOvershoot: current.overshoot,
        relaxFinanced: false,
        focus,
      });
      if (!trialTop) continue;
      trialTop[index] = Math.min(trialTop[index], trialBase[index]);

      const fill = fillBuild({
        engine,
        heightInches,
        ceilings,
        start: trialBase,
        fillTop: trialTop,
        hardUpper: bounds.hardUpper,
        policy: request.fill,
        marginal: oracle.marginal,
        priorities: request.priorities,
      });
      if (fill.overBudget) continue;

      const finalBase = fill.ratings;
      const finalLadders = laddersFor(engine, finalBase, heightInches, ceilings);
      const finalCounts = repairCounts({
        engine,
        base: finalBase,
        ceilings,
        ladders: finalLadders,
        counts: repaired,
        goals: request.goals,
        budget: request.breakers,
      });
      if (!finalCounts) continue;

      const candidate = makeResult({
        engine,
        request,
        candidate: { position: current.position, body: current.body, ceilings },
        order: current.order,
        base: finalBase,
        counts: finalCounts,
        ladders: finalLadders,
        bounds,
        policy: request.fill,
        overshoot: current.overshoot,
        fillSteps: current.fillSteps + fill.steps,
        focus: current.focus,
      });

      if (candidate.complete && compareResults(candidate, current, request.fill) > 0) {
        improved = candidate;
        break;
      }
    }

    if (!improved) break;
    current = improved;
  }

  return current;
}

/** Spend spare breakers on the finished result. */
export function finaliseRungs({ engine, request, result }) {
  if (!result.complete || request.breakerPolicy !== 'useAll') return result;
  if (result.breakersUsed >= request.breakers) return result;

  const counts = distributeRungs({
    engine,
    base: result.base,
    ceilings: result.ceilings,
    ladders: result.ladders,
    counts: result.counts,
    budget: request.breakers,
    goals: request.goals,
    fill: request.fill,
    priorities: request.priorities,
  });

  if (totalRungs(counts) === result.breakersUsed) return result;

  const effective = effectiveVector(result.base, result.ceilings, result.ladders, counts);
  const goals = goalStatuses(
    engine, result.base, result.ceilings, result.ladders, counts, request.goals,
  );
  if (!goals.every((goal) => goal.met)) return result;

  return {
    ...result,
    counts,
    effective,
    goals,
    goalsMet: goals.filter((goal) => goal.met).length,
    breakersUsed: totalRungs(counts),
    policyKey: policyKey(engine, effective, request.fill, request.priorities, request.goals),
  };
}

export default evaluateCandidate;
