/**
 * Tether-aware branch-and-bound search and exact leaf verification.
 *
 * The search only proposes candidates. Every accepted build is re-checked
 * through the engine's forward builder: tether closure, Overall, cap-breaker
 * ladders, effective overlay, goals, badges, thresholds and `validateBuild`.
 */

import { fillBuild } from '../fill.js';
import {
  computeScore,
  mapScoreToOverall,
  scoreForOverall,
  termRange,
} from './options.js';
import { evaluateBuildPositions } from './positions.js';

const now = () => (
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
);

/**
 * Record what stopped the search and why. `stats.bounded` stays the summary
 * flag; `stats.boundedBy` / `stats.attemptBoundedBy` let the solver report an
 * honest reason instead of calling every bound a timeout.
 */
export function markBounded(stats, reason) {
  stats.bounded = true;
  if (!stats.boundedBy) stats.boundedBy = new Set();
  stats.boundedBy.add(reason);
  if (!stats.attemptBoundedBy) stats.attemptBoundedBy = new Set();
  stats.attemptBoundedBy.add(reason);
}

/**
 * Propagate tether difference constraints through the base-rating domains.
 * A rule `{ target, source, maxDelta }` means target - source <= maxDelta.
 */
export function propagateDomains(lower, upper, rules, ceilings, ratingMin) {
  let changed = true;

  while (changed) {
    changed = false;

    for (const rule of rules) {
      const target = rule.targetIndex;
      const source = rule.sourceIndex;
      const maxDelta = rule.maxDelta;

      const requiredSource = lower[target] - maxDelta;
      if (requiredSource > ceilings[source]) return false;
      if (requiredSource > lower[source]) {
        lower[source] = requiredSource;
        if (lower[source] > upper[source]) return false;
        changed = true;
      }

      const allowedTarget = upper[source] + maxDelta;
      if (allowedTarget < ratingMin) return false;
      if (allowedTarget < upper[target]) {
        upper[target] = allowedTarget;
        if (lower[target] > upper[target]) return false;
        changed = true;
      }
    }
  }

  return true;
}

/**
 * Deterministic ranking: base total, breakers, live badge slots, badge tokens,
 * raw score, body, base vector, breaker counts, position.
 */
export function compareRecords(left, right) {
  if (left.cost.baseTotal !== right.cost.baseTotal) {
    return left.cost.baseTotal - right.cost.baseTotal;
  }
  if (left.cost.breakersUsed !== right.cost.breakersUsed) {
    return left.cost.breakersUsed - right.cost.breakersUsed;
  }

  const leftLiveSlots = left.badgeSummary?.liveSlotTotal ?? 0;
  const rightLiveSlots = right.badgeSummary?.liveSlotTotal ?? 0;
  if (leftLiveSlots !== rightLiveSlots) {
    return rightLiveSlots - leftLiveSlots;
  }

  const leftTokens = left.badgeSummary?.tokenTotal ?? 0;
  const rightTokens = right.badgeSummary?.tokenTotal ?? 0;
  if (leftTokens !== rightTokens) {
    return rightTokens - leftTokens;
  }

  if (left.ovr.rawScore !== right.ovr.rawScore) {
    return left.ovr.rawScore - right.ovr.rawScore;
  }

  const leftBody = left.build.body;
  const rightBody = right.build.body;
  if (leftBody.heightInches !== rightBody.heightInches) {
    return leftBody.heightInches - rightBody.heightInches;
  }
  if (leftBody.weightPounds !== rightBody.weightPounds) {
    return leftBody.weightPounds - rightBody.weightPounds;
  }
  if (leftBody.wingspanInches !== rightBody.wingspanInches) {
    return leftBody.wingspanInches - rightBody.wingspanInches;
  }

  for (let index = 0; index < left.build.ratings.length; index++) {
    if (left.build.ratings[index] !== right.build.ratings[index]) {
      return left.build.ratings[index] - right.build.ratings[index];
    }
  }

  for (let index = 0; index < left.build.rungGains.length; index++) {
    const leftCount = left.build.rungGains[index].length;
    const rightCount = right.build.rungGains[index].length;
    if (leftCount !== rightCount) return leftCount - rightCount;
  }

  return String(left.build.position ?? '').localeCompare(
    String(right.build.position ?? ''),
  );
}

