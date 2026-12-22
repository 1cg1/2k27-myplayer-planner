/**
 * Fill a base build up to the 99 line.
 *
 * The reverse solver has already fixed the constrained attributes. This helper
 * saturates the remaining attributes by highest score gain per point, which
 * uses the fewest points for the score the 99 rule forces and therefore leaves
 * the rest of the board as lean as possible. Every accepted raise is validated
 * by the engine's own edit rule.
 */

import { MAX_SATURATION_STEPS } from './constants.js';

function scoreOf({ engine, ratings, heightInches }) {
  return engine.calculateOVR(ratings, heightInches).rawScore;
}

function violatesUpper(ratings, hardUpper) {
  for (let index = 0; index < ratings.length; index++) {
    if (ratings[index] > hardUpper[index]) return index;
  }
  return -1;
}

function pickCandidate({
  ratings, fillTop, blocked, marginal,
}) {
  let best = -1;
  let bestKey = Infinity;

  for (let index = 0; index < ratings.length; index++) {
    if (blocked.has(index) || ratings[index] >= fillTop[index]) continue;

    // Highest gain per point first: the forced remainder is concentrated on as
    // few attributes as possible.
    const key = -marginal(index, ratings[index]);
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
  marginal,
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
        marginal,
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
  marginal,
}) {
  if (scoreOf({ engine, ratings: start, heightInches }) > engine.RATING_MAX) {
    return { ratings: start.slice(), steps: 0, overBudget: true };
  }

  const saturation = saturate({
    engine,
    heightInches,
    ceilings,
    start,
    fillTop,
    hardUpper,
    marginal,
  });

  return {
    ratings: saturation.ratings,
    steps: saturation.steps,
    probes: saturation.probes,
    overBudget: false,
  };
}

export default fillBuild;
