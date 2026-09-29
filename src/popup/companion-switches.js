/**
 * The companion features' checkboxes in the popup accordion: fill them from storage, store changes.
 *
 * Flat draws one switch per companion feature and drives the accordion checkbox of the same id
 * (flat/flat-mount.js), exactly as it does for every other support. This is those checkboxes'
 * handler. The markup is static in popup.html, so the drift test holds it to the registry, and a
 * feature added to COMPANION_FEATURES without a checkbox fails that test instead of shipping a
 * feature no student can switch. Content scripts watch `companionFeatures` and start or stop the
 * feature in open tabs as it changes (companion-init.js).
 *
 * @module popup/companion-switches
 */

import {
  COMPANION_FEATURES,
  getCompanionSettings,
  setCompanionEnabled,
} from '../features/companion/companion-settings.js';
import {
  READING_LEVELS,
  getReadingLevel,
  setReadingLevel,
} from '../features/companion/reading-level.js';

/**
 * Show the stored state on every companion checkbox and the reading-level dial, and store each
 * change as it happens. Resolves once the state is painted, so the caller can redraw Flat from it.
 *
 * @param {Document} doc
 * @returns {Promise<void>}
 */
export async function bindCompanionSwitches(doc) {
  const settings = await getCompanionSettings();

  for (const feature of COMPANION_FEATURES) {
    const input = doc.getElementById(`companion-${feature.key}`);
    if (!input) {
      continue;
    }
    input.checked = settings[feature.key] === true;
    // A checkbox takes `change`: the shared mousedown helper's preventDefault stops it flipping.
    input.addEventListener('change', () => {
      setCompanionEnabled(feature.key, input.checked).catch(error => {
        console.error(`[Popup] Could not save the ${feature.label} switch:`, error);
      });
    });
  }

  const dial = doc.getElementById('companion-reading-level');
  if (!dial) {
    return;
  }
  for (const level of READING_LEVELS) {
    const option = doc.createElement('option');
    option.value = level.id;
    option.textContent = level.label;
    dial.appendChild(option);
  }
  dial.value = await getReadingLevel();
  dial.addEventListener('change', () => {
    setReadingLevel(dial.value).catch(error => {
      console.error('[Popup] Could not save the reading level:', error);
    });
  });
}
