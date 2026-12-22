/**
 * Displayed Overall Potential and the raisable mask.
 *
 * The core score reaches 99 only when a reachable build's rounded score lands
 * on 99. The display adds one promotion: a reachable build with nothing left
 * to raise also reads 99. A spread that projects past the raw-99 line is not
 * reachable and therefore reads 98, not 99.
 */

import { RATING_MAX } from './constants.js';
import { assertRatings, toRatings } from './ratings.js';

/**
 * @param {ReturnType<import('./context.js').createContext>} context
 * @param {{
 *   calculateCore: Function,
 *   editAttribute: Function,
 * }} dependencies
 */
export function createOverallApi(context, dependencies) {
  const { attributes } = context;
  const { calculateCore, editAttribute } = dependencies;

  /**
   * For each attribute, would a single +1 be accepted by the edit rules?
   * Once the build is complete, nothing is raisable.
   *
   * @returns {boolean[]}
   */
  function raisableAttributes(ratings, heightInches, ceilings, preComplete) {
    const complete = preComplete
      ?? calculateCore(ratings, heightInches, ceilings).isComplete;

    if (complete) return ratings.map(() => false);

    return ratings.map((rating, index) => (
      rating < ceilings[index]
      && editAttribute(ratings, index, rating + 1, {
        heightInches,
        ceilings,
        admission: { preComplete: complete },
      }).accepted
    ));
  }

  /**
   * Overall Potential, 25..99.
   *
   * @param {number[]|Record<string, number>} attributesInput
   * @param {number} heightInches
   * @param {number[]} [ceilings]
   * @returns {{
   *   overall:number,
   *   detailed:number,
   *   rawScore:number,
   *   bestScore:number,
   *   archetype:number,
   *   bestArchetype:number,
   *   roundedScore:number,
   *   reachable:boolean,
   *   isComplete:boolean,
   *   isPromoted:boolean,
   *   headroom:number|null,
   *   raisable:boolean[]|null,
   * }}
   */
  function calculateOVR(attributesInput, heightInches, ceilings) {
    const ratings = toRatings(attributesInput, attributes);
    assertRatings(ratings);

    const core = calculateCore(ratings, heightInches, ceilings);

    let raisable = null;
    let promoted = core.isComplete;

    if (
      ceilings
      && !promoted
      && core.reachable
      && Math.ceil(core.rawScore) >= RATING_MAX
    ) {
      raisable = raisableAttributes(
        ratings,
        heightInches,
        ceilings,
        core.isComplete,
      );
      promoted = !raisable.some(Boolean);
    }

    const overall = promoted ? RATING_MAX : core.overall;
    const detailed = promoted ? RATING_MAX : core.detailed;
    const headroom = core.reachable
      ? (promoted ? 0 : RATING_MAX - Math.floor(core.roundedScore))
      : null;

    return {
      overall,
      detailed,
      rawScore: core.rawScore,
      bestScore: core.bestScore,
      archetype: core.archetype,
      bestArchetype: core.bestArchetype,
      roundedScore: core.roundedScore,
      reachable: core.reachable,
      isComplete: core.isComplete,
      isPromoted: promoted,
      headroom,
      raisable,
    };
  }

  return {
    calculateOVR,
    raisableAttributes,
  };
}
