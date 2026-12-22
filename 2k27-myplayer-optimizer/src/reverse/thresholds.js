/**
 * Badge and threshold requirement extraction.
 *
 * A badge tier (or a pluggable takeover/animation threshold) is a left-to-right
 * chain of attribute requirements joined by AND/OR. The solver needs lower
 * bounds on the *effective* rating vector, so each chain is converted into a
 * small set of alternative lower-bound vectors (a disjunctive normal form).
 *
 * A lower-bound vector is an array of 21 minimum effective ratings, defaulting
 * to the rating floor. A vector A dominates B when A is componentwise <= B:
 * A is easier to satisfy, so B is redundant.
 */

/** True when `a` is componentwise <= `b` (a is easier to satisfy). */
function dominatesLowerBound(a, b) {
  for (let index = 0; index < a.length; index++) {
    if (a[index] > b[index]) return false;
  }
  return true;
}

/** Remove duplicate and dominated lower-bound vectors. */
export function simplifyLowerBounds(vectors) {
  const unique = [];
  const seen = new Set();

  for (const vector of vectors) {
    const key = vector.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(vector);
  }

  const kept = [];
  for (let index = 0; index < unique.length; index++) {
    let dominated = false;
    for (let other = 0; other < unique.length; other++) {
      if (other === index) continue;
      if (dominatesLowerBound(unique[other], unique[index])) {
        dominated = true;
        break;
      }
    }
    if (!dominated) kept.push(unique[index]);
  }

  return kept;
}

/**
 * Convert one requirement chain into alternative lower-bound vectors.
 *
 * Returns:
 *   null  when the chain is empty (caller decides whether that is true/false)
 *   []    when the chain is unsatisfiable
 *   array of lower-bound vectors otherwise
 */
export function requirementsToDnf(requirements, attributeCount, ratingMin, ratingMax) {
  if (!Array.isArray(requirements) || requirements.length === 0) return null;

  let terms = null;
  let previousOperator = 'AND';

  for (const row of requirements) {
    const minimum = row.minimum;
    let literal;

    if (row.unattainable || minimum > ratingMax) {
      literal = false;
    } else if (minimum <= ratingMin) {
      literal = true;
    } else {
      literal = { attributeIndex: row.attributeIndex, minimum };
    }

    if (terms === null) {
      if (literal === false) terms = [];
      else if (literal === true) terms = [[]];
      else terms = [[literal]];
    } else if (previousOperator === 'AND') {
      if (literal === false) {
        terms = [];
      } else if (literal !== true) {
        terms = terms.map((term) => [...term, literal]);
      }
    } else if (literal === true) {
      // OR true is always true.
      terms = [[]];
    } else if (literal !== false) {
      terms = [...terms, [literal]];
    }

    previousOperator = row.operatorToNext ?? 'AND';
  }

  if (terms === null) return null;
  if (terms.length === 0) return [];

  const vectors = terms.map((term) => {
    const vector = new Array(attributeCount).fill(ratingMin);
    for (const literal of term) {
      if (literal.minimum > vector[literal.attributeIndex]) {
        vector[literal.attributeIndex] = literal.minimum;
      }
    }
    return vector;
  });

  return simplifyLowerBounds(vectors);
}

/** Conjunction of two DNFs: merge every pair and simplify. */
export function combineLowerBounds(combinations, terms) {
  const merged = [];

  for (const combination of combinations) {
    for (const term of terms) {
      const vector = new Array(combination.length);
      for (let index = 0; index < combination.length; index++) {
        vector[index] = Math.max(combination[index], term[index]);
      }
      merged.push(vector);
    }
  }

  return simplifyLowerBounds(merged);
}

/**
 * Build the effective-rating lower-bound combinations for a body height.
 *
 * Badges are checked against their height window and tier requirements.
 * Thresholds use the same chain shape; an empty threshold chain is treated as
 * always true.
 */
export function buildCombinations({
  engine,
  badges,
  thresholds,
  heightInches,
  maxCombinations = 64,
}) {
  const attributeCount = engine.ATTRIBUTES.length;
  const ratingMin = engine.RATING_MIN;
  const ratingMax = engine.RATING_MAX;
  let combinations = [new Array(attributeCount).fill(ratingMin)];

  for (const badge of badges) {
    if (heightInches < badge.minHeightInches || heightInches > badge.maxHeightInches) {
      return { ok: false, reason: 'badge-unavailable', badge };
    }

    const requirements = badge.tiers?.[badge.tier]?.requirements ?? [];
    if (requirements.length === 0) {
      return { ok: false, reason: 'badge-unavailable', badge };
    }

    const terms = requirementsToDnf(requirements, attributeCount, ratingMin, ratingMax);
    if (!terms || terms.length === 0) {
      return { ok: false, reason: 'badge-unavailable', badge };
    }

    combinations = combineLowerBounds(combinations, terms);
    if (combinations.length === 0) {
      return { ok: false, reason: 'badge-unavailable', badge };
    }
  }

  for (const threshold of thresholds) {
    const requirements = threshold.requirements ?? [];
    if (requirements.length === 0) continue;

    const terms = requirementsToDnf(requirements, attributeCount, ratingMin, ratingMax);
    if (!terms || terms.length === 0) {
      return { ok: false, reason: 'threshold-unavailable', threshold };
    }

    combinations = combineLowerBounds(combinations, terms);
    if (combinations.length === 0) {
      return { ok: false, reason: 'threshold-unavailable', threshold };
    }
  }

  const truncated = combinations.length > maxCombinations;
  return {
    ok: true,
    combinations: truncated ? combinations.slice(0, maxCombinations) : combinations,
    truncated,
  };
}

export default buildCombinations;
