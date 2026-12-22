/**
 * Per-attribute option tables and score bounds.
 *
 * For a fixed body and archetype, every attribute has a small list of
 * `(baseRating, rungCount, effectiveRating)` options. The rung count is the
 * *minimum* number of cap breakers needed to satisfy that attribute's effective
 * requirement at that base rating, so the non-linear ladder jumps are baked in
 * and the search never wastes a rung.
 *
 * Score bounds use the engine's own weight curves and calibration. The engine
 * remains the authority at the leaf; these tables only drive pruning.
 */

/** Build the per-archetype score contribution tables for a height. */
export function createScoreTables(engine, heightInches) {
  const scoring = engine.getScoringData(heightInches);
  const { weightCurves, calibration, archetypeWeights } = scoring;
  const attributeCount = engine.ATTRIBUTES.length;
  const ratingMin = engine.RATING_MIN;
  const ratingMax = engine.RATING_MAX;
  const length = ratingMax - ratingMin + 1;

  const tables = archetypeWeights.map((weightRow) => {
    const num = [];
    const den = [];
    const monotone = [];

    for (let index = 0; index < attributeCount; index++) {
      const weight = weightRow[index];
      const curve = weightCurves[index];
      const numRow = new Array(length);
      const denRow = new Array(length);
      let isMonotone = true;
      let previous = -Infinity;

      for (let rating = ratingMin; rating <= ratingMax; rating++) {
        const curveValue = curve[rating - ratingMin];
        const denominator = weight * curveValue;
        const numerator = denominator * rating;
        numRow[rating - ratingMin] = numerator;
        denRow[rating - ratingMin] = denominator;
        if (denominator < previous) isMonotone = false;
        previous = denominator;
      }

      num.push(numRow);
      den.push(denRow);
      monotone.push(isMonotone);
    }

    // Safe upper bound on the score gain per additional base point. The
    // denominator is bounded below by the sum of each attribute's minimum
    // contribution, and the reference score is bounded by the rating range.
    let minDen = 0;
    for (let index = 0; index < attributeCount; index++) {
      let rowMin = Infinity;
      for (let offset = 0; offset < length; offset++) {
        if (den[index][offset] < rowMin) rowMin = den[index][offset];
      }
      minDen += rowMin;
    }

    const maxGain = [];
    for (let index = 0; index < attributeCount; index++) {
      const row = new Array(length).fill(0);
      for (let rating = ratingMin; rating < ratingMax; rating++) {
        const offset = rating - ratingMin;
        const deltaN = num[index][offset + 1] - num[index][offset];
        const deltaD = den[index][offset + 1] - den[index][offset];
        const denominator = minDen + deltaD;
        if (denominator <= 0) continue;
        const gainAtLow = (deltaN - ratingMin * deltaD) / denominator;
        const gainAtHigh = (deltaN - ratingMax * deltaD) / denominator;
        row[offset] = Math.max(gainAtLow, gainAtHigh, 0);
      }

      // Suffix maximum: the best gain available at or above a rating.
      let running = 0;
      for (let offset = length - 1; offset >= 0; offset--) {
        if (row[offset] > running) running = row[offset];
        row[offset] = running;
      }
      maxGain.push(row);
    }

    return { num, den, monotone, maxGain };
  });

  return { calibration, tables };
}

/** The weighted score that maps to a given displayed Overall. */
export function scoreForOverall(overall, calibration) {
  const { scoreMin, scoreMax, overallMin, overallMax } = calibration;
  return scoreMin + ((overall - overallMin) * (scoreMax - scoreMin)) / (overallMax - overallMin);
}

/** Raw five-rung ladders and effective values for every base rating. */
export function createRawLadderTables(engine, heightInches, ceilings, weightRow) {
  const attributeCount = engine.ATTRIBUTES.length;
  const ratingMin = engine.RATING_MIN;
  const rungCount = engine.RUNG_COUNT;
  const tables = [];

  for (let index = 0; index < attributeCount; index++) {
    const ceiling = ceilings[index];
    const gains = [];
    const effective = [];

    for (let base = ratingMin; base <= ceiling; base++) {
      const ladder = engine.computeLadderGains(weightRow, index, base, ceiling);
      gains.push(ladder);

      const values = [base];
      let cumulative = 0;
      for (let rung = 1; rung <= rungCount; rung++) {
        cumulative += ladder[rung - 1] ?? 0;
        values.push(Math.min(ceiling, base + cumulative));
      }
      effective.push(values);
    }

    tables.push({ gains, effective });
  }

  return tables;
}

/**
 * Build the option list for one attribute.
 *
 * `requirement` is the effective-rating lower bound from the chosen badge /
 * threshold combination. `goal` is the normalised attribute goal, or null.
 * For each base rating only the minimum rung count that satisfies the
 * requirement is kept.
 */
