/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://classroom.google.com/"}
 *
 * This assignment on a Google Classroom assignment page: the card reads the page the student has
 * open (classroom-assignment.js), makes no request, says plainly that feedback is not read there,
 * follows Classroom's in-place navigation, and waits for a page still rendering. Page fixtures are
 * synthetic (classroom-assignment-fixtures.js: measured on the teacher view, checked as a student).
 */

jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-settings.js'),
  isCompanionEnabled: jest.fn(),
}));

jest.mock('../../../src/adapters/canvas-api.js', () => ({
  getSharedCanvasClient: jest.fn(),
}));

jest.mock('../../../src/utils/speech-voice.js', () => ({
  createSavedUtterance: jest.fn(),
}));

jest.mock('../../../src/features/shared/ai-feature-client.js', () => ({
  getAIMode: jest.fn(),
  generateWithAI: jest.fn(),
  getFailureMessage: jest.fn(),
}));

jest.mock('../../../src/features/companion/profile-addendum.js', () => ({
  getProfileAddendum: jest.fn(),
}));

jest.mock('../../../src/features/companion/reading-level.js', () => ({
  getReadingLevelAddendum: jest.fn(),
}));

jest.mock('../../../src/features/companion/feedback-library-store.js', () => ({
  ...jest.requireActual('../../../src/features/companion/feedback-library-store.js'),
  saveFeedback: jest.fn(),
}));

jest.mock('../../../src/utils/ai-badge.js', () => ({
  getAIBadgeInfo: jest.fn(),
  injectAIBadgeStyles: jest.fn(),
}));

const { isCompanionEnabled } = require('../../../src/features/companion/companion-settings.js');
const { getSharedCanvasClient } = require('../../../src/adapters/canvas-api.js');
const { createSavedUtterance } = require('../../../src/utils/speech-voice.js');
const {
  getAIMode,
  generateWithAI,
  getFailureMessage,
} = require('../../../src/features/shared/ai-feature-client.js');
const { saveFeedback } = require('../../../src/features/companion/feedback-library-store.js');
const { getAIBadgeInfo } = require('../../../src/utils/ai-badge.js');
const { getProfileAddendum } = require('../../../src/features/companion/profile-addendum.js');
const { getReadingLevelAddendum } = require('../../../src/features/companion/reading-level.js');
const thisAssignment = require('../../../src/features/companion/this-assignment-ui.js');
const {
  COURSE_ID,
  WORK_ID,
  OTHER_WORK_ID,
  OTHER_ITEM_ID,
  assignmentDoc,
} = require('../adapters/classroom-assignment-fixtures.js');

const { homeMenuItem, homeOffers, openFromHome, panelCard } = require('./lms-home-helpers.js');
const CARD_ID = 'assist-companion-this-assignment';
const PATH_A = `/u/1/c/${COURSE_ID}/a/${WORK_ID}/details`;
const PATH_B = `/u/1/c/${COURSE_ID}/a/${OTHER_WORK_ID}/details`;
const AI_OFF = { isOff: true, displayLabel: 'AI Off' };
const AI_LOCAL = { isOff: false, isLocal: true, displayLabel: 'Local AI (Ollama)' };
const FEEDBACK_LINE =
  "AssisT can't read feedback, private comments or a returned mark on Google Classroom yet. " +
  'They are on this assignment page in Classroom.';
const CANT_READ = "AssisT can't read this assignment page just now. Press Refresh to try again.";
const NO_INSTRUCTIONS = "AssisT can't see the instructions on this page.";

const card = () => document.getElementById(CARD_ID);
const status = () => card().querySelector('[role="status"]').textContent;
const buttonNamed = text =>
  Array.from(card().querySelectorAll('button')).find(b => b.textContent.includes(text));
const section = name =>
  Array.from(card().querySelectorAll('section')).find(
    s => s.querySelector('h3')?.textContent === name
  );

function press(el) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

async function settle() {
  for (let i = 0; i < 12; i += 1) {
    await Promise.resolve();
  }
}

/** Put a Classroom page in the document, as Classroom does when it routes in place. */
function showPage(options) {
  const doc = assignmentDoc(options);
  document.documentElement.lang = doc.documentElement.lang;
  for (const node of [...document.body.children]) {
    if (!node.id.startsWith('assist-')) {
      node.remove();
    }
  }
  document.body.prepend(...[...doc.body.childNodes].map(n => document.importNode(n, true)));
}

