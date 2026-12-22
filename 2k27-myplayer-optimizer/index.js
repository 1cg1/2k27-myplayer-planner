/**
 * 2k27-myplayer-optimizer
 *
 * Reverse solver for the MyPLAYER builder. It receives an engine instance and
 * asks it every question: ceilings, tether closure, OVR and cap-breaker
 * ladders. It performs no I/O and changes nothing in the engine.
 *
 *   solve(request) -> { status, build, effective, goals, ovr, breakers, ... }
 *
 * `build` is the shape the planner store's `loadBuild` accepts.
 */

import {
  DEFAULT_MAX_BODY_CANDIDATES,
  MAX_FINANCE_BODIES,
} from './src/constants.js';
import { normalizeRequest } from './src/request.js';
import { enumerateBodies } from './src/bodies.js';
import { solveReverse } from './src/reverse/solver.js';
import {
  closeLower, deriveBounds, scoreOf,
} from './src/bounds.js';
import { createOracle } from './src/oracle.js';
import {
  compareResults, compressResult, evaluateCandidate, finaliseRungs,
} from './src/search.js';
import { diagnose } from './src/diagnose.js';
import { serializeAlternative, serializeResult } from './src/result.js';

const now = () => (
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
);

function normalizeMaxBodies(value) {
  if (!Number.isInteger(value) || value < 1) return DEFAULT_MAX_BODY_CANDIDATES;
  return Math.min(value, 400);
}

function isUsable(result) {
  return Boolean(result && result.base && result.ovr && result.policyKey);
}

function bodyKey(result) {
  if (!result?.base) return null;
  const { heightInches, weightPounds, wingspanInches } = result.body;
  return `${heightInches}/${weightPounds}/${wingspanInches}|${result.base.join(',')}`;
}

function precheck({ engine, request, candidate }) {
  const bounds = deriveBounds({
    engine,
    goals: request.goals,
    ceilings: candidate.ceilings,
  });
  if (!bounds.ok) return { kind: 'infeasible', reason: bounds };

  const closed = closeLower({
    engine,
    lower: bounds.lower,
    hardUpper: bounds.hardUpper,
    heightInches: candidate.body.heightInches,
    ceilings: candidate.ceilings,
  });
  if (closed.conflict) {
    return {
      kind: 'infeasible',
      reason: {
        kind: 'tether-conflict',
        ...closed.conflict,
        changes: closed.changes,
      },
    };
  }

  const rawScore = scoreOf({
    engine,
    ratings: closed.attributes,
    heightInches: candidate.body.heightInches,
  });

  return rawScore > engine.RATING_MAX
    ? { kind: 'over-budget', rawScore }
    : { kind: 'ready' };
}

/**
 * @param {{engine: object}} dependencies
 */
