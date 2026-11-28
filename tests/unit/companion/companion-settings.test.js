/**
 * Companion settings — the per-feature toggle layer for the C20 evaluation branch.
 * Every C20 feature must be individually switchable; defaults are ON on this branch so the
 * behaviour is visible for evaluation (defaults are re-decided before any merge to dev).
 */
import {
  COMPANION_FEATURES,
  COMPANION_STORAGE_KEY,
  getCompanionSettings,
  isCompanionEnabled,
  setCompanionEnabled,
  hasSeenLmsIntro,
  markLmsIntroSeen,
  LMS_INTRO_SEEN_KEY,
  LEARNING_SITE_CARDS,
  LEARNING_SITE_FEATURES,
  getActiveCompanionSettings,
  onCompanionSettingsChange,
  watchLearningSites,
} from '../../../src/features/companion/companion-settings.js';

let store;

beforeEach(() => {
  store = {};
  chrome.storage.local.get.mockImplementation(async key => {
    const k = typeof key === 'string' ? key : key[0];
    return k in store ? { [k]: store[k] } : {};
  });
  chrome.storage.local.set.mockImplementation(async obj => {
    Object.assign(store, obj);
  });
});

describe('COMPANION_FEATURES', () => {
  test('covers the companion features, with unique keys and numbers', () => {
    // The Canvas-specific features are parked on feature/canvas-companion-parked.
    expect(COMPANION_FEATURES).toHaveLength(13);
    const keys = COMPANION_FEATURES.map(f => f.key);
    const nums = COMPANION_FEATURES.map(f => f.num);
    expect(new Set(keys).size).toBe(13);
    expect(new Set(nums).size).toBe(13);
    // The learning-site switch comes before the features it holds, and they keep the order the
    // popup lists them in under it.
    expect(keys).toEqual([
      'studySuite',
      'personalisedAi',
      'mathReadAloud',
      'authorship',
      'flashcards',
      'summaryDial',
      'voiceCommands',
      'learningSites',
      'myWeek',
      'thisAssignment',
      'thisPage',
      'feedbackLibrary',
      'lecture',
    ]);
  });

  test('every feature has a label and description', () => {
    for (const f of COMPANION_FEATURES) {
      expect(typeof f.label).toBe('string');
      expect(f.label.length).toBeGreaterThan(0);
      expect(typeof f.description).toBe('string');
      expect(f.description.length).toBeGreaterThan(0);
    }
  });

  test('the learning-site cards say what works on Google Classroom, and what does not', () => {
    const describe = key => COMPANION_FEATURES.find(f => f.key === key).description;
    expect(describe('thisAssignment')).toBe(
      'On a Canvas, Moodle or Google Classroom assignment page: the steps in plain words, a plan ' +
        'back from the due date for your calendar, what to check before you submit, an outline and ' +
        'a message to your lecturer. Your feedback too on Canvas and Moodle, not on Google ' +
        'Classroom yet. Not on D2L Brightspace or Blackboard yet.'
    );
    expect(describe('myWeek')).toMatch(/Google Classroom needs your To-do page open/);
  });
});

describe('getCompanionSettings', () => {
  test('defaults every feature ON when nothing is stored, the four learning-site cards included', async () => {
    const settings = await getCompanionSettings();
    for (const f of COMPANION_FEATURES) {
      expect(settings[f.key]).toBe(true);
    }
    for (const key of LEARNING_SITE_CARDS) {
      await expect(isCompanionEnabled(key)).resolves.toBe(true);
    }
  });

  test('a learning-site card the student switched off stays off', async () => {
    store[COMPANION_STORAGE_KEY] = { myWeek: false, thisPage: false };
    const settings = await getCompanionSettings();
    expect(settings.myWeek).toBe(false);
    expect(settings.thisPage).toBe(false);
    expect(settings.thisAssignment).toBe(true);
    expect(settings.feedbackLibrary).toBe(true);
  });

  test('merges stored overrides over the defaults', async () => {
    store[COMPANION_STORAGE_KEY] = { lecture: false };
    const settings = await getCompanionSettings();
    expect(settings.lecture).toBe(false);
    expect(settings.flashcards).toBe(true);
  });
});

describe('the feedback library description', () => {
  test('names the two sites it fills on, and promises nothing elsewhere', () => {
    const { description } = COMPANION_FEATURES.find(f => f.key === 'feedbackLibrary');
    expect(description).toContain('Canvas gathers it for you');
    expect(description).toContain('on Moodle it fills from the assignments you open');
    expect(description).not.toMatch(/elsewhere/i);
  });
});

describe('LEARNING_SITE_CARDS', () => {
  test('is the four cards of a learning site, all real features', () => {
    expect(LEARNING_SITE_CARDS).toEqual([
      'myWeek',
      'thisAssignment',
      'thisPage',
      'feedbackLibrary',
    ]);
    const keys = COMPANION_FEATURES.map(f => f.key);
    for (const key of LEARNING_SITE_CARDS) {
      expect(keys).toContain(key);
    }
  });
});

