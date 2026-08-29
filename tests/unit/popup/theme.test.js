/**
 * @jest-environment jsdom
 *
 * Tests for the popup's theme.
 *
 * The behaviours pinned here are the ones that were actually wrong: an explicit choice must beat
 * the system, an install that never chose must follow it, an old explicit choice must survive the
 * migration untouched, and `color-scheme` must be set — without it the browser paints selects and
 * scrollbars to the system preference while the CSS paints everything else to ours, which is the
 * half-light, half-dark interface this replaces.
 */

import {
  THEME_KEY,
  LEGACY_DARK_KEY,
  resolveTheme,
  preferenceFrom,
  systemPrefersDark,
  applyTheme,
  loadAndApplyTheme,
  setThemePreference,
  watchSystemTheme,
} from '../../../src/popup/theme.js';

/** A window whose system preference we control. */
function viewWithSystem(dark, listeners = []) {
  return {
    matchMedia: () => ({
      matches: dark,
      addEventListener: (_type, handler) => listeners.push(handler),
      removeEventListener: (_type, handler) => {
        const index = listeners.indexOf(handler);
        if (index >= 0) {
          listeners.splice(index, 1);
        }
      },
    }),
  };
}

beforeEach(() => {
  document.documentElement.className = '';
  document.documentElement.style.colorScheme = '';
  document.body.innerHTML = '<div class="popup-container"></div>';
  document.body.className = '';
});

describe('resolveTheme', () => {
  it('follows the system when the student has not chosen', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('lets an explicit choice beat the system, in both directions', () => {
    // The whole point: light on a dark machine is a legitimate request, not a mistake to correct.
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('treats anything unrecognised as following the system', () => {
    expect(resolveTheme(undefined, true)).toBe('dark');
    expect(resolveTheme('midnight', false)).toBe('light');
  });
});

describe('preferenceFrom', () => {
  it('reads a stored preference', () => {
    expect(preferenceFrom({ [THEME_KEY]: 'dark' })).toBe('dark');
  });

  it('follows the system on an install that never chose', () => {
    expect(preferenceFrom({})).toBe('system');
  });

  it('keeps an old explicit choice exactly as it was', () => {
    // Nobody's popup changes colour because of the migration.
    expect(preferenceFrom({ [LEGACY_DARK_KEY]: true })).toBe('dark');
    expect(preferenceFrom({ [LEGACY_DARK_KEY]: false })).toBe('light');
  });

  it('prefers the new key when both are present', () => {
    expect(preferenceFrom({ [THEME_KEY]: 'system', [LEGACY_DARK_KEY]: true })).toBe('system');
  });
});

describe('systemPrefersDark', () => {
  it('reports what the system asks for', () => {
    expect(systemPrefersDark(viewWithSystem(true))).toBe(true);
    expect(systemPrefersDark(viewWithSystem(false))).toBe(false);
  });

  it('says light where the browser cannot answer', () => {
    expect(systemPrefersDark({})).toBe(false);
    expect(systemPrefersDark(undefined)).toBe(false);
  });
});

describe('applyTheme', () => {
  it('marks the popup dark and tells the browser to paint dark too', () => {
    applyTheme(document, 'dark');
    expect(document.querySelector('.popup-container').classList.contains('dark-mode')).toBe(true);
    expect(document.body.classList.contains('dark-mode')).toBe(true);
    // Without this the browser draws its own selects, sliders and scrollbars to the SYSTEM
    // preference, regardless of the CSS — the exact mismatch this replaces.
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('clears it again for light', () => {
    applyTheme(document, 'dark');
    applyTheme(document, 'light');
    expect(document.body.classList.contains('dark-mode')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  it('never leaves the choice open to the system', () => {
    // `light dark` would hand the widgets back to the OS and reintroduce the split interface.
    applyTheme(document, 'light');
    expect(document.documentElement.style.colorScheme).not.toContain(' ');
  });
});

describe('loadAndApplyTheme', () => {
  it('paints dark for a dark system when nothing is stored', async () => {
    chrome.storage.local.get.mockResolvedValue({});
    const result = await loadAndApplyTheme({ doc: document, view: viewWithSystem(true) });
    expect(result).toEqual({ preference: 'system', theme: 'dark' });
    expect(document.body.classList.contains('dark-mode')).toBe(true);
  });

  it('paints light for a student who asked for light on a dark machine', async () => {
    chrome.storage.local.get.mockResolvedValue({ [THEME_KEY]: 'light' });
    const result = await loadAndApplyTheme({ doc: document, view: viewWithSystem(true) });
    expect(result.theme).toBe('light');
    expect(document.body.classList.contains('dark-mode')).toBe(false);
  });

  it('falls back to light rather than throwing when storage is unavailable', async () => {
    chrome.storage.local.get.mockRejectedValue(new Error('no storage'));
    const result = await loadAndApplyTheme({ doc: document, view: viewWithSystem(false) });
    expect(result.theme).toBe('light');
  });
});

describe('setThemePreference', () => {
  it('stores the choice and paints it', async () => {
    chrome.storage.local.set.mockResolvedValue(undefined);
    chrome.storage.local.remove.mockResolvedValue(undefined);

    const theme = await setThemePreference('dark', { doc: document, view: viewWithSystem(false) });

    expect(theme).toBe('dark');
    expect(chrome.storage.local.set).toHaveBeenCalledWith({ [THEME_KEY]: 'dark' });
    expect(document.body.classList.contains('dark-mode')).toBe(true);
  });

  it('clears the legacy boolean so nothing can read a stale answer', async () => {
    chrome.storage.local.set.mockResolvedValue(undefined);
    chrome.storage.local.remove.mockResolvedValue(undefined);
    await setThemePreference('system', { doc: document, view: viewWithSystem(false) });
    expect(chrome.storage.local.remove).toHaveBeenCalledWith(LEGACY_DARK_KEY);
  });

  it('paints even when the write fails', async () => {
    chrome.storage.local.set.mockRejectedValue(new Error('quota'));
    chrome.storage.local.remove.mockResolvedValue(undefined);
    await setThemePreference('dark', { doc: document, view: viewWithSystem(false) });
    expect(document.body.classList.contains('dark-mode')).toBe(true);
  });
});

describe('watchSystemTheme', () => {
  it('repaints when the system changes and the student is following it', () => {
    const listeners = [];
    watchSystemTheme(() => 'system', { doc: document, view: viewWithSystem(false, listeners) });

    listeners.forEach(handler => handler({ matches: true }));
    expect(document.body.classList.contains('dark-mode')).toBe(true);
  });

  it('leaves an explicit choice alone when the system changes', () => {
    // Someone who asked for light does not want their machine overruling them at sunset.
    const listeners = [];
    applyTheme(document, 'light');
    watchSystemTheme(() => 'light', { doc: document, view: viewWithSystem(false, listeners) });

    listeners.forEach(handler => handler({ matches: true }));
    expect(document.body.classList.contains('dark-mode')).toBe(false);
  });

  it('unsubscribes cleanly', () => {
    const listeners = [];
    const stop = watchSystemTheme(() => 'system', {
      doc: document,
      view: viewWithSystem(false, listeners),
    });
    expect(listeners).toHaveLength(1);
    stop();
    expect(listeners).toHaveLength(0);
  });

  it('is a no-op where matchMedia is unavailable', () => {
    expect(() => watchSystemTheme(() => 'system', { doc: document, view: {} })()).not.toThrow();
  });
});