/** What companion_reinit does on an SPA navigation: tear down, then start again on the new URL. */
async function navigate(path, options) {
  window.history.pushState({}, '', path);
  thisAssignment.cleanup();
  if (options !== undefined) {
    showPage(options);
  }
  await thisAssignment.init();
}

async function openCard() {
  await thisAssignment.init();
  await openFromHome('This assignment');
  await settle();
}

beforeEach(() => {
  window.history.pushState({}, '', PATH_A);
  document.body.innerHTML = '';
  showPage();
  global.fetch = jest.fn();
  isCompanionEnabled.mockResolvedValue(true);
  getProfileAddendum.mockResolvedValue('');
  getReadingLevelAddendum.mockResolvedValue('');
  createSavedUtterance.mockImplementation(async text => ({ text }));
  getAIMode.mockResolvedValue(AI_OFF);
  getFailureMessage.mockReturnValue('The AI request did not finish.');
  getAIBadgeInfo.mockResolvedValue({ mode: 'local', label: 'Local AI' });
  saveFeedback.mockResolvedValue(true);
  window.speechSynthesis = { cancel: jest.fn(), speak: jest.fn() };
});

afterEach(() => {
  thisAssignment.cleanup();
  jest.useRealTimers();
  delete window.speechSynthesis;
  delete global.fetch;
});

describe('This assignment on the AssisT home, on Google Classroom', () => {
  test('goes on an assignment page and makes no request', async () => {
    await thisAssignment.init();
    expect(await homeOffers('This assignment')).toBe(true);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(getSharedCanvasClient).not.toHaveBeenCalled();
  });

  test.each([
    `/u/1/c/${COURSE_ID}`,
    `/w/${COURSE_ID}/t/all`,
    '/a/not-turned-in/all',
    `/c/${COURSE_ID}/m/${WORK_ID}/details`,
  ])('not on %s', async path => {
    window.history.pushState({}, '', path);
    await thisAssignment.init();
    expect(await homeOffers('This assignment')).toBe(false);
  });

  test('opens from the keyboard', async () => {
    await thisAssignment.init();
    (await homeMenuItem('This assignment')).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    await settle();
    expect(card()).not.toBeNull();
    expect(document.activeElement).toBe(panelCard('thisAssignment'));
  });
});

