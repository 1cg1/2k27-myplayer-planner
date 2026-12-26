/**
 * Composes the panels, subscribes to the store, and dispatches one render per
 * state change. Panels build their DOM once and only patch it afterwards.
 */

import { createAttributeBoard } from './attribute-board.js';
import { createBadgesPanel } from './badges-panel.js';
import { createBodyComparison } from './body-comparison.js';
import { createBodyPanel } from './body-panel.js';
import { createOptimizerPanel } from './optimizer-panel.js';
import { createOvrCard } from './ovr-card.js';
import { createStatusBar } from './status-bar.js';
import { createThemeController } from './theme.js';
import { createTokenStrip } from './token-strip.js';

// One theme controller per document, so remounting never doubles listeners.
const activeThemeControllers = new WeakMap();

export function mountPlanner({ engine, store, optimizer, document: doc = document }) {
  const byId = (id) => {
    const node = doc.getElementById(id);
    if (!node) throw new Error(`Missing mount #${id} in index.html`);
    return node;
  };

  const ovrMount = byId('ovr-card-mount');
  const summaryEl = byId('body-summary-mount');
  const bodyMount = byId('body-panel');
  const attributesMount = byId('attributes-panel');
  const badgesMount = byId('badges-side');
  const optimizerMount = byId('optimizer-panel');
  const statusMount = byId('statusbar');

  const optimizerInstance = optimizer ?? null;

  const comparison = createBodyComparison();
  const tokenStrip = createTokenStrip({ engine });
  const ovrCard = createOvrCard({ summaryEl });
  const bodyPanel = createBodyPanel({ engine, store });
  const board = createAttributeBoard({ engine, store, tokenStrip });
  const badgesPanel = createBadgesPanel({ engine, store });
  const optimizerPanel = createOptimizerPanel({
    engine,
    store,
    optimizer: optimizerInstance,
  });
  const statusBar = createStatusBar({ store });

  ovrMount.append(ovrCard.el);
  bodyMount.append(bodyPanel.el);
  attributesMount.append(board.el);
  badgesMount.append(badgesPanel.el);
  optimizerMount.append(optimizerPanel.el);
  statusMount.append(statusBar.el);

  function render(snapshot) {
    const bodyState = comparison(snapshot);
    ovrCard.render(snapshot);
    bodyPanel.render(snapshot, bodyState);
    board.render(snapshot, bodyState);
    badgesPanel.render(snapshot);
    optimizerPanel.render(snapshot);
    statusBar.render(snapshot);
  }

  // The top-bar button is always present, even when the optimizer module could
  // not be imported; it expands the panel and focuses its first control.
  const optimizerToggle = doc.getElementById('optimizer-open');
  if (optimizerToggle) {
    optimizerToggle.addEventListener('click', () => {
      const panel = doc.getElementById('optimizer-panel');
      if (!panel) return;
      panel.open = true;
      panel.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      optimizerPanel.focus?.();
    });
  }

  // Theme switching is presentation-only and optional: when the mount has no
  // documentElement or #theme-toggle (for example the test DOM shim), the
  // controller degrades to a no-op. Remounting cleans up the previous one.
  activeThemeControllers.get(doc)?.cleanup();
  const themeController = createThemeController({
    root: doc.documentElement,
    button: doc.getElementById('theme-toggle'),
    meta: doc.getElementById('theme-color'),
  });
  activeThemeControllers.set(doc, themeController);

  const unsubscribeStore = store.subscribe(render);
  render(store.snapshot());

  return {
    unsubscribe: () => {
      unsubscribeStore();
      themeController.cleanup();
    },
    render,
    optimizer: optimizerInstance,
    optimizerPanel,
    theme: themeController,
  };
}
