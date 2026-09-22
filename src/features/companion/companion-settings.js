/**
 * Companion settings — per-feature toggles for the C20 evaluation branch.
 *
 * Every feature built on feature/competitive-20 is individually switchable here, so a feature can
 * be removed behaviourally (toggle OFF) without touching code, or removed entirely by reverting
 * its [C20-##] commit. Defaults are ON on this branch so behaviour is visible during evaluation;
 * defaults get re-decided before any merge to dev.
 *
 * @module features/companion/companion-settings
 */

export const COMPANION_STORAGE_KEY = 'companionFeatures';

export const COMPANION_FEATURES = [
  {
    num: 1,
    key: 'studySuite',
    label: 'Study tools discovery',
    description: 'Popup cards and a first-run tip for the select-text AI study tools',
  },
  {
    num: 2,
    key: 'personalisedAi',
    label: 'Personalised AI',
    description: 'Your learning profile shapes every AI feature, not just two',
  },
  {
    num: 3,
    key: 'mathReadAloud',
    label: 'Equation read-aloud sync',
    description: 'Equations join the synchronized-highlight reading flow',
  },
  {
    num: 4,
    key: 'stuckReader',
    label: 'Stuck-reader rescue',
    description: 'A gentle offer of help when the same passage keeps getting reread',
  },
  {
    num: 6,
    key: 'authorship',
    label: 'Authorship Shield',
    description: 'A private, local writing history you can export if your work is questioned',
  },
  {
    num: 15,
    key: 'flashcards',
    label: 'Flashcards',
    description: 'Spaced-repetition cards made from your own highlights and citations',
  },
  {
    num: 16,
    key: 'summaryDial',
    label: 'Summary reading level',
    description: 'A reading-level dial for AI summaries and simplification',
  },
  {
    num: 18,
    key: 'lecture',
    label: 'Lecture companion',
    description: 'Live captions and structured notes from the microphone',
  },
  {
    num: 20,
    key: 'voiceCommands',
    label: 'Voice commands',
    description: 'Hands-free control: "read this page", "save citation", "open my library"',
  },
];
// Feature numbering is sparse on purpose: LMS-page-specific companions are developed separately.

const KNOWN_KEYS = new Set(COMPANION_FEATURES.map(f => f.key));

function defaults() {
  const out = {};
  for (const f of COMPANION_FEATURES) {
    out[f.key] = true;
  }
  return out;
}

/**
 * Read the merged companion settings (defaults overlaid with stored overrides).
 * @returns {Promise<Object<string, boolean>>}
 */
export async function getCompanionSettings() {
  const result = await chrome.storage.local.get(COMPANION_STORAGE_KEY);
  return { ...defaults(), ...(result[COMPANION_STORAGE_KEY] || {}) };
}

/**
 * @param {string} key - A COMPANION_FEATURES key
 * @returns {Promise<boolean>}
 */
export async function isCompanionEnabled(key) {
  if (!KNOWN_KEYS.has(key)) {
    return false;
  }
  const settings = await getCompanionSettings();
  return settings[key] === true;
}

/**
 * Be told, live, whenever the companion toggles change.
 *
 * A toggle used to take effect on the next page load, which is not what switching a support off
 * means to a student: overnight release testing switched every support off and the Authorship
 * Shield's "history" chip stayed on the page, over the article's own contents list. The
 * bootstrapper (companion-init.js) uses this to start and stop features as the toggles move.
 *
 * @param {(settings: Object<string, boolean>) => void} callback - given the merged settings
 * @returns {() => void} unsubscribe
 */
export function onCompanionSettingsChange(callback) {
  const onChanged = chrome?.storage?.onChanged;
  if (!onChanged?.addListener) {
    return () => {};
  }
  const listener = (changes, area) => {
    if (area !== 'local' || !changes[COMPANION_STORAGE_KEY]) {
      return;
    }
    callback({ ...defaults(), ...(changes[COMPANION_STORAGE_KEY].newValue || {}) });
  };
  onChanged.addListener(listener);
  return () => onChanged.removeListener(listener);
}

/**
 * @param {string} key - A COMPANION_FEATURES key
 * @param {boolean} enabled
 */
export async function setCompanionEnabled(key, enabled) {
  if (!KNOWN_KEYS.has(key)) {
    throw new Error(`Unknown companion feature: ${key}`);
  }
  const result = await chrome.storage.local.get(COMPANION_STORAGE_KEY);
  const stored = { ...(result[COMPANION_STORAGE_KEY] || {}), [key]: enabled === true };
  await chrome.storage.local.set({ [COMPANION_STORAGE_KEY]: stored });
}
