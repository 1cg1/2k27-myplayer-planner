/**
 * 2k27-myplayer-engine
 *
 * Portable core. `createEngine(data)` builds the complete builder engine from
 * five parsed tables and returns a plain API object. It reads no globals and
 * performs no I/O, so it runs in Node, a browser, a worker or an inlined page.
 *
 * Math summary
 * ------------
 *   score(archetype) = sum(weight_i * curve_i[rating_i]) / sum(weight_i)
 *   ovr(archetype)   = linear map of score through the height calibration
 *   overall          = floor(best archetype score)
 *
 * Tethers keep linked ratings legal, availability rounding settles fractional
 * scores near the top, and a spread above the raw-99 line displays as 98.
 */

import {
  ATTRIBUTE_COUNT,
  BADGE_TIERS,
  DISCIPLINES,
  RATING_MAX,
  RATING_MIN,
  RUNG_COUNT,
} from './src/constants.js';
import { createContext } from './src/context.js';
import { createBodyApi } from './src/body.js';
import { createTetherApi } from './src/tethers.js';
import { createScoringApi } from './src/scoring.js';
import { createEditApi } from './src/edit.js';
import { createOverallApi } from './src/overall.js';
import { createBreakerApi } from './src/breakers.js';
import { createBadgeApi } from './src/badges.js';
import { createTokenApi } from './src/tokens.js';
import { createValidationApi } from './src/validation.js';

export const ENGINE_VERSION = '1.0.0';

/**
 * @param {{
 *   badges: object,
 *   bodyCaps: object,
 *   tethers: object,
 *   ovrWeights: object,
 *   tokenTables?: object,
 * }} data
 */
export function createEngine(data) {
  const context = createContext(data);

  const bodyApi = createBodyApi(context);
  const tetherApi = createTetherApi(context);
  const scoringApi = createScoringApi(context);

  const editApi = createEditApi(context, {
    propagateTetherReduction: tetherApi.propagateTetherReduction,
    enforceTetherMinimums: tetherApi.enforceTetherMinimums,
    calculateCore: scoringApi.calculateCore,
    bestArchetype: scoringApi.bestArchetype,
    archetypeOverallScores: scoringApi.archetypeOverallScores,
  });

  const overallApi = createOverallApi(context, {
    calculateCore: scoringApi.calculateCore,
    editAttribute: editApi.editAttribute,
  });

  const breakerApi = createBreakerApi(context, {
    bestArchetype: scoringApi.bestArchetype,
    archetypeOverallScores: scoringApi.archetypeOverallScores,
  });

  const badgeApi = createBadgeApi(context);
  const tokenApi = createTokenApi(context);

  const validationApi = createValidationApi(context, {
    getCaps: bodyApi.getCaps,
    resolvePosition: bodyApi.resolvePosition,
    applyTethers: tetherApi.applyTethers,
    calculateOVR: overallApi.calculateOVR,
    getBadgeUnlocks: badgeApi.getBadgeUnlocks,
    countBadgesByDiscipline: badgeApi.countBadgesByDiscipline,
  });

  return {
    engineVersion: ENGINE_VERSION,

    // Constants derived from the data.
    ATTRIBUTES: context.attributes,
    ATTRIBUTE_INDEX: context.attributeIndex,
    POSITIONS: context.positions,
    DISCIPLINES: context.disciplines,
    ATTRIBUTE_DISCIPLINE: context.attributeDisciplines,
    BADGE_TIERS,
    RATING_MIN,
    RATING_MAX,
    RUNG_COUNT,
    ATTRIBUTE_COUNT,

    // Read-only data accessors for solvers. They expose tables the engine
    // already owns; no rule or calculation changes.
    getTetherRules: context.getTetherRules,
    getArchetypeWeights: context.getArchetypeWeights,
    getScoringData: context.getScoringData,

    ...bodyApi,
    ...tetherApi,
    ...editApi,
    ...overallApi,
    ...breakerApi,
    ...badgeApi,
    ...tokenApi,
    ...validationApi,
  };
}

export default createEngine;
