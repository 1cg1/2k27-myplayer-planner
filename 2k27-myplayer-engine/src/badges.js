/**
 * Badge eligibility.
 *
 * A badge tier is a chain of attribute requirements. Rows combine left to
 * right using the operator stored on the previous row. The highest tier whose
 * chain evaluates true is the tier the build has unlocked.
 */

import { BADGE_TIERS } from './constants.js';
import { toRatings } from './ratings.js';

/**
 * @param {ReturnType<import('./context.js').createContext>} context
 */
export function createBadgeApi(context) {
  const { badges, attributes, disciplines } = context;

  /**
   * Evaluate one requirement chain against a rating vector.
   *
   * @param {Array<{attributeIndex:number,minimum:number,operatorToNext:string,unattainable?:boolean}>} requirements
   * @param {number[]} ratings
   * @returns {boolean}
   */
  function requirementsMet(requirements, ratings) {
    let result = null;
    let pendingOperator = 'AND';

    for (const requirement of requirements) {
      const met = !requirement.unattainable
        && ratings[requirement.attributeIndex] >= requirement.minimum;

      result = result === null
        ? met
        : pendingOperator === 'AND'
          ? result && met
          : result || met;

      pendingOperator = requirement.operatorToNext;
    }

    return result ?? false;
  }

  /** Highest tier unlocked by a badge, or `null`. */
  function bestUnlockedTier(badge, ratings) {
    for (let tierIndex = BADGE_TIERS.length - 1; tierIndex >= 0; tierIndex--) {
      const tier = BADGE_TIERS[tierIndex];
      const requirements = badge.tiers[tier]?.requirements ?? [];

      if (requirements.length > 0 && requirementsMet(requirements, ratings)) {
        return tier;
      }
    }

    return null;
  }

  /**
   * Cost to equip a badge at a tier.
   *
   * The stored table is the cost of each tier on its own. Equipping silver
   * also requires bronze, so the cost reported for a tier is the sum from
   * bronze through that tier.
   */
  function getBadgeTokenCost(badge, tier, heightInches) {
    const tierIndex = BADGE_TIERS.indexOf(tier);
    if (tierIndex < 0) return null;

    let total = 0;
    for (let index = 0; index <= tierIndex; index++) {
      const cost = badge?.tiers?.[BADGE_TIERS[index]]
        ?.tokenCostByHeight?.[String(heightInches)];
      if (cost == null) return null;
      total += cost;
    }

    return total;
  }

  /**
   * Every badge available at this height that has at least one tier unlocked.
   */
  function getBadgeUnlocks(attributesInput, heightInches) {
    const ratings = toRatings(attributesInput, attributes);
    const unlocked = [];

    for (const badge of badges) {
      if (heightInches < badge.minHeightInches || heightInches > badge.maxHeightInches) {
        continue;
      }

      const tier = bestUnlockedTier(badge, ratings);
      if (!tier) continue;

      const tierData = badge.tiers[tier];
      unlocked.push({
        badgeId: badge.badgeId,
        name: badge.name,
        description: badge.description,
        category: badge.category,
        tier,
        bestTier: tier,
        requirements: tierData.requirements,
        tokenCost: getBadgeTokenCost(badge, tier, heightInches),
        numTiersUnlocked: BADGE_TIERS.indexOf(tier) + 1,
        tiers: Object.fromEntries(
          BADGE_TIERS.map((name) => [
            name,
            requirementsMet(badge.tiers[name]?.requirements ?? [], ratings),
          ]),
        ),
      });
    }

    return unlocked;
  }

  /**
   * Every badge in the data, with its height window and raw tier rules.
   * This lets a UI explain why a badge is unavailable.
   */
  function getBadgeCatalog() {
    return badges.map((badge) => ({
      badgeId: badge.badgeId,
      name: badge.name,
      description: badge.description,
      category: badge.category,
      minHeightInches: badge.minHeightInches,
      maxHeightInches: badge.maxHeightInches,
      tiers: Object.fromEntries(
        BADGE_TIERS.map((tier) => [
          tier,
          {
            requirements: badge.tiers[tier]?.requirements ?? [],
            tokenCostByHeight: badge.tiers[tier]?.tokenCostByHeight ?? {},
          },
        ]),
      ),
    }));
  }

  /** Number of unlocked badges per discipline. */
  function countBadgesByDiscipline(attributesInput, heightInches) {
    const counts = disciplines.map(() => 0);

    for (const badge of getBadgeUnlocks(attributesInput, heightInches)) {
      const index = disciplines.indexOf(badge.category);
      if (index >= 0) counts[index] += 1;
    }

    return counts;
  }

  /**
   * The cheapest single-attribute upgrades that would unlock another badge
   * tier. Compound tiers have no single upgrade and are skipped.
   */
  function getBadgeNextSteps(attributesInput, heightInches, limit = 5) {
    const ratings = toRatings(attributesInput, attributes);
    const suggestions = [];

    for (const badge of badges) {
      if (heightInches < badge.minHeightInches || heightInches > badge.maxHeightInches) {
        continue;
      }

      for (const tier of BADGE_TIERS) {
        const requirements = badge.tiers[tier]?.requirements ?? [];

        if (requirements.length === 0 || requirementsMet(requirements, ratings)) {
          continue;
        }
        if (requirements.length !== 1) continue;

        const requirement = requirements[0];
        suggestions.push({
          badgeId: badge.badgeId,
          name: badge.name,
          tier,
          attribute: attributes[requirement.attributeIndex],
          attributeIndex: requirement.attributeIndex,
          needed: requirement.minimum,
          shortfall: requirement.minimum - ratings[requirement.attributeIndex],
        });
        break;
      }
    }

    return suggestions
      .filter((entry) => entry.shortfall > 0)
      .sort((left, right) => left.shortfall - right.shortfall)
      .slice(0, limit);
  }

  return {
    requirementsMet,
    getBadgeUnlocks,
    getBadgeCatalog,
    getBadgeTokenCost,
    countBadgesByDiscipline,
    getBadgeNextSteps,
  };
}
