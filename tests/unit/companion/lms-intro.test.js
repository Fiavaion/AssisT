/**
 * @jest-environment jsdom
 *
 * The one-time introduction to the four learning-site cards. It is shown once per device, on a
 * learning site only, and it asks nothing of the student: it does not take focus, it reads nothing
 * from the course, and both of its answers are remembered. The wording that differs by LMS lives in
 * one function, introLines.
 */

jest.mock('../../../src/adapters/lms-detect.js', () => ({ detectLms: jest.fn() }));
jest.mock('../../../src/content/utils/frame.js', () => ({ isTopFrame: jest.fn() }));

import { detectLms } from '../../../src/adapters/lms-detect.js';
import { isTopFrame } from '../../../src/content/utils/frame.js';
import {
  COMPANION_STORAGE_KEY,
  LEARNING_SITE_CARDS,
  LMS_INTRO_SEEN_KEY,
} from '../../../src/features/companion/companion-settings.js';
import {
  createCompanionCard,
  restackFloatingCards,
} from '../../../src/features/companion/companion-ui.js';
import { init, cleanup, introLines } from '../../../src/features/companion/lms-intro.js';
import { registerLmsCard, cleanupLmsHome } from '../../../src/features/companion/lms-home.js';
import { homeReady } from './lms-home-helpers.js';

const INTRO_ID = 'assist-companion-lms-intro';

let store;

const flush = async () => {
  for (let i = 0; i < 50; i += 1) {
    await Promise.resolve();
  }
};

const intro = () => document.getElementById(INTRO_ID);
const button = name =>
  [...intro().querySelectorAll('button')].find(b => b.textContent.trim() === name);
const press = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
const key = (el, k) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

/** The AssisT home with one card on it, as the learning-site cards leave it. */
async function mountHome() {
  registerLmsCard({ key: 'myWeek', label: 'My week', short: 'Week', open: jest.fn() });
  await homeReady();
  return document.querySelector('#assist-lms-home .assist-lms-home__toggle');
}

