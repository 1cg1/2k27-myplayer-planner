/**
 * Theme controller, static theme wiring and contrast tests. Run with:
 *
 *   cd 2k27-myplayer-planner-gui && npm test
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as engine from '../../2k27-myplayer-engine/node.js';
import { createStore } from '../src/state/store.js';
import { mountPlanner } from '../src/ui/app.js';
import {
  LIGHT_MEDIA_QUERY,
  THEME_COLOR,
  THEME_DARK,
  THEME_LIGHT,
  THEME_STORAGE_KEY,
  TOGGLE_LABEL,
  createThemeController,
  normalizeTheme,
  resolveInitialTheme,
} from '../src/ui/theme.js';
import { FakeNode, createDom } from '../test/dom-shim.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const GUI_ROOT = join(HERE, '..');
const STYLES_DIR = join(GUI_ROOT, 'styles');

// --------------------------------------------------------------- tiny fakes

function makeButton() {
  const attributes = new Map();
  const listeners = new Map();
  return {
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) ?? null; },
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) { listeners.get(type)?.delete(handler); },
    click() {
      for (const handler of [...(listeners.get('click') ?? [])]) handler({ target: this });
    },
    listenerCount(type) { return listeners.get(type)?.size ?? 0; },
  };
}

function makeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  const writes = [];
  return {
    data,
    writes,
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) {
      writes.push([key, String(value)]);
      data.set(key, String(value));
    },
  };
}

function makeMatchMedia(initialMatches) {
  let matches = Boolean(initialMatches);
  const listeners = new Set();
  const queries = [];
  const matchMedia = (query) => {
    queries.push(query);
    return {
      media: query,
      get matches() { return matches; },
      addEventListener(type, handler) { if (type === 'change') listeners.add(handler); },
      removeEventListener(type, handler) { if (type === 'change') listeners.delete(handler); },
    };
  };
  matchMedia.queries = queries;
  matchMedia.listenerCount = () => listeners.size;
  matchMedia.setMatches = (next) => {
    matches = Boolean(next);
    for (const handler of [...listeners]) handler({ matches, media: LIGHT_MEDIA_QUERY });
  };
  return matchMedia;
}

function makeEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) { listeners.get(type)?.delete(handler); },
    emit(type, event = {}) {
      for (const handler of [...(listeners.get(type) ?? [])]) handler(event);
    },
    listenerCount(type) { return listeners.get(type)?.size ?? 0; },
  };
}

function makeMeta() {
  const attributes = new Map();
  return {
    getAttribute(name) { return attributes.get(name) ?? null; },
    setAttribute(name, value) { attributes.set(name, String(value)); },
  };
}

function setup({
  stored = undefined,
  prefersLight = false,
  storage = undefined,
  matchMedia = undefined,
  eventTarget = undefined,
  meta = undefined,
} = {}) {
  const root = { dataset: {} };
  const button = makeButton();
  const resolvedStorage = storage ?? makeStorage(
    stored === undefined ? {} : { [THEME_STORAGE_KEY]: stored },
  );
  const resolvedMatchMedia = matchMedia ?? makeMatchMedia(prefersLight);
  const resolvedEventTarget = eventTarget ?? makeEventTarget();
  const controller = createThemeController({
    root,
    button,
    storage: resolvedStorage,
    matchMedia: resolvedMatchMedia,
    eventTarget: resolvedEventTarget,
    meta: meta ?? null,
  });
  return {
    controller,
    root,
    button,
    storage: resolvedStorage,
    matchMedia: resolvedMatchMedia,
    eventTarget: resolvedEventTarget,
  };
}

// ------------------------------------------------------ resolution and mount

test('resolveInitialTheme prefers a valid stored choice, then system, then dark', () => {
  assert.equal(resolveInitialTheme(), THEME_DARK);
  assert.equal(resolveInitialTheme({ stored: null, prefersLight: false }), THEME_DARK);
  assert.equal(resolveInitialTheme({ stored: null, prefersLight: true }), THEME_LIGHT);
  assert.equal(resolveInitialTheme({ stored: 'light', prefersLight: false }), THEME_LIGHT);
  assert.equal(resolveInitialTheme({ stored: 'dark', prefersLight: true }), THEME_DARK);
  assert.equal(resolveInitialTheme({ stored: 'purple', prefersLight: true }), THEME_LIGHT);
  assert.equal(resolveInitialTheme({ stored: 'purple', prefersLight: false }), THEME_DARK);
  assert.equal(resolveInitialTheme({ stored: '', prefersLight: true }), THEME_LIGHT);
  assert.equal(normalizeTheme('light'), 'light');
  assert.equal(normalizeTheme('dark'), 'dark');
  assert.equal(normalizeTheme('system'), null);
  assert.equal(normalizeTheme(undefined), null);
});

test('the controller resolves stored and system themes without writing storage', () => {
  const storedLight = setup({ stored: 'light', prefersLight: false });
  assert.equal(storedLight.controller.getTheme(), THEME_LIGHT);
  assert.equal(storedLight.root.dataset.theme, 'light');
  assert.equal(storedLight.button.getAttribute('aria-label'), TOGGLE_LABEL[THEME_LIGHT]);
  assert.equal(storedLight.button.getAttribute('title'), TOGGLE_LABEL[THEME_LIGHT]);
  assert.equal(storedLight.storage.writes.length, 0);
  assert.deepEqual(storedLight.matchMedia.queries, [LIGHT_MEDIA_QUERY]);
  storedLight.controller.cleanup();

  const storedDark = setup({ stored: 'dark', prefersLight: true });
  assert.equal(storedDark.controller.getTheme(), THEME_DARK);
  assert.equal(storedDark.root.dataset.theme, 'dark');
  assert.equal(storedDark.storage.writes.length, 0);
  storedDark.controller.cleanup();

  const systemLight = setup({ prefersLight: true });
  assert.equal(systemLight.controller.getTheme(), THEME_LIGHT);
  assert.equal(systemLight.root.dataset.theme, 'light');
  assert.equal(systemLight.storage.writes.length, 0);
  systemLight.controller.cleanup();

  const systemDark = setup({ prefersLight: false });
  assert.equal(systemDark.controller.getTheme(), THEME_DARK);
  assert.equal(systemDark.storage.writes.length, 0);
  systemDark.controller.cleanup();

  const invalidStoredLightSystem = setup({ stored: 'sepia', prefersLight: true });
  assert.equal(invalidStoredLightSystem.controller.getTheme(), THEME_LIGHT);
  assert.equal(invalidStoredLightSystem.storage.writes.length, 0);
  invalidStoredLightSystem.controller.cleanup();

  const invalidStoredDarkSystem = setup({ stored: 'sepia', prefersLight: false });
  assert.equal(invalidStoredDarkSystem.controller.getTheme(), THEME_DARK);
  invalidStoredDarkSystem.controller.cleanup();

  const noBrowserGlobals = createThemeController({
    root: { dataset: {} },
    button: makeButton(),
    storage: null,
    matchMedia: null,
    eventTarget: null,
  });
  assert.equal(noBrowserGlobals.getTheme(), THEME_DARK);
  noBrowserGlobals.cleanup();
});

test('a stored preference is read on startup and overrides the system preference', () => {
  const storage = makeStorage({ [THEME_STORAGE_KEY]: 'dark' });
  const media = makeMatchMedia(true);
  const { controller, root } = setup({ storage, matchMedia: media });
  assert.equal(controller.getTheme(), THEME_DARK);
  assert.equal(root.dataset.theme, 'dark');
  media.setMatches(true);
  assert.equal(controller.getTheme(), THEME_DARK);
  assert.equal(storage.writes.length, 0);
  controller.cleanup();

  const lightStorage = makeStorage({ [THEME_STORAGE_KEY]: 'light' });
  const darkMedia = makeMatchMedia(false);
  const lightSetup = setup({ storage: lightStorage, matchMedia: darkMedia });
  assert.equal(lightSetup.controller.getTheme(), THEME_LIGHT);
  assert.equal(lightSetup.root.dataset.theme, 'light');
  lightSetup.controller.cleanup();
});

test('toggle switches theme, label, dataset and persists the choice', () => {
  const { controller, root, button, storage } = setup({ prefersLight: false });
  assert.equal(controller.getTheme(), THEME_DARK);
  assert.equal(button.getAttribute('aria-label'), TOGGLE_LABEL[THEME_DARK]);
  assert.equal(button.getAttribute('title'), TOGGLE_LABEL[THEME_DARK]);

  button.click();

  assert.equal(controller.getTheme(), THEME_LIGHT);
  assert.equal(root.dataset.theme, 'light');
  assert.equal(button.getAttribute('aria-label'), TOGGLE_LABEL[THEME_LIGHT]);
  assert.equal(button.getAttribute('title'), TOGGLE_LABEL[THEME_LIGHT]);
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'light');
  assert.deepEqual(storage.writes, [[THEME_STORAGE_KEY, 'light']]);

  button.click();

  assert.equal(controller.getTheme(), THEME_DARK);
  assert.equal(root.dataset.theme, 'dark');
  assert.equal(button.getAttribute('aria-label'), TOGGLE_LABEL[THEME_DARK]);
  assert.equal(button.getAttribute('title'), TOGGLE_LABEL[THEME_DARK]);
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'dark');
  assert.equal(storage.writes.length, 2);

  assert.equal(controller.toggle(), THEME_LIGHT);
  assert.equal(root.dataset.theme, 'light');
  controller.cleanup();
});

test('setTheme validates input, persists valid themes and ignores invalid values', () => {
  const { controller, root, storage } = setup({ prefersLight: false });

  assert.equal(controller.setTheme('light'), 'light');
  assert.equal(root.dataset.theme, 'light');
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'light');

  assert.equal(controller.setTheme('purple'), 'light');
  assert.equal(root.dataset.theme, 'light');
  assert.equal(storage.writes.length, 1);

  assert.equal(controller.setTheme('dark'), 'dark');
  assert.equal(root.dataset.theme, 'dark');
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'dark');
  assert.equal(storage.writes.length, 2);
  controller.cleanup();
});

// ---------------------------------------------- system, cross-tab, lifecycle

test('system preference changes are followed only until the user chooses', () => {
  const media = makeMatchMedia(false);
  const storage = makeStorage();
  const { controller, root, button } = setup({ storage, matchMedia: media });
  assert.equal(controller.getTheme(), THEME_DARK);

  media.setMatches(true);
  assert.equal(controller.getTheme(), THEME_LIGHT);
  assert.equal(root.dataset.theme, 'light');
  assert.equal(button.getAttribute('aria-label'), TOGGLE_LABEL[THEME_LIGHT]);
  assert.equal(storage.writes.length, 0);

  media.setMatches(false);
  assert.equal(controller.getTheme(), THEME_DARK);
  assert.equal(root.dataset.theme, 'dark');
  assert.equal(storage.writes.length, 0);

  button.click();
  assert.equal(controller.getTheme(), THEME_LIGHT);
  assert.equal(storage.writes.length, 1);

  media.setMatches(false);
  assert.equal(controller.getTheme(), THEME_LIGHT);
  media.setMatches(true);
  assert.equal(controller.getTheme(), THEME_LIGHT);
  assert.equal(storage.writes.length, 1);
  controller.cleanup();
});

test('storage events from another tab sync theme and labels without writing back', () => {
  const storage = makeStorage();
  const media = makeMatchMedia(false);
  const events = makeEventTarget();
  const { controller, root, button } = setup({ storage, matchMedia: media, eventTarget: events });

  events.emit('storage', { key: 'unrelated', newValue: 'light' });
  assert.equal(controller.getTheme(), THEME_DARK);

  events.emit('storage', { key: THEME_STORAGE_KEY, newValue: 'light' });
  assert.equal(controller.getTheme(), THEME_LIGHT);
  assert.equal(root.dataset.theme, 'light');
  assert.equal(button.getAttribute('aria-label'), TOGGLE_LABEL[THEME_LIGHT]);
  assert.equal(button.getAttribute('title'), TOGGLE_LABEL[THEME_LIGHT]);
  assert.equal(storage.writes.length, 0);

  // A cross-tab choice is explicit, so system changes stop overriding it.
  media.setMatches(false);
  assert.equal(controller.getTheme(), THEME_LIGHT);

  events.emit('storage', { key: THEME_STORAGE_KEY, newValue: 'dark' });
  assert.equal(controller.getTheme(), THEME_DARK);
  assert.equal(root.dataset.theme, 'dark');

  // Clearing the key returns to following the system preference.
  events.emit('storage', { key: THEME_STORAGE_KEY, newValue: null });
  assert.equal(controller.getTheme(), THEME_DARK);
  media.setMatches(true);
  assert.equal(controller.getTheme(), THEME_LIGHT);

  // A corrupt value is treated like no stored choice.
  events.emit('storage', { key: THEME_STORAGE_KEY, newValue: 'nonsense' });
  assert.equal(controller.getTheme(), THEME_LIGHT);
  assert.equal(storage.writes.length, 0);
  controller.cleanup();
});

test('cleanup removes the button, media and storage listeners', () => {
  const media = makeMatchMedia(false);
  const events = makeEventTarget();
  const { controller, root, button } = setup({ matchMedia: media, eventTarget: events });

  assert.equal(button.listenerCount('click'), 1);
  assert.equal(media.listenerCount(), 1);
  assert.equal(events.listenerCount('storage'), 1);

  controller.cleanup();

  assert.equal(button.listenerCount('click'), 0);
  assert.equal(media.listenerCount(), 0);
  assert.equal(events.listenerCount('storage'), 0);

  button.click();
  media.setMatches(true);
  assert.equal(controller.getTheme(), THEME_DARK);
  assert.equal(root.dataset.theme, 'dark');
  assert.equal(controller.toggle(), THEME_LIGHT); // direct calls still work
  controller.cleanup();
});

test('the controller is a safe no-op when elements are missing or storage throws', () => {
  const missing = createThemeController();
  assert.equal(missing.getTheme(), THEME_DARK);
  assert.equal(missing.toggle(), THEME_DARK);
  assert.equal(missing.setTheme('light'), THEME_DARK);
  assert.doesNotThrow(() => missing.cleanup());

  const root = { dataset: {} };
  const noButton = createThemeController({ root, button: null });
  assert.equal(noButton.getTheme(), THEME_DARK);
  noButton.toggle();
  assert.equal(root.dataset.theme, undefined);
  noButton.cleanup();

  const noRoot = createThemeController({ root: null, button: makeButton() });
  assert.equal(noRoot.getTheme(), THEME_DARK);
  noRoot.toggle();
  noRoot.cleanup();

  const missingDataset = createThemeController({ root: {}, button: makeButton() });
  assert.equal(missingDataset.getTheme(), THEME_DARK);
  missingDataset.cleanup();

  const button = makeButton();
  const throwingStorage = {
    getItem() { throw new Error('storage blocked'); },
    setItem() { throw new Error('storage blocked'); },
  };
  const controller = createThemeController({
    root,
    button,
    storage: throwingStorage,
    matchMedia: null,
    eventTarget: null,
  });
  assert.equal(controller.getTheme(), THEME_DARK);
  assert.doesNotThrow(() => button.click());
  assert.equal(controller.getTheme(), THEME_LIGHT);
  assert.equal(root.dataset.theme, 'light');
  assert.doesNotThrow(() => controller.cleanup());
});

test('the meta theme-color element follows the active theme', () => {
  const meta = makeMeta();
  const { controller, button } = setup({ meta, prefersLight: false });
  assert.equal(meta.getAttribute('content'), THEME_COLOR[THEME_DARK]);
  button.click();
  assert.equal(meta.getAttribute('content'), THEME_COLOR[THEME_LIGHT]);
  controller.cleanup();
});

test('mountPlanner tolerates missing theme elements and wires the toggle when present', () => {
  const dom = createDom();
  globalThis.document = dom.document;
  const store = createStore(engine);
  const app = mountPlanner({ engine, store, document: dom.document });

  assert.equal(app.theme.getTheme(), THEME_DARK);
  assert.doesNotThrow(() => app.unsubscribe());

  const dom2 = createDom();
  const root = new FakeNode('html');
  const button = new FakeNode('button');
  button.setAttribute('aria-label', 'Toggle light or dark theme');
  button.setAttribute('title', 'Toggle light or dark theme');
  dom2.ids.set('theme-toggle', button);
  dom2.document.documentElement = root;
  globalThis.document = dom2.document;

  const store2 = createStore(engine);
  const app2 = mountPlanner({ engine, store: store2, document: dom2.document });

  assert.equal(root.dataset.theme, 'dark');
  assert.equal(button.getAttribute('aria-label'), TOGGLE_LABEL[THEME_DARK]);
  assert.equal(button.getAttribute('title'), TOGGLE_LABEL[THEME_DARK]);

  button.dispatch('click');
  assert.equal(root.dataset.theme, 'light');
  assert.equal(button.getAttribute('aria-label'), TOGGLE_LABEL[THEME_LIGHT]);
  assert.equal(app2.theme.getTheme(), THEME_LIGHT);
  assert.doesNotThrow(() => app2.unsubscribe());
});

test('remounting the planner cleans up the previous theme controller', () => {
  const dom = createDom();
  const root = new FakeNode('html');
  const button = makeButton();
  dom.ids.set('theme-toggle', button);
  dom.document.documentElement = root;
  globalThis.document = dom.document;

  const store = createStore(engine);
  const first = mountPlanner({ engine, store, document: dom.document });
  assert.equal(button.listenerCount('click'), 1);

  const second = mountPlanner({ engine, store, document: dom.document });
  assert.equal(button.listenerCount('click'), 1);

  button.click();
  assert.equal(root.dataset.theme, 'light');
  assert.equal(second.theme.getTheme(), THEME_LIGHT);
  assert.equal(first.theme.getTheme(), THEME_DARK);

  second.unsubscribe();
  assert.equal(button.listenerCount('click'), 0);
});

// ---------------------------------------------------------- static contracts

function readThemeBlocks() {
  const css = readFileSync(join(STYLES_DIR, 'theme.css'), 'utf8');
  const dark = css.match(/:root\s*\{([^}]*)\}/);
  const light = css.match(/:root\[data-theme="light"\]\s*\{([^}]*)\}/);
  assert.ok(dark, 'theme.css should define a :root token block');
  assert.ok(light, 'theme.css should define a :root[data-theme="light"] token block');
  const names = (block) => new Set([...block.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]));
  return {
    css,
    darkBlock: dark[1],
    lightBlock: light[1],
    darkNames: names(dark[1]),
    lightNames: names(light[1]),
  };
}

function listFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

test('theme.css defines the light palette and every JS-consumed token in both themes', () => {
  const { css, darkNames, lightNames } = readThemeBlocks();

  assert.match(css, /:root\s*\{[^}]*color-scheme:\s*dark/);
  assert.match(css, /:root\[data-theme="light"\]\s*\{[^}]*color-scheme:\s*light/);
  assert.ok(lightNames.size > 20, 'expected a full light palette');

  for (const name of lightNames) {
    assert.ok(darkNames.has(name), `${name} should also exist in the dark base`);
  }

  const consumedByJs = new Set();
  for (const file of listFiles(join(GUI_ROOT, 'src')).filter((name) => name.endsWith('.js'))) {
    const code = readFileSync(file, 'utf8');
    for (const match of code.matchAll(/var\((--[\w-]+)/g)) consumedByJs.add(match[1]);
  }
  assert.ok(consumedByJs.size > 0, 'expected JS modules to reference theme variables');
  for (const name of consumedByJs) {
    assert.ok(darkNames.has(name), `${name} (used by JS) should be defined in :root`);
    assert.ok(lightNames.has(name), `${name} (used by JS) should be defined in the light theme`);
  }

  for (const required of [
    '--finishing', '--shooting', '--playmaking', '--defense', '--rebounding', '--physicals',
    '--gold', '--ok', '--danger', '--panel-2',
  ]) {
    assert.ok(darkNames.has(required), `${required} should stay defined in the dark base`);
    assert.ok(lightNames.has(required), `${required} should be overridden in the light theme`);
  }
});

test('component styles use theme tokens with no hard-coded colours outside theme.css', () => {
  const { darkNames } = readThemeBlocks();
  const localVars = new Set(['--accent', '--fill', '--cap-pct']);
  let lightOverrideCount = 0;

  for (const file of readdirSync(STYLES_DIR).filter((name) => name.endsWith('.css'))) {
    const css = readFileSync(join(STYLES_DIR, file), 'utf8');
    for (const match of css.matchAll(/var\((--[\w-]+)/g)) {
      const name = match[1];
      if (localVars.has(name)) continue;
      assert.ok(darkNames.has(name), `${file}: ${name} should be defined in theme.css`);
    }
    if (file === 'theme.css') continue;
    assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, `${file} should not hard-code hex colours`);
    assert.doesNotMatch(css, /\brgba?\(|\bhsla?\(/, `${file} should not hard-code colour functions`);
    lightOverrideCount += (css.match(/:root\[data-theme="light"\]/g) ?? []).length;
  }

  assert.ok(lightOverrideCount > 0, 'expected explicit light-theme overrides in component styles');
});

test('index.html wires the toggle and runs the theme bootstrap before the stylesheet', () => {
  const html = readFileSync(join(GUI_ROOT, 'index.html'), 'utf8');
  const toggleTag = html.match(/<button[^>]*id="theme-toggle"[^>]*>/)?.[0] ?? '';
  const toggleMarkup = html.match(/<button[^>]*id="theme-toggle"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';

  assert.ok(toggleTag, 'index.html should contain the #theme-toggle button');
  assert.match(toggleTag, /type="button"/);
  assert.match(toggleTag, /class="[^"]*theme-toggle/);
  assert.match(toggleTag, /aria-label="[^"]+"/);
  assert.match(toggleTag, /title="[^"]+"/);
  assert.ok(
    toggleMarkup.includes('<span class="theme-toggle-icon" aria-hidden="true"></span>'),
    'the toggle should use the CSS-drawn icon span',
  );
  assert.doesNotMatch(toggleMarkup, /\p{Extended_Pictographic}/u, 'the toggle should not use emoji');

  assert.match(html, /src="\.\/src\/main\.js"/);
  assert.match(html, /href="\.\/styles\/app\.css"/);

  const styleIndex = html.indexOf('<link rel="stylesheet" href="./styles/app.css">');
  const keyIndex = html.indexOf(THEME_STORAGE_KEY);
  assert.ok(styleIndex > 0, 'index.html should link ./styles/app.css');
  assert.ok(keyIndex > 0 && keyIndex < styleIndex, 'theme bootstrap should run before the stylesheet');
  assert.match(html, /prefers-color-scheme:\s*light/);
  assert.match(html, /document\.documentElement\.dataset\.theme\s*=/);
  assert.match(html, /try\s*\{/);
  assert.match(html, /catch\b/);
  assert.match(html, /<meta name="theme-color"[^>]*id="theme-color"/);
});

// ----------------------------------------------------- WCAG contrast audit

function luminance(hex) {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map((offset) => {
    const channel = parseInt(value.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(foreground, background) {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function hexTokens(block) {
  const tokens = {};
  for (const match of block.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    tokens[match[1]] = match[2];
  }
  return tokens;
}

test('the light and dark palettes meet WCAG AA for key text and UI pairs', () => {
  const { darkBlock, lightBlock } = readThemeBlocks();
  const dark = hexTokens(darkBlock);
  const light = hexTokens(lightBlock);
  const lightSurfaces = ['--panel', '--bg', '--panel-2'];

  const lightTextPairs = [
    ['--text', '--panel'], ['--text', '--bg'], ['--text', '--panel-3'],
    ['--text-soft', '--panel'], ['--text-soft', '--bg'],
    ['--muted', '--panel'], ['--muted', '--bg'], ['--muted', '--gold-wash'],
    ['--muted-2', '--panel'], ['--muted-2', '--bg'], ['--muted-2', '--panel-2'],
    ['--gold', '--panel'], ['--gold', '--bg'], ['--gold', '--gold-soft'], ['--gold', '--gold-wash'],
    ['--on-gold', '--gold'], ['--on-gold', '--gold-hover'],
    ['--ok', '--panel'], ['--ok', '--bg'], ['--ok', '--ok-soft'],
    ['--danger', '--panel'], ['--danger', '--bg'], ['--danger', '--danger-soft'],
    ['--tier-bronze', '--panel'], ['--tier-silver', '--panel'],
    ['--tier-gold', '--panel'], ['--tier-hall', '--panel'],
  ];

  for (const [fg, bg] of lightTextPairs) {
    const ratio = contrastRatio(light[fg], light[bg]);
    assert.ok(ratio >= 4.5, `light ${fg} on ${bg} should reach 4.5:1 (got ${ratio.toFixed(2)})`);
  }

  for (const accent of [
    '--finishing', '--shooting', '--playmaking', '--defense', '--rebounding', '--physicals',
  ]) {
    for (const surface of lightSurfaces) {
      const ratio = contrastRatio(light[accent], light[surface]);
      assert.ok(
        ratio >= 4.5,
        `light ${accent} on ${surface} should reach 4.5:1 (got ${ratio.toFixed(2)})`,
      );
    }
  }

  const lightUiPairs = [
    ['--gold', '--panel'], ['--gold', '--bg'],
    ['--line-strong', '--panel'], ['--line-strong', '--bg'],
    ['--gold-line', '--panel'], ['--ok-line', '--panel'], ['--danger-line', '--panel'],
  ];
  for (const [fg, bg] of lightUiPairs) {
    const ratio = contrastRatio(light[fg], light[bg]);
    assert.ok(ratio >= 3, `light UI ${fg} on ${bg} should reach 3:1 (got ${ratio.toFixed(2)})`);
  }

  const darkTextPairs = [
    ['--text', '--panel'], ['--text', '--bg'], ['--text-soft', '--panel'],
    ['--muted', '--panel'], ['--muted', '--bg'],
    ['--muted-2', '--panel'], ['--muted-2', '--panel-2'],
    ['--gold', '--panel'], ['--on-gold', '--gold'],
    ['--ok', '--panel'], ['--danger', '--panel'],
  ];
  for (const [fg, bg] of darkTextPairs) {
    const ratio = contrastRatio(dark[fg], dark[bg]);
    assert.ok(ratio >= 4.5, `dark ${fg} on ${bg} should reach 4.5:1 (got ${ratio.toFixed(2)})`);
  }
});