export function buildOptionsForAttribute({
  engine,
  rawTable,
  requirement,
  goal,
  ratingMin,
}) {
  const rungCount = engine.RUNG_COUNT;
  const ceiling = ratingMin + rawTable.effective.length - 1;
  let effectiveLower = requirement;
  let exactValue = null;
  let atMostValue = null;

  if (goal) {
    if (goal.mode === 'atLeast') {
      effectiveLower = Math.max(effectiveLower, goal.value);
    } else if (goal.mode === 'exact') {
      exactValue = goal.value;
      effectiveLower = Math.max(effectiveLower, goal.value);
    } else if (goal.mode === 'atMost') {
      atMostValue = goal.value;
    }
  }

  const hasRequirement = effectiveLower > ratingMin
    || exactValue !== null
    || atMostValue !== null;
  const maxBase = atMostValue !== null
    ? Math.min(ceiling, atMostValue)
    : exactValue !== null
      ? Math.min(ceiling, exactValue)
      : ceiling;

  const options = [];

  for (let base = ratingMin; base <= maxBase; base++) {
    const values = rawTable.effective[base - ratingMin];

    if (atMostValue !== null) {
      if (base > atMostValue) continue;
      options.push({ base, k: 0, effective: base });
      continue;
    }

    if (!hasRequirement) {
      options.push({ base, k: 0, effective: base });
      continue;
    }

    let chosenK = -1;
    for (let rung = 0; rung <= rungCount; rung++) {
      const value = values[rung];
      if (exactValue !== null) {
        if (value === exactValue) {
          chosenK = rung;
          break;
        }
      } else if (value >= effectiveLower) {
        chosenK = rung;
        break;
      }
    }

    if (chosenK < 0) continue;
    options.push({ base, k: chosenK, effective: values[chosenK] });
  }

  if (options.length === 0) {
    return { options: [], minBase: 0, maxBase: -1, minBreakers: 0 };
  }

  let minBreakers = Infinity;
  for (const option of options) {
    if (option.k < minBreakers) minBreakers = option.k;
  }

  return {
    options,
    minBase: options[0].base,
    maxBase: options[options.length - 1].base,
    minBreakers,
  };
}

/** Score one full base vector for one archetype. */
export function computeScore(base, scoreTable, ratingMin) {
  let numerator = 0;
  let denominator = 0;

  for (let index = 0; index < base.length; index++) {
    const offset = base[index] - ratingMin;
    numerator += scoreTable.num[index][offset];
    denominator += scoreTable.den[index][offset];
  }

  return denominator === 0 ? ratingMin : Math.max(numerator / denominator, ratingMin);
}

/** Map a weighted score through a height calibration. */
export function mapScoreToOverall(score, calibration) {
  const scoreMin = calibration.scoreMin;
  const scoreMax = calibration.scoreMax;
  const overallMin = calibration.overallMin;
  const overallMax = calibration.overallMax;
  return overallMin + ((overallMax - overallMin) * (score - scoreMin)) / (scoreMax - scoreMin);
}

/**
 * Min/max score terms for one attribute over a base-rating domain.
 * Uses the endpoints when the curve is monotone, otherwise scans the range.
 */
export function termRange(scoreTable, attributeIndex, lower, upper, ratingMin) {
  const numRow = scoreTable.num[attributeIndex];
  const denRow = scoreTable.den[attributeIndex];

  if (scoreTable.monotone[attributeIndex]) {
    const lowOffset = lower - ratingMin;
    const highOffset = upper - ratingMin;
    return {
      minNum: numRow[lowOffset],
      maxNum: numRow[highOffset],
      minDen: denRow[lowOffset],
      maxDen: denRow[highOffset],
    };
  }

  let minNum = Infinity;
  let maxNum = -Infinity;
  let minDen = Infinity;
  let maxDen = -Infinity;

  for (let rating = lower; rating <= upper; rating++) {
    const offset = rating - ratingMin;
    if (numRow[offset] < minNum) minNum = numRow[offset];
    if (numRow[offset] > maxNum) maxNum = numRow[offset];
    if (denRow[offset] < minDen) minDen = denRow[offset];
    if (denRow[offset] > maxDen) maxDen = denRow[offset];
  }

  return { minNum, maxNum, minDen, maxDen };
}

/**
 * Order attributes for the search: required attributes first, then the most
 * tether-constrained, then the most expensive / least flexible.
 */
export function computeAttributeOrder({
  engine,
  optionInfos,
  rules,
  scoreTable,
  combination,
  goalByIndex,
  ceilings,
}) {
  const attributeCount = engine.ATTRIBUTES.length;
  const ratingMin = engine.RATING_MIN;
  const degree = new Array(attributeCount).fill(0);

  for (const rule of rules) {
    degree[rule.targetIndex] += 1;
    degree[rule.sourceIndex] += 1;
  }

  const reference = Math.min(engine.RATING_MAX, Math.max(ratingMin, 70));
  const referenceOffset = reference - ratingMin;
  const previousOffset = Math.max(0, referenceOffset - 1);
  const marginal = new Array(attributeCount).fill(0);

  for (let index = 0; index < attributeCount; index++) {
    marginal[index] = scoreTable.num[index][referenceOffset]
      - scoreTable.num[index][previousOffset];
  }

  const items = [];
  for (let index = 0; index < attributeCount; index++) {
    const goal = goalByIndex.get(index) ?? null;
    const hasRequirement = combination[index] > ratingMin || goal !== null;
    items.push({
      index,
      hasRequirement: hasRequirement ? 1 : 0,
      degree: degree[index],
      optionCount: optionInfos[index].options.length,
      marginal: marginal[index],
      ceiling: ceilings[index],
    });
  }

  items.sort((left, right) => (
    right.hasRequirement - left.hasRequirement
    || right.degree - left.degree
    || left.optionCount - right.optionCount
    || right.marginal - left.marginal
    || left.ceiling - right.ceiling
    || left.index - right.index
  ));

  return items.map((item) => item.index);
}

export default buildOptionsForAttribute;
