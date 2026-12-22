/**
 * Tether rules.
 *
 * A rule `{ target, source, maxDelta }` means:
 *
 *   rating[target] - rating[source] <= maxDelta
 *
 * Raising the target can force the source up; lowering the source can force
 * the target down. Both passes run to a fixed point so chains of rules settle.
 */

import { RATING_MIN } from './constants.js';
import { clampToCeilings, toRatings } from './ratings.js';

/**
 * @param {ReturnType<import('./context.js').createContext>} context
 */
export function createTetherApi(context) {
  const { attributes, getTetherRules, findCeilingsForHeight } = context;

  /**
   * Raise sources until every rule holds. Never exceeds a ceiling and never
   * goes below the rating floor.
   */
  function enforceTetherMinimums(ratings, heightInches, ceilings) {
    const rules = getTetherRules(heightInches);
    const result = ratings.slice();

    let changed = true;
    while (changed) {
      changed = false;

      for (const rule of rules) {
        const requiredSource = Math.min(
          ceilings[rule.sourceIndex],
          result[rule.targetIndex] - rule.maxDelta,
        );

        if (requiredSource > result[rule.sourceIndex]) {
          result[rule.sourceIndex] = requiredSource;
          changed = true;
        }
      }
    }

    return result;
  }

  /**
   * Lower targets that a lowered source now constrains. Returns a new vector.
   */
  function propagateTetherReduction(ratings, loweredIndex, heightInches) {
    const rules = getTetherRules(heightInches);
    const result = ratings.slice();
    const lowered = new Set([loweredIndex]);

    let changed = true;
    while (changed) {
      changed = false;

      for (const rule of rules) {
        if (!lowered.has(rule.sourceIndex)) continue;

        const maximum = Math.max(
          RATING_MIN,
          result[rule.sourceIndex] + rule.maxDelta,
        );

        if (result[rule.targetIndex] > maximum) {
          result[rule.targetIndex] = maximum;
          lowered.add(rule.targetIndex);
          changed = true;
        }
      }
    }

    return result;
  }

  /**
   * Clamp a vector to its ceilings, then enforce every tether rule.
   *
   * `ceilings` is optional. If omitted, the first position that lists the
   * height supplies a default body. Callers that know the body should pass the
   * ceilings from `getCaps`.
   *
   * @returns {{attributes:number[], changes:Array<{attribute:string,from:number,to:number}>}}
   */
  function applyTethers(attributesInput, options) {
    const { heightInches } = options;
    const ceilings = options.ceilings
      ?? findCeilingsForHeight(options.body ?? { heightInches }).ceilings;

    const input = toRatings(attributesInput, attributes);
    const tethered = enforceTetherMinimums(
      clampToCeilings(input, ceilings),
      heightInches,
      ceilings,
    );

    const changes = [];
    tethered.forEach((value, index) => {
      if (value !== input[index]) {
        changes.push({ attribute: attributes[index], from: input[index], to: value });
      }
    });

    return { attributes: tethered, changes };
  }

  return {
    applyTethers,
    enforceTetherMinimums,
    propagateTetherReduction,
  };
}
