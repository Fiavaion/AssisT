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
    num: 5,
    key: 'quizCalm',
    label: 'Quiz calm mode',
    description: 'Gentle pacing and a breathing pause during quizzes — no panic timers',
  },
  {
    num: 6,
    key: 'authorship',
    label: 'Authorship Shield',
    description: 'A private, local writing history you can export if your work is questioned',
  },
  {
    num: 7,
    key: 'preSubmit',
    label: 'Pre-submit check',
    description: 'A calm checklist before you press Submit',
  },
  {
    num: 8,
    key: 'rubric',
    label: 'Rubric translator',
    description: 'Rubrics become a plain-language checklist',
  },
  {
    num: 9,
    key: 'feedbackBuffer',
    label: 'Feedback buffer',
    description: 'Open feedback when you are ready, with a plain-language reframe',
  },
  {
    num: 10,
    key: 'taskStarter',
    label: 'Start here',
    description: 'Three tiny first steps and a five-minute timer on any assignment',
  },
  {
    num: 11,
    key: 'deadlines',
    label: 'Deadline companion',
    description: 'Visual time-left strips and a calm "what next" — no shame states',
  },
  {
    num: 12,
    key: 'announcements',
    label: 'Announcement triage',
    description: 'Announcements tagged: action needed, deadline change, or FYI',
  },
  {
    num: 13,
    key: 'discussions',
    label: 'Discussion reader',
    description: 'Readable linear threads with reply starters',
  },
  {
    num: 14,
    key: 'focusSessions',
    label: 'Focus sessions',
    description: 'Start a focus session right on the assignment page',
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
    num: 17,
    key: 'quizStudyPath',
    label: 'Quiz study path',
    description: 'Turn a quiz into a revision plan',
  },
  {
    num: 18,
    key: 'lecture',
    label: 'Lecture companion',
    description: 'Live captions and structured notes from the microphone',
  },
  {
    num: 19,
    key: 'newStyles',
    label: 'Vancouver & OSCOLA',
    description:
      'Citation styles for health and law courses (always listed in the style picker — removing them is a code revert, this switch is informational)',
  },
  {
    num: 20,
    key: 'voiceCommands',
    label: 'Voice commands',
    description: 'Hands-free control: "read this page", "what\'s due", "save citation"',
  },
];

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

/**
 * Subscribe to companion toggle changes.
 * @param {(settings: Object<string, boolean>) => void} callback - Receives the merged settings
 * @returns {() => void} unsubscribe
 */
export function onCompanionChanged(callback) {
  const listener = (changes, area) => {
    if (area === 'local' && changes[COMPANION_STORAGE_KEY]) {
      callback({ ...defaults(), ...(changes[COMPANION_STORAGE_KEY].newValue || {}) });
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
