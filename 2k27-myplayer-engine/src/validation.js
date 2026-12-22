/**
 * Whole-build validation.
 *
 * This runs the full pipeline in one call and reports problems instead of
 * throwing: resolve the position, fetch ceilings, check the ratings, apply
 * tethers, compute Overall Potential, test the 100-point build budget, collect
 * badges and optionally require a complete 99.
 */

import { RATING_MAX, RATING_MIN } from './constants.js';
import { toRatings } from './ratings.js';

/**
 * @param {ReturnType<import('./context.js').createContext>} context
 * @param {{
 *   getCaps: Function,
 *   resolvePosition: Function,
 *   applyTethers: Function,
 *   calculateOVR: Function,
 *   getBadgeUnlocks: Function,
 *   countBadgesByDiscipline: Function,
 * }} dependencies
 */
export function createValidationApi(context, dependencies) {
  const { attributes } = context;
  const {
    getCaps,
    resolvePosition,
    applyTethers,
    calculateOVR,
    getBadgeUnlocks,
    countBadgesByDiscipline,
  } = dependencies;

  /**
   * @param {{
   *   position?: string,
   *   body: {heightInches:number,weightPounds:number,wingspanInches:number},
   *   attributes: number[]|Record<string, number>,
   *   requireOverall99?: boolean,
   * }} buildState
   */
  function validateBuild(buildState) {
    const issues = [];
    const warnings = [];

    const empty = () => ({
      valid: false,
      isLegal: false,
      hits99: false,
      issues,
      warnings,
      position: null,
      caps: null,
      attributes: null,
      tetherChanges: [],
      overall: null,
      badges: [],
      badgeCounts: context.disciplines.map(() => 0),
    });

    const { body } = buildState;
    if (!body || !Number.isInteger(body.heightInches)) {
      issues.push('A body with an integer height is required');
      return empty();
    }

    const input = toRatings(buildState.attributes, attributes);
    if (input.length !== attributes.length) {
      issues.push(
        `Expected ${attributes.length} attribute ratings, got ${input.length}`,
      );
      return empty();
    }

    let position;
    try {
      position = resolvePosition(body, buildState.position);
    } catch (error) {
      issues.push(error.message);
      return empty();
    }

    const caps = getCaps(
      position,
      body.heightInches,
      body.weightPounds,
      body.wingspanInches,
    );
    if (!caps.legal) {
      issues.push(caps.reason);
      return empty();
    }

    let hasOutOfRangeRating = false;

    for (let index = 0; index < input.length; index++) {
      const rating = input[index];

      if (
        !Number.isInteger(rating)
        || rating < RATING_MIN
        || rating > RATING_MAX
      ) {
        hasOutOfRangeRating = true;
        issues.push(
          `${attributes[index]} must be an integer ${RATING_MIN}..${RATING_MAX} `
            + `(got ${rating})`,
        );
      } else if (rating > caps.ceilings[index]) {
        issues.push(
          `${attributes[index]} ${rating} exceeds its ceiling of `
            + `${caps.ceilings[index]}`,
        );
      }
    }

    // A non-integer or out-of-range rating cannot be scored. Report it
    // instead of letting the scoring helpers throw.
    if (hasOutOfRangeRating) {
      return {
        valid: false,
        isLegal: false,
        hits99: false,
        issues,
        warnings,
        position,
        caps,
        attributes: input,
        tetherChanges: [],
        rawSatisfiesTethers: null,
        overall: null,
        badges: [],
        badgeCounts: context.disciplines.map(() => 0),
      };
    }

    const { attributes: tethered, changes } = applyTethers(input, {
      heightInches: body.heightInches,
      ceilings: caps.ceilings,
    });

    const rawSatisfiesTethers = tethered.every(
      (value, index) => value === input[index],
    );

    const overall = calculateOVR(
      tethered,
      body.heightInches,
      caps.ceilings,
    );

    // A spread projecting 100 or more is not a legal whole build.
    if (overall.rawScore >= RATING_MAX + 1) {
      issues.push('Attribute constraints exceed the 99 OVR build budget');
    }

    const unlockedBadges = getBadgeUnlocks(tethered, body.heightInches);
    const hits99 = overall.overall === RATING_MAX && overall.isComplete === true;
    const requireOverall99 = buildState.requireOverall99 !== false;
    const isLegal = issues.length === 0;

    if (isLegal && requireOverall99 && !hits99) {
      warnings.push(`Build reaches ${overall.overall} OVR, not 99`);
    }

    return {
      valid: isLegal && (!requireOverall99 || hits99),
      isLegal,
      hits99,
      issues,
      warnings,
      position,
      caps,
      attributes: tethered,
      tetherChanges: changes,
      rawSatisfiesTethers,
      overall,
      badges: unlockedBadges,
      badgeCounts: countBadgesByDiscipline(tethered, body.heightInches),
    };
  }

  /** Validate without requiring a complete 99. */
  function evaluateBuild(build) {
    return validateBuild({ ...build, requireOverall99: false });
  }

  return {
    validateBuild,
    evaluateBuild,
  };
}
