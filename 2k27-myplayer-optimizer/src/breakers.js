/**
 * Cap breakers.
 *
 * Breakers are a post-99 overlay computed from the *base* rating, so the
 * solver keeps a rung count per attribute and recomputes the ladders whenever
 * the base vector changes. Financing lowers the base on an expensive goal and
 * restores the effective rating with rungs, freeing score budget for the fill.
 */

import { MAX_FINANCING_DEPTH } from './constants.js';
import { scoreOf, violatesUpper } from './bounds.js';

const sum = (values) => values.reduce((total, value) => total + value, 0);

/** Exact five-rung headers for a base vector. */
export function laddersFor(engine, base, heightInches, ceilings) {
  return engine.getCapBreakerLadders(base, heightInches, ceilings).ladders;
}

/** Cumulative gain of the first `count` rungs. */
export function gainFor(ladder, count) {
  if (!ladder || count <= 0) return 0;
  let total = 0;
  for (let rung = 0; rung < count && rung < ladder.length; rung++) {
    total += ladder[rung];
  }
  return total;
}

export function totalRungs(counts) {
  return sum(counts);
}

export function cloneCounts(counts) {
  return counts.slice();
}

/** Effective rating of one attribute. */
export function effectiveFor(baseValue, ceiling, ladder, count) {
  return Math.min(ceiling, baseValue + gainFor(ladder, count));
}

/** The whole effective vector a build shows after breakers. */
export function effectiveVector(base, ceilings, ladders, counts) {
  return base.map((value, index) => (
    effectiveFor(value, ceilings[index], ladders[index], counts[index] ?? 0)
  ));
}

/** Smallest rung count that brings an at-least goal to its target, or null. */
export function countForAtLeast(baseValue, ladder, target) {
  for (let count = 0; count <= 5; count++) {
    if (baseValue + gainFor(ladder, count) >= target) return count;
  }
  return null;
}

/** Rung count that lands exactly on the target, or null. */
export function countForExact(baseValue, ladder, target) {
  for (let count = 0; count <= 5; count++) {
    if (baseValue + gainFor(ladder, count) === target) return count;
  }
  return null;
}

/**
 * Fill in any rung a goal still needs after a base change. Never lowers a count
 * for an at-least goal; exact goals search for the equality point.
 *
 * @returns {number[]|null} a valid count vector, or null when goals cannot be met
 */
export function repairCounts({
  engine, base, ceilings, ladders, counts, goals, budget,
}) {
  const next = counts.slice();
  let used = totalRungs(next);

  for (const goal of goals) {
    const index = goal.index;
    const ceiling = ceilings[index];
    const ladder = ladders[index];

    if (goal.mode === 'atMost') {
      if (base[index] > goal.value) return null;
      if (next[index] !== 0) {
        used -= next[index];
        next[index] = 0;
      }
      continue;
    }

    if (goal.mode === 'exact') {
      const required = countForExact(base[index], ladder, goal.value);
      if (required === null) return null;
      used += required - next[index];
      next[index] = required;
      if (used > budget) return null;
      continue;
    }

    let effective = effectiveFor(base[index], ceiling, ladder, next[index]);
    while (effective < goal.value && next[index] < engine.RUNG_COUNT && used < budget) {
      next[index] += 1;
      used += 1;
      effective = effectiveFor(base[index], ceiling, ladder, next[index]);
    }
    if (effective < goal.value) return null;
  }

  return used > budget ? null : next;
}

/**
 * Find one financing move: lower a goal's base and add rungs so the effective
 * rating is unchanged, while freeing as much score as possible per rung.
 *
 * @returns {null|{closure:number[], counts:number[], saving:number, extra:number, depth:number, index:number}}
 */
