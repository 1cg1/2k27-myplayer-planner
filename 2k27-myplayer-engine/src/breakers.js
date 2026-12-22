/**
 * Cap breakers.
 *
 * A cap breaker adds rating points toward an attribute's hard limit. The gain
 * shrinks as the rating climbs, so breakers are worth more on weak attributes.
 * A ladder is five rungs; a rung is clipped so it never takes the rating past
 * the limit.
 */

import { RATING_MAX, RUNG_COUNT } from './constants.js';
import { roundHalfToEven } from './float.js';
import { assertRatings, toRatings } from './ratings.js';

/**
 * @param {ReturnType<import('./context.js').createContext>} context
 * @param {{
 *   bestArchetype: Function,
 *   archetypeOverallScores: Function,
 * }} dependencies
 */
export function createBreakerApi(context, dependencies) {
  const {
    attributes,
    findCeilingsForHeight,
    archetypeWeightsByHeight,
  } = context;
  const { bestArchetype, archetypeOverallScores } = dependencies;

  /**
   * The multiplier applied at a rating.
   *
   *   25 -> 15, 60 -> 9, 75 -> 6, 85 -> 4, 99 -> 1
   */
  function breakerGainMultiplier(rating) {
    const offset = 350 - 14 * rating;
    const magnitude = Math.trunc(Math.abs(offset) / 74);
    return 15 + (offset >= 0 ? magnitude : -magnitude);
  }

  /**
   * Raw ladder step function.
   *
   * @param {number[]} archetypeWeightRow 21 weights for the chosen archetype
   * @param {number} attributeIndex
   * @param {number} start rating (or ceiling) the ladder starts at
   * @param {number} limit ceiling (or 99) the ladder stops at
   * @returns {number[]} up to five gains, e.g. [3, 2, 1, 0, 0]
   */
  function computeLadderGains(archetypeWeightRow, attributeIndex, start, limit) {
    const weights = archetypeWeightRow.map(Math.fround);
    const maxWeight = Math.max(...weights);
    if (maxWeight === 0) {
      throw new RangeError('Cap breaker archetype has zero maximum weight');
    }

    const shortfall = Math.fround(maxWeight - weights[attributeIndex]);
    const gains = new Array(RUNG_COUNT).fill(0);
    let current = start;

    for (let rung = 0; rung < RUNG_COUNT && current < limit; rung++) {
      let gain = roundHalfToEven(
        Math.fround(
          Math.fround(shortfall * breakerGainMultiplier(current)) / maxWeight,
        ),
      );

      gain = Math.max(gain, 1);
      if (current + gain >= limit) gain = limit - current;

      gains[rung] = gain;
      current += gain;
    }

    return gains;
  }

  /**
   * Cap-breaker ladders for every attribute.
   *
   * `startFrom: 'rating'` (default) walks from the current rating toward the
   * attribute ceiling. `startFrom: 'ceiling'` walks from the ceiling toward 99.
   *
   * @returns {{archetype:number, ladders:number[][]}}
   */
  function getCapBreakerLadders(attributesInput, heightInches, ceilings, options = {}) {
    const ratings = toRatings(attributesInput, attributes);
    assertRatings(ratings);

    const caps = ceilings
      ?? findCeilingsForHeight({ heightInches }).ceilings;

    const archetype = bestArchetype(
      archetypeOverallScores(ratings, heightInches),
    ).playerType;

    const weightRow = archetypeWeightsByHeight[String(heightInches)]?.[archetype];
    if (!weightRow) {
      throw new RangeError(`No archetype weights for height ${heightInches}`);
    }

    const fromCeiling = options.startFrom === 'ceiling';
    const ladders = caps.map((cap, index) => (
      fromCeiling
        ? computeLadderGains(weightRow, index, cap, RATING_MAX)
        : computeLadderGains(weightRow, index, ratings[index], cap)
    ));

    return { archetype, ladders };
  }

  return {
    breakerGainMultiplier,
    computeLadderGains,
    getCapBreakerLadders,
  };
}
