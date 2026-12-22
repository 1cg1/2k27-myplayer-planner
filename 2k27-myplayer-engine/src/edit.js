/**
 * Single-attribute edits.
 *
 * This is the rule set behind a slider or a +/− button. The order matters:
 *
 *   range -> lock -> ceiling -> downward cascade -> tether closure
 *   -> 100-point budget -> moved locks -> linked target -> admission
 *
 * The final admission rule is the "over budget" refusal: a change that raises
 * anything must leave the build reachable, and a completed build may not be
 * raised at all. A spread that would cross the raw-99 line is refused even
 * though it is still below the 100-point whole-build budget.
 */

import { RATING_MAX, RATING_MIN } from './constants.js';
import { clampToCeilings, toRatings } from './ratings.js';

/**
 * @param {ReturnType<import('./context.js').createContext>} context
 * @param {{
 *   propagateTetherReduction: Function,
 *   enforceTetherMinimums: Function,
 *   calculateCore: Function,
 *   bestArchetype: Function,
 *   archetypeOverallScores: Function,
 * }} dependencies
 */
export function createEditApi(context, dependencies) {
  const {
    attributes,
    findCeilingsForHeight,
  } = context;
  const {
    propagateTetherReduction,
    enforceTetherMinimums,
    calculateCore,
    bestArchetype,
    archetypeOverallScores,
  } = dependencies;

  /**
   * Apply one attribute edit.
   *
   * @param {number[]|Record<string, number>} attributesInput
   * @param {number} attributeIndex
   * @param {number} value
   * @param {{
   *   heightInches: number,
   *   ceilings?: number[],
   *   body?: object,
   *   locked?: boolean[],
   *   admission?: { preComplete?: boolean },
   * }} options
   * @returns {{
   *   accepted: boolean,
   *   attributes: number[],
   *   rejection: {kind:string, attribute:number|null}|null,
   * }}
   */
  function editAttribute(attributesInput, attributeIndex, value, options = {}) {
    const ratings = toRatings(attributesInput, attributes);

    const reject = (kind, attribute) => ({
      accepted: false,
      attributes: ratings.slice(),
      rejection: { kind, attribute },
    });

    if (
      !Number.isInteger(attributeIndex)
      || attributeIndex < 0
      || attributeIndex >= attributes.length
    ) {
      return reject('invalid', Number.isInteger(attributeIndex) ? attributeIndex : null);
    }

    if (!Number.isInteger(value)) {
      return reject('invalid', attributeIndex);
    }

    const { heightInches } = options;
    const ceilings = options.ceilings
      ?? findCeilingsForHeight(options.body ?? { heightInches }).ceilings;

    const locked = options.locked ?? null;
    const isLocked = (index) => Boolean(locked && locked[index]);

    if (isLocked(attributeIndex) && value !== ratings[attributeIndex]) {
      return reject('locked', attributeIndex);
    }

    const next = ratings.slice();
    next[attributeIndex] = value;

    const clamped = clampToCeilings(next, ceilings);
    if (clamped[attributeIndex] !== value) {
      return reject('ceiling', attributeIndex);
    }

    // Lowering a source pulls its linked targets down before the closure.
    const cascaded = value < ratings[attributeIndex]
      ? propagateTetherReduction(clamped, attributeIndex, heightInches)
      : clamped;

    // Clamp, tether to a fixed point, then test the whole-build budget.
    const result = enforceTetherMinimums(
      clampToCeilings(cascaded, ceilings),
      heightInches,
      ceilings,
    );

    const rawScore = bestArchetype(
      archetypeOverallScores(result, heightInches),
    ).value;

    if (rawScore >= RATING_MAX + 1) {
      return reject('budget', attributeIndex);
    }

    if (locked) {
      const movedIndex = attributes.findIndex(
        (_, index) => isLocked(index) && result[index] !== ratings[index],
      );
      if (movedIndex >= 0) return reject('locked', movedIndex);
    }

    if (result[attributeIndex] > value) {
      return reject('linked', attributeIndex);
    }

    const raised = result.some((rating, index) => rating > ratings[index]);
    if (raised) {
      const preComplete = options.admission?.preComplete
        ?? calculateCore(ratings, heightInches, ceilings).isComplete;

      if (preComplete || rawScore > RATING_MAX) {
        return reject('budget', attributeIndex);
      }
    }

    return { accepted: true, attributes: result, rejection: null };
  }

  return { editAttribute };
}
