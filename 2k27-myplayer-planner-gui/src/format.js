/**
 * Presentation helpers. No game maths: these only turn numbers into strings.
 */

/** 75 -> `6'3"` (used for height and wingspan). */
export function formatHeight(inches) {
  const feet = Math.floor(inches / 12);
  const remainder = inches % 12;
  return `${feet}'${remainder}"`;
}

/** Alias so call sites read naturally. */
export const formatWingspan = formatHeight;

/** 198 -> `198 lb`. */
export function formatWeight(pounds) {
  return `${pounds} lb`;
}

/** 47.25 -> `47.3`; truncates instead of rounding when asked. */
export function formatDecimal(value, digits = 1, { truncate = false } = {}) {
  if (!truncate) return Number(value).toFixed(digits);
  const factor = 10 ** digits;
  return (Math.trunc(Number(value) * factor) / factor).toFixed(digits);
}

/** Position of a value between two bounds, as a CSS percentage. */
export function percentBetween(value, min, max) {
  const span = Math.max(1, max - min);
  const fraction = Math.min(1, Math.max(0, (value - min) / span));
  return `${fraction * 100}%`;
}

/** `+3`, `-5`, `0`. Uses a real minus sign for negative values. */
export function formatSigned(delta) {
  if (delta === 0) return '0';
  return `${delta > 0 ? '+' : '\u2212'}${Math.abs(delta)}`;
}

/** `6'5"+` when a badge's window runs to the top of the game, else `5'9"-6'7"`. */
export function heightWindow(entry) {
  const low = formatHeight(entry.minHeightInches);
  const high = formatHeight(entry.maxHeightInches);
  return entry.maxHeightInches >= 88 ? `${low}+` : `${low}\u2013${high}`;
}
