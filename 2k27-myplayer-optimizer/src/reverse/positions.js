/**
 * Cross-position badge economy evaluation for a complete build.
 *
 * In the builder engine, ceilings, tethers, Overall scores, cap-breaker
 * ladders and badge unlocks depend only on the body dimensions and ratings.
 * Badge tokens and badge slots also depend on position, so an identical body
 * and attribute spread can earn extra badge slots or tokens at another legal
 * position.
 */

const sum = (values) => values.reduce((total, value) => total + value, 0);

/**
 * Rank two legal position entries for the same build:
 *   1. More live badge slots (`getAvailableBadgeSlots`)
 *   2. More total badge tokens (`getBadgeTokens`)
 *   3. Preferred / requested position on an exact total tie
 *   4. Canonical engine position order
 */
export function comparePositionEntries(
  left,
  right,
  preferredPosition = null,
  positionOrder = [],
) {
  if (left.liveSlotTotal !== right.liveSlotTotal) {
    return right.liveSlotTotal - left.liveSlotTotal;
  }
  if (left.tokenTotal !== right.tokenTotal) {
    return right.tokenTotal - left.tokenTotal;
  }
  if (preferredPosition !== null) {
    const leftPreferred = left.position === preferredPosition;
    const rightPreferred = right.position === preferredPosition;
    if (leftPreferred !== rightPreferred) return leftPreferred ? -1 : 1;
  }
  const leftIndex = positionOrder.indexOf(left.position);
  const rightIndex = positionOrder.indexOf(right.position);
  if (leftIndex !== rightIndex) return leftIndex - rightIndex;
  return left.position.localeCompare(right.position);
}

/**
 * Evaluate badge tokens and slots across every position that legally accepts
 * the build's exact body and base ratings.
 *
 * Returns `null` when no position accepts the body.
 *
 * @param {{
 *   engine: object,
 *   body: {heightInches:number, weightPounds:number, wingspanInches:number},
 *   ratings: number[],
 *   requestedPosition?: string|null,
 *   activePosition?: string|null,
 * }} params
 */
