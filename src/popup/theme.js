/**
 * The popup's own theme.
 *
 * Three states, which is what the platform guidance settled on and what students expect from
 * everything else on their machine:
 *
 *   system  — follow the operating system, and keep following it when it changes (the default)
 *   light   — always light, whatever the system says
 *   dark    — always dark, whatever the system says
 *
 * An explicit choice always beats the system. That ordering is the whole point: a student who has
 * asked for light gets light on a dark machine, and the OS preference is a starting position
 * rather than an override.
 *
 * Two things this fixes, both of which were real:
 *
 *   1. The old setting was a boolean that defaulted to "light" and ignored the system entirely, so
 *      a student running a dark desktop opened a white popup and had to go and find a switch.
 *   2. Nothing declared `color-scheme`, so the browser drew the native parts — selects, sliders,
 *      scrollbars — to the SYSTEM preference while our CSS drew everything else to ours. On a dark
 *      desktop with a light popup that produced a half-dark, half-light interface with unreadable
 *      contrast where the two met. Declaring it is what keeps the browser's own painting in step.
 */

/** Storage key for the three-state preference. */
export const THEME_KEY = 'popupTheme';

/** The legacy boolean this replaces. Kept for migration only. */
export const LEGACY_DARK_KEY = 'popup_dark_mode';

/** Preferences a student can choose. */
export const THEMES = ['system', 'light', 'dark'];

/** What each choice is called in the interface. */
export const THEME_LABELS = { system: 'System', light: 'Light', dark: 'Dark' };

/**
 * Resolve a preference to the theme actually being shown.
 *
 * @param {string} preference - 'system' | 'light' | 'dark'; anything else is treated as 'system'
 * @param {boolean} systemPrefersDark
 * @returns {'light'|'dark'}
 */
export function resolveTheme(preference, systemPrefersDark) {
  if (preference === 'dark' || preference === 'light') {
    return preference;
  }
  return systemPrefersDark ? 'dark' : 'light';
}

/**
 * Read the stored preference, migrating the legacy boolean.
 *
 * An explicit legacy choice is preserved exactly — someone who ticked the old Dark Mode box keeps
 * dark, and someone who deliberately unticked it keeps light. Only an install that never touched
 * it falls through to following the system, so nobody's screen changes under them because of this.
 *
 * @param {Object} stored - the raw values from chrome.storage.local
 * @returns {'system'|'light'|'dark'}
 */
export function preferenceFrom(stored) {
  const value = stored && stored[THEME_KEY];
  if (THEMES.includes(value)) {
    return value;
  }
  const legacy = stored && stored[LEGACY_DARK_KEY];
  if (legacy === true) {
    return 'dark';
  }
  if (legacy === false) {
    return 'light';
  }
  return 'system';
}

/**
 * Whether the system is asking for dark. Safe where matchMedia is unavailable.
 * @param {Window} [view]
 * @returns {boolean}
 */
export function systemPrefersDark(view = typeof window === 'undefined' ? undefined : window) {
  if (!view || typeof view.matchMedia !== 'function') {
    return false;
  }
  try {
    return view.matchMedia('(prefers-color-scheme: dark)').matches === true;
  } catch {
    return false;
  }
}

/**
 * Paint a resolved theme onto the document.
 *
 * `color-scheme` is the load-bearing half. Without it the browser paints its own widgets — the
 * selects, the range thumbs, the scrollbars — to the system preference regardless of what the CSS
 * says, which is how a light popup ends up with dark form controls in it.
 *
 * @param {Document} doc
 * @param {'light'|'dark'} theme
 */
export function applyTheme(doc, theme) {
  if (!doc) {
    return;
  }
  const dark = theme === 'dark';

  const container = doc.querySelector('.popup-container');
  if (container) {
    container.classList.toggle('dark-mode', dark);
  }
  if (doc.body) {
    doc.body.classList.toggle('dark-mode', dark);
  }
  if (doc.documentElement) {
    doc.documentElement.classList.toggle('dark-mode', dark);
    // Tell the browser which scheme its own painting should use. Only one, never `light dark`:
    // the popup has a resolved answer, so leaving the choice open would put the widgets back
    // under the system's control and reintroduce the mismatch.
    doc.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  }
}

/**
 * Read the preference from storage, resolve it, and paint it.
 * @param {Object} [options]
 * @param {Document} [options.doc]
 * @param {Window} [options.view]
 * @returns {Promise<{preference:string, theme:'light'|'dark'}>}
 */
export async function loadAndApplyTheme({ doc, view } = {}) {
  const document_ = doc || (typeof document === 'undefined' ? null : document);
  let stored = {};
  try {
    stored = (await chrome.storage.local.get([THEME_KEY, LEGACY_DARK_KEY])) || {};
  } catch {
    stored = {};
  }
  const preference = preferenceFrom(stored);
  const theme = resolveTheme(preference, systemPrefersDark(view));
  applyTheme(document_, theme);
  return { preference, theme };
}

/**
 * Store a preference and paint it.
 * @param {'system'|'light'|'dark'} preference
 * @param {Object} [options]
 * @param {Document} [options.doc]
 * @param {Window} [options.view]
 * @returns {Promise<'light'|'dark'>} the theme now showing
 */
export async function setThemePreference(preference, { doc, view } = {}) {
  const choice = THEMES.includes(preference) ? preference : 'system';
  const theme = resolveTheme(choice, systemPrefersDark(view));
  applyTheme(doc || (typeof document === 'undefined' ? null : document), theme);
  try {
    // The legacy boolean goes with it, so nothing can read a stale answer and repaint.
    await chrome.storage.local.set({ [THEME_KEY]: choice });
    await chrome.storage.local.remove(LEGACY_DARK_KEY);
  } catch {
    // Painting already happened; a failed write is not worth throwing the popup away for.
  }
  return theme;
}

/**
 * Repaint when the system theme changes, but only while the student is following the system.
 *
 * @param {() => string} getPreference - the current preference
 * @param {Object} [options]
 * @param {Document} [options.doc]
 * @param {Window} [options.view]
 * @returns {() => void} unsubscribe
 */
export function watchSystemTheme(getPreference, { doc, view } = {}) {
  const target = view || (typeof window === 'undefined' ? null : window);
  if (!target || typeof target.matchMedia !== 'function') {
    return () => {};
  }

  let query;
  try {
    query = target.matchMedia('(prefers-color-scheme: dark)');
  } catch {
    return () => {};
  }
  if (!query || typeof query.addEventListener !== 'function') {
    return () => {};
  }

  const handler = event => {
    if (getPreference() !== 'system') {
      return;
    }
    applyTheme(
      doc || (typeof document === 'undefined' ? null : document),
      event.matches ? 'dark' : 'light'
    );
  };

  query.addEventListener('change', handler);
  return () => query.removeEventListener('change', handler);
}
