/**
 * Pure snapshot derivation.
 *
 * Given a candidate state, ask the engine for everything the renderer shows:
 * caps, the tethered base vector, the breaker overlay, OVR, badges, tokens,
 * slots, ladder states and raise-blocked reasons. No DOM, no mutation.
 */

import { createRaiseBlocked } from './raise-blocked.js';
import { breakerPointsFor, buildRungStates } from './rungs.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function createDeriver(engine) {
  const {
    ATTRIBUTES, RATING_MIN, RATING_MAX, RUNG_COUNT, BADGE_TIERS,
  } = engine;

  // The catalog never changes, so resolve it once.
  const BADGE_CATALOG = engine.getBadgeCatalog();
  const computeRaiseBlocked = createRaiseBlocked(engine);
  const tierRank = (tier) => (tier ? BADGE_TIERS.indexOf(tier) : -1);

  function deriveBadgeBoard(heightInches, effectiveRatings, unlocked) {
    const unlockedById = new Map(unlocked.map((badge) => [badge.badgeId, badge]));

    return BADGE_CATALOG.map((badge) => {
      const inHeight = heightInches >= badge.minHeightInches
        && heightInches <= badge.maxHeightInches;
      const match = unlockedById.get(badge.badgeId) ?? null;
      const unlockedRank = tierRank(match?.tier);

      const nextTier = BADGE_TIERS.find((tier) => tierRank(tier) > unlockedRank
        && (badge.tiers[tier]?.requirements?.length ?? 0) > 0) ?? null;
      const rows = nextTier ? badge.tiers[nextTier].requirements : [];

      const requirements = rows.map((row, rowIndex) => {
        const have = effectiveRatings[row.attributeIndex];
        return {
          attribute: ATTRIBUTES[row.attributeIndex],
          attributeIndex: row.attributeIndex,
          minimum: row.minimum,
          unattainable: row.unattainable,
          // the operator joining this row to the one above it
          connector: rowIndex === 0 ? null : rows[rowIndex - 1].operatorToNext,
          have,
          met: !row.unattainable && have >= row.minimum,
          shortfall: Math.max(0, row.minimum - have),
        };
      });

      return {
        badgeId: badge.badgeId,
        name: badge.name,
        description: badge.description,
        category: badge.category,
        minHeightInches: badge.minHeightInches,
        maxHeightInches: badge.maxHeightInches,
        inHeight,
        heightBlocked: !inHeight,
        tier: match?.tier ?? null,
        numTiersUnlocked: match?.numTiersUnlocked ?? 0,
        nextTier,
        requirements,
        nextTierReachable: inHeight && Boolean(nextTier),
        tokenCost: match?.tokenCost
          ?? (nextTier ? engine.getBadgeTokenCost(badge, nextTier, heightInches) : null),
        readyToUpgrade: inHeight && requirements.length > 0
          && requirements.every((row) => row.met),
      };
    });
  }

  /**
   * @param {{position:string, body:{heightInches:number,weightPounds:number,wingspanInches:number},
   *          ratings:number[], rungGains:number[][], breakerBudget:number, locked:boolean[]}} candidate
   */
  return function deriveFrom(candidate) {
    const { heightInches, weightPounds, wingspanInches } = candidate.body;
    const caps = engine.getCaps(
      candidate.position, heightInches, weightPounds, wingspanInches,
    );
    if (!caps.legal) {
      throw new RangeError(`Internal error: stored body is illegal (${caps.reason})`);
    }
    const ceilings = caps.ceilings.slice();

    // 1. The base vector: attribute points only, clamped and tethered.
    const clamped = candidate.ratings.map((rating, index) => Math.round(
      clamp(rating, RATING_MIN, ceilings[index]),
    ));
    const ratings = engine.applyTethers(clamped, { heightInches, ceilings }).attributes;

    // 2. The breaker overlay, clipped at the hard limit.
    const breakerPoints = breakerPointsFor(candidate.rungGains);
    const effectiveRatings = ratings.map((rating, index) => (
      Math.min(ceilings[index], rating + breakerPoints[index])
    ));

    // 3. Ladders are computed from the base vector, never from the overlay, so
    //    spending or releasing a rung cannot change the rung values.
    const ladderInfo = engine.getCapBreakerLadders(ratings, heightInches, ceilings);

    // 4. OVR is scored on the base vector only.
    const ovr = engine.calculateOVR(ratings, heightInches, ceilings);
    const maxed = ovr.overall >= RATING_MAX;
    const overBudget = ovr.rawScore >= RATING_MAX + 1;

    // 5. Badge tiers follow the effective vector.
    const badges = engine.getBadgeUnlocks(effectiveRatings, heightInches);
    const badgeCounts = engine.countBadgesByDiscipline(effectiveRatings, heightInches);
    const badgeBoard = deriveBadgeBoard(heightInches, effectiveRatings, badges);

    // 6. Tokens and slots are earned by the base build only.
    const baseBadgeCounts = engine.countBadgesByDiscipline(ratings, heightInches);

    let tokens = engine.DISCIPLINES.map(() => 0);
    let badgeSlots = engine.DISCIPLINES.map(() => 0);
    let liveSlots = engine.DISCIPLINES.map(() => 0);
    try {
      tokens = engine.getBadgeTokens(ratings, heightInches, candidate.position);
      badgeSlots = engine.allocateBadgeSlots(tokens, baseBadgeCounts);
      liveSlots = engine.getAvailableBadgeSlots(tokens, baseBadgeCounts);
    } catch {
      // a missing token table simply shows nothing
    }

    const rungGains = candidate.rungGains.map((gains) => gains.slice());
    const locked = candidate.locked.slice();
    const rungContext = {
      ratings,
      rungGains,
      ladders: ladderInfo.ladders,
      ceilings,
      breakerBudget: candidate.breakerBudget,
      locked,
      maxed,
      rungCount: RUNG_COUNT,
    };
    const rungStates = buildRungStates(rungContext);
    const frozen = rungGains.map((gains) => gains.length > 0);

    return {
      caps,
      ceilings,
      bodyLimits: engine.getBodyLimits(candidate.position, heightInches),
      positionOptions: engine.getPositionOptions(candidate.position),

      ratings,
      effectiveRatings,
      breakerPoints,
      rungGains,
      rungsSpent: rungGains.map((gains) => gains.length),
      locked,
      breakerBudget: candidate.breakerBudget,
      ladders: ladderInfo.ladders,
      archetype: ladderInfo.archetype,
      rungStates,

      ovr,
      maxed,
      overBudget,

      badges,
      badgeBoard,
      badgeCounts,
      baseBadgeCounts,
      tokens,
      badgeSlots,
      liveSlots,
      tokenTotal: tokens.reduce((total, value) => total + value, 0),
      nextSteps: engine.getBadgeNextSteps(ratings, heightInches, 6),

      raiseBlocked: computeRaiseBlocked({
        ratings,
        ceilings,
        locked,
        frozen,
        maxed,
        ovr,
        heightInches,
      }),
    };
  };
}