describe('the card on Google Classroom', () => {
  test('shows the title, points and the brief from the page, and asks nothing of anyone', async () => {
    await openCard();
    const steps = section('Steps').textContent;
    expect(steps).toContain('Reflection on a public building');
    expect(steps).toContain('Worth 100 points.');
    expect(steps).toContain('Write a 1500 word reflection on one public building in your town.');
    expect(steps).toContain('Hand in a PDF by the due date.');
    expect(steps).not.toMatch(/more_vert|More options|Class comments|Niamh Doyle/);
    expect(status()).toBe('This assignment is ready.');
    expect(global.fetch).not.toHaveBeenCalled();
    expect(getSharedCanvasClient).not.toHaveBeenCalled();
  });

  test('a brief paragraph keeps its line breaks visible', async () => {
    await openCard();
    const paragraph = Array.from(section('Steps').querySelectorAll('p')).find(p =>
      p.textContent.startsWith('Write a 1500 word')
    );
    expect(paragraph.textContent).toContain('\nUse Harvard referencing');
    expect(paragraph.style.whiteSpace).toBe('pre-line');
  });

  test('the checklist comes from the brief: words, referencing and file type', async () => {
    await openCard();
    const submit = section('Before you submit');
    expect(submit.hidden).toBe(false);
    expect(submit.textContent).toMatch(/1,500 words/);
    expect(submit.textContent).toMatch(/Harvard/);
    expect(submit.textContent).toMatch(/PDF/i);
  });

  test('with a due date, the plan works back from it', async () => {
    const due = new Date(Date.now() + 10 * 86400000);
    const words = `Due ${due.getDate()} ${due.toLocaleString('en-GB', { month: 'short' })}, 23:59`;
    showPage({ details: ['100 points', words] });
    await openCard();
    const plan = section('Plan backwards');
    expect(plan.hidden).toBe(false);
    expect(plan.querySelectorAll('li').length).toBeGreaterThanOrEqual(3);
    expect(plan.textContent).toMatch(/hand it in/i);
  });

  test('with no due date, the plan says so kindly', async () => {
    await openCard();
    const plan = section('Plan backwards');
    expect(plan.hidden).toBe(false);
    expect(plan.textContent).toContain(
      "AssisT can't see a due date to plan back from, so there's no plan here. The first small step above is a good place to start."
    );
    expect(plan.querySelectorAll('li')).toHaveLength(0);
    expect(buttonNamed('Download a calendar file')).toBeUndefined();
  });

  test('with no due date it can read, it says what it can see, not what the teacher set', async () => {
    await openCard();
    const card = document.getElementById('assist-companion-this-assignment');
    expect(card.textContent).toContain("AssisT can't see a due date on this page.");
    expect(card.textContent).not.toContain('No due date is set.');
  });

  test('the outline is made from the brief', async () => {
    await openCard();
    press(buttonNamed('Make an outline'));
    const box = section('Make an outline').querySelector('textarea');
    expect(box.value).toContain(
      'Main point 1\n- Write a 1500 word reflection on one public building in your town.'
    );
    expect(box.value).toContain('Main point 2\n- Hand in a PDF by the due date.');
  });

  test('the message to the lecturer greets the teacher by name and has no inbox link', async () => {
    await openCard();
    const ask = section('Ask your lecturer');
    expect(ask.querySelector('textarea').value).toMatch(/^Hello Orla Kinsella,/);
    expect(ask.querySelector('a')).toBeNull();
  });

  test('feedback: one plain sentence, no grade button, nothing kept', async () => {
    await openCard();
    const feedback = section('Feedback');
    expect(feedback.textContent).toContain(FEEDBACK_LINE);
    expect(feedback.textContent).not.toMatch(/No feedback yet/);
    expect(buttonNamed('Show my grade')).toBeUndefined();
    expect(feedback.textContent).not.toMatch(/Rubric results/);
    expect(saveFeedback).not.toHaveBeenCalled();
  });

  test('reading the feedback aloud says the same sentence', async () => {
    await openCard();
    press(buttonNamed('Read feedback aloud'));
    await settle();
    expect(createSavedUtterance).toHaveBeenCalledWith(FEEDBACK_LINE);
  });

  test('no instructions it can read: the Steps say so, once', async () => {
    showPage({ instructions: null });
    await openCard();
    const steps = section('Steps').textContent;
    expect(steps).toContain(NO_INSTRUCTIONS);
    expect(steps).not.toContain('There is no written brief');
    expect(steps).toContain('Reflection on a public building');
    expect(status()).toBe('This assignment is ready.');
  });

  test('no instructions: Summarise in plain words does not send an empty brief', async () => {
    getAIMode.mockResolvedValue(AI_LOCAL);
    showPage({ instructions: null });
    await openCard();
    await settle();
    press(buttonNamed('Summarise in plain words'));
    await settle();
    expect(generateWithAI).not.toHaveBeenCalled();
    expect(status()).toBe('There is no brief to summarise.');
  });

  test('with AI on, Summarise in plain words works from the brief', async () => {
    getAIMode.mockResolvedValue(AI_LOCAL);
    generateWithAI.mockResolvedValue({ text: 'Write about one building near you.' });
    await openCard();
    await settle();
    press(buttonNamed('Summarise in plain words'));
    await settle();
    expect(generateWithAI.mock.calls[0][0]).toContain('Write a 1500 word reflection');
    expect(section('Steps').textContent).toContain('Write about one building near you.');
  });
});

