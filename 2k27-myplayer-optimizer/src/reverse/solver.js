/**
 * Reverse solver orchestration.
 *
 *   normalize -> enumerate bodies -> badge/threshold combinations
 *   -> per-archetype option tables -> tether-aware branch-and-bound
 *   -> exact leaf verification -> top K
 *
 * When the beam truncates without finding a build, the search retries at a
 * wider beam before giving up. If the search still finds nothing, the
 * diagnostics distinguish a real timeout or node budget stop from an
 * infeasible goal set, and probe whether extra cap breakers would make the
 * goals reachable.
 */

import { enumerateBodies } from '../bodies.js';
import {
  DEFAULT_MAX_NODES,
  DEFAULT_TIME_BUDGET_MS,
} from '../constants.js';
import { normalizeReverseRequest } from './request.js';
import { buildCombinations } from './thresholds.js';
import {
  buildOptionsForAttribute,
  computeAttributeOrder,
  computeScore,
  createRawLadderTables,
  createScoreTables,
  mapScoreToOverall,
} from './options.js';
import {
  compareRecords,
  createTopK,
  markBounded,
  propagateDomains,
  runSearch,
} from './search.js';

/**
 * Beam widths tried in order when a narrower beam finds nothing. This is a
 * bounded fallback only; the exhaustive `beamWidth: 0` search stays opt-in
 * because it can consume millions of nodes.
 */
const BEAM_LADDER = Object.freeze([150, 500]);

/** Cap-breaker counts probed when the requested budget finds no build. */
const PROBE_BREAKER_STEPS = Object.freeze([1, 2, 3, 4, 6, 8, 12, 16, 20, 24, 28]);

/** Beam width used by the minimum-breaker probe; wide enough to find tight builds. */
const PROBE_BEAM_WIDTH = 300;

/** Maximum extra wall-clock spent probing for the minimum breaker count. */
const PROBE_MAX_MS = 8000;

const now = () => (
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
);

function normalizePositiveInt(value, fallback, min, max) {
  if (!Number.isInteger(value) || value < min) return fallback;
  return Math.min(value, max);
}

/**
 * One search pass over every selected body, archetype and badge combination.
 * Returns a fresh `stats` object so the caller can tell whether this pass was
 * limited by the beam, the node budget, the time budget, or nothing at all.
 */
