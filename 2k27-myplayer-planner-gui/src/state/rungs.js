/**
 * Cap-breaker planning and rung state.
 *
 * A rung is an overlay on a completed build: it adds rating points toward the
 * attribute's hard limit and never changes the limit, the OVR, tokens or slots.
 * Gains are frozen when a rung is bought, so releasing one takes back exactly
 * what it gave.
 */

const sum = (values) => values.reduce((total, value) => total + value, 0);

/** Number of rungs applied across the whole build. */
export function usedRungCount(rungGains) {
  return rungGains.reduce((total, gains) => total + gains.length, 0);
}

/** Sum of the rating points a breaker overlay adds to one attribute. */
export function breakerPointsFor(rungGains) {
  return rungGains.map((gains) => sum(gains));
}

/**
 * What would happen if `index` held `targetCount` rungs.
 *
 * A lower target releases rungs (and reports the points removed). A higher
 * target is only legal on a build that already reads 99 OVR; the gains walk the
 * ladder from the base rating and stop at the body limit or the earned budget.
 *
 * @param {{
 *   ratings:number[], rungGains:number[][], ladders:number[][],
 *   ceilings:number[], breakerBudget:number, locked:boolean[],
 *   maxed:boolean, rungCount:number,
 * }} context
 * @param {number} index
 * @param {number} targetCount
 */
export function planRungs(context, index, targetCount) {
  const {
    ratings, rungGains, ladders, ceilings, breakerBudget, locked, maxed, rungCount,
  } = context;

  const spent = rungGains[index]?.length ?? 0;
  const cannot = (reason) => ({
    ok: false,
    reason,
    count: spent,
    gainsToAdd: [],
    pointsAdded: 0,
    pointsRemoved: 0,
  });

  if (!Number.isInteger(index) || index < 0 || index >= ratings.length) {
    return cannot('Unknown attribute');
  }
  if (locked[index]) return cannot('Attribute is locked');

  const target = Math.min(rungCount, Math.max(0, Math.round(targetCount)));
  if (target === spent) {
    return {
      ok: true, reason: null, count: spent, gainsToAdd: [], pointsAdded: 0, pointsRemoved: 0,
    };
  }
  if (target < spent) {
    return {
      ok: true,
      reason: null,
      count: target,
      gainsToAdd: [],
      pointsAdded: 0,
      pointsRemoved: sum(rungGains[index].slice(target)),
    };
  }

  // Cap breakers are post-completion: they are spent on a finished build, never
  // used to buy points the base build still owes.
  if (!maxed) return cannot('Cap breakers unlock at 99 OVR');

  const ladder = ladders[index] ?? [];
  const limit = ceilings[index];
  const used = usedRungCount(rungGains);
  let rating = ratings[index] + sum(rungGains[index]);
  const gains = [];

  for (let rung = spent; rung < target; rung++) {
    const gain = Math.min(ladder[rung] ?? 0, limit - rating);
    if (!(gain > 0)) break;
    if (used + gains.length + 1 > breakerBudget) break;
    gains.push(gain);
    rating += gain;
  }

  const wanted = target - spent;
  const reason = gains.length === wanted
    ? null
    : gains.length === 0
      ? (ratings[index] + sum(rungGains[index]) >= limit
        ? 'Already at its limit'
        : 'No cap breakers left')
      : 'Limited by the breaker budget or the limit';

  return {
    ok: gains.length > 0,
    reason,
    count: spent + gains.length,
    gainsToAdd: gains,
    pointsAdded: sum(gains),
    pointsRemoved: 0,
  };
}

/**
 * State of one rung chip.
 *
 * `applied` means it is already spent. `enabled` means clicking it would apply
 * it now. A disabled chip can still have a real `gain` below 99 OVR: that is
 * the pending state the renderer marks with a dashed gold border.
 */
export function getRungState(context, index, rungIndex) {
  const spent = context.rungGains[index]?.length ?? 0;
  if (rungIndex < spent) {
    return {
      applied: true,
      enabled: true,
      gain: context.rungGains[index][rungIndex],
      reason: null,
    };
  }

  const plan = planRungs(context, index, rungIndex + 1);
  const enabled = plan.ok && plan.count === rungIndex + 1;
  return {
    applied: false,
    enabled,
    gain: context.ladders[index]?.[rungIndex] ?? 0,
    reason: enabled ? null : (plan.reason ?? 'No gain left'),
  };
}

/** All chip states for every attribute, for the renderer. */
export function buildRungStates(context) {
  return context.ratings.map((_, index) => Array.from(
    { length: context.rungCount },
    (__, rungIndex) => {
      const state = getRungState(context, index, rungIndex);
      return {
        ...state,
        // pending, not exhausted: the chip has a real gain to give once the
        // build reaches 99 OVR
        pendingOvr: !state.applied && !state.enabled && !context.maxed && state.gain > 0,
      };
    },
  ));
}
