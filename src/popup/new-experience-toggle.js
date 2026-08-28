/**
 * Popup "Try the new AssisT" toggle controller (Phase 4, Slice 1).
 *
 * Thin, testable wiring between the popup checkbox and the new-experience master flag. Keeps the
 * popup monolith surgical: popup.js only locates the element and calls this. The flag itself (read /
 * write / cross-context change) lives in src/features/new-experience/new-experience.js.
 *
 * Default OFF — so a fresh install keeps today's UI and the existing how-to videos stay accurate.
 * The flag is retired at the Phase 10 cutover.
 */

import {
  isNewExperienceEnabled,
  setNewExperienceEnabled,
  onNewExperienceChanged,
} from '../features/new-experience/new-experience.js';

/**
 * Wire a checkbox to the new-experience flag.
 *
 * @param {Object} opts
 * @param {HTMLInputElement} [opts.checkbox] - the role="switch" checkbox; absent → no-op.
 * @param {(message: string) => void} [opts.onStatus] - optional status reporter (e.g. popup status bar).
 * @returns {() => void} cleanup — removes the change listener and unsubscribes from cross-context sync.
 */
export function initNewExperienceToggle({ checkbox, onStatus } = {}) {
  if (!checkbox) {
    return () => {};
  }

  // Initial state. Async read; setting .checked programmatically does not fire 'change', so this
  // can never trigger a write back.
  isNewExperienceEnabled()
    .then(enabled => {
      checkbox.checked = enabled;
    })
    .catch(() => {});

  // Checkboxes use 'change' (not attachInteractiveHandler/mousedown) so .checked reflects the new
  // state, not the pre-click state — see CLAUDE.md checkbox exception.
  const handleChange = () => {
    const enabled = checkbox.checked;
    setNewExperienceEnabled(enabled);
    if (typeof onStatus === 'function') {
      onStatus(
        enabled
          ? 'New AssisT experience on — reload your page to see it'
          : 'New experience off — using the current AssisT'
      );
    }
  };
  checkbox.addEventListener('change', handleChange);

  // Keep this checkbox in sync if the flag changes elsewhere (another tab, the full-page library).
  // Programmatic .checked again does not fire 'change', so there is no write-back loop.
  const unsubscribe = onNewExperienceChanged(enabled => {
    checkbox.checked = enabled;
  });

  return () => {
    checkbox.removeEventListener('change', handleChange);
    unsubscribe();
  };
}

/**
 * Reflect the new-experience flag onto a popup root element as a `new-experience` class, kept live.
 *
 * The class is the gate for the popup's new-experience presentation (Phase 4): CSS hides the dense
 * per-LMS sub-options when it is present, leaving the three simple injection toggles. The adapters
 * and their stored settings are untouched, so removing the controls never changes injection
 * behaviour — only what the popup shows.
 *
 * @param {Object} opts
 * @param {HTMLElement} [opts.root] - the popup root (`.popup-container`); absent → no-op.
 * @param {Function} [opts.onChange] - called with the resolved flag whenever it is read or changes,
 *   so a caller can mount/unmount new-experience-only surfaces on THIS subscription rather than
 *   opening a second storage listener for the same key.
 * @returns {() => void} cleanup — unsubscribes from cross-context changes.
 */
export function applyNewExperienceClass({ root, onChange } = {}) {
  if (!root) {
    return () => {};
  }

  const set = enabled => {
    root.classList.toggle('new-experience', enabled === true);
    if (typeof onChange === 'function') {
      onChange(enabled === true);
    }
  };

  isNewExperienceEnabled()
    .then(set)
    .catch(() => {});

  const unsubscribe = onNewExperienceChanged(set);

  return () => unsubscribe();
}

export default { initNewExperienceToggle, applyNewExperienceClass };
