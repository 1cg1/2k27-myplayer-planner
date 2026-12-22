/**
 * Node entry point.
 *
 * Loads the five JSON tables once, then re-exports the engine API. Browser
 * callers should import `createEngine` from `index.js` and pass the same data.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine, ENGINE_VERSION } from './index.js';

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), 'data');
const loadJson = (name) => JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8'));

export const ENGINE_DATA = Object.freeze({
  badges: loadJson('badges.json'),
  bodyCaps: loadJson('body_caps.json'),
  tethers: loadJson('tethers.json'),
  ovrWeights: loadJson('ovr_weights.json'),
  tokenTables: loadJson('token_tables.json'),
});

const engine = createEngine(ENGINE_DATA);

export { createEngine, ENGINE_VERSION };

export const ATTRIBUTES = engine.ATTRIBUTES;
export const ATTRIBUTE_INDEX = engine.ATTRIBUTE_INDEX;
export const POSITIONS = engine.POSITIONS;
export const DISCIPLINES = engine.DISCIPLINES;
export const ATTRIBUTE_DISCIPLINE = engine.ATTRIBUTE_DISCIPLINE;
export const BADGE_TIERS = engine.BADGE_TIERS;
export const RATING_MIN = engine.RATING_MIN;
export const RATING_MAX = engine.RATING_MAX;
export const RUNG_COUNT = engine.RUNG_COUNT;
export const ATTRIBUTE_COUNT = engine.ATTRIBUTE_COUNT;

export const getCaps = engine.getCaps;
export const getBodyLimits = engine.getBodyLimits;
export const getPositionOptions = engine.getPositionOptions;
export const resolvePosition = engine.resolvePosition;
export const getAttributeGroups = engine.getAttributeGroups;

export const applyTethers = engine.applyTethers;
export const propagateTetherReduction = engine.propagateTetherReduction;
export const editAttribute = engine.editAttribute;
export const getTetherRules = engine.getTetherRules;
export const getArchetypeWeights = engine.getArchetypeWeights;
export const getScoringData = engine.getScoringData;

export const calculateOVR = engine.calculateOVR;
export const raisableAttributes = engine.raisableAttributes;

export const getCapBreakerLadders = engine.getCapBreakerLadders;
export const computeLadderGains = engine.computeLadderGains;
export const breakerGainMultiplier = engine.breakerGainMultiplier;

export const getBadgeUnlocks = engine.getBadgeUnlocks;
export const getBadgeCatalog = engine.getBadgeCatalog;
export const getBadgeTokenCost = engine.getBadgeTokenCost;
export const countBadgesByDiscipline = engine.countBadgesByDiscipline;
export const getBadgeNextSteps = engine.getBadgeNextSteps;
export const requirementsMet = engine.requirementsMet;

export const getBadgeTokens = engine.getBadgeTokens;
export const allocateBadgeSlots = engine.allocateBadgeSlots;
export const getAvailableBadgeSlots = engine.getAvailableBadgeSlots;

export const validateBuild = engine.validateBuild;
export const evaluateBuild = engine.evaluateBuild;

export default engine;
