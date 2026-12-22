/**
 * Deterministic floating-point helpers.
 *
 * Overall Potential is a weighted sum followed by a floor operation. A one-ULP
 * difference in the sum can flip the displayed Overall, so the engine uses a
 * compensated accumulation that gives the same bits on every JavaScript
 * runtime. These helpers are deliberately explicit; do not replace them with a
 * plain `+=` loop.
 */

const scratchBuffer = new ArrayBuffer(8);
const scratchFloat = new Float64Array(scratchBuffer);
const scratchUint = new Uint32Array(scratchBuffer);

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const LOW_WORD = IS_LITTLE_ENDIAN ? 0 : 1;
const HIGH_WORD = IS_LITTLE_ENDIAN ? 1 : 0;

/** Move a float one unit in the last place toward the sign of `direction`. */
function nudgeOneUlpTowards(value, direction) {
  scratchFloat[0] = value;

  if (direction > 0 === value >= 0) {
    scratchUint[LOW_WORD] = (scratchUint[LOW_WORD] + 1) >>> 0;
    if (scratchUint[LOW_WORD] === 0) {
      scratchUint[HIGH_WORD] = (scratchUint[HIGH_WORD] + 1) >>> 0;
    }
  } else {
    if (scratchUint[LOW_WORD] === 0) {
      scratchUint[HIGH_WORD] = (scratchUint[HIGH_WORD] - 1) >>> 0;
    }
    scratchUint[LOW_WORD] = (scratchUint[LOW_WORD] - 1) >>> 0;
  }

  return scratchFloat[0];
}

/**
 * Round a value to odd, then to float32. This keeps a repeated compensated sum
 * reproducible instead of letting the low bits drift.
 */
function roundToOddThenFround(value, residual) {
  if (residual === 0) return Math.fround(value);

  scratchFloat[0] = value;
  const alreadyOdd = (scratchUint[LOW_WORD] & 1) === 1;
  return Math.fround(alreadyOdd ? value : nudgeOneUlpTowards(value, residual));
}

/**
 * Add `leftOperand * rightOperand` to `runningSum` using a two-sum
 * decomposition, then apply the round-to-odd step.
 */
export function compensatedAdd(leftOperand, rightOperand, runningSum) {
  const product = leftOperand * rightOperand;
  const naiveSum = product + runningSum;
  const lostLowPart = naiveSum - product;
  const residual = product - (naiveSum - lostLowPart) + (runningSum - lostLowPart);
  return roundToOddThenFround(naiveSum, residual);
}

/**
 * Round half to even (banker's rounding).
 *
 * The game uses this for cap-breaker gains and slot scaling, where an exact
 * half must not always round upward.
 */
export function roundHalfToEven(value) {
  const lower = Math.floor(value);
  const fraction = value - lower;

  let rounded;
  if (fraction < 0.5) rounded = lower;
  else if (fraction > 0.5) rounded = lower + 1;
  else rounded = lower % 2 === 0 ? lower : lower + 1;

  // Normalise negative zero so serialised data is stable.
  return Object.is(rounded, -0) ? 0 : rounded;
}