function runPass({
  engine,
  request,
  selectedBodies,
  ladderCache,
  scoreTableCache,
  beamWidth,
  maxArchetypes,
  maxCombinations,
  maxNodes,
  deadline,
  budget,
  topK,
  thresholdEvaluator,
}) {
  const passStarted = now();
  const stats = {
    nodes: 0,
    maxNodes,
    nodeBudget: maxNodes,
    leaves: 0,
    bodies: 0,
    archetypes: 0,
    combinations: 0,
    bounded: false,
    boundedBy: new Set(),
    attemptBoundedBy: new Set(),
  };

  const bodyCount = selectedBodies.length;
  const perBodyBudget = bodyCount > 0
    ? Math.max(2000, Math.floor(maxNodes / bodyCount))
    : maxNodes;

  let failureReason = null;

  for (const candidate of selectedBodies) {
    if (stats.nodes >= maxNodes) {
      markBounded(stats, 'node-budget');
      break;
    }
    if (now() > deadline) {
      markBounded(stats, 'time-budget');
      break;
    }

    stats.bodies += 1;
    stats.nodeBudget = Math.min(maxNodes, stats.nodes + perBodyBudget);

    const body = candidate.body;
    const heightInches = body.heightInches;
    const ceilings = candidate.ceilings;
    const rules = engine.getTetherRules(heightInches);

    let scoreData = scoreTableCache.get(heightInches);
    if (!scoreData) {
      scoreData = createScoreTables(engine, heightInches);
      scoreTableCache.set(heightInches, scoreData);
    }
    const { calibration, tables: scoreTables } = scoreData;

    const combinationResult = buildCombinations({
      engine,
      badges: request.badges,
      thresholds: request.thresholds,
      heightInches,
      maxCombinations,
    });
    if (!combinationResult.ok) {
      failureReason = failureReason ?? combinationResult.reason;
      continue;
    }
    if (combinationResult.truncated) markBounded(stats, 'combinations');
    const combinations = combinationResult.combinations;

    const goalByIndex = new Map(request.goals.map((goal) => [goal.index, goal]));
    const maxBaseVector = ceilings.map((ceiling, index) => {
      const goal = goalByIndex.get(index);
      if (goal && (goal.mode === 'atMost' || goal.mode === 'exact')) {
        return Math.min(ceiling, goal.value);
      }
      return ceiling;
    });

    const archetypeOrder = [];
    for (let archetype = 0; archetype < scoreTables.length; archetype++) {
      const score = computeScore(maxBaseVector, scoreTables[archetype], engine.RATING_MIN);
      const ovr = mapScoreToOverall(score, calibration);
      if (ovr > engine.RATING_MAX - 1 - 1e-6) {
        archetypeOrder.push({ archetype, maxOvr: ovr });
      }
    }
    archetypeOrder.sort((left, right) => (
      right.maxOvr - left.maxOvr || left.archetype - right.archetype
    ));

    if (archetypeOrder.length > maxArchetypes) {
      markBounded(stats, 'archetypes');
      archetypeOrder.length = maxArchetypes;
    }

    for (const { archetype } of archetypeOrder) {
      if (stats.nodes >= stats.nodeBudget || stats.nodes >= maxNodes) {
        markBounded(stats, 'node-budget');
        break;
      }
      if (now() > deadline) {
        markBounded(stats, 'time-budget');
        break;
      }

      stats.archetypes += 1;
      const weightRow = engine.getArchetypeWeights(heightInches)[archetype];
      const ladderKey = `${heightInches}|${ceilings.join(',')}|${archetype}`;
      let rawTables = ladderCache.get(ladderKey);
      if (!rawTables) {
        rawTables = createRawLadderTables(engine, heightInches, ceilings, weightRow);
        if (ladderCache.size > 64) ladderCache.clear();
        ladderCache.set(ladderKey, rawTables);
      }
      const scoreTable = scoreTables[archetype];

      for (const combination of combinations) {
        if (stats.nodes >= stats.nodeBudget || stats.nodes >= maxNodes) {
          markBounded(stats, 'node-budget');
          break;
        }
        if (now() > deadline) {
          markBounded(stats, 'time-budget');
          break;
        }

        stats.combinations += 1;

        let combinationOk = true;
        for (let index = 0; index < combination.length; index++) {
          if (combination[index] > ceilings[index]) {
            combinationOk = false;
            break;
          }
        }
        if (!combinationOk) continue;

        const optionInfos = [];
        let optionsOk = true;
        for (let index = 0; index < engine.ATTRIBUTES.length; index++) {
          const goal = goalByIndex.get(index) ?? null;
          const info = buildOptionsForAttribute({
            engine,
            rawTable: rawTables[index],
            requirement: combination[index],
            goal,
            ratingMin: engine.RATING_MIN,
          });
          if (info.options.length === 0) {
            optionsOk = false;
            break;
          }
          optionInfos.push(info);
        }
        if (!optionsOk) continue;

        let tetherConflict = false;
        for (const rule of rules) {
          if (optionInfos[rule.targetIndex].minBase - rule.maxDelta
            > optionInfos[rule.sourceIndex].maxBase) {
            tetherConflict = true;
            break;
          }
        }
        if (tetherConflict) {
          failureReason = failureReason ?? 'tether-conflict';
          continue;
        }

        const initialLower = optionInfos.map((info) => info.minBase);
        const initialUpper = optionInfos.map((info) => info.maxBase);
        if (!propagateDomains(initialLower, initialUpper, rules, ceilings, engine.RATING_MIN)) {
          failureReason = failureReason ?? 'tether-conflict';
          continue;
        }

        const order = computeAttributeOrder({
          engine,
          optionInfos,
          rules,
          scoreTable,
          combination,
          goalByIndex,
          ceilings,
        });

        let requiredCount = 0;
        for (const index of order) {
          const goal = goalByIndex.get(index) ?? null;
          if (combination[index] > engine.RATING_MIN || goal !== null) {
            requiredCount += 1;
          }
        }

        runSearch({
          engine,
          body,
          heightInches,
          ceilings,
          rules,
          request,
          assumedArchetype: archetype,
          scoreTable,
          allScoreTables: scoreTables,
          calibration,
          optionInfos,
          order,
          requiredCount,
          beamWidth,
          budget,
          topK,
          stats,
          thresholdEvaluator,
          timeBudgetMs: Math.max(1, deadline - passStarted),
          startTime: passStarted,
        });
      }
    }
  }

  return { stats, failureReason };
}

/**
 * Run the solver with the beam ladder, widening when a beam truncates and
 * nothing has been found yet. Stops early once a build is found, then returns
 * the top-K list, the combined bound reasons and the attempt log.
 */
