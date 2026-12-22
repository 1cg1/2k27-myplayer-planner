/**
 * Serializable result shapes.
 *
 * `build` is exactly what the planner store consumes: base ratings plus frozen
 * breaker gains and the earned breaker budget.
 */

import { rungGainsFrom } from './breakers.js';
import { focusSummary } from './focus.js';

function serializeBuild(engine, request, result) {
  if (!result?.base) return null;

  return {
    position: result.position,
    body: { ...result.body },
    ratings: result.base.slice(),
    rungGains: rungGainsFrom(result.ladders, result.counts),
    breakerBudget: request.breakers,
  };
}

function serializeOverall(ovr) {
  if (!ovr) return null;
  return {
    overall: ovr.overall,
    detailed: ovr.detailed,
    rawScore: ovr.rawScore,
    roundedScore: ovr.roundedScore,
    reachable: ovr.reachable,
    isComplete: ovr.isComplete,
    isPromoted: ovr.isPromoted,
    headroom: ovr.headroom,
  };
}

function serializeGoals(result) {
  return (result?.goals ?? []).map((goal) => ({ ...goal }));
}

function serializeAlternative(engine, request, result) {
  const goalValues = result.policyKey.goalValues;
  const nonGoalSum = result.policyKey.nonGoalSum;

  return {
    position: result.position,
    body: { ...result.body },
    complete: result.complete,
    build: serializeBuild(engine, request, result),
    effective: result.effective.slice(),
    ovr: {
      overall: result.ovr.overall,
      rawScore: result.ovr.rawScore,
      isComplete: result.ovr.isComplete,
      isPromoted: result.ovr.isPromoted,
    },
    goalsMet: result.goalsMet,
    goals: serializeGoals(result),
    fillScore: {
      kind: request.fill,
      value: result.policyKey.value,
      min: result.policyKey.min,
      sum: result.policyKey.sum,
      ...(Array.isArray(goalValues) ? { goalValues: goalValues.slice() } : {}),
      ...(typeof nonGoalSum === 'number' ? { nonGoalSum } : {}),
    },
  };
}

/**
 * The focus payload: which strategy the solver ended on and how far each
 * desired attribute actually got, against its target and its body ceiling.
 */
function serializeFocus(request, result) {
  if (request.fill !== 'focus' || !result?.effective || !result?.ceilings) return null;

  return {
    strategy: result.focus?.strategy ?? null,
    levelSteps: result.focus?.levelSteps ?? 0,
    capped: Boolean(result.focus?.capped),
    goals: focusSummary({
      goals: request.goals,
      effective: result.effective,
      ceilings: result.ceilings,
    }),
  };
}

export function serializeResult({
  engine, request, result, alternatives, diagnostics, status, quality,
}) {
  return {
    status,
    quality,
    policy: request.fill,
    build: serializeBuild(engine, request, result),
    effective: result?.effective?.slice() ?? null,
    goals: serializeGoals(result),
    ovr: serializeOverall(result?.ovr),
    breakers: {
      used: result?.breakersUsed ?? 0,
      remaining: Math.max(0, request.breakers - (result?.breakersUsed ?? 0)),
      byAttribute: (result?.counts ?? engine.ATTRIBUTES.map(() => 0)).slice(),
    },
    alternatives,
    focus: serializeFocus(request, result),
    diagnostics,
  };
}

export { serializeAlternative };
export default serializeResult;
