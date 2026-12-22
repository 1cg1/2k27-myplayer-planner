/**
 * Loads the five engine tables over HTTP.
 *
 * The engine core performs no I/O, so the GUI supplies parsed JSON. Keeping
 * this in one module means a future single-file build can swap it for an
 * inlined data provider without touching the store or the panels.
 */

import { ENGINE_ROOT_URL } from './engine-adapter.js';

const DATA_FILES = Object.freeze({
  badges: 'data/badges.json',
  bodyCaps: 'data/body_caps.json',
  tethers: 'data/tethers.json',
  ovrWeights: 'data/ovr_weights.json',
  tokenTables: 'data/token_tables.json',
});

async function loadJson(relativePath) {
  const url = new URL(relativePath, ENGINE_ROOT_URL);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not load ${url.pathname} (HTTP ${response.status})`);
  }
  return response.json();
}

/** @returns {Promise<{badges:object, bodyCaps:object, tethers:object, ovrWeights:object, tokenTables:object}>} */
export async function loadEngineData() {
  const entries = await Promise.all(
    Object.entries(DATA_FILES).map(async ([key, path]) => [key, await loadJson(path)]),
  );
  return Object.fromEntries(entries);
}
