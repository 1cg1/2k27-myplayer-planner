/**
 * The single place the GUI knows where the engine folder lives.
 *
 * The planner is meant to be extracted next to the engine, so the reference is
 * a sibling relative path.
 */

import { createEngine } from '../../2k27-myplayer-engine/index.js';

export { createEngine };

/** Base URL of the engine folder, used by the data loader. */
export const ENGINE_ROOT_URL = new URL('../../2k27-myplayer-engine/', import.meta.url);
