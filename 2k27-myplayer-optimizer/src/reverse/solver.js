/**
 * Reverse solver orchestration.
 *
 *   normalize -> seed with the heuristic solver -> enumerate bodies
 *   -> badge/threshold combinations -> per-archetype option tables
 *   -> tether-aware branch-and-bound -> exact leaf verification -> top K
 */

import { enumerateBodies } from '../bodies.js';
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
  evaluateBuildRecord,
  propagateDomains,
  runSearch,
} from './search.js';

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
 * @param {{
 *   engine: object,
 *   input: object,
 *   options?: object,
 *   seedSolver?: Function|null,
 * }} params
 */
export function solveReverse({
  engine,
  input,
  options = {},
  seedSolver = null,
}) {
  const started = now();
  const request = normalizeReverseRequest(input, engine);
  const maxNodes = normalizePositiveInt(options.maxNodes, 200000, 1, 5000000);
  const timeBudgetMs = normalizePositiveInt(options.timeBudgetMs, 1500, 1, 60000);
  const maxBodies = normalizePositiveInt(options.maxBodies, 8, 1, 200);
  const maxCombinations = normalizePositiveInt(options.maxCombinations, 64, 1, 1024);
  const beamWidth = normalizePositiveInt(options.beamWidth, 50, 0, 100000);
  const maxArchetypes = normalizePositiveInt(options.maxArchetypes, 3, 1, 15);
  const thresholdEvaluator = typeof options.thresholdEvaluator === 'function'
    ? options.thresholdEvaluator
    : null;

  const topK = createTopK(request.limit, compareRecords);
  const stats = {
    nodes: 0,
    maxNodes,
    nodeBudget: maxNodes,
    leaves: 0,
    bodies: 0,
    archetypes: 0,
    combinations: 0,
    bounded: false,
  };

  // Seed with the existing heuristic solver so the exact search starts with a
  // real upper bound. The seed is re-validated through the same forward-builder
  // checks as every other candidate.
  if (typeof seedSolver === 'function') {
    try {
      const seedResult = seedSolver({
        position: request.position,
        height: request.height,
        weight: request.weight,
        wingspan: request.wingspan,
        breakers: request.breakers,
        goals: request.goals,
        fill: 'focus',
        breakerPolicy: 'useAll',
        bodyPreference: request.bodyPreference,
      }, {
        maxBodies: Math.min(maxBodies, 16),
        onProgress: () => {},
      });

      if (seedResult?.build) {
        const counts = seedResult.build.rungGains.map((gains) => gains.length);
        const record = evaluateBuildRecord({
          engine,
          request,
          body: seedResult.build.body,
          base: seedResult.build.ratings,
          counts,
          thresholdEvaluator,
        });
        if (record) topK.insert(record);
      }
    } catch {
      // A seed failure must never stop the exact search.
    }
  }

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
  if (feasibleBodies.length > selectedBodies.length || bodyStats.trimmed) {
    stats.bounded = true;
  }

  const bodyCount = selectedBodies.length;
  const perBodyBudget = bodyCount > 0
    ? Math.max(2000, Math.floor(maxNodes / bodyCount))
    : maxNodes;

  const scoreTableCache = new Map();
  const ladderCache = new Map();

  for (const candidate of selectedBodies) {
    if (stats.nodes >= maxNodes) {
      stats.bounded = true;
      break;
    }
    if (now() - started > timeBudgetMs) {
      stats.bounded = true;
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
    if (combinationResult.truncated) stats.bounded = true;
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
      stats.bounded = true;
      archetypeOrder.length = maxArchetypes;
    }

    for (const { archetype } of archetypeOrder) {
      if (stats.nodes >= stats.nodeBudget || stats.nodes >= maxNodes) {
        stats.bounded = true;
        break;
      }
      if (now() - started > timeBudgetMs) {
        stats.bounded = true;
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
          stats.bounded = true;
          break;
        }
        if (now() - started > timeBudgetMs) {
          stats.bounded = true;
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
          budget: request.breakers,
          topK,
          stats,
          thresholdEvaluator,
          timeBudgetMs,
          startTime: started,
        });
      }
    }
  }

  const builds = topK.items();
  const quality = stats.bounded ? 'bounded' : 'exhaustive';
  const status = builds.length > 0
    ? (quality === 'exhaustive' ? 'optimal' : 'feasible')
    : 'infeasible';

  let reason = null;
  if (builds.length === 0) {
    if (bodyStats.candidateCount === 0 && bodyStats.missingCeiling) {
      reason = 'target-above-ceiling';
    } else if (failureReason) {
      reason = failureReason;
    } else if (selectedBodies.length === 0) {
      reason = 'no-legal-body';
    } else if (stats.bounded) {
      reason = 'search-budget';
    } else {
      reason = 'no-valid-build';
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
    } else if (reason === 'search-budget') {
      suggestions.push({
        kind: 'widen-budget',
        message: 'The search budget was exhausted before a valid build was found; raise maxNodes/timeBudgetMs or narrow the body range.',
      });
    } else {
      suggestions.push({
        kind: 'relax',
        message: 'No valid build was found; lower a target, add cap breakers, or widen the body range.',
      });
    }
  }

  return {
    status,
    quality,
    builds,
    best: builds[0] ?? null,
    diagnostics: {
      quality,
      reason,
      suggestions,
      counters: {
        nodes: stats.nodes,
        leaves: stats.leaves,
        bodies: stats.bodies,
        archetypes: stats.archetypes,
        combinations: stats.combinations,
        bodiesEnumerated: bodyStats.enumerated,
        bodiesCandidate: bodyStats.candidateCount,
        bodiesReturned: bodyStats.returned,
      },
      elapsedMs: Math.round((now() - started) * 10) / 10,
    },
  };
}

export default solveReverse;