beforeEach(() => {
  jest.useFakeTimers();
  store = {};
  chrome.storage.local.get.mockImplementation(async k => {
    const name = typeof k === 'string' ? k : k[0];
    return name in store ? { [name]: store[name] } : {};
  });
  chrome.storage.local.set.mockImplementation(async obj => {
    Object.assign(store, obj);
  });
  detectLms.mockReturnValue('canvas');
  isTopFrame.mockReturnValue(true);
  global.fetch = jest.fn();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

afterEach(() => {
  cleanup();
  cleanupLmsHome();
  jest.useRealTimers();
  delete global.fetch;
});

describe('when it shows', () => {
  test('on a learning site, once, with the four cards and the promise about the course', async () => {
    await init();

    expect(intro()).not.toBeNull();
    const text = intro().textContent;
    expect(text).toContain('My week');
    expect(text).toContain('This assignment');
    expect(text).toContain('This page');
    expect(text).toContain('My feedback library');
    expect(text).toMatch(/reads nothing from your course until you open a card/i);
    expect(text).toMatch(/stays on this device/i);
    expect(button('Got it')).toBeDefined();
    expect(button('Switch these off')).toBeDefined();
  });

  test('is a named region, so a screen reader can find it and skip it', async () => {
    await init();

    expect(intro().getAttribute('role')).toBe('region');
    expect(intro().getAttribute('aria-label')).toMatch(/\S/);
  });

  test('does not take focus and does not make a request', async () => {
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();

    await init();

    expect(document.activeElement).toBe(field);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('announces itself through a polite live region', async () => {
    await init();
    const live = intro().querySelector('[aria-live="polite"]');
    expect(live).not.toBeNull();
    expect(live.textContent).toBe('');

    jest.advanceTimersByTime(500);

    expect(live.textContent).toMatch(/introduction/i);
  });

  test('is not given a fixed height or width on its text', async () => {
    await init();
    for (const el of intro().querySelectorAll('p:not([aria-live]), li, ul')) {
      expect(el.style.height).toBe('');
      expect(el.style.width).toBe('');
    }
  });

  test.each([
    ['not on a page that is no learning site', () => detectLms.mockReturnValue(null)],
    ['not inside an iframe', () => isTopFrame.mockReturnValue(false)],
    ['not once it has been answered', () => (store[LMS_INTRO_SEEN_KEY] = true)],
    [
      'not when all four cards are switched off',
      () =>
        (store[COMPANION_STORAGE_KEY] = Object.fromEntries(
          LEARNING_SITE_CARDS.map(k => [k, false])
        )),
    ],
  ])('%s', async (_name, arrange) => {
    arrange();
    await init();
    expect(intro()).toBeNull();
  });

  test('lists only the cards the student has left on', async () => {
    store[COMPANION_STORAGE_KEY] = { myWeek: false };
    await init();

    expect(intro().textContent).not.toContain('My week');
    expect(intro().textContent).toContain('This page');
  });

  test('is shown once, however often init runs', async () => {
    await init();
    await init();
    expect(document.querySelectorAll(`#${INTRO_ID}`)).toHaveLength(1);
  });

  test('a page change before it is answered takes it away without answering it', async () => {
    await init();
    cleanup();
    await flush();

    expect(intro()).toBeNull();
    expect(store[LMS_INTRO_SEEN_KEY]).toBeUndefined();

    await init();
    expect(intro()).not.toBeNull();
  });

  test('left unanswered, it is shown on three pages and then stops coming back', async () => {
    for (let page = 0; page < 3; page += 1) {
      await init();
      await flush();
      expect(intro()).not.toBeNull();
      // A showing counts once it has been on screen, not when it is made.
      jest.advanceTimersByTime(500);
      await flush();
      cleanup();
      await flush();
    }

    await init();
    await flush();
    expect(intro()).toBeNull();
    expect(store[LMS_INTRO_SEEN_KEY]).toBe(true);
  });

  test('says the cards are in the AssisT button at the bottom right of the page', async () => {
    await init();

    expect(intro().textContent).toMatch(/AssisT button at the bottom right of the page/);
  });

  test('says that an online AI is the one way anything leaves the device', async () => {
    await init();

    expect(intro().textContent).toMatch(/stays on this device unless you ask an online AI/i);
  });
});

describe('Got it', () => {
  test('closes it, remembers it, and leaves the cards switched as they were', async () => {
    await init();

    press(button('Got it'));
    await flush();

    expect(intro()).toBeNull();
    expect(store[LMS_INTRO_SEEN_KEY]).toBe(true);
    expect(store[COMPANION_STORAGE_KEY]).toBeUndefined();

    await init();
    expect(intro()).toBeNull();
  });

  test.each(['Enter', ' '])('works from the keyboard with %j', async k => {
    await init();

    key(button('Got it'), k);
    await flush();

    expect(intro()).toBeNull();
    expect(store[LMS_INTRO_SEEN_KEY]).toBe(true);
  });

  test('puts focus on the AssisT button when it was inside, and leaves it alone when it was not', async () => {
    const toggle = await mountHome();
    await init();
    button('Got it').focus();

    press(button('Got it'));
    await flush();
    expect(document.activeElement).toBe(toggle);

    cleanup();
    store = {};
    const field = document.createElement('input');
    document.body.appendChild(field);
    await init();
    field.focus();
    press(button('Got it'));
    await flush();
    expect(document.activeElement).toBe(field);
  });

  test('puts focus on the handle when AssisT is put away on this site', async () => {
    const toggle = await mountHome();
    toggle.click();
    press(
      [...document.querySelectorAll('#assist-lms-home-menu button')].find(
        b => b.textContent === 'Away'
      )
    );
    const handle = document.querySelector('#assist-lms-home .assist-lms-home__handle');
    expect(handle.hidden).toBe(false);
    await init();
    button('Got it').focus();

    press(button('Got it'));
    await flush();
    expect(document.activeElement).toBe(handle);
  });

  test('with no AssisT button on the page, focus is left to the browser', async () => {
    await init();
    button('Got it').focus();

    press(button('Got it'));
    await flush();
    expect(intro()).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('Switch these off', () => {
  test('switches the four cards off, keeps the other switches, and remembers the answer', async () => {
    store[COMPANION_STORAGE_KEY] = { flashcards: false, lecture: true };
    const onSwitchedOff = jest.fn();
    await init({ onSwitchedOff });

    press(button('Switch these off'));
    await flush();

    expect(store[COMPANION_STORAGE_KEY]).toEqual({
      flashcards: false,
      lecture: true,
      myWeek: false,
      thisAssignment: false,
      thisPage: false,
      feedbackLibrary: false,
    });
    expect(store[LMS_INTRO_SEEN_KEY]).toBe(true);
    expect(onSwitchedOff).toHaveBeenCalledWith(LEARNING_SITE_CARDS);
  });

  test('a write that fails still switches them off here, and says it could not be saved', async () => {
    const onSwitchedOff = jest.fn();
    await init({ onSwitchedOff });
    chrome.storage.local.set.mockRejectedValue(new Error('Extension context invalidated.'));

    press(button('Switch these off'));
    await flush();

    expect(onSwitchedOff).toHaveBeenCalledWith(LEARNING_SITE_CARDS);
    expect(button('Switch these off')).toBeUndefined();
    expect(intro().querySelector('[aria-live="polite"]').textContent).toMatch(/could not save/);
  });

  test('says where to switch them back on, and moves focus to the one button left', async () => {
    await init();
    button('Switch these off').focus();

    press(button('Switch these off'));
    await flush();

    expect(intro().textContent).toMatch(/AssisT popup/);
    expect(intro().textContent).toMatch(/My week/);
    const gotIt = button('Got it');
    expect(button('Switch these off')).toBeUndefined();
    expect(document.activeElement).toBe(gotIt);
    expect(intro().querySelector('[aria-live="polite"]').textContent).toMatch(/AssisT popup/);

    press(gotIt);
    await flush();
    expect(intro()).toBeNull();
  });

  test('works from the keyboard', async () => {
    await init();

    key(button('Switch these off'), 'Enter');
    await flush();

    expect(store[COMPANION_STORAGE_KEY].myWeek).toBe(false);
  });

  test('makes no request', async () => {
    await init();
    press(button('Switch these off'));
    await flush();
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('Escape', () => {
  test('dismisses it when focus is inside it, and counts as answered', async () => {
    await init();
    button('Got it').focus();

    key(button('Got it'), 'Escape');
    await flush();

    expect(intro()).toBeNull();
    expect(store[LMS_INTRO_SEEN_KEY]).toBe(true);
  });

  test('does nothing when focus is on the page', async () => {
    await init();
    const field = document.createElement('input');
    document.body.appendChild(field);

    key(field, 'Escape');
    key(document.body, 'Escape');
    await flush();

    expect(intro()).not.toBeNull();
  });
});

describe('introLines', () => {
  const keysFor = lms => introLines(lms).cards.map(card => card.key);

  test('Canvas and Moodle have all four cards', () => {
    expect(keysFor('canvas')).toEqual(LEARNING_SITE_CARDS);
    expect(keysFor('moodle')).toEqual(LEARNING_SITE_CARDS);
    expect(introLines('canvas').notes).toEqual([]);
  });

  test('Google Classroom: My week needs the To-do page, This assignment works without feedback', () => {
    const lines = introLines('classroom');
    const week = lines.cards.find(card => card.key === 'myWeek');
    expect(week.text).toBe('My week: what is due. Open your To-do page first.');
    const assignment = lines.cards.find(card => card.key === 'thisAssignment');
    expect(assignment.text).toBe(
      'This assignment: the brief in plain words, a plan back from the due date, a checklist and an outline. It cannot read your feedback on Classroom yet.'
    );
    expect(lines.notes).toEqual([]);
  });

  test('other learning sites promise less, and say so', () => {
    for (const lms of ['brightspace', 'blackboard']) {
      expect(keysFor(lms)).not.toContain('thisAssignment');
      expect(introLines(lms).notes.join(' ')).toMatch(/This assignment is not available/);
    }
    const week = introLines('brightspace').cards.find(card => card.key === 'myWeek');
    expect(week.text).toMatch(/handed in/);
  });

  test('on Brightspace, the page shows the note only while that card is on', async () => {
    detectLms.mockReturnValue('brightspace');
    store[COMPANION_STORAGE_KEY] = { thisAssignment: false };
    await init();
    expect(intro().textContent).not.toMatch(/not available on Brightspace/);
    cleanup();

    store[COMPANION_STORAGE_KEY] = {};
    await init();
    expect(intro().textContent).toMatch(/not available on Brightspace/);
  });

  test('on Classroom, the page lists This assignment and promises no feedback', async () => {
    detectLms.mockReturnValue('classroom');
    await init();
    expect(intro().textContent).toMatch(/This assignment: the brief in plain words/);
    expect(intro().textContent).toMatch(/cannot read your feedback on Classroom/);
    expect(intro().textContent).not.toMatch(/not available/);
  });
});

describe('a card the student opens', () => {
  test('hides the introduction while it is open and leaves it unanswered', async () => {
    await mountHome();
    await init();
    await flush();
    const asked = createCompanionCard({ id: 'asked-card', title: 'My week', floating: true });
    document.body.appendChild(asked.root);
    restackFloatingCards();
    expect(intro().hidden).toBe(true);

    asked.close();

    expect(intro().isConnected).toBe(true);
    expect(intro().hidden).toBe(false);
    expect(store[LMS_INTRO_SEEN_KEY]).toBeUndefined();
  });
});

describe('while the page has a dialog of its own up', () => {
  test('it waits, uncounted and unannounced, and arrives when the page has finished', async () => {
    await init();
    const live = intro().querySelector('[aria-live="polite"]');
    // What Moodle's tour does to every other child of the body.
    intro().setAttribute('aria-hidden', 'true');
    await flush();
    expect(intro().hidden).toBe(true);

    jest.advanceTimersByTime(500);
    await flush();
    expect(live.textContent).toBe('');
    expect(store.companionLmsIntroShowings).toBeUndefined();

    intro().removeAttribute('aria-hidden');
    await flush();
    expect(intro().hidden).toBe(false);
    jest.advanceTimersByTime(500);
    await flush();

    expect(live.textContent).toMatch(/introduction/i);
    expect(store.companionLmsIntroShowings).toBe(1);
  });

  test('a showing is counted once, however often it steps aside afterwards', async () => {
    await init();
    jest.advanceTimersByTime(500);
    await flush();
    expect(store.companionLmsIntroShowings).toBe(1);

    intro().setAttribute('aria-hidden', 'true');
    await flush();
    intro().removeAttribute('aria-hidden');
    await flush();
    jest.advanceTimersByTime(500);
    await flush();

    expect(store.companionLmsIntroShowings).toBe(1);
  });
});
