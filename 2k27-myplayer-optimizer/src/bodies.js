/**
 * Body candidate generation.
 *
 * Height fixes the score surface and the tether rules, so the search is really
 * "for each height, which weight/wingspan box gives the best ceilings". Weight
 * and wingspan only change ceilings, which makes dominance pruning cheap and
 * safe: a body whose ceiling vector is componentwise greater is at least as
 * good for every possible build.
 */

import {
  DEFAULT_MAX_BODY_CANDIDATES,
  WEIGHT_SAMPLE_COUNT,
  WINGSPAN_SAMPLE_COUNT,
} from './constants.js';

function intersect(minA, maxA, minB, maxB) {
  const min = Math.max(minA, minB);
  const max = Math.min(maxA, maxB);
  return min <= max ? { min, max } : null;
}

/** Deterministic sample of an integer window, always including both ends. */
export function sampleIntegers(min, max, preferred, limit) {
  if (min > max) return [];

  const values = new Set([min, max]);
  if (Number.isInteger(preferred) && preferred >= min && preferred <= max) {
    values.add(preferred);
  }

  const width = max - min + 1;
  if (width <= limit) {
    for (let value = min; value <= max; value++) values.add(value);
  } else {
    const steps = Math.max(1, limit - 1);
    for (let step = 0; step < steps; step++) {
      values.add(Math.round(min + ((max - min) * step) / steps));
    }
  }

  return [...values].sort((left, right) => left - right);
}

function midpoint(range) {
  return range ? (range.min + range.max) / 2 : null;
}

function distanceInRange(value, range) {
  if (!range) return 0;
  const center = midpoint(range);
  const span = Math.max(1, range.max - range.min);
  return Math.abs(value - center) / span;
}

function preferenceScore(candidate, request) {
  const heightDistance = distanceInRange(candidate.body.heightInches, request.height);
  const weightDistance = distanceInRange(candidate.body.weightPounds, request.weight);
  const spanDistance = distanceInRange(candidate.body.wingspanInches, request.wingspan);
  const distance = heightDistance + weightDistance + spanDistance;

  if (request.bodyPreference === 'shortest') {
    return candidate.body.heightInches * 10 + distance;
  }
  if (request.bodyPreference === 'tallest') {
    return -candidate.body.heightInches * 10 + distance;
  }
  return distance;
}

function ceilingCapacity(ceilings) {
  return ceilings.reduce((total, value) => total + value, 0);
}

function dominates(left, right) {
  let strictlyGreater = false;

  for (let index = 0; index < left.length; index++) {
    if (left[index] < right[index]) return false;
    if (left[index] > right[index]) strictlyGreater = true;
  }

  return strictlyGreater;
}

function goalCoverage(ceilings, goals) {
  let covered = 0;
  let headroom = 0;
  let missing = null;

  for (const goal of goals) {
    // An at-most cap above the ceiling is trivially satisfied by every body.
    if (goal.mode === 'atMost') continue;

    const ceiling = ceilings[goal.index];
    if (ceiling < goal.value) {
      missing = missing ?? { attribute: goal.attribute, ceiling, target: goal.value };
      continue;
    }
    covered += 1;
    headroom += ceiling - goal.value;
  }

  return { covered, headroom, missing };
}

function isPositionSuperset(superset, subset) {
  for (const position of subset) {
    if (!superset.includes(position)) return false;
  }
  return true;
}

