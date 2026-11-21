/**
 * Companion settings: one on/off switch per companion feature, stored under companionFeatures.
 *
 * Every feature is on by default and has its own switch in the popup
 * (src/popup/registry/tools/companion.js builds those switches from this list). A student's own
 * choice, a stored `false`, always wins over the default. Clean setup switches them all off.
 *
 * @module features/companion/companion-settings
 */

export const COMPANION_STORAGE_KEY = 'companionFeatures';

/** The four cards that help on a learning site; the one-time introduction speaks for them. */
export const LEARNING_SITE_CARDS = ['myWeek', 'thisAssignment', 'thisPage', 'feedbackLibrary'];

/**
 * The switch that holds everything AssisT shows on a learning site. Off, the AssisT home goes, and
 * with it the page readers; so do the features below. Their own stored switches are kept, so
 * turning it back on brings back exactly what the student had.
 */
export const LEARNING_SITES_KEY = 'learningSites';

/** The features the Learning sites switch holds: the four cards and the lecture companion. */
export const LEARNING_SITE_FEATURES = [...LEARNING_SITE_CARDS, 'lecture'];

/**
 * Whether the one-time introduction to those cards has been shown and answered. A plain setting on
 * this device: it holds no course data and is read from nothing but this key.
 */
export const LMS_INTRO_SEEN_KEY = 'companionLmsIntroSeen';
const LMS_INTRO_SHOWINGS_KEY = 'companionLmsIntroShowings';
const LMS_INTRO_MAX_SHOWINGS = 3;

export const COMPANION_FEATURES = [
  {
    num: 1,
    key: 'studySuite',
    label: 'Study tools discovery',
    description: 'A one-time tip that shows the AI study tools in the select-text menu',
  },
  {
    num: 2,
    key: 'personalisedAi',
    label: 'Personalised AI',
    description: 'Your learning profile shapes the answers every AI feature gives you',
  },
  {
    num: 3,
    key: 'mathReadAloud',
    label: 'Read equations aloud',
    description: 'Read aloud speaks equations and highlights them along with the rest of the page',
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
    num: 20,
    key: 'voiceCommands',
    label: 'Voice commands',
    description: 'Hands-free control: "read this page", "save citation", "open my library"',
  },
  {
    num: 25,
    key: LEARNING_SITES_KEY,
    label: 'Learning sites',
    description:
      'AssisT on Canvas, Moodle, D2L Brightspace and Google Classroom: one AssisT button with ' +
      'your course cards, the page readers and lecture captions',
  },
  {
    num: 21,
    key: 'myWeek',
    label: 'My week',
    description:
      'What is due across your courses, in calm groups. Full on Canvas and Moodle. On D2L Brightspace it ' +
      "can't see what you've handed in, Google Classroom needs your To-do page open, and " +
      'Blackboard links to its calendar.',
  },
  {
    num: 22,
    key: 'thisAssignment',
    label: 'This assignment',
    description:
      'On a Canvas, Moodle or Google Classroom assignment page: the steps in plain words, a plan ' +
      'back from the due date for your calendar, what to check before you submit, an outline and ' +
      'a message to your lecturer. Your feedback too on Canvas and Moodle, not on Google ' +
      'Classroom yet. Not on D2L Brightspace or Blackboard yet.',
  },
  {
    num: 23,
    key: 'thisPage',
    label: 'This page',
    description:
      'On any LMS page: how long it takes to read, a Calm mode that hides the clutter, and the ' +
      "course's pages read aloud in order (Canvas and Moodle).",
  },
  {
    num: 24,
    key: 'feedbackLibrary',
    label: 'My feedback library',
    description:
      "Your lecturers' comments in one place on this device, with the points that come up " +
      'often. Canvas gathers it for you; on Moodle it fills from the assignments you open. ' +
      'Not on other learning sites yet.',
  },
  {
    num: 18,
    key: 'lecture',
    label: 'Lecture companion',
    description: 'Live captions and structured notes from the microphone',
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
 * Read the merged companion settings (defaults overlaid with stored overrides): what each switch
 * says, which is what the popup shows.
 * @returns {Promise<Object<string, boolean>>}
 */
export async function getCompanionSettings() {
  const result = await chrome.storage.local.get(COMPANION_STORAGE_KEY);
  return { ...defaults(), ...(result[COMPANION_STORAGE_KEY] || {}) };
}

/** What may run: the switches as stored, with the learning-site features off while their switch is. */
function active(settings) {
  if (settings[LEARNING_SITES_KEY] !== false) {
    return settings;
  }
  const out = { ...settings };
  for (const key of LEARNING_SITE_FEATURES) {
    out[key] = false;
  }
  return out;
}

/**
 * The companion settings as the page acts on them (see LEARNING_SITES_KEY).
 * @returns {Promise<Object<string, boolean>>}
 */
export async function getActiveCompanionSettings() {
  return active(await getCompanionSettings());
}

/**
 * @param {string} key - A COMPANION_FEATURES key
 * @returns {Promise<boolean>}
 */
export async function isCompanionEnabled(key) {
  if (!KNOWN_KEYS.has(key)) {
    return false;
  }
  const settings = await getActiveCompanionSettings();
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
 * @param {(settings: Object<string, boolean>) => void} callback - given the settings as the page
 *   acts on them (getActiveCompanionSettings)
 * @returns {() => void} unsubscribe
 */
export function onCompanionSettingsChange(callback) {
  const onChanged = globalThis.chrome?.storage?.onChanged;
  if (!onChanged?.addListener) {
    return () => {};
  }
  const listener = (changes, area) => {
    if (area !== 'local' || !changes[COMPANION_STORAGE_KEY]) {
      return;
    }
    callback(active({ ...defaults(), ...(changes[COMPANION_STORAGE_KEY].newValue || {}) }));
  };
  onChanged.addListener(listener);
  return () => onChanged.removeListener(listener);
}

/**
 * Be told whether the Learning sites switch is on: once its stored state is read, and again on
 * every change. Nothing is said when storage cannot be read.
 *
 * @param {(on: boolean) => void} callback
 * @returns {() => void} stop
 */
export function watchLearningSites(callback) {
  let stopped = false;
  isCompanionEnabled(LEARNING_SITES_KEY).then(
    on => {
      if (!stopped) {
        callback(on);
      }
    },
    () => {}
  );
  const unsubscribe = onCompanionSettingsChange(settings => {
    if (!stopped) {
      callback(settings[LEARNING_SITES_KEY] === true);
    }
  });
  return () => {
    stopped = true;
    unsubscribe();
  };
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

/** @returns {Promise<boolean>} whether the learning-site introduction has been answered */
export async function hasSeenLmsIntro() {
  const result = await chrome.storage.local.get(LMS_INTRO_SEEN_KEY);
  return result[LMS_INTRO_SEEN_KEY] === true;
}

export async function markLmsIntroSeen() {
  await chrome.storage.local.set({ [LMS_INTRO_SEEN_KEY]: true });
}

/**
 * Count one showing of the introduction. A student who never answers it has still seen it: after
 * the third page it counts as seen, so it stops coming back.
 */
export async function countLmsIntroShowing() {
  const result = await chrome.storage.local.get(LMS_INTRO_SHOWINGS_KEY);
  const showings = (Number(result[LMS_INTRO_SHOWINGS_KEY]) || 0) + 1;
  await chrome.storage.local.set({ [LMS_INTRO_SHOWINGS_KEY]: showings });
  if (showings >= LMS_INTRO_MAX_SHOWINGS) {
    await markLmsIntroSeen();
  }
}
