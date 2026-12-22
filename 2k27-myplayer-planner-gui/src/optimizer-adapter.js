/**
 * The single place the GUI knows where the optimizer folder lives.
 *
 * The optimizer takes the engine instance by dependency injection, so no game
 * maths or data loading is duplicated here.
 */

import createOptimizer from '../../2k27-myplayer-optimizer/index.js';

export function createOptimizerFor(engine) {
  return createOptimizer({ engine });
}

export default createOptimizerFor;
