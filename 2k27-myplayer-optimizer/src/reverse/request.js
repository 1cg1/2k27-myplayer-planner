/**
 * Reverse-solver request normalisation.
 *
 * Reuses the existing request normaliser for position, body ranges, breakers
 * and attribute goals, then adds badge goals, pluggable thresholds and the
 * top-K limit.
 */

import { normalizeRequest } from '../request.js';

const isInteger = (value) => Number.isInteger(value);

function fail(message) {
  throw new RangeError(`Reverse optimizer request: ${message}`);
}

function normalizeBadges(rawBadges, engine) {
  if (rawBadges === null || rawBadges === undefined) return [];
  if (!Array.isArray(rawBadges)) fail('badges must be an array');

  const catalog = engine.getBadgeCatalog();
  const byId = new Map(catalog.map((badge) => [String(badge.badgeId), badge]));
  const byName = new Map(catalog.map((badge) => [badge.name, badge]));
  const tierRank = (tier) => engine.BADGE_TIERS.indexOf(tier);
  const chosen = new Map();

  for (const raw of rawBadges) {
    if (!raw || typeof raw !== 'object') fail('each badge goal must be an object');

    const badge = raw.badgeId !== undefined
      ? byId.get(String(raw.badgeId))
      : byName.get(raw.name);
    if (!badge) {
      fail(`unknown badge ${raw.badgeId !== undefined ? raw.badgeId : raw.name}`);
    }

    const tier = raw.tier ?? raw.minTier;
    if (!engine.BADGE_TIERS.includes(tier)) {
      fail(`${badge.name} tier must be one of ${engine.BADGE_TIERS.join(', ')}`);
    }
    if (!badge.tiers?.[tier]) {
      fail(`${badge.name} has no ${tier} tier`);
    }

    const existing = chosen.get(badge.badgeId);
    if (!existing || tierRank(tier) > tierRank(existing.tier)) {
      chosen.set(badge.badgeId, {
        badgeId: badge.badgeId,
        name: badge.name,
        tier,
        minHeightInches: badge.minHeightInches,
        maxHeightInches: badge.maxHeightInches,
        tiers: badge.tiers,
      });
    }
  }

  return [...chosen.values()].sort((left, right) => left.badgeId - right.badgeId);
}

function normalizeThresholds(rawThresholds, engine) {
  if (rawThresholds === null || rawThresholds === undefined) return [];
  if (!Array.isArray(rawThresholds)) fail('thresholds must be an array');

  const thresholds = rawThresholds.map((raw, index) => {
    if (!raw || typeof raw !== 'object') fail('each threshold must be an object');

    const id = raw.id ?? `threshold-${index}`;
    if (typeof id !== 'string' || id.length === 0) {
      fail('threshold id must be a non-empty string');
    }

    const kind = raw.kind ?? 'threshold';
    if (typeof kind !== 'string' || kind.length === 0) {
      fail('threshold kind must be a non-empty string');
    }

    const rawRequirements = raw.requirements ?? [];
    if (!Array.isArray(rawRequirements)) {
      fail(`${id} requirements must be an array`);
    }

    const requirements = rawRequirements.map((row, rowIndex) => {
      if (!row || typeof row !== 'object') {
        fail(`${id} requirement ${rowIndex} must be an object`);
      }

      let attributeIndex = row.attributeIndex;
      if (attributeIndex === undefined && row.attribute !== undefined) {
        attributeIndex = engine.ATTRIBUTE_INDEX[row.attribute];
      }
      if (!isInteger(attributeIndex) || attributeIndex < 0
        || attributeIndex >= engine.ATTRIBUTES.length) {
        fail(`${id} requirement ${rowIndex} has an unknown attribute`);
      }

      if (!isInteger(row.minimum) || row.minimum < 0 || row.minimum > engine.RATING_MAX) {
        fail(`${id} requirement ${rowIndex} minimum must be an integer 0..${engine.RATING_MAX}`);
      }

      const operatorToNext = row.operatorToNext ?? 'AND';
      if (operatorToNext !== 'AND' && operatorToNext !== 'OR') {
        fail(`${id} requirement ${rowIndex} operator must be AND or OR`);
      }

      return {
        attributeIndex,
        minimum: row.minimum,
        operatorToNext,
        unattainable: Boolean(row.unattainable),
      };
    });

    return { id, kind, requirements };
  });

  return thresholds.sort((left, right) => left.id.localeCompare(right.id));
}

/**
 * @param {object} input
 * @param {object} engine
 * @returns {object} normalised reverse request
 */
export function normalizeReverseRequest(input, engine) {
  if (!input || typeof input !== 'object') {
    throw new TypeError('Reverse optimizer request must be an object');
  }

  const base = normalizeRequest({
    ...input,
    fill: 'focus',
    priorities: null,
  }, engine);

  const limit = input.limit ?? 5;
  if (!isInteger(limit) || limit < 1 || limit > 50) {
    fail('limit must be an integer 1..50');
  }

  return {
    ...base,
    badges: normalizeBadges(input.badges, engine),
    thresholds: normalizeThresholds(input.thresholds, engine),
    limit,
  };
}

export default normalizeReverseRequest;
