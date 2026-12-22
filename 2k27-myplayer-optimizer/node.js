/**
 * Node entry point.
 *
 * Reuses the engine's Node entry (which loads the five JSON tables) and builds
 * a ready optimizer. Browser callers should import `index.js` and pass the
 * engine they already created.
 */

import engine from '../2k27-myplayer-engine/node.js';
import createOptimizer from './index.js';

export { createOptimizer };
export const optimizer = createOptimizer({ engine });
export default optimizer;