function runAdaptive({
  engine,
  request,
  selectedBodies,
  ladderCache,
  scoreTableCache,
  requestedBeam,
  autoBeam,
  maxArchetypes,
  maxCombinations,
  maxNodes,
  deadline,
  budget,
  limit,
  thresholdEvaluator,
}) {
  const topK = createTopK(limit, compareRecords);
  const beamsToTry = autoBeam && requestedBeam > 0
    ? [requestedBeam, ...BEAM_LADDER.filter((width) => width > requestedBeam)]
    : [requestedBeam];

  const attempts = [];
  const boundedBy = new Set();
  let failureReason = null;
  let lastStats = null;

  for (let index = 0; index < beamsToTry.length; index++) {
    const beamWidth = beamsToTry[index];
    const { stats, failureReason: passReason } = runPass({
      engine,
      request,
      selectedBodies,
      ladderCache,
      scoreTableCache,
      beamWidth,
      maxArchetypes,
      maxCombinations,
      maxNodes,
      deadline,
      budget,
      topK,
      thresholdEvaluator,
    });

    lastStats = stats;
    if (!failureReason && passReason) failureReason = passReason;
    for (const reason of stats.attemptBoundedBy) boundedBy.add(reason);

    const found = topK.items().length;
    attempts.push({
      beamWidth,
      found,
      boundedBy: [...stats.attemptBoundedBy],
      nodes: stats.nodes,
      leaves: stats.leaves,
      bodies: stats.bodies,
      archetypes: stats.archetypes,
      combinations: stats.combinations,
    });

    if (found > 0) break;

    const beamCut = beamWidth > 0 && stats.attemptBoundedBy.has('beam');
    if (!beamCut) break;
    if (now() > deadline - 150) break;
  }

  return {
    topK,
    attempts,
    boundedBy,
    failureReason,
    lastStats,
  };
}

/**
 * Probe whether a larger cap-breaker budget makes the goal set reachable.
 * Returns the smallest tested budget above the requested one that yields a
 * build, or null when none of the probed budgets does. The probe is bounded
 * by the same deadline as the main solve and never contaminates its result.
 */
function probeMinimumBreakers({
  engine,
  request,
  selectedBodies,
  ladderCache,
  scoreTableCache,
  maxArchetypes,
  maxCombinations,
  thresholdEvaluator,
  deadline,
}) {
  const current = request.breakers;
  for (const extra of PROBE_BREAKER_STEPS) {
    const nextBudget = current + extra;
    if (nextBudget > 28) break;
    if (now() > deadline) break;

    // The build evaluator enforces `request.breakers`, so the probe needs a
    // request whose breaker budget matches the budget it is testing.
    const probeRequest = { ...request, breakers: nextBudget };
    const topK = createTopK(1, compareRecords);
    const { stats } = runPass({
      engine,
      request: probeRequest,
      selectedBodies,
      ladderCache,
      scoreTableCache,
      beamWidth: PROBE_BEAM_WIDTH,
      maxArchetypes,
      maxCombinations,
      maxNodes: 200000,
      deadline,
      budget: nextBudget,
      topK,
      thresholdEvaluator,
    });
    if (topK.items().length > 0) return nextBudget;
    if (stats.attemptBoundedBy.has('time-budget')) break;
  }
  return null;
}

/**
 * @param {{
 *   engine: object,
 *   input: object,
 *   options?: object,
 * }} params
 */
