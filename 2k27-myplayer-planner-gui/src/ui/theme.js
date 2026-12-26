/**
 * Light / dark theme controller.
 *
 * Resolution order: an explicit stored choice, then the system
 * `prefers-color-scheme` preference, then dark. Nothing is written to storage
 * until the user toggles or calls setTheme, so the page keeps tracking the OS
 * preference until the user overrides it.
 *
 * The controller is DOM-optional: when the root element or toggle button is
 * missing it returns a safe no-op, which keeps the panel layer mountable under
 * the test DOM shim and in environments without browser globals.
 */

export const THEME_STORAGE_KEY = 'myplayer-planner:theme';
export const THEME_LIGHT = 'light';
export const THEME_DARK = 'dark';
export const LIGHT_MEDIA_QUERY = '(prefers-color-scheme: light)';

/** Matches `<meta name="theme-color">` in index.html and its boot script. */
export const THEME_COLOR = Object.freeze({
  [THEME_LIGHT]: '#f1f4f8',
  [THEME_DARK]: '#0b0d10',
});

/** Button text describes the action the click will take. */
export const TOGGLE_LABEL = Object.freeze({
  [THEME_LIGHT]: 'Switch to dark theme',
  [THEME_DARK]: 'Switch to light theme',
});

export function normalizeTheme(value) {
  return value === THEME_LIGHT || value === THEME_DARK ? value : null;
}

/**
 * Pick the theme to show first. Invalid stored values fall through to the
 * system preference, and dark is the final default.
 */
export function resolveInitialTheme({ stored = null, prefersLight = false } = {}) {
  return normalizeTheme(stored) ?? (prefersLight ? THEME_LIGHT : THEME_DARK);
}

function readStoredTheme(storage) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    return normalizeTheme(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeStoredTheme(storage, theme) {
  if (!storage || typeof storage.setItem !== 'function') return;
  try {
    storage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage can be blocked or full; the theme still applies to this page.
  }
}

function getDefaultStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    // Accessing localStorage can throw when origin storage is blocked.
  }
  return null;
}

function getDefaultMatchMedia() {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return (query) => window.matchMedia(query);
    }
  } catch {
    // matchMedia unavailable.
  }
  return null;
}

function getDefaultEventTarget() {
  try {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      return window;
    }
  } catch {
    // No global event target.
  }
  return null;
}

function queryMediaList(matchMedia) {
  if (typeof matchMedia !== 'function') return null;
  try {
    return matchMedia(LIGHT_MEDIA_QUERY);
  } catch {
    return null;
  }
}

function createNoopController() {
  const theme = THEME_DARK;
  return {
    getTheme: () => theme,
    setTheme: () => theme,
    toggle: () => theme,
    cleanup: () => {},
  };
}

/**
 * @param {object} [options]
 * @param {{ dataset: Record<string, string> }} [options.root] documentElement
 * @param {{ setAttribute: Function, addEventListener?: Function, removeEventListener?: Function }} [options.button]
 *   the #theme-toggle button
 * @param {{ getItem: Function, setItem: Function } | null} [options.storage]
 * @param {((query: string) => { matches: boolean, addEventListener?: Function, removeEventListener?: Function, addListener?: Function, removeListener?: Function }) | null} [options.matchMedia]
 * @param {{ addEventListener?: Function, removeEventListener?: Function } | null} [options.eventTarget]
 *   target for cross-tab `storage` events (the browser window)
 * @param {{ content?: string, setAttribute?: Function } | null} [options.meta]
 *   optional `<meta name="theme-color">` element to keep in sync
 */
export function createThemeController(options = {}) {
  const { root, button, meta = null } = options ?? {};
  if (!root || !root.dataset || !button) return createNoopController();

  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  const matchMedia = options.matchMedia !== undefined ? options.matchMedia : getDefaultMatchMedia();
  const eventTarget = options.eventTarget !== undefined
    ? options.eventTarget
    : getDefaultEventTarget();

  const mediaQuery = queryMediaList(matchMedia);
  const initialStored = readStoredTheme(storage);
  let explicitChoice = initialStored !== null;
  let theme = resolveInitialTheme({
    stored: initialStored,
    prefersLight: Boolean(mediaQuery?.matches),
  });

  function syncButton() {
    const label = TOGGLE_LABEL[theme];
    if (typeof button.setAttribute === 'function') {
      button.setAttribute('aria-label', label);
      button.setAttribute('title', label);
    }
  }

  function syncMeta() {
    if (!meta) return;
    const color = THEME_COLOR[theme];
    if ('content' in meta) meta.content = color;
    else if (typeof meta.setAttribute === 'function') meta.setAttribute('content', color);
  }

  function apply(nextTheme) {
    theme = nextTheme;
    root.dataset.theme = theme;
    syncButton();
    syncMeta();
  }

  function setTheme(value) {
    const next = normalizeTheme(value);
    if (!next) return theme;
    explicitChoice = true;
    writeStoredTheme(storage, next);
    apply(next);
    return theme;
  }

  function toggle() {
    return setTheme(theme === THEME_LIGHT ? THEME_DARK : THEME_LIGHT);
  }

  function handleButtonClick() {
    toggle();
  }

  function handleMediaChange(event) {
    // Once the user has an explicit choice, the system preference is ignored.
    if (explicitChoice || readStoredTheme(storage) !== null) return;
    const prefersLight = typeof event?.matches === 'boolean'
      ? event.matches
      : Boolean(mediaQuery?.matches);
    apply(prefersLight ? THEME_LIGHT : THEME_DARK);
  }

  function handleStorage(event) {
    if (!event || (event.key !== THEME_STORAGE_KEY && event.key !== null)) return;
    const next = normalizeTheme(event.newValue);
    if (next) {
      explicitChoice = true;
      apply(next);
      return;
    }
    // The stored override was removed or corrupted: follow the system again.
    explicitChoice = false;
    apply(mediaQuery?.matches ? THEME_LIGHT : THEME_DARK);
  }

  const usesMediaListeners = typeof mediaQuery?.addEventListener === 'function';
  if (typeof button.addEventListener === 'function') {
    button.addEventListener('click', handleButtonClick);
  }
  if (usesMediaListeners) {
    mediaQuery.addEventListener('change', handleMediaChange);
  } else if (typeof mediaQuery?.addListener === 'function') {
    mediaQuery.addListener(handleMediaChange);
  }
  const usesStorageListener = typeof eventTarget?.addEventListener === 'function';
  if (usesStorageListener) {
    eventTarget.addEventListener('storage', handleStorage);
  }

  apply(theme);

  function cleanup() {
    if (typeof button.removeEventListener === 'function') {
      button.removeEventListener('click', handleButtonClick);
    }
    if (usesMediaListeners) {
      mediaQuery.removeEventListener('change', handleMediaChange);
    } else if (typeof mediaQuery?.removeListener === 'function') {
      mediaQuery.removeListener(handleMediaChange);
    }
    if (usesStorageListener && typeof eventTarget.removeEventListener === 'function') {
      eventTarget.removeEventListener('storage', handleStorage);
    }
  }

  return {
    getTheme: () => theme,
    setTheme,
    toggle,
    cleanup,
  };
}
