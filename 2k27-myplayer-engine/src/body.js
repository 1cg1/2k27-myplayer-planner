/**
 * Body rules: legal positions, weight and wingspan windows, and the attribute
 * ceilings that belong to a specific height/weight/wingspan combination.
 */

import { RATING_MIN } from './constants.js';
import { bodyKey } from './ratings.js';

/**
 * @param {ReturnType<import('./context.js').createContext>} context
 */
export function createBodyApi(context) {
  const { positionsByName, ceilingByBody, getTetherRules } = context;

  /** Build the common rejection shape so callers can branch on `legal`. */
  function reject(position, reason, body = null) {
    return {
      legal: false,
      reason,
      position,
      body,
      ceilings: null,
      ratingFloor: RATING_MIN,
      tetherRuleCount: 0,
    };
  }

  /**
   * Attribute ceilings for a body.
   *
   * Never throws for an illegal body; callers should branch on `legal`.
   *
   * @returns {{
   *   legal: boolean,
   *   reason: string|null,
   *   position: string,
   *   body: {heightInches:number,weightPounds:number,wingspanInches:number}|null,
   *   ceilings: number[]|null,
   *   ratingFloor: number,
   *   tetherRuleCount: number,
   *   defaultBody?: {weightPounds:number,wingspanInches:number},
   * }}
   */
  function getCaps(position, heightInches, weightPounds, wingspanInches) {
    const positionInfo = positionsByName.get(position);
    if (!positionInfo) return reject(position, `Unknown position ${position}`);

    if (![heightInches, weightPounds, wingspanInches].every(Number.isInteger)) {
      return reject(position, 'Body dimensions must be integers');
    }

    const body = { heightInches, weightPounds, wingspanInches };
    const heightRow = positionInfo.bodies.find(
      (row) => row.heightInches === heightInches,
    );
    if (!heightRow) {
      return reject(
        position,
        `Height ${heightInches}" is outside this position's range `
          + `(${positionInfo.minHeightInches}-${positionInfo.maxHeightInches})`,
        body,
      );
    }

    const outsideWeight = weightPounds < heightRow.weight.min
      || weightPounds > heightRow.weight.max;
    const outsideWingspan = wingspanInches < heightRow.wingspan.min
      || wingspanInches > heightRow.wingspan.max;
    if (outsideWeight || outsideWingspan) {
      return reject(
        position,
        `Body ${heightInches}/${weightPounds}/${wingspanInches} is not legal at `
          + `${position}. Allowed weight ${heightRow.weight.min}-${heightRow.weight.max}, `
          + `wingspan ${heightRow.wingspan.min}-${heightRow.wingspan.max}.`,
        body,
      );
    }

    const ceilings = ceilingByBody[bodyKey(heightInches, weightPounds, wingspanInches)];
    if (!ceilings) {
      return reject(
        position,
        `No ceiling table entry for body ${heightInches}/${weightPounds}/${wingspanInches}`,
        body,
      );
    }

    return {
      legal: true,
      reason: null,
      position,
      body,
      ceilings: ceilings.slice(),
      ratingFloor: RATING_MIN,
      tetherRuleCount: getTetherRules(heightInches).length,
      defaultBody: {
        weightPounds: heightRow.weight.default,
        wingspanInches: heightRow.wingspan.default,
      },
    };
  }

  /**
   * Legal weight and wingspan windows for a position and height. Returns
   * `null` when the position or height is unknown.
   */
  function getBodyLimits(position, heightInches) {
    const positionInfo = positionsByName.get(position);
    if (!positionInfo) return null;

    const heightRow = positionInfo.bodies.find(
      (row) => row.heightInches === heightInches,
    );
    if (!heightRow) return null;

    return {
      weight: { ...heightRow.weight },
      wingspan: { ...heightRow.wingspan },
      heights: positionInfo.bodies.map((row) => row.heightInches),
      minHeightInches: positionInfo.minHeightInches,
      maxHeightInches: positionInfo.maxHeightInches,
      defaultHeightInches: positionInfo.defaultHeightInches,
    };
  }

  /** Heights and metadata a position accepts. */
  function getPositionOptions(position) {
    const positionInfo = positionsByName.get(position);
    if (!positionInfo) return null;

    return {
      position,
      heights: positionInfo.bodies.map((row) => row.heightInches),
      minHeightInches: positionInfo.minHeightInches,
      maxHeightInches: positionInfo.maxHeightInches,
      defaultHeightInches: positionInfo.defaultHeightInches,
    };
  }

  /** Does this position accept the body's height, weight and wingspan? */
  function positionAccepts(positionInfo, body) {
    const heightRow = positionInfo.bodies.find(
      (row) => row.heightInches === body.heightInches,
    );
    if (!heightRow) return false;

    return body.weightPounds >= heightRow.weight.min
      && body.weightPounds <= heightRow.weight.max
      && body.wingspanInches >= heightRow.wingspan.min
      && body.wingspanInches <= heightRow.wingspan.max;
  }

  /**
   * Resolve the position for a body.
   *
   * With `preferredPosition`, the body must be legal at that position or a
   * RangeError is thrown. Without it, the first position in table order that
   * accepts the body wins.
   */
  function resolvePosition(body, preferredPosition) {
    if (preferredPosition !== undefined) {
      const info = positionsByName.get(preferredPosition);
      if (!info || !positionAccepts(info, body)) {
        throw new RangeError(`Body is not legal for position ${preferredPosition}`);
      }
      return preferredPosition;
    }

    for (const positionInfo of positionsByName.values()) {
      if (positionAccepts(positionInfo, body)) return positionInfo.position;
    }

    throw new RangeError('Body matches no legal position');
  }

  /**
   * Attributes grouped by discipline, preserving their global index. Empty
   * disciplines are omitted.
   */
  function getAttributeGroups() {
    return context.disciplines
      .map((discipline) => ({
        discipline,
        attributes: context.attributes
          .map((name, index) => ({
            name,
            index,
            discipline: context.attributeDisciplines[index],
          }))
          .filter((entry) => entry.discipline === discipline),
      }))
      .filter((group) => group.attributes.length > 0);
  }

  return {
    getCaps,
    getBodyLimits,
    getPositionOptions,
    resolvePosition,
    getAttributeGroups,
  };
}
