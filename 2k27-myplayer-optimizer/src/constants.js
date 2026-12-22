/**
 * Optimizer-side constants.
 *
 * Game rules live in the engine. These are solver bounds and the one game
 * constant the engine does not expose (the 28 cap breakers a player can earn).
 */

/** Cap breakers a player can earn in total. Mirrors the GUI constant. */
export const MAX_BREAKER_BUDGET = 28;

/** Goal comparison modes. */
export const GOAL_MODES = Object.freeze(['atLeast', 'exact', 'atMost']);

/** Body tie-break preferences. */
export const BODY_PREFERENCES = Object.freeze([
  'closestToMidpoint',
  'shortest',
  'tallest',
]);

/** Default cap on bodies fully evaluated. Keeps the browser responsive. */
export const DEFAULT_MAX_BODY_CANDIDATES = 96;

/** Saturation safety cap. */
export const MAX_SATURATION_STEPS = 600;

/** Weight samples per height when a weight range is open. */
export const WEIGHT_SAMPLE_COUNT = 5;

/** Wingspan samples per height when a span range is open. */
export const WINGSPAN_SAMPLE_COUNT = 9;
