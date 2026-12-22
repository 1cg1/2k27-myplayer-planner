/**
 * Rating-vector helpers.
 *
 * A build is always 21 integer ratings in index order. Callers may pass either
 * an array or an object keyed by attribute name; both are normalised here.
 */

import { RATING_MAX, RATING_MIN } from './constants.js';

/**
 * Convert an array or a name-keyed object into an array of 21 ratings.
 * Missing names fall back to the rating floor.
 *
 * @param {number[]|Record<string, number>} attributes
 * @param {readonly string[]} attributeNames canonical attribute order
 * @returns {number[]}
 */
export function toRatings(attributes, attributeNames) {
  if (Array.isArray(attributes)) return attributes.slice();

  return attributeNames.map((name) => attributes?.[name] ?? RATING_MIN);
}

/**
 * Throw when a vector is not 21 integers in the legal rating range.
 *
 * @param {number[]} ratings
 * @param {string} [label]
 */
export function assertRatings(ratings, label = 'ratings') {
  if (ratings.length !== 21) {
    throw new RangeError(`Expected 21 ${label}, got ${ratings.length}`);
  }

  for (const rating of ratings) {
    if (!Number.isInteger(rating) || rating < RATING_MIN || rating > RATING_MAX) {
      throw new RangeError(
        `${label} must be integers ${RATING_MIN}..${RATING_MAX}, got ${rating}`,
      );
    }
  }
}

/**
 * Clamp every rating into `[RATING_MIN, ceiling]`.
 *
 * @param {number[]} ratings
 * @param {number[]} ceilings
 * @returns {number[]}
 */
export function clampToCeilings(ratings, ceilings) {
  return ratings.map((rating, index) => (
    Math.min(ceilings[index], Math.max(RATING_MIN, rating))
  ));
}

/** The key used by the ceiling table for a body. */
export function bodyKey(heightInches, weightPounds, wingspanInches) {
  return `${heightInches}/${weightPounds}/${wingspanInches}`;
}