describe('Classroom changes page in place', () => {
  test('navigating into another assignment: the card follows, with none of the first', async () => {
    await openCard();
    expect(card().textContent).toContain('Reflection on a public building');

    await navigate(PATH_B, {
      itemId: OTHER_ITEM_ID,
      title: 'Clay tile series',
      teacher: 'Sean Prendergast',
      instructions: 'Make six glazed tiles.',
    });
    expect(card()).toBeNull();
    expect(await homeOffers('This assignment')).toBe(true);

    await openFromHome('This assignment');
    await settle();
    expect(card().textContent).toContain('Clay tile series');
    expect(card().textContent).toContain('Make six glazed tiles.');
    expect(card().textContent).not.toContain('Reflection on a public building');
    expect(card().textContent).not.toContain('Orla Kinsella');
  });

  test('the URL is assignment B but the page still shows A: none of A is shown', async () => {
    jest.useFakeTimers();
    await openCard();
    expect(card().textContent).toContain('Reflection on a public building');

    // Classroom has changed the URL, and has not yet replaced the page.
    await navigate(PATH_B);
    await openFromHome('This assignment');
    await jest.advanceTimersByTimeAsync(5000);
    expect(status()).toBe(CANT_READ);
    expect(card().textContent).not.toContain('Reflection on a public building');
    expect(card().textContent).not.toContain('Write a 1500 word');
    expect(card().textContent).not.toContain('Orla Kinsella');

    showPage({
      itemId: OTHER_ITEM_ID,
      title: 'Clay tile series',
      instructions: 'Make six glazed tiles.',
    });
    press(buttonNamed('Refresh'));
    await jest.advanceTimersByTimeAsync(0);
    expect(section('Steps').textContent).toContain('Clay tile series');
    expect(section('Steps').textContent).toContain('Make six glazed tiles.');
    expect(status()).toBe('This assignment is ready.');
  });

  test('B arriving while the card waits is read, and A never shown', async () => {
    jest.useFakeTimers();
    await navigate(PATH_B);
    await openFromHome('This assignment');
    await settle();
    expect(card().textContent).not.toContain('Reflection on a public building');
    showPage({
      itemId: OTHER_ITEM_ID,
      title: 'Clay tile series',
      instructions: 'Make six glazed tiles.',
    });
    await jest.advanceTimersByTimeAsync(600);
    expect(section('Steps').textContent).toContain('Clay tile series');
    expect(card().textContent).not.toContain('Reflection on a public building');
  });

  test('navigating away from an assignment takes the card and its place on the home off', async () => {
    await openCard();
    await navigate(`/u/1/c/${COURSE_ID}`);
    expect(card()).toBeNull();
    expect(await homeOffers('This assignment')).toBe(false);
  });

  test('a read still waiting for the first page never lands on the next one', async () => {
    jest.useFakeTimers();
    showPage({ title: null });
    await openCard();
    await navigate(PATH_B, {
      itemId: OTHER_ITEM_ID,
      title: 'Clay tile series',
      instructions: 'Make six glazed tiles.',
    });
    // The old page fills in after the student has moved on.
    await jest.advanceTimersByTimeAsync(5000);
    expect(card()).toBeNull();
  });
});

describe('a Classroom page still rendering', () => {
  test('main with no title yet: waits, then says it cannot read the page, never an empty card', async () => {
    jest.useFakeTimers();
    showPage({ title: null });
    await openCard();
    await jest.advanceTimersByTimeAsync(5000);
    expect(status()).toBe(CANT_READ);
    expect(section('Steps').textContent).not.toMatch(
      /There is no written brief|can't see the instructions/
    );

    showPage();
    press(buttonNamed('Refresh'));
    await jest.advanceTimersByTimeAsync(0);
    expect(section('Steps').textContent).toContain('Reflection on a public building');
    expect(status()).toBe('This assignment is ready.');
  });

  test('a page that takes nearly three seconds to arrive is still read', async () => {
    // Measured as a student: opened from the Stream, the page was there 1.2 to 2.5 s later.
    jest.useFakeTimers();
    showPage({ title: null });
    await openCard();
    await jest.advanceTimersByTimeAsync(2600);
    showPage();
    await jest.advanceTimersByTimeAsync(600);
    expect(section('Steps').textContent).toContain('Write a 1500 word');
    expect(status()).toBe('This assignment is ready.');
  });

  test('the title there but not the instructions: reads again when they arrive', async () => {
    jest.useFakeTimers();
    showPage({ instructions: null, comments: false });
    await openCard();
    expect(section('Steps').textContent).not.toContain('Write a 1500 word');

    showPage();
    await jest.advanceTimersByTimeAsync(600);
    expect(section('Steps').textContent).toContain('Write a 1500 word');
    expect(status()).toBe('This assignment is ready.');
  });

  test('instructions that never arrive: shows what there is and says part may be loading', async () => {
    jest.useFakeTimers();
    showPage({ instructions: null, comments: false });
    await openCard();
    await jest.advanceTimersByTimeAsync(5000);
    expect(section('Steps').textContent).toContain('Reflection on a public building');
    expect(status()).toBe(
      'Part of this assignment may still be loading on the page. Press Refresh in a moment to read it again.'
    );
  });
});
