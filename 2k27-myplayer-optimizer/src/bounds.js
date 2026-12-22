/**
 * Goal bounds and cheap feasibility checks.
 *
 * `lower` is the working base requirement, `hardUpper` is an absolute cap the
 * engine does not know about (at most / exact goals), and `softUpper` is the
 * fill preference for an at-least target.
 */

/**
 * @param {{
 *   engine: object,
 *   goals: Array,
 *   ceilings: number[],
 *   overshootGoals?: boolean,
 * }} options
 *
 * `overshootGoals` removes the at-least soft cap so the fill may raise a goal
 * past its target and up to its body ceiling. That is what the focus policy
 * wants: the target is a floor, not a destination.
 */
export function deriveBounds({
  engine, goals, ceilings, overshootGoals = false,
}) {
  const floor = engine.RATING_MIN;
  const lower = engine.ATTRIBUTES.map(() => floor);
  const hardUpper = engine.ATTRIBUTES.map(() => Infinity);
  const softUpper = engine.ATTRIBUTES.map(() => Infinity);

  for (const goal of goals) {
    const index = goal.index;

    if (goal.mode === 'atMost') {
      hardUpper[index] = Math.min(hardUpper[index], goal.value);
    } else if (goal.mode === 'exact') {
      lower[index] = Math.max(lower[index], goal.value);
      hardUpper[index] = Math.min(hardUpper[index], goal.value);
    } else {
      lower[index] = Math.max(lower[index], goal.value);
      if (!overshootGoals) {
        softUpper[index] = Math.min(softUpper[index], goal.value);
      }
    }
  }

  for (let index = 0; index < engine.ATTRIBUTES.length; index++) {
    if (lower[index] > ceilings[index]) {
      return {
        ok: false,
        reason: 'target-above-ceiling',
        attribute: engine.ATTRIBUTES[index],
        index,
        target: lower[index],
        ceiling: ceilings[index],
      };
    }
    if (hardUpper[index] < floor) {
      return {
        ok: false,
        reason: 'target-below-floor',
        attribute: engine.ATTRIBUTES[index],
        index,
        target: hardUpper[index],
      };
    }
  }

  return { ok: true, lower, hardUpper, softUpper };
}

/**
 * Close the lower bounds through the tether rules and report the first hard
 * ceiling violation.
 */
export function closeLower({
  engine, lower, hardUpper, heightInches, ceilings,
}) {
  const { attributes, changes } = engine.applyTethers(lower, {
    heightInches,
    ceilings,
  });

  let conflict = null;
  for (let index = 0; index < attributes.length; index++) {
    if (attributes[index] > hardUpper[index]) {
      conflict = {
        index,
        attribute: engine.ATTRIBUTES[index],
        value: attributes[index],
        limit: hardUpper[index],
      };
      break;
    }
  }

  return { attributes, changes, conflict };
}

/** Raw Overall score without ceilings: the cheapest oracle call. */
export function scoreOf({ engine, ratings, heightInches }) {
  return engine.calculateOVR(ratings, heightInches).rawScore;
}

/** Full displayed Overall, including the 99 promotion. */
export function overallOf({
  engine, ratings, heightInches, ceilings,
}) {
  return engine.calculateOVR(ratings, heightInches, ceilings);
}

/** Would any attribute break a hard upper bound? */
export function violatesUpper(ratings, hardUpper) {
  for (let index = 0; index < ratings.length; index++) {
    if (ratings[index] > hardUpper[index]) return index;
  }
  return -1;
}

export default deriveBounds;