/** Bounded top-K list with dedupe by body + base vector. */
export function createTopK(limit, compare = compareRecords) {
  const items = [];
  const byKey = new Map();

  function keyOf(record) {
    const { heightInches, weightPounds, wingspanInches } = record.build.body;
    return `${heightInches}/${weightPounds}/${wingspanInches}|${record.build.ratings.join(',')}`;
  }

  function insert(record) {
    const key = keyOf(record);
    const existing = byKey.get(key);

    if (existing) {
      if (compare(record, existing) < 0) {
        const index = items.indexOf(existing);
        if (index >= 0) items[index] = record;
        byKey.set(key, record);
        items.sort(compare);
      }
      return;
    }

    if (items.length < limit) {
      items.push(record);
      byKey.set(key, record);
      items.sort(compare);
      return;
    }

    const worst = items[items.length - 1];
    if (compare(record, worst) < 0) {
      byKey.delete(keyOf(worst));
      items[items.length - 1] = record;
      byKey.set(key, record);
      items.sort(compare);
    }
  }

  function isFull() {
    return items.length >= limit;
  }

  function cannotBeat(baseTotal, breakersUsed) {
    if (items.length < limit) return false;
    const worst = items[items.length - 1];
    if (baseTotal > worst.cost.baseTotal) return true;
    if (baseTotal === worst.cost.baseTotal && breakersUsed > worst.cost.breakersUsed) {
      return true;
    }
    return false;
  }

  function worst() {
    return items.length >= limit ? items[items.length - 1] : null;
  }

  return {
    insert,
    isFull,
    cannotBeat,
    worst,
    items: () => items.slice(),
  };
}

/**
 * Validate one candidate build through the engine's forward builder and turn
 * it into a result record. Returns null when any rule fails.
 */
export function evaluateBuildRecord({
  engine,
  request,
  body,
  base,
  counts,
  thresholdEvaluator = null,
  assumedArchetype = null,
}) {
  const heightInches = body.heightInches;
  let caps = null;
  if (request.position !== null) {
    caps = engine.getCaps(
      request.position,
      heightInches,
      body.weightPounds,
      body.wingspanInches,
    );
  } else {
    for (const position of engine.POSITIONS) {
      const candidate = engine.getCaps(
        position,
        heightInches,
        body.weightPounds,
        body.wingspanInches,
      );
      if (candidate.legal) {
        caps = candidate;
        break;
      }
    }
  }
  if (!caps || !caps.legal) return null;
  const ceilings = caps.ceilings;

  const tethered = engine.applyTethers(base, { heightInches, ceilings });
  for (let index = 0; index < base.length; index++) {
    if (tethered.attributes[index] !== base[index]) return null;
  }

  const ovr = engine.calculateOVR(base, heightInches, ceilings);
  if (ovr.overall !== engine.RATING_MAX) return null;

  const ladderInfo = engine.getCapBreakerLadders(base, heightInches, ceilings);
  if (assumedArchetype !== null && ladderInfo.archetype !== assumedArchetype) {
    return null;
  }
  const effective = base.map((value, index) => {
    const ladder = ladderInfo.ladders[index];
    let gain = 0;
    for (let rung = 0; rung < counts[index]; rung++) {
      gain += ladder[rung] ?? 0;
    }
    return Math.min(ceilings[index], value + gain);
  });

  for (const goal of request.goals) {
    const value = effective[goal.index];
    if (goal.mode === 'atLeast' && value < goal.value) return null;
    if (goal.mode === 'exact' && value !== goal.value) return null;
    if (goal.mode === 'atMost') {
      if (base[goal.index] > goal.value) return null;
      if (counts[goal.index] !== 0) return null;
      if (value > goal.value) return null;
    }
  }

  for (const badge of request.badges) {
    if (heightInches < badge.minHeightInches || heightInches > badge.maxHeightInches) {
      return null;
    }
    const requirements = badge.tiers?.[badge.tier]?.requirements ?? [];
    if (requirements.length === 0) return null;
    if (!engine.requirementsMet(requirements, effective)) return null;
  }

  for (const threshold of request.thresholds) {
    const requirements = threshold.requirements ?? [];
    if (requirements.length === 0) continue;
    if (!engine.requirementsMet(requirements, effective)) return null;
  }

  if (typeof thresholdEvaluator === 'function') {
    let ok = false;
    try {
      ok = Boolean(thresholdEvaluator(effective, {
        base: base.slice(),
        body: { ...body },
        heightInches,
        ceilings: ceilings.slice(),
        ladders: ladderInfo.ladders,
        counts: counts.slice(),
        engine,
      }));
    } catch {
      ok = false;
    }
    if (!ok) return null;
  }

  const used = counts.reduce((total, value) => total + value, 0);
  if (used > request.breakers) return null;

  const positionInfo = evaluateBuildPositions({
    engine,
    body,
    ratings: base,
    requestedPosition: request.position,
  });
  if (!positionInfo) return null;
  const chosenPosition = positionInfo.selectedPosition;

  const validation = engine.validateBuild({
    position: chosenPosition,
    body,
    attributes: base,
    requireOverall99: true,
  });
  if (!validation.isLegal || !validation.hits99) return null;

  const goals = request.goals.map((goal) => {
    const index = goal.index;
    return {
      attribute: goal.attribute,
      index,
      mode: goal.mode,
      target: goal.value,
      achieved: goal.mode === 'atMost' ? base[index] : effective[index],
      effective: effective[index],
      base: base[index],
      fromBreakers: effective[index] - base[index],
      met: true,
    };
  });

  const badges = request.badges.map((badge) => ({
    badgeId: badge.badgeId,
    name: badge.name,
    tier: badge.tier,
    met: true,
    requirements: badge.tiers[badge.tier].requirements,
  }));

  const thresholds = request.thresholds.map((threshold) => ({
    id: threshold.id,
    kind: threshold.kind,
    met: true,
  }));

  const unlockedBadges = engine.getBadgeUnlocks(effective, heightInches).map((badge) => ({
    badgeId: badge.badgeId,
    name: badge.name,
    tier: badge.tier,
  }));

  return {
    build: {
      position: chosenPosition,
      body: { ...body },
      ratings: base.slice(),
      rungGains: ladderInfo.ladders.map((ladder, index) => ladder.slice(0, counts[index])),
      breakerBudget: request.breakers,
    },
    effective: effective.slice(),
    ovr: {
      overall: ovr.overall,
      detailed: ovr.detailed,
      rawScore: ovr.rawScore,
      roundedScore: ovr.roundedScore,
      reachable: ovr.reachable,
      isComplete: ovr.isComplete,
      isPromoted: ovr.isPromoted,
      headroom: ovr.headroom,
    },
    cost: {
      baseTotal: base.reduce((total, value) => total + value, 0),
      breakersUsed: used,
    },
    goals,
    badges,
    thresholds,
    unlockedBadges,
    badgeSummary: positionInfo.badgeSummary,
    positions: positionInfo.positions,
    validation: {
      isLegal: validation.isLegal,
      hits99: validation.hits99,
      issues: validation.issues,
    },
  };
}

