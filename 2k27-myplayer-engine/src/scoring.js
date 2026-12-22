/**
 * Overall Potential scoring.
 *
 * Each build is scored against 15 hidden archetypes. For each archetype the
 * engine takes a weighted average of the 21 attribute multipliers and maps it
 * through that height's calibration window. The best archetype becomes the
 * raw Overall.
 */

import { RATING_MAX, RATING_MIN } from './constants.js';
import { compensatedAdd } from './float.js';

/**
 * Detail values used when a reachable build has not been promoted to 99.
 * The displayed Overall floors this value, so a spread just below the raw-99
 * line displays as 98 rather than 99.
 */
const DETAIL_COMPLETE_WITH_CEILINGS = Math.fround(98.999992);
const DETAIL_COMPLETE_WITHOUT_CEILINGS = Math.fround(98.99999);

/**
 * @param {ReturnType<import('./context.js').createContext>} context
 */
export function createScoringApi(context) {
  const {
    weightedAverageOrder,
    weightCurves,
    calibrationByHeight,
    archetypeWeightsByHeight,
    getTetherRules,
  } = context;

  /**
   * Weighted attribute score for one archetype.
   *
   * The accumulation is compensated and the multiplication order is fixed, so
   * the result is bit-stable across runtimes and the `floor` at the end never
   * lands on a different integer.
   */
  function weightedAttributeScore(ratings, archetypeWeightRow) {
    let weightedSum = 0;
    let totalWeight = 0;

    for (const attributeIndex of weightedAverageOrder) {
      const archetypeWeight = Math.fround(archetypeWeightRow[attributeIndex]);
      const curveMultiplier = Math.fround(
        weightCurves[attributeIndex][ratings[attributeIndex] - RATING_MIN],
      );
      const contribution = Math.fround(archetypeWeight * curveMultiplier);

      weightedSum = compensatedAdd(
        contribution,
        ratings[attributeIndex],
        weightedSum,
      );
      totalWeight = Math.fround(totalWeight + contribution);
    }

    return Math.max(
      totalWeight === 0 ? 0 : Math.fround(weightedSum / totalWeight),
      RATING_MIN,
    );
  }

  /** Map a weighted score through a height's calibration window. */
  function mapScoreToOverall(score, calibration) {
    const scoreMin = Math.fround(calibration.scoreMin);
    const scoreMax = Math.fround(calibration.scoreMax);
    const overallMin = Math.fround(calibration.overallMin);
    const overallMax = Math.fround(calibration.overallMax);
    const overallSpan = Math.fround(overallMax - overallMin);
    const scoreOffset = Math.fround(score - scoreMin);
    const scoreSpan = Math.fround(scoreMax - scoreMin);
    const scaled = Math.fround(overallSpan * scoreOffset);

    return Math.fround(
      Math.fround(scaled / scoreSpan) + overallMin,
    );
  }

  /** One Overall score per archetype at this height. */
  function archetypeOverallScores(ratings, heightInches) {
    const archetypeWeights = archetypeWeightsByHeight[String(heightInches)];
    const calibration = calibrationByHeight[String(heightInches)];

    if (!archetypeWeights || !calibration) {
      throw new RangeError(`No overall calibration for height ${heightInches}`);
    }

    return archetypeWeights.map((weightRow) => (
      mapScoreToOverall(
        weightedAttributeScore(ratings, weightRow),
        calibration,
      )
    ));
  }

  /** The highest score and its archetype index. */
  function bestArchetype(scores) {
    let bestIndex = 0;

    for (let index = 1; index < scores.length; index++) {
      if (scores[index] > scores[bestIndex]) bestIndex = index;
    }

    return { value: scores[bestIndex], playerType: bestIndex };
  }

  /**
   * Score one attribute at +1.
   *
   * Only rules whose target is the raised attribute can be violated by a
   * single point, so this performs one pass over those rules rather than a
   * full tether closure.
   */
  function scoreWithOneAttributeRaised(ratings, heightInches, ceilings, raisedIndex) {
    const bumped = ratings.slice();
    bumped[raisedIndex] += 1;

    for (const rule of getTetherRules(heightInches)) {
      if (rule.targetIndex !== raisedIndex) continue;

      if (bumped[raisedIndex] - bumped[rule.sourceIndex] > rule.maxDelta) {
        bumped[rule.sourceIndex] = Math.max(
          RATING_MIN,
          Math.min(
            bumped[raisedIndex] - rule.maxDelta,
            ceilings[rule.sourceIndex],
          ),
        );
      }
    }

    return bestArchetype(
      archetypeOverallScores(bumped, heightInches),
    ).value;
  }

  /**
   * Availability rounding.
   *
   * Above 84, a fractional score is rounded up when no single remaining +1
   * point would change the floor. That is why a build projecting 88.4 can
   * display as 89 when every affordable point is already priced in.
   */
  function availabilityRoundedOverall(ratings, heightInches, ceilings) {
    const best = bestArchetype(archetypeOverallScores(ratings, heightInches));
    const bestValue = Math.fround(best.value);

    if (bestValue < 84 || bestValue > 99 || Number.isInteger(bestValue)) {
      return { value: bestValue, playerType: best.playerType };
    }

    for (let index = 0; index < ratings.length; index++) {
      if (ratings[index] >= ceilings[index]) continue;

      const bumpedValue = Math.fround(
        scoreWithOneAttributeRaised(ratings, heightInches, ceilings, index),
      );

      if (Math.floor(bumpedValue) === Math.floor(bestValue)) {
        return { value: bestValue, playerType: best.playerType };
      }
    }

    return {
      value: Math.fround(Math.ceil(bestValue)),
      playerType: best.playerType,
    };
  }

  /**
   * The core Overall, before the displayed 99 promotion.
   *
   * `isComplete` means the build is reachable (raw score <= 99) and its
   * rounded score reaches 99. A spread projecting above 99 is not reachable.
   *
   * @returns {{
   *   overall:number,
   *   detailed:number,
   *   rawScore:number,
   *   bestScore:number,
   *   archetype:number,
   *   bestArchetype:number,
   *   roundedScore:number,
   *   reachable:boolean,
   *   isComplete:boolean,
   * }}
   */
  function calculateCore(ratings, heightInches, ceilings) {
    const scores = archetypeOverallScores(ratings, heightInches);
    const best = bestArchetype(scores);
    const clampedBest = bestArchetype(
      scores.map((value) => Math.min(Math.max(value, RATING_MIN), RATING_MAX)),
    );

    const reachable = best.value <= RATING_MAX;
    const roundedScore = ceilings
      ? availabilityRoundedOverall(ratings, heightInches, ceilings).value
      : best.value;

    const everyAttributeAtCeiling = ceilings
      ? ratings.every((rating, index) => rating >= ceilings[index])
      : ratings.every((rating) => rating === RATING_MAX);

    const detailClamp = ceilings
      ? DETAIL_COMPLETE_WITH_CEILINGS
      : DETAIL_COMPLETE_WITHOUT_CEILINGS;

    const detailed = everyAttributeAtCeiling
      ? RATING_MAX
      : Math.min(detailClamp, roundedScore);

    return {
      overall: Math.floor(detailed),
      detailed,
      rawScore: best.value,
      bestScore: clampedBest.value,
      archetype: best.playerType,
      bestArchetype: clampedBest.playerType,
      roundedScore,
      reachable,
      isComplete: ceilings ? reachable && roundedScore >= RATING_MAX : false,
    };
  }

  return {
    weightedAttributeScore,
    mapScoreToOverall,
    archetypeOverallScores,
    bestArchetype,
    scoreWithOneAttributeRaised,
    availabilityRoundedOverall,
    calculateCore,
  };
}
