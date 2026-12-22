/**
 * Explain a failed or partial solve.
 *
 * The messages are deliberately concrete: a target above every ceiling, a
 * tether that forces an at-most attribute up, or a score budget that needs more
 * breakers than the request allows. Under the focus policy the report also
 * carries how far each desired attribute actually got, and whether the ceiling
 * or the 99 score budget is what stopped it.
 */

import { focusSummary } from './focus.js';

function suggestion(kind, message, extra = {}) {
  return { kind, message, ...extra };
}

/**
 * How far the returned focus build got on each desired attribute. Falls back to
 * the best attempted body when nothing was returned.
 */
function focusReport(request, results, chosen) {
  if (request.fill !== 'focus') return null;

  const isUsable = (result) => (
    Boolean(result?.base) && Array.isArray(result.effective) && Boolean(result.policyKey)
  );

  const candidates = isUsable(chosen) ? [chosen] : results.filter(isUsable);
  if (candidates.length === 0) return null;

  let best = candidates[0];
  for (const candidate of candidates) {
    if ((candidate.policyKey.value ?? 0) > (best.policyKey.value ?? 0)) best = candidate;
  }

  return {
    strategy: best.focus?.strategy ?? null,
    goals: focusSummary({
      goals: request.goals,
      effective: best.effective,
      ceilings: best.ceilings,
    }),
  };
}

function describeFocusGoal(goal) {
  if (goal.kind === 'ceiling') {
    return `${goal.attribute} is at its ceiling of ${goal.ceiling}`;
  }
  if (goal.kind === 'budget') {
    return `${goal.attribute} reached ${goal.achieved} of a ${goal.ceiling} ceiling`;
  }
  return `${goal.attribute} reached ${goal.achieved} of its ${goal.target} target`;
}

export function diagnose({
  engine, request, results, bodyStats, chosen = null,
}) {
  const focus = focusReport(request, results, chosen);
  const complete = results.some((result) => result?.complete);

  if (complete) return { reason: null, conflicts: [], suggestions: [], focus };

  const conflicts = [];
  const suggestions = [];

  if (focus) {
    const stopped = focus.goals.filter((goal) => goal.kind === 'budget');
    const short = focus.goals.filter((goal) => goal.kind === 'target');

    suggestions.push(suggestion(
      'focus-maximum',
      `${stopped.length > 0 || short.length > 0
        ? 'Highest reachable under this budget: '
        : 'The desired attributes are capped by their ceilings: '}${
        focus.goals.map(describeFocusGoal).join(', ')}.`
        + (stopped.length > 0
          ? ' More cap breakers, a taller or longer body, or one fewer desired attribute lifts it.'
          : ''),
      { goals: focus.goals, strategy: focus.strategy },
    ));
  }

  // 1. A target no legal body can reach.
  for (const goal of request.goals) {
    if (goal.mode === 'atMost') continue;
    const maxCeiling = bodyStats.maxCeilings[goal.index];
    if (Number.isFinite(maxCeiling) && goal.value > maxCeiling) {
      conflicts.push({
        kind: 'target-above-ceiling',
        attribute: goal.attribute,
        target: goal.value,
        maxCeiling,
        mode: goal.mode,
      });
      suggestions.push(suggestion(
        'lower-target',
        `${goal.attribute}: lower the ${
          goal.mode === 'exact' ? 'exact value' : 'minimum'
        } to ${maxCeiling} or less, or widen the body search.`,
        { attribute: goal.attribute, maxCeiling },
      ));
    }
  }

  if (conflicts.length > 0) {
    return { reason: 'target-above-ceiling', conflicts, suggestions, focus };
  }

  if (bodyStats.candidateCount === 0) {
    return {
      reason: 'no-legal-body',
      conflicts: [],
      suggestions: [suggestion(
        'widen-body',
        'No legal body exists inside the requested position, height, weight and wingspan range.',
      )],
      focus,
    };
  }

  // 2. The goals cost more than the 99 budget allows.
  const overBudget = results
    .filter((result) => result?.reason?.kind === 'over-budget')
    .sort((left, right) => (
      (left.reason.rawScore ?? Infinity) - (right.reason.rawScore ?? Infinity)
      || left.order - right.order
    ));

  if (overBudget.length > 0) {
    const closest = overBudget[0];
    const needed = closest.reason.neededRungs;
    conflicts.push({
      kind: 'over-budget',
      rawScore: closest.reason.rawScore,
      usedRungs: closest.reason.usedRungs,
      neededRungs: needed,
      body: closest.body,
    });
    suggestions.push(suggestion(
      'add-breakers',
      needed
        ? `These goals need at least ${needed} cap breaker${needed === 1 ? '' : 's'} at this body; `
          + `you supplied ${request.breakers}.`
        : 'These goals cost more than the 99 OVR budget; lower a target or add breakers.',
      { neededRungs: needed ?? null, budget: request.breakers },
    ));
    suggestions.push(suggestion(
      'lower-target',
      'Alternatively lower the most expensive goal by 1–3 points.',
    ));
    return {
      reason: 'over-budget', conflicts, suggestions, focus,
    };
  }

  // 3. A tether forces an at-most attribute above its cap.
  const tethered = results.find((result) => result?.reason?.kind === 'tether-conflict');
  if (tethered) {
    const conflict = tethered.reason;
    conflicts.push({
      kind: 'tether-conflict',
      attribute: conflict.attribute,
      value: conflict.value,
      limit: conflict.limit,
      changes: conflict.changes,
    });
    suggestions.push(suggestion(
      'relax-cap',
      `${conflict.attribute} is forced to ${conflict.value} by a tether; `
      + `an at-most goal of ${conflict.limit} is impossible. Raise the cap or lower its linked attribute.`,
      { attribute: conflict.attribute, needed: conflict.value },
    ));
    return {
      reason: 'tether-conflict', conflicts, suggestions, focus,
    };
  }

  // 4. Caps and at-most goals leave too little room for 99.
  const blocked = results.find((result) => (
    result?.base && result.ovr?.overall < engine.RATING_MAX && !result.complete
  ));
  if (blocked) {
    const missed = blocked.goals?.filter((goal) => !goal.met) ?? [];
    if (missed.length > 0) {
      conflicts.push({
        kind: 'goal-miss',
        goals: missed.map((goal) => ({
          attribute: goal.attribute,
          mode: goal.mode,
          target: goal.target,
          achieved: goal.achieved,
        })),
      });
      suggestions.push(suggestion(
        'lower-target',
        `Closest build misses: ${missed.map((goal) => (
          `${goal.attribute} ${goal.achieved}/${goal.target}`
        )).join(', ')}.`,
      ));
      return {
        reason: 'goal-miss', conflicts, suggestions, focus,
      };
    }

    conflicts.push({
      kind: 'cannot-reach-99',
      overall: blocked.ovr?.overall,
      rawScore: blocked.ovr?.rawScore,
      body: blocked.body,
    });
    suggestions.push(suggestion(
      'relax-cap',
      `The at-most goals leave the build at ${blocked.ovr?.overall ?? '?'} OVR. `
      + 'Relax one cap to let the filler spend the rest of the budget.',
    ));
    return {
      reason: 'cannot-reach-99', conflicts, suggestions, focus,
    };
  }

  return {
    reason: 'no-build',
    conflicts,
    suggestions: [
      ...suggestions,
      suggestion(
        'widen-body',
        'No build could be completed for this request; widen the body range or relax a goal.',
      ),
    ],
    focus,
  };
}

export default diagnose;