export function planFinancing({
  engine,
  heightInches,
  ceilings,
  hardUpper,
  goals,
  closure,
  counts,
  budget,
  maxDepth = MAX_FINANCING_DEPTH,
}) {
  if (totalRungs(counts) >= budget) return null;

  const usedBefore = totalRungs(counts);
  const scoreBefore = scoreOf({ engine, ratings: closure, heightInches });
  let best = null;

  for (const goal of goals) {
    if (goal.mode === 'atMost') continue;

    const index = goal.index;
    const maxDepthHere = Math.min(maxDepth, closure[index] - engine.RATING_MIN);
    let previousClosure = null;

    for (let depth = 1; depth <= maxDepthHere; depth++) {
      let trial = closure.slice();
      trial[index] -= depth;
      trial = engine.propagateTetherReduction(trial, index, heightInches);

      const closed = engine.applyTethers(trial, { heightInches, ceilings }).attributes;
      if (violatesUpper(closed, hardUpper) >= 0) continue;

      const key = closed.join(',');
      if (key === previousClosure) continue;
      previousClosure = key;

      const ladders = laddersFor(engine, closed, heightInches, ceilings);
      const required = goal.mode === 'exact'
        ? countForExact(closed[index], ladders[index], goal.value)
        : countForAtLeast(closed[index], ladders[index], goal.value);

      if (required === null || required < counts[index]) continue;

      const extra = required - counts[index];
      if (usedBefore + extra > budget) continue;

      const trialCounts = counts.slice();
      trialCounts[index] = required;

      const repaired = repairCounts({
        engine,
        base: closed,
        ceilings,
        ladders,
        counts: trialCounts,
        goals,
        budget,
      });
      if (!repaired) continue;

      const saving = scoreBefore - scoreOf({ engine, ratings: closed, heightInches });
      if (saving <= 0) continue;

      const efficiency = saving / Math.max(1, extra);
      const candidate = {
        closure: closed,
        counts: repaired,
        ladders,
        saving,
        extra,
        depth,
        index,
        goalValue: goal.value,
      };

      if (
        !best
        || efficiency > best.efficiency
        || (efficiency === best.efficiency && saving > best.saving)
        || (efficiency === best.efficiency && saving === best.saving && extra < best.extra)
        // Focus tie-break: spend rungs on the most valuable goal so the visible
        // loss lands on the cheapest desired attribute.
        || (efficiency === best.efficiency
          && saving === best.saving
          && extra === best.extra
          && goal.value > best.goalValue)
      ) {
        best = { ...candidate, efficiency };
      }
    }
  }

  return best;
}

/**
 * Spend spare rungs on the finished base. Exact and at-most goals are excluded
 * because an extra rung would overshoot them.
 */
export function distributeRungs({
  engine, base, ceilings, ladders, counts, budget, goals, fill, priorities,
}) {
  const next = counts.slice();
  let used = totalRungs(next);

  const blocked = new Set();
  const wanted = new Set();
  for (const goal of goals) {
    if (goal.mode !== 'atLeast') blocked.add(goal.index);
    else if (fill === 'focus') wanted.add(goal.index);
  }

  while (used < budget) {
    let bestIndex = -1;
    let bestScore = null;

    for (let index = 0; index < base.length; index++) {
      if (blocked.has(index) || next[index] >= engine.RUNG_COUNT) continue;

      const gain = ladders[index]?.[next[index]] ?? 0;
      if (!(gain > 0)) {
        blocked.add(index);
        continue;
      }

      const effective = effectiveFor(base[index], ceilings[index], ladders[index], next[index]);
      if (effective >= ceilings[index]) {
        blocked.add(index);
        continue;
      }

      const level = (effective - engine.RATING_MIN)
        / Math.max(1, ceilings[index] - engine.RATING_MIN);

      let score;
      if (fill === 'total') score = -gain;
      else if (fill === 'priorities') score = -(gain * (priorities?.[index] ?? 1));
      else if (fill === 'focus') {
        // Spare rungs belong to the desired attributes: every wanted attribute
        // outranks the board, and the lowest wanted attribute goes first.
        score = wanted.has(index) ? effective - 1000 : effective;
      } else score = level;

      if (
        bestScore === null
        || score < bestScore
        || (score === bestScore && index < bestIndex)
      ) {
        bestScore = score;
        bestIndex = index;
      }
    }

    if (bestIndex < 0) break;

    next[bestIndex] += 1;
    used += 1;
  }

  return next;
}

/** The frozen gain arrays the GUI store expects. */
export function rungGainsFrom(ladders, counts) {
  return ladders.map((ladder, index) => ladder.slice(0, counts[index] ?? 0));
}

export default laddersFor;