export function evaluateBuildPositions({
  engine,
  body,
  ratings,
  requestedPosition = null,
  activePosition = null,
}) {
  const { heightInches, weightPounds, wingspanInches } = body;
  const legalPositions = engine.POSITIONS.filter((position) => (
    engine.getCaps(position, heightInches, weightPounds, wingspanInches).legal
  ));

  if (legalPositions.length === 0) return null;

  const baseBadgeCounts = engine.countBadgesByDiscipline(ratings, heightInches);
  const rawEntries = legalPositions.map((position) => {
    let tokens = engine.DISCIPLINES.map(() => 0);
    let liveSlots = engine.DISCIPLINES.map(() => 0);
    let allocatedSlots = engine.DISCIPLINES.map(() => 0);

    try {
      tokens = engine.getBadgeTokens(ratings, heightInches, position);
      liveSlots = engine.getAvailableBadgeSlots(tokens, baseBadgeCounts);
      allocatedSlots = engine.allocateBadgeSlots(tokens, baseBadgeCounts);
    } catch {
      // Missing token tables degrade cleanly to zeros.
    }

    return {
      position,
      tokens: tokens.slice(),
      tokenTotal: sum(tokens),
      liveSlots: liveSlots.slice(),
      liveSlotTotal: sum(liveSlots),
      allocatedSlots: allocatedSlots.slice(),
      allocatedSlotTotal: sum(allocatedSlots),
    };
  });

  rawEntries.sort((left, right) => comparePositionEntries(
    left,
    right,
    requestedPosition,
    engine.POSITIONS,
  ));

  const bestEntry = rawEntries[0];
  const bestPosition = bestEntry.position;
  const bestPositions = rawEntries
    .filter((entry) => (
      entry.liveSlotTotal === bestEntry.liveSlotTotal
      && entry.tokenTotal === bestEntry.tokenTotal
    ))
    .map((entry) => entry.position);

  const selectedPosition = activePosition && legalPositions.includes(activePosition)
    ? activePosition
    : requestedPosition !== null && legalPositions.includes(requestedPosition)
      ? requestedPosition
      : bestPosition;

  const selectedEntry = rawEntries.find((entry) => entry.position === selectedPosition)
    ?? bestEntry;

  const options = rawEntries.map((entry) => {
    const tokenDelta = entry.tokenTotal - selectedEntry.tokenTotal;
    const liveSlotDelta = entry.liveSlotTotal - selectedEntry.liveSlotTotal;
    const allocatedSlotDelta = entry.allocatedSlotTotal - selectedEntry.allocatedSlotTotal;

    const disciplineDeltas = engine.DISCIPLINES.map((discipline, index) => ({
      discipline,
      index,
      tokenDelta: entry.tokens[index] - selectedEntry.tokens[index],
      liveSlotDelta: entry.liveSlots[index] - selectedEntry.liveSlots[index],
      allocatedSlotDelta: entry.allocatedSlots[index] - selectedEntry.allocatedSlots[index],
    })).filter((delta) => (
      delta.tokenDelta !== 0 || delta.liveSlotDelta !== 0
    ));

    const gainsMoreTotal = liveSlotDelta > 0
      || (liveSlotDelta === 0 && tokenDelta > 0);
    const hasDisciplineGain = disciplineDeltas.some(
      (delta) => delta.liveSlotDelta > 0 || delta.tokenDelta > 0,
    );
    const strictlyBetter = entry.tokens.every(
      (value, index) => value >= selectedEntry.tokens[index],
    )
      && entry.liveSlots.every(
        (value, index) => value >= selectedEntry.liveSlots[index],
      )
      && (tokenDelta > 0 || liveSlotDelta > 0);

    return {
      position: entry.position,
      tokens: entry.tokens.slice(),
      tokenTotal: entry.tokenTotal,
      liveSlots: entry.liveSlots.slice(),
      liveSlotTotal: entry.liveSlotTotal,
      allocatedSlots: entry.allocatedSlots.slice(),
      allocatedSlotTotal: entry.allocatedSlotTotal,
      tokenDelta,
      liveSlotDelta,
      allocatedSlotDelta,
      disciplineDeltas,
      isCurrent: entry.position === selectedPosition,
      isRequested: requestedPosition !== null && entry.position === requestedPosition,
      isBest: entry.liveSlotTotal === bestEntry.liveSlotTotal
        && entry.tokenTotal === bestEntry.tokenTotal,
      isRecommended: entry.position === bestPosition,
      gainsMoreTotal,
      hasDisciplineGain,
      strictlyBetter,
    };
  });

  const hasBetterPosition = bestEntry.liveSlotTotal > selectedEntry.liveSlotTotal
    || (bestEntry.liveSlotTotal === selectedEntry.liveSlotTotal
      && bestEntry.tokenTotal > selectedEntry.tokenTotal);
  const hasDisciplineTradeoffs = options.some((option) => (
    !option.isCurrent && !option.gainsMoreTotal && option.hasDisciplineGain
  ));
  const hasDifferences = options.some((option) => (
    !option.isCurrent
    && (option.liveSlotDelta !== 0
      || option.tokenDelta !== 0
      || option.disciplineDeltas.length > 0)
  ));

  return {
    selectedPosition,
    badgeSummary: {
      tokens: selectedEntry.tokens.slice(),
      tokenTotal: selectedEntry.tokenTotal,
      liveSlots: selectedEntry.liveSlots.slice(),
      liveSlotTotal: selectedEntry.liveSlotTotal,
      allocatedSlots: selectedEntry.allocatedSlots.slice(),
      allocatedSlotTotal: selectedEntry.allocatedSlotTotal,
      baseBadgeCounts: baseBadgeCounts.slice(),
    },
    positions: {
      current: selectedPosition,
      requested: requestedPosition,
      best: bestPosition,
      bestPositions,
      legalCount: options.length,
      hasBetterPosition,
      hasDisciplineTradeoffs,
      hasDifferences,
      options,
    },
  };
}

export default evaluateBuildPositions;
