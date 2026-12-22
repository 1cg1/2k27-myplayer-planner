/**
 * 2k27-myplayer-optimizer
 *
 * Reverse solver for the MyPLAYER builder. It receives an engine instance and
 * asks it every question: ceilings, tether closure, OVR and cap-breaker
 * ladders. It performs no I/O and changes nothing in the engine.
 *
 *   solveReverse(request) -> {
 *     status, quality, builds, best, diagnostics,
 *   }
 *
 * Each record in `builds` carries a `build` in the shape the planner store's
 * `loadBuild` accepts. Records are ranked by total base rating, then by the
 * number of cap breakers used.
 */

import { solveReverse } from './src/reverse/solver.js';
import { normalizeReverseRequest } from './src/reverse/request.js';

/**
 * @param {{engine: object}} dependencies
 */
export function createOptimizer({ engine } = {}) {
  if (!engine) throw new TypeError('createOptimizer requires an engine');

  function solveReverseRequest(input, options = {}) {
    return solveReverse({
      engine,
      input,
      options,
    });
  }

  return {
    solveReverse: solveReverseRequest,
    normalizeRequest: (input) => normalizeReverseRequest(input, engine),
  };
}

export default createOptimizer;
