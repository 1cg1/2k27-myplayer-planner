/**
 * Data context.
 *
 * `createContext(data)` validates the five tables, freezes the canonical
 * attribute order and builds the lookup maps used by every other module. It
 * performs no I/O; the caller supplies parsed JSON.
 */

import {
  ATTRIBUTE_COUNT,
  DISCIPLINES,
  RATING_MAX,
  RATING_MIN,
} from './constants.js';
import { bodyKey } from './ratings.js';

/**
 * @param {{
 *   badges: { attributeOrder: string[], badges: object[] },
 *   bodyCaps: { positions: object[], attributeCeilings: Record<string, number[]> },
 *   tethers: { rulesByHeight: Record<string, object[]> },
 *   ovrWeights: {
 *     attributeOrder: string[],
 *     attributeCategories: string[],
 *     weightedAverageOrder: number[],
 *     weightCurves: { weights: number[] }[],
 *     overallCalibration: Record<string, object>,
 *     archetypeWeights: Record<string, number[][]>,
 *   },
 *   tokenTables?: { layouts: Record<string, string> } | null,
 * }} data
 */
export function createContext(data) {
  const {
    badges: badgeData,
    bodyCaps: bodyData,
    tethers: tetherData,
    ovrWeights: ovrData,
    tokenTables = null,
  } = data ?? {};

  if (!badgeData || !bodyData || !tetherData || !ovrData) {
    throw new TypeError(
      'createEngine requires { badges, bodyCaps, tethers, ovrWeights }',
    );
  }

  const attributeOrder = badgeData.attributeOrder ?? ovrData.attributeOrder;
  if (!Array.isArray(attributeOrder) || attributeOrder.length !== ATTRIBUTE_COUNT) {
    throw new TypeError(
      `Expected ${ATTRIBUTE_COUNT} attribute names, got ${attributeOrder?.length}`,
    );
  }

  const ATTRIBUTES = Object.freeze(attributeOrder.slice());
  const ATTRIBUTE_INDEX = Object.freeze(
    Object.fromEntries(ATTRIBUTES.map((name, index) => [name, index])),
  );

  const POSITIONS = Object.freeze(
    bodyData.positions.map((positionInfo) => positionInfo.position),
  );

  const attributeCategories = ovrData.attributeCategories
    ?? ATTRIBUTES.map(() => DISCIPLINES[DISCIPLINES.length - 1]);
  if (attributeCategories.length !== ATTRIBUTE_COUNT) {
    throw new TypeError(
      `Expected ${ATTRIBUTE_COUNT} attribute categories, got ${attributeCategories.length}`,
    );
  }
  const ATTRIBUTE_DISCIPLINE = Object.freeze(attributeCategories.slice());

  const weightCurves = ovrData.weightCurves.map((entry) => entry.weights);
  if (weightCurves.length !== ATTRIBUTE_COUNT) {
    throw new TypeError(
      `Expected ${ATTRIBUTE_COUNT} weight curves, got ${weightCurves.length}`,
    );
  }

  const weightedAverageOrder = ovrData.weightedAverageOrder;
  if (!Array.isArray(weightedAverageOrder) || weightedAverageOrder.length !== ATTRIBUTE_COUNT) {
    throw new TypeError(
      `Expected ${ATTRIBUTE_COUNT} weighted-average indices, got ${weightedAverageOrder?.length}`,
    );
  }

  const positionByName = new Map(
    bodyData.positions.map((positionInfo) => [positionInfo.position, positionInfo]),
  );

  const ceilingByBody = bodyData.attributeCeilings;
  const tetherRulesByHeight = tetherData.rulesByHeight;
  const calibrationByHeight = ovrData.overallCalibration;
  const archetypeWeightsByHeight = ovrData.archetypeWeights;
  const tokenLayouts = tokenTables?.layouts ?? null;
  const badges = badgeData.badges;

  /**
   * Tether rules are keyed by height as a string. A missing height is a data
   * error, not a legal empty rule set.
   */
  function getTetherRules(heightInches) {
    const rules = tetherRulesByHeight[String(heightInches)];
    if (!rules) {
      throw new RangeError(`No tether rules for height ${heightInches}`);
    }
    return rules;
  }

  /**
   * The 15 archetype weight rows for a height. Read-only: the optimizer uses
   * this to compute exact cap-breaker ladders per archetype without copying
   * the game maths.
   */
  function getArchetypeWeights(heightInches) {
    const rows = archetypeWeightsByHeight[String(heightInches)];
    if (!rows) {
      throw new RangeError(`No archetype weights for height ${heightInches}`);
    }
    return rows;
  }

  /**
   * The scoring tables for a height: weight curves, accumulation order,
   * calibration and archetype weights. Read-only data access for solvers that
   * need fast score bounds; the engine remains the authority on the score.
   */
  function getScoringData(heightInches) {
    const archetypeWeights = archetypeWeightsByHeight[String(heightInches)];
    const calibration = calibrationByHeight[String(heightInches)];
    if (!archetypeWeights || !calibration) {
      throw new RangeError(`No overall calibration for height ${heightInches}`);
    }

    return {
      weightCurves,
      weightedAverageOrder,
      calibration,
      archetypeWeights,
    };
  }

  /**
   * Find a ceiling row for a height when the caller did not supply a body.
   * The first position that lists the height wins, using its default weight
   * and wingspan.
   */
  function findCeilingsForHeight(body) {
    for (const positionInfo of bodyData.positions) {
      const row = positionInfo.bodies.find(
        (entry) => entry.heightInches === body.heightInches,
      );
      if (!row) continue;

      const weightPounds = row.weight.default ?? body.weightPounds;
      const wingspanInches = row.wingspan.default ?? body.wingspanInches;
      const ceilings = ceilingByBody[
        bodyKey(body.heightInches, weightPounds, wingspanInches)
      ];
      if (ceilings) {
        return { position: positionInfo.position, ceilings };
      }
    }

    throw new RangeError(`No ceiling table entry for height ${body.heightInches}`);
  }

  return {
    attributes: ATTRIBUTES,
    attributeIndex: ATTRIBUTE_INDEX,
    positions: POSITIONS,
    disciplines: DISCIPLINES,
    attributeDisciplines: ATTRIBUTE_DISCIPLINE,
    ratingMin: RATING_MIN,
    ratingMax: RATING_MAX,

    badges,
    positionsByName: positionByName,
    ceilingByBody,
    tetherRulesByHeight,
    calibrationByHeight,
    archetypeWeightsByHeight,
    weightCurves,
    weightedAverageOrder,
    tokenLayouts,

    getTetherRules,
    getArchetypeWeights,
    getScoringData,
    findCeilingsForHeight,
  };
}