describe('the Learning sites switch', () => {
  function installOnChanged() {
    const listeners = [];
    chrome.storage.onChanged = {
      addListener: fn => listeners.push(fn),
      removeListener: fn => listeners.splice(listeners.indexOf(fn), 1),
    };
    return listeners;
  }

  afterEach(() => {
    delete chrome.storage.onChanged;
  });

  test('the features it holds are the four cards and the lecture companion', () => {
    expect(LEARNING_SITE_FEATURES).toEqual([...LEARNING_SITE_CARDS, 'lecture']);
  });

  test('on by default, and nothing it holds is held back', async () => {
    await expect(isCompanionEnabled('learningSites')).resolves.toBe(true);
    for (const key of LEARNING_SITE_FEATURES) {
      await expect(isCompanionEnabled(key)).resolves.toBe(true);
    }
  });

  test('off, every feature it holds reads as off; the others are untouched', async () => {
    store[COMPANION_STORAGE_KEY] = { learningSites: false };
    for (const key of LEARNING_SITE_FEATURES) {
      await expect(isCompanionEnabled(key)).resolves.toBe(false);
    }
    await expect(isCompanionEnabled('flashcards')).resolves.toBe(true);
    await expect(isCompanionEnabled('authorship')).resolves.toBe(true);
    const active = await getActiveCompanionSettings();
    expect(active.myWeek).toBe(false);
    expect(active.lecture).toBe(false);
    expect(active.flashcards).toBe(true);
  });

  test('off, the stored switches of what it holds are kept, so turning it on brings them back', async () => {
    store[COMPANION_STORAGE_KEY] = { learningSites: false, thisPage: false };
    const stored = await getCompanionSettings();
    expect(stored.myWeek).toBe(true);
    expect(stored.thisPage).toBe(false);

    await setCompanionEnabled('learningSites', true);
    await expect(isCompanionEnabled('myWeek')).resolves.toBe(true);
    await expect(isCompanionEnabled('thisPage')).resolves.toBe(false);
  });

  test('a change is reported with what it holds already held back', () => {
    const listeners = installOnChanged();
    const heard = jest.fn();
    onCompanionSettingsChange(heard);

    listeners.forEach(fn =>
      fn({ [COMPANION_STORAGE_KEY]: { newValue: { learningSites: false } } }, 'local')
    );

    expect(heard).toHaveBeenCalledTimes(1);
    const settings = heard.mock.calls[0][0];
    expect(settings.learningSites).toBe(false);
    expect(settings.myWeek).toBe(false);
    expect(settings.lecture).toBe(false);
    expect(settings.flashcards).toBe(true);
  });

  test('watchLearningSites says the stored state, then each change, until stopped', async () => {
    const listeners = installOnChanged();
    store[COMPANION_STORAGE_KEY] = { learningSites: false };
    const heard = jest.fn();
    const stop = watchLearningSites(heard);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(heard).toHaveBeenLastCalledWith(false);

    listeners.forEach(fn =>
      fn({ [COMPANION_STORAGE_KEY]: { newValue: { learningSites: true } } }, 'local')
    );
    expect(heard).toHaveBeenLastCalledWith(true);

    stop();
    expect(listeners).toHaveLength(0);
  });

  test('watchLearningSites says nothing when the stored state cannot be read', async () => {
    chrome.storage.local.get.mockImplementation(async () => {
      throw new Error('no storage');
    });
    const heard = jest.fn();
    watchLearningSites(heard);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(heard).not.toHaveBeenCalled();
  });
});

describe('the introduction flag', () => {
  test('reads as not seen on a fresh profile, and as seen once marked', async () => {
    await expect(hasSeenLmsIntro()).resolves.toBe(false);
    await markLmsIntroSeen();
    expect(store[LMS_INTRO_SEEN_KEY]).toBe(true);
    await expect(hasSeenLmsIntro()).resolves.toBe(true);
  });

  test('is not part of the companion switches', async () => {
    await markLmsIntroSeen();
    expect(store[COMPANION_STORAGE_KEY]).toBeUndefined();
  });
});

describe('isCompanionEnabled / setCompanionEnabled', () => {
  test('round-trips a toggle', async () => {
    await expect(isCompanionEnabled('authorship')).resolves.toBe(true);
    await setCompanionEnabled('authorship', false);
    await expect(isCompanionEnabled('authorship')).resolves.toBe(false);
    await setCompanionEnabled('authorship', true);
    await expect(isCompanionEnabled('authorship')).resolves.toBe(true);
  });

  test('setting one feature does not disturb another stored override', async () => {
    await setCompanionEnabled('flashcards', false);
    await setCompanionEnabled('lecture', false);
    await expect(isCompanionEnabled('flashcards')).resolves.toBe(false);
    await expect(isCompanionEnabled('lecture')).resolves.toBe(false);
  });

  test('unknown keys read as disabled and refuse writes', async () => {
    await expect(isCompanionEnabled('nope')).resolves.toBe(false);
    await expect(setCompanionEnabled('nope', true)).rejects.toThrow(/unknown/i);
  });
});

describe('the Learning sites description', () => {
  // The popup named D2L Brightspace as a headline site. Brightspace has only My week, on a
  // student-granted site, and is not advertised; its limits stay in the My week description.
  const describeKey = key => COMPANION_FEATURES.find(f => f.key === key).description;

  test('names the three sites the cards run on, and not Brightspace', () => {
    const text = describeKey('learningSites');
    expect(text).toMatch(/Canvas, Moodle and Google Classroom/);
    expect(text).not.toMatch(/brightspace|d2l/i);
  });

  test('My week still says what it cannot see on Brightspace', () => {
    expect(describeKey('myWeek')).toMatch(/Brightspace it can't see what you've handed in/);
  });
});