/**
 * Run the branch-and-bound search for one body, archetype and badge/threshold
 * combination.
 */
export function runSearch({
  engine,
  body,
  heightInches,
  ceilings,
  rules,
  request,
  assumedArchetype,
  scoreTable,
  allScoreTables,
  calibration,
  optionInfos,
  order,
  requiredCount,
  beamWidth = 0,
  budget,
  topK,
  stats,
  thresholdEvaluator,
  timeBudgetMs,
  startTime,
}) {
  const attributeCount = engine.ATTRIBUTES.length;
  const ratingMin = engine.RATING_MIN;
  const ratingMax = engine.RATING_MAX;
  const targetScore = scoreForOverall(ratingMax - 1, calibration);
  const hardUpper = new Array(attributeCount).fill(Infinity);
  for (const goal of request.goals) {
    if (goal.mode === 'atMost' || goal.mode === 'exact') {
      hardUpper[goal.index] = Math.min(hardUpper[goal.index], goal.value);
    }
  }

  const domainLower = Array.from(
    { length: attributeCount + 1 },
    () => new Array(attributeCount),
  );
  const domainUpper = Array.from(
    { length: attributeCount + 1 },
    () => new Array(attributeCount),
  );
  const assignedBase = new Array(attributeCount).fill(-1);
  const assignedK = new Array(attributeCount).fill(-1);
  const assignedEffective = new Array(attributeCount).fill(-1);

  for (let index = 0; index < attributeCount; index++) {
    domainLower[0][index] = optionInfos[index].minBase;
    domainUpper[0][index] = optionInfos[index].maxBase;
  }

  if (!propagateDomains(domainLower[0], domainUpper[0], rules, ceilings, ratingMin)) {
    return;
  }

  const minBreakers = optionInfos.map((info) => info.minBreakers);

  function verifyLeaf() {
    const base = assignedBase.slice();
    const counts = assignedK.slice();

    // Cheap checks first: score range, winning archetype, goals, badges and
    // thresholds on the option-table effective vector. Only survivors reach
    // the engine's full forward-builder validation.
    const assumedScore = computeScore(base, scoreTable, ratingMin);
    const assumedOvr = mapScoreToOverall(assumedScore, calibration);
    if (assumedOvr > ratingMax + 1e-6) return;
    if (assumedOvr <= ratingMax - 1 - 1e-6) return;

    for (let archetype = 0; archetype < allScoreTables.length; archetype++) {
      if (archetype === assumedArchetype) continue;
      const otherScore = computeScore(base, allScoreTables[archetype], ratingMin);
      if (otherScore > assumedScore + 1e-9) return;
    }

    for (const goal of request.goals) {
      const value = assignedEffective[goal.index];
      if (goal.mode === 'atLeast' && value < goal.value) return;
      if (goal.mode === 'exact' && value !== goal.value) return;
      if (goal.mode === 'atMost') {
        if (base[goal.index] > goal.value) return;
        if (counts[goal.index] !== 0) return;
        if (value > goal.value) return;
      }
    }

    for (const badge of request.badges) {
      if (heightInches < badge.minHeightInches || heightInches > badge.maxHeightInches) {
        return;
      }
      const requirements = badge.tiers?.[badge.tier]?.requirements ?? [];
      if (requirements.length === 0) return;
      if (!engine.requirementsMet(requirements, assignedEffective)) return;
    }

    for (const threshold of request.thresholds) {
      const requirements = threshold.requirements ?? [];
      if (requirements.length === 0) continue;
      if (!engine.requirementsMet(requirements, assignedEffective)) return;
    }

    const record = evaluateBuildRecord({
      engine,
      request,
      body,
      base,
      counts,
      thresholdEvaluator,
      assumedArchetype,
    });
    if (!record) return;

    for (let index = 0; index < attributeCount; index++) {
      if (record.effective[index] !== assignedEffective[index]) return;
    }

    topK.insert(record);
  }

  /**
   * Complete the unconstrained attributes with a tether-aware, gain-ranked
   * saturation pass that keeps the rest of the board lean, then verify the
   * whole build through the forward builder.
   */
  function completeAndVerify() {
    const lower = domainLower[requiredCount];
    const upper = domainUpper[requiredCount];
    const start = new Array(attributeCount);
    const fillTop = new Array(attributeCount);
    const localHardUpper = hardUpper.slice();

    for (let index = 0; index < attributeCount; index++) {
      if (assignedBase[index] >= 0) {
        start[index] = assignedBase[index];
        fillTop[index] = assignedBase[index];
        localHardUpper[index] = Math.min(localHardUpper[index], assignedBase[index]);
      } else {
        start[index] = lower[index];
        fillTop[index] = upper[index];
      }
    }

    const closed = engine.applyTethers(start, { heightInches, ceilings }).attributes;
    for (let index = 0; index < attributeCount; index++) {
      if (closed[index] > upper[index]) return;
    }

    const marginal = (index, rating) => scoreTable.maxGain[index][rating - ratingMin];
    const fill = fillBuild({
      engine,
      heightInches,
      ceilings,
      start: closed,
      fillTop,
      hardUpper: localHardUpper,
      marginal,
    });
    if (fill.overBudget) return;

    const base = fill.ratings;
    const counts = new Array(attributeCount).fill(0);
    for (let index = 0; index < attributeCount; index++) {
      if (assignedK[index] >= 0) counts[index] = assignedK[index];
    }

    const record = evaluateBuildRecord({
      engine,
      request,
      body,
      base,
      counts,
      thresholdEvaluator,
      assumedArchetype,
    });
    if (!record) return;

    topK.insert(record);
  }

  function search(depth, currentBaseTotal, currentBreakers, currentNum, currentDen) {
    if (stats.nodes >= stats.nodeBudget || stats.nodes >= stats.maxNodes) {
      markBounded(stats, 'node-budget');
      return;
    }
    if ((stats.nodes & 1023) === 0 && now() - startTime > timeBudgetMs) {
      markBounded(stats, 'time-budget');
      return;
    }
    stats.nodes += 1;

    if (depth === requiredCount) {
      stats.leaves += 1;
      if (requiredCount === attributeCount) verifyLeaf();
      else completeAndVerify();
      return;
    }

    const lower = domainLower[depth];
    const upper = domainUpper[depth];
    const attributeIndex = order[depth];
    const options = optionInfos[attributeIndex].options;
    const low = lower[attributeIndex];
    const high = upper[attributeIndex];

    let remainingBaseLower = 0;
    let remainingBreakersLower = 0;
    const remainingItems = [];
    for (let next = depth + 1; next < attributeCount; next++) {
      const index = order[next];
      remainingBaseLower += lower[index];
      remainingBreakersLower += minBreakers[index];
      const gain = scoreTable.maxGain[index][lower[index] - ratingMin];
      const avail = upper[index] - lower[index];
      if (avail > 0 && gain > 0) remainingItems.push({ gain, avail });
    }
    remainingItems.sort((left, right) => right.gain - left.gain);

    let minNumUnassigned = 0;
    let maxNumUnassigned = 0;
    let minDenUnassigned = 0;
    let maxDenUnassigned = 0;

    for (let next = depth; next < attributeCount; next++) {
      const index = order[next];
      const range = termRange(scoreTable, index, lower[index], upper[index], ratingMin);
      minNumUnassigned += range.minNum;
      maxNumUnassigned += range.maxNum;
      minDenUnassigned += range.minDen;
      maxDenUnassigned += range.maxDen;
    }

    const ownRange = termRange(scoreTable, attributeIndex, low, high, ratingMin);

    for (const option of options) {
      if (option.base < low) continue;
      if (option.base > high) break;

      const newBaseTotal = currentBaseTotal + option.base;
      const newBreakers = currentBreakers + option.k;
      if (newBreakers > budget) continue;

      const optionNum = scoreTable.num[attributeIndex][option.base - ratingMin];
      const optionDen = scoreTable.den[attributeIndex][option.base - ratingMin];

      const minNum = currentNum + optionNum + (minNumUnassigned - ownRange.minNum);
      const maxNum = currentNum + optionNum + (maxNumUnassigned - ownRange.maxNum);
      const minDen = currentDen + optionDen + (minDenUnassigned - ownRange.minDen);
      const maxDen = currentDen + optionDen + (maxDenUnassigned - ownRange.maxDen);

      const minScore = maxDen > 0 ? minNum / maxDen : ratingMin;
      const maxScore = minDen > 0 ? maxNum / minDen : ratingMin;
      const minOvr = mapScoreToOverall(minScore, calibration);
      const maxOvr = mapScoreToOverall(maxScore, calibration);

      if (minOvr > ratingMax + 1e-6) continue;
      if (maxOvr <= ratingMax - 1 - 1e-6) continue;

      const requiredGain = targetScore - minScore;
      let minAdditionalPoints = 0;
      if (requiredGain > 0) {
        let remainingGain = requiredGain;
        let fractionalPoints = 0;
        for (const item of remainingItems) {
          if (remainingGain <= 0) break;
          const maxGain = item.gain * item.avail;
          if (maxGain <= remainingGain) {
            fractionalPoints += item.avail;
            remainingGain -= maxGain;
          } else {
            fractionalPoints += remainingGain / item.gain;
            remainingGain = 0;
            break;
          }
        }
        if (remainingGain > 0) continue;
        minAdditionalPoints = Math.ceil(fractionalPoints);
      }

      if (topK.isFull()) {
        const optimisticBase = newBaseTotal + remainingBaseLower + minAdditionalPoints;
        const optimisticBreakers = newBreakers + remainingBreakersLower;
        if (topK.cannotBeat(optimisticBase, optimisticBreakers)) continue;

        // Budget-constrained score upper bound: even the most optimistic
        // allocation of the remaining base budget cannot reach the target.
        const worst = topK.worst();
        const extraBudget = worst.cost.baseTotal - newBaseTotal - remainingBaseLower;
        if (extraBudget < 0) continue;
        let maxGain = 0;
        let budgetLeft = extraBudget;
        for (const item of remainingItems) {
          if (budgetLeft <= 0) break;
          const points = Math.min(item.avail, budgetLeft);
          maxGain += points * item.gain;
          budgetLeft -= points;
        }
        if (minScore + maxGain < targetScore) continue;
      }
      if (newBreakers + remainingBreakersLower > budget) continue;

      const childLower = domainLower[depth + 1];
      const childUpper = domainUpper[depth + 1];
      for (let index = 0; index < attributeCount; index++) {
        childLower[index] = lower[index];
        childUpper[index] = upper[index];
      }
      childLower[attributeIndex] = option.base;
      childUpper[attributeIndex] = option.base;

      if (!propagateDomains(childLower, childUpper, rules, ceilings, ratingMin)) {
        continue;
      }

      let feasible = true;
      for (let next = depth + 1; next < attributeCount; next++) {
        const index = order[next];
        if (childLower[index] > optionInfos[index].maxBase
          || childUpper[index] < optionInfos[index].minBase) {
          feasible = false;
          break;
        }
      }
      if (!feasible) continue;

      assignedBase[attributeIndex] = option.base;
      assignedK[attributeIndex] = option.k;
      assignedEffective[attributeIndex] = option.effective;

      search(
        depth + 1,
        newBaseTotal,
        newBreakers,
        currentNum + optionNum,
        currentDen + optionDen,
      );

      assignedBase[attributeIndex] = -1;
      assignedK[attributeIndex] = -1;
      assignedEffective[attributeIndex] = -1;
    }
  }

  function compareBaseVectors(left, right) {
    for (let index = 0; index < left.length; index++) {
      if (left[index] !== right[index]) return left[index] - right[index];
    }
    return 0;
  }

  /**
   * Bounded-width beam search over the constrained attributes. It uses the
   * same bounds and tether propagation as the exact search, but keeps only the
   * most promising partial states at each level. The unconstrained board is
   * completed by `completeAndVerify`.
   */
  function runBeamSearch() {
    const width = Math.max(1, beamWidth);
    let beam = [{
      base: new Array(attributeCount).fill(-1),
      k: new Array(attributeCount).fill(-1),
      effective: new Array(attributeCount).fill(-1),
      lower: domainLower[0].slice(),
      upper: domainUpper[0].slice(),
      baseTotal: 0,
      breakers: 0,
      num: 0,
      den: 0,
      optimisticBase: 0,
    }];

    for (let depth = 0; depth < requiredCount; depth++) {
      if (stats.nodes >= stats.nodeBudget || stats.nodes >= stats.maxNodes) {
        markBounded(stats, 'node-budget');
        break;
      }
      if (now() - startTime > timeBudgetMs) {
        markBounded(stats, 'time-budget');
        break;
      }

      const attributeIndex = order[depth];
      const options = optionInfos[attributeIndex].options;
      const nextBeam = [];

      for (const state of beam) {
        stats.nodes += 1;
        const lower = state.lower;
        const upper = state.upper;
        const low = lower[attributeIndex];
        const high = upper[attributeIndex];

        let remainingBaseLower = 0;
        let remainingBreakersLower = 0;
        const remainingItems = [];
        for (let next = depth + 1; next < attributeCount; next++) {
          const index = order[next];
          remainingBaseLower += lower[index];
          remainingBreakersLower += minBreakers[index];
          const gain = scoreTable.maxGain[index][lower[index] - ratingMin];
          const avail = upper[index] - lower[index];
          if (avail > 0 && gain > 0) remainingItems.push({ gain, avail });
        }
        remainingItems.sort((left, right) => right.gain - left.gain);

        let minNumUnassigned = 0;
        let maxNumUnassigned = 0;
        let minDenUnassigned = 0;
        let maxDenUnassigned = 0;
        for (let next = depth; next < attributeCount; next++) {
          const index = order[next];
          const range = termRange(scoreTable, index, lower[index], upper[index], ratingMin);
          minNumUnassigned += range.minNum;
          maxNumUnassigned += range.maxNum;
          minDenUnassigned += range.minDen;
          maxDenUnassigned += range.maxDen;
        }
        const ownRange = termRange(scoreTable, attributeIndex, low, high, ratingMin);

        for (const option of options) {
          if (option.base < low) continue;
          if (option.base > high) break;

          const newBaseTotal = state.baseTotal + option.base;
          const newBreakers = state.breakers + option.k;
          if (newBreakers > budget) continue;

          const optionNum = scoreTable.num[attributeIndex][option.base - ratingMin];
          const optionDen = scoreTable.den[attributeIndex][option.base - ratingMin];

          const minNum = state.num + optionNum + (minNumUnassigned - ownRange.minNum);
          const maxNum = state.num + optionNum + (maxNumUnassigned - ownRange.maxNum);
          const minDen = state.den + optionDen + (minDenUnassigned - ownRange.minDen);
          const maxDen = state.den + optionDen + (maxDenUnassigned - ownRange.maxDen);

          const minScore = maxDen > 0 ? minNum / maxDen : ratingMin;
          const maxScore = minDen > 0 ? maxNum / minDen : ratingMin;
          const minOvr = mapScoreToOverall(minScore, calibration);
          const maxOvr = mapScoreToOverall(maxScore, calibration);

          if (minOvr > ratingMax + 1e-6) continue;
          if (maxOvr <= ratingMax - 1 - 1e-6) continue;

          const requiredGain = targetScore - minScore;
          let minAdditionalPoints = 0;
          if (requiredGain > 0) {
            let remainingGain = requiredGain;
            let fractionalPoints = 0;
            for (const item of remainingItems) {
              if (remainingGain <= 0) break;
              const maxGain = item.gain * item.avail;
              if (maxGain <= remainingGain) {
                fractionalPoints += item.avail;
                remainingGain -= maxGain;
              } else {
                fractionalPoints += remainingGain / item.gain;
                remainingGain = 0;
                break;
              }
            }
            if (remainingGain > 0) continue;
            minAdditionalPoints = Math.ceil(fractionalPoints);
          }

          const optimisticBase = newBaseTotal + remainingBaseLower + minAdditionalPoints;
          const optimisticBreakers = newBreakers + remainingBreakersLower;
          if (topK.isFull() && topK.cannotBeat(optimisticBase, optimisticBreakers)) continue;
          if (newBreakers + remainingBreakersLower > budget) continue;

          if (topK.isFull()) {
            const worst = topK.worst();
            const extraBudget = worst.cost.baseTotal - newBaseTotal - remainingBaseLower;
            if (extraBudget < 0) continue;
            let maxGain = 0;
            let budgetLeft = extraBudget;
            for (const item of remainingItems) {
              if (budgetLeft <= 0) break;
              const points = Math.min(item.avail, budgetLeft);
              maxGain += points * item.gain;
              budgetLeft -= points;
            }
            if (minScore + maxGain < targetScore) continue;
          }

          const childLower = lower.slice();
          const childUpper = upper.slice();
          childLower[attributeIndex] = option.base;
          childUpper[attributeIndex] = option.base;
          if (!propagateDomains(childLower, childUpper, rules, ceilings, ratingMin)) continue;

          let feasible = true;
          for (let next = depth + 1; next < attributeCount; next++) {
            const index = order[next];
            if (childLower[index] > optionInfos[index].maxBase
              || childUpper[index] < optionInfos[index].minBase) {
              feasible = false;
              break;
            }
          }
          if (!feasible) continue;

          const childBase = state.base.slice();
          const childK = state.k.slice();
          const childEffective = state.effective.slice();
          childBase[attributeIndex] = option.base;
          childK[attributeIndex] = option.k;
          childEffective[attributeIndex] = option.effective;

          nextBeam.push({
            base: childBase,
            k: childK,
            effective: childEffective,
            lower: childLower,
            upper: childUpper,
            baseTotal: newBaseTotal,
            breakers: newBreakers,
            num: state.num + optionNum,
            den: state.den + optionDen,
            optimisticBase,
          });
        }
      }

      if (nextBeam.length === 0) {
        beam = [];
        break;
      }

      nextBeam.sort((left, right) => (
        left.optimisticBase - right.optimisticBase
        || left.breakers - right.breakers
        || left.baseTotal - right.baseTotal
        || compareBaseVectors(left.base, right.base)
      ));

      if (nextBeam.length > width) {
        markBounded(stats, 'beam');
        beam = nextBeam.slice(0, width);
      } else {
        beam = nextBeam;
      }
    }

    for (const state of beam) {
      for (let index = 0; index < attributeCount; index++) {
        assignedBase[index] = state.base[index];
        assignedK[index] = state.k[index];
        assignedEffective[index] = state.effective[index];
        domainLower[requiredCount][index] = state.lower[index];
        domainUpper[requiredCount][index] = state.upper[index];
      }
      stats.leaves += 1;
      completeAndVerify();
    }
  }

  if (beamWidth > 0) runBeamSearch();
  else search(0, 0, 0, 0, 0);
}

export default runSearch;
