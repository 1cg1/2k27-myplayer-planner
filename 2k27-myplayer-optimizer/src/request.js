/**
 * Base request normalisation and validation.
 *
 * The public request is friendly: ranges may be numbers or objects, goals may
 * name attributes, positions and modes are checked against the engine. The
 * normalised request is the shape the reverse solver consumes.
 */

import {
  BODY_PREFERENCES,
  GOAL_MODES,
  MAX_BREAKER_BUDGET,
} from './constants.js';

const isInteger = (value) => Number.isInteger(value);

function fail(message) {
  throw new RangeError(`Optimizer request: ${message}`);
}

/** Read `[min, max]` from a number or a `{min..., max...}` object. */
function toRange(value, label, minKey, maxKey) {
  if (value === null || value === undefined) return null;

  if (isInteger(value)) return { min: value, max: value };

  if (typeof value === 'object') {
    const min = value[minKey] ?? value.min;
    const max = value[maxKey] ?? value.max;
    if (!isInteger(min) || !isInteger(max)) {
      fail(`${label} needs integer ${minKey} and ${maxKey}`);
    }
    if (min > max) fail(`${label} minimum is above its maximum`);
    return { min, max };
  }

  fail(`${label} must be a number or a { ${minKey}, ${maxKey} } object`);
  return null;
}

/** A goal value is an integer rating inside the legal band. */
function toGoalValue(value, attribute) {
  if (!isInteger(value)) fail(`${attribute} goal must be an integer rating`);
  if (value < 25 || value > 99) {
    fail(`${attribute} goal must be between 25 and 99 (got ${value})`);
  }
  return value;
}

/**
 * @param {object} input
 * @param {object} engine
 * @returns {object} normalised request
 */
export function normalizeRequest(input, engine) {
  if (!input || typeof input !== 'object') {
    throw new TypeError('Optimizer request must be an object');
  }

  const position = input.position === null
    ? null
    : (input.position ?? engine.POSITIONS[0]);
  if (position !== null && !engine.POSITIONS.includes(position)) {
    fail(`unknown position ${position}`);
  }

  const height = toRange(input.height, 'height', 'minInches', 'maxInches');
  const weight = toRange(input.weight, 'weight', 'minPounds', 'maxPounds');
  const wingspan = toRange(input.wingspan, 'wingspan', 'minInches', 'maxInches');

  if (weight && !height) {
    fail('weight cannot be set without a height');
  }
  if (wingspan && !height) {
    fail('wingspan cannot be set without a height');
  }

  if (weight && (weight.min < 100 || weight.max > 400)) {
    fail('weight must be between 100 and 400 pounds');
  }
  if (height && (height.min < 60 || height.max > 96)) {
    fail('height must be between 60 and 96 inches');
  }
  if (wingspan && (wingspan.min < 60 || wingspan.max > 96)) {
    fail('wingspan must be between 60 and 96 inches');
  }

  const breakers = input.breakers ?? 0;
  if (!isInteger(breakers) || breakers < 0 || breakers > MAX_BREAKER_BUDGET) {
    fail(`breakers must be an integer 0..${MAX_BREAKER_BUDGET}`);
  }

  const bodyPreference = input.bodyPreference ?? 'closestToMidpoint';
  if (!BODY_PREFERENCES.includes(bodyPreference)) {
    fail(`bodyPreference must be one of ${BODY_PREFERENCES.join(', ')}`);
  }

  const rawGoals = input.goals ?? [];
  if (!Array.isArray(rawGoals)) fail('goals must be an array');

  const seen = new Set();
  const goals = rawGoals.map((goal) => {
    if (!goal || typeof goal !== 'object') fail('each goal must be an object');

    const attribute = goal.attribute;
    if (!Object.hasOwn(engine.ATTRIBUTE_INDEX, attribute)) {
      fail(`unknown goal attribute ${attribute}`);
    }
    if (seen.has(attribute)) {
      fail(`duplicate goal for ${attribute}`);
    }
    seen.add(attribute);

    const mode = goal.mode ?? 'atLeast';
    if (!GOAL_MODES.includes(mode)) {
      fail(`${attribute} mode must be one of ${GOAL_MODES.join(', ')}`);
    }

    return {
      attribute,
      index: engine.ATTRIBUTE_INDEX[attribute],
      mode,
      value: toGoalValue(goal.value, attribute),
    };
  });

  // Canonical goal order keeps tie-breaks independent of the request order.
  goals.sort((left, right) => left.index - right.index);

  return {
    position,
    height,
    weight,
    wingspan,
    breakers,
    goals,
    bodyPreference,
  };
}

export default normalizeRequest;
