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
    expect(COMPANION_FEATURES).toHaveLength(12);
    const keys = COMPANION_FEATURES.map(f => f.key);
    const nums = COMPANION_FEATURES.map(f => f.num);
    expect(new Set(keys).size).toBe(12);
    expect(new Set(nums).size).toBe(12);
    expect(keys).toEqual([
      'studySuite',
      'personalisedAi',
      'mathReadAloud',
      'authorship',
      'flashcards',
      'summaryDial',
      'lecture',
      'voiceCommands',
      'myWeek',
      'thisAssignment',
      'thisPage',
      'feedbackLibrary',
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