function sameCeilings(left, right) {
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/**
 * @param {{engine: object, request: object, maxBodies?: number}} options
 * @returns {{candidates: Array, stats: object}}
 */
export function enumerateBodies({ engine, request, maxBodies = DEFAULT_MAX_BODY_CANDIDATES }) {
  const anyPosition = request.position === null;
  const allowedPositions = anyPosition ? engine.POSITIONS : [request.position];

  if (!anyPosition && !engine.getPositionOptions(request.position)) {
    throw new RangeError(`Optimizer request: unknown position ${request.position}`);
  }

  const heightSet = new Set();
  for (const position of allowedPositions) {
    const positionOptions = engine.getPositionOptions(position);
    if (!positionOptions) continue;
    for (const height of positionOptions.heights) {
      if (!request.height || (height >= request.height.min && height <= request.height.max)) {
        heightSet.add(height);
      }
    }
  }
  const heights = [...heightSet].sort((left, right) => left - right);

  const stats = {
    heights: heights.length,
    enumerated: 0,
    droppedByCeiling: 0,
    droppedAsDuplicate: 0,
    droppedByDominance: 0,
    candidateCount: 0,
    returned: 0,
    missingCeiling: null,
    maxCeilings: engine.ATTRIBUTES.map(() => -Infinity),
  };

  const groups = new Map();

  for (const heightInches of heights) {
    const weightSet = new Set();
    const spanSet = new Set();

    for (const position of allowedPositions) {
      const limits = engine.getBodyLimits(position, heightInches);
      if (!limits) continue;

      const weightRange = intersect(
        limits.weight.min,
        limits.weight.max,
        request.weight?.min ?? limits.weight.min,
        request.weight?.max ?? limits.weight.max,
      );
      const spanRange = intersect(
        limits.wingspan.min,
        limits.wingspan.max,
        request.wingspan?.min ?? limits.wingspan.min,
        request.wingspan?.max ?? limits.wingspan.max,
      );
      if (!weightRange || !spanRange) continue;

      for (const value of sampleIntegers(
        weightRange.min,
        weightRange.max,
        limits.weight.default,
        WEIGHT_SAMPLE_COUNT,
      )) {
        weightSet.add(value);
      }
      for (const value of sampleIntegers(
        spanRange.min,
        spanRange.max,
        limits.wingspan.default,
        WINGSPAN_SAMPLE_COUNT,
      )) {
        spanSet.add(value);
      }
    }

    if (weightSet.size === 0 || spanSet.size === 0) continue;

    const weights = [...weightSet].sort((left, right) => left - right);
    const spans = [...spanSet].sort((left, right) => left - right);

    const byCeilings = new Map();

    for (const weightPounds of weights) {
      for (const wingspanInches of spans) {
        let caps = null;
        let legalPositions = null;

        if (anyPosition) {
          legalPositions = [];
          for (const position of allowedPositions) {
            const check = engine.getCaps(
              position,
              heightInches,
              weightPounds,
              wingspanInches,
            );
            if (check.legal) {
              legalPositions.push(position);
              if (!caps) caps = check;
            }
          }
          stats.enumerated += 1;
          if (!caps) continue;
        } else {
          caps = engine.getCaps(
            request.position,
            heightInches,
            weightPounds,
            wingspanInches,
          );
          stats.enumerated += 1;
          if (!caps.legal) continue;
          legalPositions = [request.position];
        }

        caps.ceilings.forEach((value, index) => {
          if (value > stats.maxCeilings[index]) stats.maxCeilings[index] = value;
        });

        const coverage = goalCoverage(caps.ceilings, request.goals);
        if (coverage.missing) {
          stats.droppedByCeiling += 1;
          stats.missingCeiling = stats.missingCeiling ?? coverage.missing;
          continue;
        }

        const candidate = {
          position: legalPositions[0],
          legalPositions,
          body: {
            heightInches,
            weightPounds,
            wingspanInches,
          },
          ceilings: caps.ceilings.slice(),
          capacity: ceilingCapacity(caps.ceilings),
          goalHeadroom: coverage.headroom,
          goalCoverage: coverage.covered,
        };
        candidate.preferenceScore = preferenceScore(candidate, request);

        // Weight often leaves ceilings unchanged; keep the friendliest body.
        // In Any-position mode also distinguish bodies whose legal position
        // sets differ so a wider position choice is never lost.
        const key = anyPosition
          ? `${caps.ceilings.join(',')}|${legalPositions.join(',')}`
          : caps.ceilings.join(',');
        const existing = byCeilings.get(key);
        if (!existing) {
          byCeilings.set(key, candidate);
        } else {
          stats.droppedAsDuplicate += 1;
          if (candidate.preferenceScore < existing.preferenceScore) {
            byCeilings.set(key, candidate);
          }
        }
      }
    }

    const unique = [...byCeilings.values()].sort((left, right) => (
      left.preferenceScore - right.preferenceScore
      || left.body.weightPounds - right.body.weightPounds
      || left.body.wingspanInches - right.body.wingspanInches
    ));

    const kept = [];
    for (const candidate of unique) {
      const dominated = unique.some((other) => {
        if (other === candidate) return false;
        if (!anyPosition) return dominates(other.ceilings, candidate.ceilings);
        if (!isPositionSuperset(other.legalPositions, candidate.legalPositions)) {
          return false;
        }
        return dominates(other.ceilings, candidate.ceilings)
          || (sameCeilings(other.ceilings, candidate.ceilings)
            && other.legalPositions.length > candidate.legalPositions.length);
      });
      if (dominated) stats.droppedByDominance += 1;
      else kept.push(candidate);
    }

    groups.set(heightInches, kept);
  }

  const candidates = [...groups.values()].flat().sort((left, right) => (
    right.goalCoverage - left.goalCoverage
    || right.goalHeadroom - left.goalHeadroom
    || right.capacity - left.capacity
    || left.preferenceScore - right.preferenceScore
    || left.body.heightInches - right.body.heightInches
    || left.body.weightPounds - right.body.weightPounds
    || left.body.wingspanInches - right.body.wingspanInches
  ));

  stats.candidateCount = candidates.length;
  const trimmed = candidates.slice(0, maxBodies);
  stats.returned = trimmed.length;
  stats.trimmed = candidates.length > trimmed.length;

  return { candidates: trimmed, stats };
}

export default enumerateBodies;
