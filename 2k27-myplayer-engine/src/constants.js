/**
 * Shared constants for the MyPLAYER builder engine.
 *
 * Attribute names, positions and weight tables are supplied by the data files.
 * The values here are the game-wide rules that never change with a build.
 */

/** Lowest rating an attribute can hold. */
export const RATING_MIN = 25;

/** Highest rating an attribute can reach. */
export const RATING_MAX = 99;

/** Badge tiers in ascending order. */
export const BADGE_TIERS = Object.freeze([
  'bronze',
  'silver',
  'gold',
  'hall_of_fame',
]);

/** The six badge disciplines, in the order used by every table. */
export const DISCIPLINES = Object.freeze([
  'Finishing',
  'Shooting',
  'Playmaking',
  'Defense',
  'Rebounding',
  'Physicals',
]);

/** Number of cap-breaker rungs an attribute can ever have. */
export const RUNG_COUNT = 5;

/** Number of attributes in a build. */
export const ATTRIBUTE_COUNT = 21;
