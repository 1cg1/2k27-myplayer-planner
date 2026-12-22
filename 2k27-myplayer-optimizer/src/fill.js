/**
 * Fill the base build up to the 99 line.
 *
 * Balanced uses a water-filling binary search on a single rating level, then a
 * short saturation pass for the discrete remainder. Max total skips the level
 * step and takes the cheapest marginal point first. Focus skips it too but takes
 * the *most expensive* point first, which is the fewest points per unit of score
 * and therefore the leanest possible board around the desired attributes.
 * Every accepted raise is validated by the engine's own edit rule.
 */

import { MAX_SATURATION_STEPS } from './constants.js';
import { scoreOf, violatesUpper } from './bounds.js';

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Highest uniform level whose closed vector stays reachable. Returns null when
 * even the starting vector is over budget.
 */
export function levelFill({
  engine, heightInches, ceilings, start, fillTop, hardUpper,
}) {
  const vectorAt = (level) => {
    const desired = start.map((value, index) => (
      Math.max(value, Math.min(fillTop[index], level))
    ));
    return engine.applyTethers(desired, { heightInches, ceilings }).attributes;
  };

  let low = engine.RATING_MIN;
  let high = engine.RATING_MAX;
  let best = null;

  while (low <= high) {
    const level = Math.floor((low + high) / 2);
    const candidate = vectorAt(level);
    const blocked = violatesUpper(candidate, hardUpper) >= 0;
    const reachable = !blocked && scoreOf({
      engine,
      ratings: candidate,
      heightInches,
    }) <= engine.RATING_MAX;

    if (reachable) {
      best = candidate;
      low = level + 1;
    } else {
      high = level - 1;
    }
  }

  return best;
}

function candidateKey(policy, index, ratings, marginal, priorities) {
  const rating = ratings[index];
  if (policy === 'total') return marginal(index, rating);
  if (policy === 'priorities') return marginal(index, rating) / (priorities?.[index] ?? 1);
  // Focus wants the highest gain per point, so the ranking is negated: the
  // forced remainder is concentrated on as few attributes as possible.
  if (policy === 'focus') return -marginal(index, rating);
  return rating;
}

function pickCandidate({
  ratings, fillTop, blocked, policy, marginal, priorities,
}) {
  let best = -1;
  let bestKey = Infinity;

  for (let index = 0; index < ratings.length; index++) {
    if (blocked.has(index) || ratings[index] >= fillTop[index]) continue;

    const key = candidateKey(policy, index, ratings, marginal, priorities);
    if (key < bestKey || (key === bestKey && index < best)) {
      best = index;
      bestKey = key;
    }
  }

  return best;
}

/**
 * Single-point saturation until no allowed +1 is accepted.
 *
 * The engine is the admission authority. A raise that would force an at-most
 * attribute over its cap is rejected here because the engine does not model
 * optimizer-side caps.
 */
export function saturate({
  engine,
  heightInches,
  ceilings,
  start,
  fillTop,
  hardUpper,
  policy,
  marginal,
  priorities,
  maxSteps = MAX_SATURATION_STEPS,
}) {
  let ratings = start.slice();
  let steps = 0;
  let probes = 0;

  for (let step = 0; step < maxSteps; step++) {
    const blocked = new Set();
    let committed = false;

    while (!committed) {
      const index = pickCandidate({
        ratings,
        fillTop,
        blocked,
        policy,
        marginal,
        priorities,
      });
      if (index < 0) return { ratings, steps, probes };

      probes += 1;
      const result = engine.editAttribute(
        ratings,
        index,
        ratings[index] + 1,
        {
          heightInches,
          ceilings,
          admission: { preComplete: false },
        },
      );

      if (!result.accepted || violatesUpper(result.attributes, hardUpper) >= 0) {
        blocked.add(index);
        continue;
      }

      ratings = result.attributes;
      steps += 1;
      committed = true;
    }
  }

  return { ratings, steps, probes };
}

/**
 * Produce a filled base from a feasible start vector.
 *
 * @returns {{ratings:number[], steps:number, overBudget:boolean}}
 */
export function fillBuild({
  engine,
  heightInches,
  ceilings,
  start,
  fillTop,
  hardUpper,
  policy,
  marginal,
  priorities,
}) {
  if (scoreOf({ engine, ratings: start, heightInches }) > engine.RATING_MAX) {
    return { ratings: start.slice(), steps: 0, overBudget: true };
  }

  let startVector = start;

  if (policy === 'balanced') {
    const level = levelFill({
      engine,
      heightInches,
      ceilings,
      start,
      fillTop,
      hardUpper,
    });
    if (!level) return { ratings: start.slice(), steps: 0, overBudget: true };
    startVector = level;
  }

  const saturation = saturate({
    engine,
    heightInches,
    ceilings,
    start: startVector,
    fillTop,
    hardUpper,
    policy,
    marginal,
    priorities,
  });

  return {
    ratings: saturation.ratings,
    steps: saturation.steps,
    probes: saturation.probes,
    overBudget: false,
  };
}

export default fillBuild;
