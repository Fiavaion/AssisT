/**
 * "New experience" master toggle.
 *
 * A single opt-in setting (default OFF) that changes the POPUP'S LOOK AND LAYOUT ONLY — the visual
 * refresh and the simplified School Tools section — plus which onboarding page a fresh install
 * opens. With it OFF, users get the proven current look, so the existing how-to videos stay accurate.
 *
 * It is NOT a feature gate. No capability, setting or surface may be reachable only when it is ON:
 * every feature ships to every user regardless of this toggle. If a change alters what the extension
 * can DO rather than how it looks, it does not belong behind this flag.
 *
 * This is the one sanctioned, temporary parallel-path exception to the zero-debt rule, scheduled for
 * retirement at the Phase 10 cutover (default flipped ON, then the old paths and this toggle deleted)
 * by December 2026.
 *
 * Stored under `assist_settings.newExperience.enabled`, mirroring the per-feature settings shape.
 */

const SETTINGS_KEY = 'assist_settings';

/** Sub-key under assist_settings holding the toggle. */
export const NEW_EXPERIENCE_KEY = 'newExperience';

/**
 * Pure check against an assist_settings object. Default OFF — true only when explicitly enabled, so a
 * fresh install (no `newExperience` key) keeps the current UI.
 * @param {Object} [settings] - the assist_settings object
 * @returns {boolean}
 */
export function newExperienceEnabledFrom(settings) {
  return ((settings && settings[NEW_EXPERIENCE_KEY]) || {}).enabled === true;
}

/**
 * Async read from chrome.storage.local. Resolves false on any error or where storage is unavailable.
 * @returns {Promise<boolean>}
 */
export async function isNewExperienceEnabled() {
  try {
    const result = await chrome.storage.local.get(SETTINGS_KEY);
    return newExperienceEnabledFrom(result && result[SETTINGS_KEY]);
  } catch {
    return false;
  }
}

/**
 * Persist the toggle, merging into the existing assist_settings object so other feature keys are
 * never clobbered.
 * @param {boolean} enabled
 * @returns {Promise<void>}
 */
export async function setNewExperienceEnabled(enabled) {
  const result = await chrome.storage.local.get(SETTINGS_KEY);
  const settings = (result && result[SETTINGS_KEY]) || {};
  settings[NEW_EXPERIENCE_KEY] = {
    ...(settings[NEW_EXPERIENCE_KEY] || {}),
    enabled: enabled === true,
  };
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
}

/**
 * Subscribe to cross-context changes of the toggle. Calls back with the new boolean whenever
 * assist_settings changes. Returns an unsubscribe function; a no-op where onChanged is unavailable.
 * @param {(enabled: boolean) => void} listener
 * @returns {() => void}
 */
export function onNewExperienceChanged(listener) {
  if (!chrome?.storage?.onChanged?.addListener) {
    return () => {};
  }
  const handler = (changes, area) => {
    if (area === 'local' && changes[SETTINGS_KEY]) {
      listener(newExperienceEnabledFrom(changes[SETTINGS_KEY].newValue));
    }
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}

export default {
  NEW_EXPERIENCE_KEY,
  newExperienceEnabledFrom,
  isNewExperienceEnabled,
  setNewExperienceEnabled,
  onNewExperienceChanged,
};
