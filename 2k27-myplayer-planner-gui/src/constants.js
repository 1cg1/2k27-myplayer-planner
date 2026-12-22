/**
 * Small UI-side constants. Game rules live in the engine; these are labels,
 * colours and defaults that the renderer needs.
 */

/** Discipline accent colours, matching the CSS variables in theme.css. */
export const DISCIPLINE_ACCENT = Object.freeze({
  Finishing: 'var(--finishing)',
  Shooting: 'var(--shooting)',
  Playmaking: 'var(--playmaking)',
  Defense: 'var(--defense)',
  Rebounding: 'var(--rebounding)',
  Physicals: 'var(--physicals)',
});

/** Human labels for engine tier ids. */
export const TIER_LABEL = Object.freeze({
  bronze: 'Bronze',
  silver: 'Silver',
  gold: 'Gold',
  hall_of_fame: 'Hall of Fame',
});

/** Why a row cannot be raised, in the renderer's shorthand. */
export const BLOCK_LABEL = Object.freeze({
  ceiling: 'AT MAX',
  maxed: '99 OVR',
  budget: 'BUDGET',
  linked: 'LINKED',
});

/** Earned cap breakers shown on a fresh build. */
export const DEFAULT_BREAKER_BUDGET = 5;

/** The game hands out 28 cap breakers in total. */
export const MAX_BREAKER_BUDGET = 28;

/** Filter value that means "every discipline". */
export const FILTER_ALL = 'All';

/** Badge panel default: show every badge, unlocked or not. */
export const DEFAULT_UNLOCKED_ONLY = false;
