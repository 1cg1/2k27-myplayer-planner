/**
 * Goals-first helpers for the `focus` fill policy.
 *
 * The 99 promotion forces a build to be saturated, so the leftover score budget
 * cannot be avoided — only minimised. Focus therefore spends the budget on the
 * desired attributes first and on as few other attributes as the 99 rule allows.
 *
 *   Phase A  raise every desired attribute to its own ceiling, one at a time
 *   Phase A2 level the desired set when the budget cannot hold every ceiling
 *   Phase B  fill.js saturates the remainder by highest score gain per point
 *
 * Every raise goes through `editAttribute`, so the engine's ceiling, tether and
 * raw-99 rules stay the only authority. Acceptance is monotone in the requested
 * value (the score and every tether consequence are monotone in the rating),
 * which makes the per-attribute search an exact binary search.
 */

import { MAX_FOCUS_LEVEL_STEPS } from './constants.js';
import { violatesUpper } from './bounds.js';

/** Attributes the focus policy tries to maximise: at-least and exact goals. */
export function focusTargets(goals) {
  return goals
    .filter((goal) => goal.mode !== 'atMost')
    .map((goal) => goal.index);
}

/**
 * Try one raise. Returns the closed vector, or null when the engine refuses it
 * or a tether drags an at-most / exact attribute over its cap.
 */
function raiseTo(engine, {
  heightInches, ceilings, hardUpper, base, index, value,
}) {
  if (value <= base[index]) return null;

  const result = engine.editAttribute(base, index, value, {
    heightInches,
    ceilings,
    admission: { preComplete: false },
  });
  if (!result.accepted) return null;
  if (hardUpper && violatesUpper(result.attributes, hardUpper) >= 0) return null;

  return result.attributes;
}

/**
 * Highest accepted value for one attribute above its current rating and up to
 * its ceiling. Returns `{ value, attributes }` or null when nothing can move.
 */
export function maxValueFor(engine, {
  heightInches, ceilings, hardUpper, base, index,
}) {
  let low = base[index] + 1;
  let high = ceilings[index];
  let best = null;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const raised = raiseTo(engine, {
      heightInches,
      ceilings,
      hardUpper,
      base,
      index,
      value: middle,
    });

    if (raised) {
      best = { value: middle, attributes: raised };
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return best;
}

/**
 * Phase A: raise each desired attribute to its own ceiling, in engine
 * attribute order. `short` lists the attributes that could not get there.
 */
export function raiseGoalsToCeiling(engine, {
  heightInches, ceilings, hardUpper, base, goals,
}) {
  let ratings = base.slice();
  const short = [];

  for (const goal of goals) {
    // Exact and at-most goals are already pinned by their hard upper bound.
    if (goal.mode !== 'atLeast') continue;

    const index = goal.index;
    if (ratings[index] < ceilings[index]) {
      const step = maxValueFor(engine, {
        heightInches,
        ceilings,
        hardUpper,
        base: ratings,
        index,
      });
      if (step) ratings = step.attributes;
    }

    if (ratings[index] < ceilings[index]) short.push(index);
  }

  return { ratings, short };
}

/**
 * Phase A2: level the desired set from the closed lower bounds. The lowest
 * desired attribute that is still below its ceiling always receives the next
 * point, so the wanted attributes end as even as the budget allows.
 */
export function levelGoals(engine, {
  heightInches, ceilings, hardUpper, base, goals, maxSteps = MAX_FOCUS_LEVEL_STEPS,
}) {
  let ratings = base.slice();
  const targets = goals
    .filter((goal) => goal.mode === 'atLeast')
    .map((goal) => goal.index);

  if (targets.length === 0) return { ratings, steps: 0, capped: false };

  let steps = 0;

  while (steps < maxSteps) {
    const blocked = new Set();
    let committed = false;

    while (!committed) {
      let pick = -1;

      for (const index of targets) {
        if (blocked.has(index)) continue;
        if (ratings[index] >= ceilings[index]) continue;
        if (pick < 0 || ratings[index] < ratings[pick]) pick = index;
      }

      if (pick < 0) return { ratings, steps, capped: false };

      const raised = raiseTo(engine, {
        heightInches,
        ceilings,
        hardUpper,
        base: ratings,
        index: pick,
        value: ratings[pick] + 1,
      });

      if (!raised) {
        blocked.add(pick);
        continue;
      }

      ratings = raised;
      steps += 1;
      committed = true;
    }
  }

  return { ratings, steps, capped: true };
}

/**
 * The focus objective, higher is better: desired ratings first, then the
 * leanest possible board for the attributes that are not wanted.
 */
export function focusKey(engine, { effective, goals }) {
  const targets = new Set(focusTargets(goals));
  const goalValues = [];
  let nonGoalSum = 0;
  let maxNonGoal = engine.RATING_MIN;

  effective.forEach((rating, index) => {
    if (targets.has(index)) {
      goalValues.push(rating);
      return;
    }
    nonGoalSum += rating;
    if (rating > maxNonGoal) maxNonGoal = rating;
  });

  goalValues.sort((left, right) => right - left);

  return {
    goalValues,
    value: goalValues.reduce((total, rating) => total + rating, 0),
    nonGoalSum,
    maxNonGoal,
    min: Math.min(...effective),
    sum: effective.reduce((total, rating) => total + rating, 0),
  };
}

/** Positive when `left` is the better focus result. */
export function compareFocusKeys(left, right) {
  const length = Math.max(left.goalValues.length, right.goalValues.length);

  for (let index = 0; index < length; index++) {
    const a = left.goalValues[index] ?? -Infinity;
    const b = right.goalValues[index] ?? -Infinity;
    if (a !== b) return a - b;
  }

  if (left.nonGoalSum !== right.nonGoalSum) return right.nonGoalSum - left.nonGoalSum;
  if (left.maxNonGoal !== right.maxNonGoal) return right.maxNonGoal - left.maxNonGoal;
  return 0;
}

/**
 * Per-goal report used by the result payload and the diagnostics: how far each
 * desired attribute actually got, and whether it stopped at its ceiling or at
 * the 99 score budget.
 */
export function focusSummary({ goals, effective, ceilings }) {
  return goals
    .filter((goal) => goal.mode !== 'atMost')
    .map((goal) => {
      const achieved = effective[goal.index];
      const ceiling = ceilings[goal.index];
      let kind = 'target';

      if (achieved >= ceiling) kind = 'ceiling';
      else if (achieved > goal.value) kind = 'budget';

      return {
        attribute: goal.attribute,
        index: goal.index,
        mode: goal.mode,
        target: goal.value,
        achieved,
        ceiling,
        kind,
      };
    });
}

export default raiseGoalsToCeiling;
