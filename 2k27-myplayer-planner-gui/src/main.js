/**
 * Bootstrap: load the engine tables, build the engine, create the store, mount
 * the GUI.
 */

import { createEngine } from './engine-adapter.js';
import { loadEngineData } from './data-source.js';
import { createStore } from './state/store.js';
import { mountPlanner } from './ui/app.js';

/**
 * Load the optimizer lazily so a bad optimizer path or a server rooted at the
 * GUI folder cannot stop the builder itself from mounting. The panel explains
 * the failure and the rest of the planner keeps working.
 */
async function loadOptimizer(engine) {
  try {
    const { createOptimizerFor } = await import('./optimizer-adapter.js');
    return createOptimizerFor(engine);
  } catch (error) {
    console.warn('Optimizer module could not be loaded:', error);
    return null;
  }
}

const bootStatus = document.getElementById('boot-status');

function setBoot(message, tone = 'info') {
  if (!bootStatus) return;
  bootStatus.textContent = message;
  bootStatus.dataset.tone = tone;
}

async function start() {
  setBoot('Loading data…');
  const data = await loadEngineData();
  setBoot('Building engine…');
  const engine = createEngine(data);
  const store = createStore(engine);
  const optimizer = await loadOptimizer(engine);
  setBoot(optimizer ? 'Mounting…' : 'Optimizer unavailable');
  const app = mountPlanner({ engine, store, optimizer });
  setBoot('');

  // Handy while developing; the optimizer and store share the same engine.
  globalThis.__planner = { engine, store, app, optimizer };
}

// Top-level await keeps the document's load event pending until the engine
// data has loaded and the panels have mounted. No flash of empty panels, and
// the page is fully rendered by the time a browser reports load.
try {
  await start();
} catch (error) {
  console.error(error);
  setBoot(`Error: ${error.message}`, 'error');
  const box = document.getElementById('boot-error');
  if (box) {
    box.hidden = false;
    box.textContent = `Could not start the planner: ${error.message}`;
  }
}