export function createOptimizer({ engine } = {}) {
  if (!engine) throw new TypeError('createOptimizer requires an engine');

  const oracles = new Map();

  function oracleFor(heightInches) {
    if (!oracles.has(heightInches)) {
      oracles.set(heightInches, createOracle({ engine, heightInches }));
    }
    return oracles.get(heightInches);
  }

  function solve(input, options = {}) {
    const started = now();
    const request = normalizeRequest(input, engine);
    const maxBodies = normalizeMaxBodies(options.maxBodies);
    const { candidates, stats: bodyStats } = enumerateBodies({
      engine,
      request,
      maxBodies,
    });

    const stats = {
      evaluated: 0,
      deferred: 0,
      financed: 0,
      financingMoves: 0,
      aborted: false,
    };
    const results = [];
    const deferred = [];
    let best = null;
    let bestComplete = null;

    const consider = (result) => {
      if (!isUsable(result)) return;
      if (
        result.complete
        && (!bestComplete || compareResults(result, bestComplete, request.fill) > 0)
      ) {
        bestComplete = result;
      }
      if (!best || compareResults(result, best, request.fill) > 0) best = result;
    };

    const report = (phase, done, total) => {
      if (typeof options.onProgress !== 'function') return;
      options.onProgress({
        phase,
        done,
        total,
        best: best
          ? { overall: best.ovr.overall, goalsMet: best.goalsMet, complete: best.complete }
          : null,
      });
    };

    const abort = () => {
      if (typeof options.shouldAbort === 'function' && options.shouldAbort()) {
        stats.aborted = true;
        return true;
      }
      return false;
    };

    for (let order = 0; order < candidates.length; order++) {
      if (abort()) break;

      const candidate = candidates[order];

      try {
        const check = precheck({ engine, request, candidate });

        if (check.kind === 'infeasible') {
          results.push({
            status: 'infeasible',
            complete: false,
            order,
            candidate,
            body: candidate.body,
            reason: check.reason,
          });
        } else if (check.kind === 'over-budget') {
          deferred.push({ candidate, order, rawScore: check.rawScore });
          stats.deferred += 1;
        } else {
          const result = evaluateCandidate({
            engine,
            request,
            candidate,
            oracle: oracleFor(candidate.body.heightInches),
            order,
            stats,
          });
          results.push(result);
          stats.evaluated += 1;
          consider(result);
        }
      } catch (error) {
        results.push({
          status: 'infeasible',
          complete: false,
          order,
          candidate,
          body: candidate.body,
          reason: { kind: 'engine-error', message: error.message },
        });
      }

      report('evaluating', order + 1, candidates.length);
    }

    // Only finance the bodies whose goals are cheapest to bring under the line.
    deferred.sort((left, right) => (
      left.rawScore - right.rawScore || left.order - right.order
    ));
    const financePool = deferred.slice(0, MAX_FINANCE_BODIES);

    for (let index = 0; index < financePool.length; index++) {
      if (abort()) break;
      const item = financePool[index];

      try {
        const result = evaluateCandidate({
          engine,
          request,
          candidate: item.candidate,
          oracle: oracleFor(item.candidate.body.heightInches),
          order: item.order,
          stats,
        });
        results.push(result);
        stats.evaluated += 1;
        stats.financed += 1;
        consider(result);
      } catch (error) {
        results.push({
          status: 'infeasible',
          complete: false,
          order: item.order,
          candidate: item.candidate,
          body: item.candidate.body,
          reason: { kind: 'engine-error', message: error.message },
        });
      }

      report('financing', index + 1, financePool.length);
    }

    const usable = results.filter(isUsable);
    const complete = usable.filter((result) => result.complete);

    // Fall back to the closest partial build when nothing reaches 99.
    let chosen = bestComplete ?? best;

    if (chosen?.complete && !abort()) {
      try {
        const compressed = compressResult({
          engine,
          request,
          oracle: oracleFor(chosen.heightInches),
          result: chosen,
        });
        const finished = finaliseRungs({ engine, request, result: compressed });
        if (finished.complete) chosen = finished;
      } catch {
        // keep the uncompressed result; the engine checks below still run
      }

      for (const result of complete) {
        if (compareResults(result, chosen, request.fill) > 0) chosen = result;
      }
    }

    // Final authority: the engine's own whole-build validation.
    let validation = null;
    if (chosen?.base) {
      try {
        validation = engine.validateBuild({
          position: chosen.position,
          body: chosen.body,
          attributes: chosen.base,
          requireOverall99: true,
        });
      } catch (error) {
        validation = {
          valid: false,
          isLegal: false,
          hits99: false,
          issues: [error.message],
        };
      }

      if (!validation.hits99 && chosen.complete) {
        // The engine is the authority. If a body disagrees, try another
        // complete result before downgrading the answer.
        let fallback = null;
        for (const candidateResult of complete.slice(0, 3)) {
          if (candidateResult === chosen) continue;
          try {
            const check = engine.validateBuild({
              position: candidateResult.position,
              body: candidateResult.body,
              attributes: candidateResult.base,
              requireOverall99: true,
            });
            if (check.hits99) {
              fallback = candidateResult;
              validation = check;
              break;
            }
          } catch {
            // try the next one
          }
        }

        chosen = fallback ?? {
          ...chosen,
          complete: false,
          status: 'partial',
          reason: { kind: 'not-complete', issues: validation.issues },
        };
      }
    }

    const quality = (
      stats.aborted
      || bodyStats.trimmed
      || deferred.length > financePool.length
    ) ? 'bounded' : 'exhaustive';

    const status = chosen
      ? (chosen.complete ? (quality === 'exhaustive' ? 'optimal' : 'feasible') : 'partial')
      : 'infeasible';

    const pool = complete.length > 0 ? complete : usable;
    const ranked = pool
      .slice()
      .sort((left, right) => compareResults(right, left, request.fill));
    const chosenKey = bodyKey(chosen);
    const alternatives = ranked
      .filter((result) => bodyKey(result) !== chosenKey)
      .slice(0, 3)
      .map((result) => serializeAlternative(engine, request, result));

    const diagnosis = diagnose({
      engine,
      request,
      results,
      bodyStats,
      chosen,
    });

    const diagnostics = {
      ...diagnosis,
      quality,
      counters: {
        bodiesEnumerated: bodyStats.enumerated,
        bodiesCandidate: bodyStats.candidateCount,
        bodiesEvaluated: stats.evaluated,
        bodiesDeferred: stats.deferred,
        bodiesFinanced: stats.financed,
        financingMoves: stats.financingMoves,
        fillSteps: chosen?.fillSteps ?? 0,
      },
      bodyStats: {
        heights: bodyStats.heights,
        enumerated: bodyStats.enumerated,
        candidateCount: bodyStats.candidateCount,
        returned: bodyStats.returned,
        trimmed: Boolean(bodyStats.trimmed),
        droppedByCeiling: bodyStats.droppedByCeiling,
        droppedByDominance: bodyStats.droppedByDominance,
        droppedAsDuplicate: bodyStats.droppedAsDuplicate,
        missingCeiling: bodyStats.missingCeiling,
      },
      validation: validation
        ? {
          hits99: validation.hits99,
          isLegal: validation.isLegal,
          issues: validation.issues,
        }
        : null,
      elapsedMs: Math.round((now() - started) * 10) / 10,
    };

    return serializeResult({
      engine,
      request,
      result: chosen,
      alternatives,
      diagnostics,
      status,
      quality,
    });
  }

  function solveReverseRequest(input, options = {}) {
    return solveReverse({
      engine,
      input,
      options,
      seedSolver: solve,
    });
  }

  return {
    solve,
    solveReverse: solveReverseRequest,
    normalizeRequest: (input) => normalizeRequest(input, engine),
  };
}

export default createOptimizer;