export function solveReverse({
  engine,
  input,
  options = {},
}) {
  const started = now();
  const request = normalizeReverseRequest(input, engine);
  const maxNodes = normalizePositiveInt(options.maxNodes, DEFAULT_MAX_NODES, 1, DEFAULT_MAX_NODES);
  const timeBudgetMs = normalizePositiveInt(
    options.timeBudgetMs,
    DEFAULT_TIME_BUDGET_MS,
    1,
    120000,
  );
  const maxBodies = normalizePositiveInt(options.maxBodies, 8, 1, 200);
  const maxCombinations = normalizePositiveInt(options.maxCombinations, 64, 1, 1024);
  const maxArchetypes = normalizePositiveInt(options.maxArchetypes, 15, 1, 15);
  const thresholdEvaluator = typeof options.thresholdEvaluator === 'function'
    ? options.thresholdEvaluator
    : null;
  const requestedBeam = normalizePositiveInt(options.beamWidth, 50, 0, 100000);
  const autoBeam = options.beamWidth === undefined;

  const deadline = started + timeBudgetMs;

  const { candidates, stats: bodyStats } = enumerateBodies({
    engine,
    request,
    maxBodies: Math.max(maxBodies * 4, 32),
  });

  let failureReason = null;
  const feasibleBodies = [];
  for (const candidate of candidates) {
    const heightInches = candidate.body.heightInches;
    let ok = true;
    for (const badge of request.badges) {
      if (heightInches < badge.minHeightInches || heightInches > badge.maxHeightInches) {
        ok = false;
        failureReason = failureReason ?? 'badge-unavailable';
        break;
      }
    }
    if (ok) feasibleBodies.push(candidate);
  }

  const selectedBodies = feasibleBodies.slice(0, maxBodies);
  const bodyTrimmed = feasibleBodies.length > selectedBodies.length || bodyStats.trimmed;

  const scoreTableCache = new Map();
  const ladderCache = new Map();

  const solved = runAdaptive({
    engine,
    request,
    selectedBodies,
    ladderCache,
    scoreTableCache,
    requestedBeam,
    autoBeam,
    maxArchetypes,
    maxCombinations,
    maxNodes,
    deadline,
    budget: request.breakers,
    limit: request.limit,
    thresholdEvaluator,
  });

  if (!failureReason && solved.failureReason) failureReason = solved.failureReason;

  const builds = solved.topK.items();
  const boundedBy = solved.boundedBy;
  if (bodyTrimmed) boundedBy.add('bodies');
  const quality = boundedBy.size > 0 ? 'bounded' : 'exhaustive';
  const status = builds.length > 0
    ? (quality === 'exhaustive' ? 'optimal' : 'feasible')
    : 'infeasible';

  // Time and node stops are real budgets; beam/archetype/body caps are search
  // coverage limits, not timeouts. Report them separately.
  const timedOut = boundedBy.has('time-budget');
  const nodeCapped = boundedBy.has('node-budget');
  const coverageLimited = boundedBy.has('beam')
    || boundedBy.has('archetypes')
    || boundedBy.has('combinations')
    || bodyTrimmed;
  const budgetExhausted = timedOut || nodeCapped;

  let reason = null;
  let minBreakersNeeded = null;
  if (builds.length === 0) {
    if (bodyStats.candidateCount === 0 && bodyStats.missingCeiling) {
      reason = 'target-above-ceiling';
    } else if (failureReason) {
      reason = failureReason;
    } else if (selectedBodies.length === 0) {
      reason = 'no-legal-body';
    } else if (budgetExhausted) {
      reason = timedOut ? 'time-budget' : 'node-budget';
    } else {
      // No build with the requested breaker budget. Before calling it
      // impossible, check whether more breakers would unlock it.
      minBreakersNeeded = probeMinimumBreakers({
        engine,
        request,
        selectedBodies,
        ladderCache,
        scoreTableCache,
        maxArchetypes,
        maxCombinations,
        thresholdEvaluator,
        deadline: Math.min(deadline + 3000, now() + PROBE_MAX_MS),
      });
      if (minBreakersNeeded !== null && minBreakersNeeded > request.breakers) {
        reason = 'needs-more-breakers';
      } else if (coverageLimited) {
        reason = 'search-coverage';
      } else {
        reason = 'no-valid-build';
      }
    }
  }

  const suggestions = [];
  if (builds.length === 0) {
    if (reason === 'target-above-ceiling') {
      suggestions.push({
        kind: 'lower-target',
        message: 'A target is above every legal body ceiling; lower it or widen the body range.',
      });
    } else if (reason === 'badge-unavailable' || reason === 'threshold-unavailable') {
      suggestions.push({
        kind: 'relax-threshold',
        message: 'A requested badge or threshold cannot be met at this height; change the body or lower the requirement.',
      });
    } else if (reason === 'time-budget' || reason === 'node-budget') {
      suggestions.push({
        kind: 'widen-budget',
        message: 'The search hit its budget before finding a valid build. '
          + 'Narrow the height, weight or wingspan range, or relax a target.',
      });
    } else if (reason === 'needs-more-breakers') {
      suggestions.push({
        kind: 'add-breakers',
        message: `No valid 99 OVR build exists with ${request.breakers} cap breaker`
          + `${request.breakers === 1 ? '' : 's'}; these goals need at least `
          + `${minBreakersNeeded} cap breakers.`,
      });
    } else if (reason === 'search-coverage') {
      suggestions.push({
        kind: 'narrow-range',
        message: 'No build was found in the searched bodies. Try a single height, '
          + 'a narrower weight or wingspan range, or fewer goals.',
      });
    } else {
      suggestions.push({
        kind: 'relax',
        message: 'No valid build was found; lower a target, add cap breakers, or widen the body range.',
      });
    }
  }

  const sumAttempt = (key) => solved.attempts
    .reduce((total, attempt) => total + (attempt[key] ?? 0), 0);

  return {
    status,
    quality,
    builds,
    best: builds[0] ?? null,
    diagnostics: {
      quality,
      reason,
      suggestions,
      minBreakersNeeded,
      boundedBy: [...boundedBy],
      attempts: solved.attempts,
      counters: {
        nodes: sumAttempt('nodes'),
        leaves: sumAttempt('leaves'),
        bodies: sumAttempt('bodies'),
        archetypes: sumAttempt('archetypes'),
        combinations: sumAttempt('combinations'),
        bodiesEnumerated: bodyStats.enumerated,
        bodiesCandidate: bodyStats.candidateCount,
        bodiesReturned: bodyStats.returned,
      },
      elapsedMs: Math.round((now() - started) * 10) / 10,
    },
  };
}

export default solveReverse;
