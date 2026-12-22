/**
 * Optimizer-side constants.
 *
 * Game rules live in the engine. These are solver bounds and the one game
 * constant the engine does not expose (the 28 cap breakers a player can earn).
 */

/** Cap breakers a player can earn in total. Mirrors the GUI constant. */
export const MAX_BREAKER_BUDGET = 28;

/** Fill policies selectable from day one. */
export const FILL_POLICIES = Object.freeze(['balanced', 'total', 'priorities', 'focus']);

/** Breaker usage policies. */
export const BREAKER_POLICIES = Object.freeze(['useAll', 'minimal']);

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

/** Bodies that need breaker financing are expensive; only try the best few. */
export const MAX_FINANCE_BODIES = 8;

/** How far a financing move may lower one attribute in a single trial. */
export const MAX_FINANCING_DEPTH = 16;

/** Financing iterations per body. */
export const MAX_FINANCING_ITERATIONS = 18;

/** Fill saturation safety caps. */
export const MAX_FILL_STEPS = 2400;
export const MAX_SATURATION_STEPS = 600;

/** Levelling rounds/points allowed in the focus fallback per body. */
export const MAX_FOCUS_LEVEL_STEPS = 1600;

/** Compression moves accepted on the final body. */
export const MAX_COMPRESSION_MOVES = 12;

/** Weight samples per height when a weight range is open. */
export const WEIGHT_SAMPLE_COUNT = 5;

/** Wingspan samples per height when a span range is open. */
export const WINGSPAN_SAMPLE_COUNT = 9;
