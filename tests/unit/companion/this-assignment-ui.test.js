/**
 * @jest-environment jsdom
 *
 * Unit tests for this-assignment-ui.js: the "This assignment" card on a Canvas or Moodle
 * assignment page, with its Steps and Feedback sections. Buttons use attachAccessibleHandler,
 * which acts on click and on Enter/Space; the rubric checklist is real checkboxes.
 */

jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-settings.js'),
  isCompanionEnabled: jest.fn(),
}));

jest.mock('../../../src/adapters/lms-detect.js', () => ({
  ...jest.requireActual('../../../src/adapters/lms-detect.js'),
  detectLms: jest.fn(),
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
const { detectLms } = require('../../../src/adapters/lms-detect.js');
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
  homeAbsent,
  homeToggle,
  homeOffers,
  homePanel,
  openFromHome,
  panelCard,
  panelTab,
} = require('./lms-home-helpers.js');

const CARD_ID = 'assist-companion-this-assignment';
const DAY = 24 * 60 * 60 * 1000;
const SHAME = /overdue|\blate\b|missed|failed|\bfail\b|urgent|penalt|lost marks/i;

const AI_OFF = { isOff: true, displayLabel: 'AI Off' };
const AI_LOCAL = { isOff: false, isLocal: true, displayLabel: 'Local AI (Ollama)' };

const assignment = () => ({
  id: 22,
  name: 'Design history essay',
  description: '<p>Write <em>1500 words</em> on a designer.</p><p>Use at least three sources.</p>',
  due_at: new Date(Date.now() + 3 * DAY).toISOString(),
  points_possible: 100,
  submission_types: ['online_upload'],
  rubric: [
    {
      id: '_101',
      description: 'Argument',
      long_description: 'A clear position.',
      points: 40,
      ratings: [{ id: 'r2', description: 'Developing', points: 20 }],
    },
    { id: '_102', description: 'Sources', points: 60, ratings: [] },
  ],
});

const submission = () => ({
  user_id: 55,
  grade: '72',
  submission_comments: [
    { author_id: 3, author_name: 'Dr Aoife Byrne', comment: 'A thoughtful start.' },
    { author_id: 4, author_name: '', comment: 'See the rubric notes.' },
  ],
  rubric_assessment: { _101: { points: 20, rating_id: 'r2', comments: 'Hold your position.' } },
});

const emptySubmission = () => ({ user_id: 55, grade: null, submission_comments: [] });

const client = {};

function press(el) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

async function settle() {
  for (let i = 0; i < 12; i += 1) {
    await Promise.resolve();
  }
}

const card = () => document.getElementById(CARD_ID);
const buttonNamed = text =>
  Array.from(card().querySelectorAll('button')).find(b => b.textContent.includes(text));
const section = name =>
  Array.from(card().querySelectorAll('section')).find(
    s => s.querySelector('h3')?.textContent === name
  );

async function openCard() {
  await thisAssignment.init();
  await openFromHome('This assignment');
  await settle();
}

beforeEach(() => {
  window.history.pushState({}, '', '/courses/7/assignments/22');
  client.getAssignment = jest.fn().mockResolvedValue({ ok: true, data: assignment() });
  client.getOwnSubmission = jest.fn().mockResolvedValue({ ok: true, data: submission() });
  client.getCourse = jest.fn().mockResolvedValue({ ok: false, reason: 'error' });
  client.forgetSignedOut = jest.fn();
  getSharedCanvasClient.mockReturnValue(client);
  getProfileAddendum.mockResolvedValue('');
  getReadingLevelAddendum.mockResolvedValue('');
  isCompanionEnabled.mockResolvedValue(true);
  detectLms.mockReturnValue('canvas');
  createSavedUtterance.mockImplementation(async text => ({ text }));
  getAIMode.mockResolvedValue(AI_OFF);
  getFailureMessage.mockReturnValue('The AI request did not finish.');
  getAIBadgeInfo.mockResolvedValue({ mode: 'local', label: 'Local AI' });
  saveFeedback.mockResolvedValue(true);
  window.speechSynthesis = { cancel: jest.fn(), speak: jest.fn() };
  chrome.storage.local.set.mockClear();
  document.body.innerHTML = '';
});

afterEach(() => {
  thisAssignment.cleanup();
  delete window.speechSynthesis;
});

describe('init()', () => {
  test('puts This assignment on the AssisT home of a Canvas assignment page, with no chip, and makes no request', async () => {
    await thisAssignment.init();
    expect(await homeOffers('This assignment')).toBe(true);
    expect(document.getElementById('assist-companion-this-assignment-toggle')).toBeNull();
    expect(document.getElementById('assist-companion-dock')).toBeNull();
    expect(getSharedCanvasClient).not.toHaveBeenCalled();
    expect(client.getAssignment).not.toHaveBeenCalled();
  });

  test('switched off: not on the home', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    await thisAssignment.init();
    expect(await homeAbsent()).toBe(true);
  });

  test('a Canvas page that is not an assignment: not on the home', async () => {
    window.history.pushState({}, '', '/courses/7');
    await thisAssignment.init();
    expect(await homeAbsent()).toBe(true);
  });

  // Google Classroom has its own suite (this-assignment-classroom.test.js), on its own origin.
  test.each(['brightspace', 'blackboard', null])('%p: not on the home', async lms => {
    detectLms.mockReturnValue(lms);
    await thisAssignment.init();
    expect(await homeAbsent()).toBe(true);
  });

  test('is idempotent', async () => {
    await thisAssignment.init();
    await thisAssignment.init();
    homeToggle().click();
    const items = [...document.querySelectorAll('#assist-lms-home-menu button')].filter(
      btn => btn.textContent === 'This assignment'
    );
    expect(items).toHaveLength(1);
  });
});

describe('the card on Canvas', () => {
  test('reads the assignment and own submission once opened, in the AssisT panel, focus on the card', async () => {
    await openCard();
    expect(card()).not.toBeNull();
    expect(homePanel().contains(card())).toBe(true);
    expect(card().classList.contains('assist-companion-card--floating')).toBe(false);
    expect(document.activeElement).toBe(panelCard('thisAssignment'));
    expect(client.getAssignment).toHaveBeenCalledWith(
      expect.objectContaining({ courseId: '7', assignmentId: '22', signal: expect.any(Object) })
    );
    expect(client.getOwnSubmission).toHaveBeenCalledWith(
      expect.objectContaining({ courseId: '7', assignmentId: '22' })
    );
  });

  test('Steps: the brief as paragraphs, a calm due date, a first small step', async () => {
    await openCard();
    const steps = section('Steps');
    expect(steps).toBeDefined();
    const text = steps.textContent;
    expect(text).toContain('Design history essay');
    const paragraphs = Array.from(steps.querySelectorAll('p')).map(p => p.textContent);
    expect(paragraphs).toContain('Write 1500 words on a designer.');
    expect(paragraphs).toContain('Use at least three sources.');
    expect(text).toMatch(/3 days left/);
    expect(text).toMatch(/Worth 100 points/);
    expect(text).toMatch(/First small step/);
    // Parsed to text: the brief's own markup is not in the card.
    expect(steps.querySelector('em')).toBeNull();
  });

  test('a passed due date reads as ready when you are', async () => {
    client.getAssignment.mockResolvedValue({
      ok: true,
      data: { ...assignment(), due_at: new Date(Date.now() - 2 * DAY).toISOString() },
    });
    await openCard();
    expect(section('Steps').textContent).toMatch(/Ready when you are/);
    expect(card().textContent).not.toMatch(SHAME);
  });

  test('the rubric is a tick-list of real checkboxes, kept in memory only', async () => {
    await openCard();
    const boxes = section('Steps').querySelectorAll('ul input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    const label = boxes[0].closest('label') || card().querySelector(`label[for="${boxes[0].id}"]`);
    expect(label.textContent).toContain('Argument');
    expect(label.textContent).toContain('40 points');

    boxes[0].click();
    expect(boxes[0].checked).toBe(true);
    await settle();
    expect(card().querySelector('[role="status"]').textContent).toMatch(/1 of 2/);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();

    // Closing and opening again on the same page keeps the ticks.
    press(card().querySelector('.assist-companion-card__close'));
    await openFromHome('This assignment');
    await settle();
    expect(section('Steps').querySelectorAll('ul input[type="checkbox"]')[0].checked).toBe(true);
  });

  test('Feedback: comments by author and rubric results, with the grade held back until asked', async () => {
    await openCard();
    const feedback = section('Feedback');
    const text = feedback.textContent;
    expect(text).not.toContain('72 out of 100');
    expect(text).not.toMatch(/Grade:/);
    expect(text).toContain('Dr Aoife Byrne');
    expect(text).toContain('A thoughtful start.');
    expect(text).toContain('Your lecturer');
    expect(text).toContain('Argument');
    // The rating and the marks for one criterion are part of the grade ("Full marks" is a
    // grade), so they wait for the same button. The lecturer's remark is feedback and stays.
    expect(text).not.toContain('Developing');
    expect(text).not.toContain('20 of 40');
    expect(text).toContain('Hold your position.');
    expect(feedback.querySelectorAll('ul').length).toBeGreaterThan(0);
  });

  describe('the grade is shown only when asked for', () => {
    const gradeButton = () => buttonNamed('my grade');
    const spokenFeedback = async () => {
      createSavedUtterance.mockClear();
      press(buttonNamed('Read feedback aloud'));
      await settle();
      const text = createSavedUtterance.mock.calls.at(-1)[0];
      // Finish the reading, so the read button is back for the next press.
      window.speechSynthesis.speak.mock.calls.at(-1)[0].onend();
      return text;
    };

    test('a fresh card shows no grade, offers a button, and speaks none', async () => {
      await openCard();
      expect(card().textContent).not.toContain('72 out of 100');
      expect(gradeButton().textContent).toBe('Show my grade');
      expect(gradeButton().getAttribute('aria-expanded')).toBe('false');
      expect(await spokenFeedback()).not.toMatch(/72|grade/i);
    });

    test('Show reveals it in place and says so; read aloud then includes it; Hide undoes both', async () => {
      await openCard();
      press(gradeButton());
      expect(section('Feedback').textContent).toContain('72 out of 100');
      expect(gradeButton().textContent).toBe('Hide my grade');
      expect(gradeButton().getAttribute('aria-expanded')).toBe('true');
      expect(card().querySelector('[role="status"]').textContent).toContain('72 out of 100');
      expect(await spokenFeedback()).toContain('Grade: 72 out of 100');

      press(gradeButton());
      expect(section('Feedback').textContent).not.toContain('72 out of 100');
      expect(gradeButton().textContent).toBe('Show my grade');
      expect(gradeButton().getAttribute('aria-expanded')).toBe('false');
      expect(await spokenFeedback()).not.toMatch(/72/);
    });

    test('the marks for each criterion are shown and spoken with the grade, not before', async () => {
      await openCard();
      expect(await spokenFeedback()).not.toMatch(/20 of 40|Developing/);
      expect(await spokenFeedback()).toContain('Hold your position.');

      press(gradeButton());
      expect(section('Feedback').textContent).toContain('Developing, 20 of 40');
      expect(await spokenFeedback()).toContain('Developing, 20 of 40');

      press(gradeButton());
      expect(section('Feedback').textContent).not.toContain('20 of 40');
      expect(section('Feedback').textContent).not.toContain('Developing');
      expect(section('Feedback').textContent).toContain('Hold your position.');
    });

    test('marks with no overall grade still wait for the button', async () => {
      client.getOwnSubmission.mockResolvedValue({
        ok: true,
        data: { ...submission(), grade: null },
      });
      await openCard();
      expect(section('Feedback').textContent).not.toContain('20 of 40');
      press(gradeButton());
      expect(section('Feedback').textContent).toContain('20 of 40');
      expect(section('Feedback').textContent).not.toMatch(/Grade:/);
    });

    test('works from the keyboard and keeps focus on the button', async () => {
      await openCard();
      gradeButton().focus();
      gradeButton().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
      expect(section('Feedback').textContent).toContain('72 out of 100');
      expect(document.activeElement).toBe(gradeButton());
    });

    test('is not remembered: a new card starts hidden, and nothing is stored', async () => {
      await openCard();
      press(gradeButton());
      press(card().querySelector('.assist-companion-card__close'));
      await openFromHome('This assignment');
      await settle();
      expect(section('Feedback').textContent).not.toContain('72 out of 100');
      expect(gradeButton().textContent).toBe('Show my grade');
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    test('a grade alone still counts as feedback, said without the grade', async () => {
      client.getOwnSubmission.mockResolvedValue({
        ok: true,
        data: { ...emptySubmission(), grade: '72' },
      });
      await openCard();
      expect(section('Feedback').textContent).not.toMatch(/No feedback yet/);
      expect(section('Feedback').textContent).not.toContain('72');
      expect(gradeButton()).toBeDefined();
      expect(await spokenFeedback()).not.toMatch(/72/);
    });

    test('no grade and no marks released: no button', async () => {
      client.getOwnSubmission.mockResolvedValue({
        ok: true,
        data: { ...submission(), grade: null, rubric_assessment: undefined },
      });
      await openCard();
      expect(gradeButton()).toBeUndefined();
    });
  });

  test('no feedback yet is said kindly', async () => {
    client.getOwnSubmission.mockResolvedValue({ ok: true, data: emptySubmission() });
    await openCard();
    expect(section('Feedback').textContent).toMatch(/No feedback yet/);
    expect(card().textContent).not.toMatch(SHAME);
  });

  test('a submission that cannot be read still shows the steps', async () => {
    client.getOwnSubmission.mockResolvedValue({ ok: false, reason: 'error' });
    await openCard();
    expect(section('Steps').textContent).toContain('Write 1500 words on a designer.');
    expect(section('Feedback').textContent).toMatch(/couldn't be checked/);
  });

  test('signed out: says so plainly', async () => {
    client.getAssignment.mockResolvedValue({ ok: false, reason: 'signed-out' });
    await openCard();
    expect(card().querySelector('[role="status"]').textContent).toMatch(/signed out of Canvas/);
  });

  test('closing cancels the load and puts focus back on the AssisT button', async () => {
    let seenSignal = null;
    client.getAssignment.mockImplementation(({ signal }) => {
      seenSignal = signal;
      return new Promise(() => {});
    });
    await openCard();
    press(card().querySelector('.assist-companion-card__close'));
    await settle();
    expect(card()).toBeNull();
    expect(seenSignal.aborted).toBe(true);
    expect(document.activeElement).toBe(homeToggle());
  });

  test('Escape in the panel closes the card and puts focus back on the AssisT button', async () => {
    await openCard();
    expect(card()).not.toBeNull();
    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(homeToggle());
  });

  test('opening it again selects its tab and keeps the card as it is', async () => {
    await openCard();
    const first = card();
    await openFromHome('This assignment');
    await settle();
    expect(card()).toBe(first);
    expect(client.getAssignment).toHaveBeenCalledTimes(1);
    expect(panelTab('thisAssignment').getAttribute('aria-selected')).toBe('true');
  });

  test('opening and Refresh each forget an earlier signed-out answer before asking', async () => {
    client.getAssignment.mockResolvedValueOnce({ ok: false, reason: 'signed-out' });
    await openCard();
    expect(client.forgetSignedOut).toHaveBeenCalledTimes(1);
    expect(client.forgetSignedOut.mock.invocationCallOrder[0]).toBeLessThan(
      client.getAssignment.mock.invocationCallOrder[0]
    );
    press(buttonNamed('Refresh'));
    await settle();
    expect(client.forgetSignedOut).toHaveBeenCalledTimes(2);
    expect(card().querySelector('[role="status"]').textContent).toBe('This assignment is ready.');
  });

  test('a load that throws says so, and Refresh still works', async () => {
    client.getAssignment.mockRejectedValueOnce(new TypeError('boom'));
    await openCard();
    expect(card().querySelector('[role="status"]').textContent).toBe(
      'Something went wrong getting this assignment. Press Refresh to try again.'
    );
    press(buttonNamed('Refresh'));
    await settle();
    expect(client.getAssignment).toHaveBeenCalledTimes(2);
    expect(card().querySelector('[role="status"]').textContent).toBe('This assignment is ready.');
  });

  test('no em dashes and no shame words anywhere in the card', async () => {
    await openCard();
    expect(card().textContent).not.toMatch(/—/);
    expect(card().textContent).not.toMatch(SHAME);
  });

  test('sections have headings and the card has a live region', async () => {
    await openCard();
    expect(Array.from(card().querySelectorAll('h3')).map(h => h.textContent)).toEqual([
      'Steps',
      'Plan backwards',
      'Before you submit',
      'Make an outline',
      'Ask your lecturer',
      'Feedback',
    ]);
    const status = card().querySelector('[role="status"]');
    expect(status.getAttribute('aria-live')).toBe('polite');
  });
});

describe('read aloud', () => {
  test('each section reads its own words, through the saved voice', async () => {
    await openCard();
    press(buttonNamed('Read steps aloud'));
    await settle();
    expect(createSavedUtterance).toHaveBeenLastCalledWith(
      expect.stringContaining('Write 1500 words on a designer.')
    );
    press(buttonNamed('Read feedback aloud'));
    await settle();
    expect(createSavedUtterance).toHaveBeenLastCalledWith(
      expect.stringContaining('A thoughtful start.')
    );
    expect(window.speechSynthesis.speak).toHaveBeenCalledTimes(2);
  });

  test('a second press restarts: the first, still being prepared, is never spoken', async () => {
    let releaseFirst;
    createSavedUtterance.mockImplementationOnce(
      text =>
        new Promise(resolve => {
          releaseFirst = () => resolve({ text, first: true });
        })
    );
    await openCard();
    press(buttonNamed('Read steps aloud'));
    await settle();
    press(buttonNamed('Read steps aloud'));
    await settle();
    releaseFirst();
    await settle();
    expect(window.speechSynthesis.cancel).toHaveBeenCalledTimes(2);
    expect(window.speechSynthesis.speak).toHaveBeenCalledTimes(1);
    expect(window.speechSynthesis.speak.mock.calls[0][0].first).toBeUndefined();
  });

  test('Stop appears while reading and goes when it ends', async () => {
    await openCard();
    press(buttonNamed('Read steps aloud'));
    await settle();
    const stop = buttonNamed('Stop');
    expect(stop).toBeDefined();
    window.speechSynthesis.speak.mock.calls[0][0].onend();
    expect(buttonNamed('Stop')).toBeUndefined();
  });

  test('Stop takes the place of the read button that started, at least as wide', async () => {
    await openCard();
    const read = buttonNamed('Read steps aloud');
    const row = read.parentElement;
    const place = [...row.children].indexOf(read);
    Object.defineProperty(read, 'offsetWidth', { configurable: true, value: 130 });
    press(read);
    await settle();
    expect(buttonNamed('Read steps aloud')).toBeUndefined();
    expect([...row.children].indexOf(buttonNamed('Stop'))).toBe(place);
    expect(buttonNamed('Stop').style.minWidth).toBe('130px');

    // Reading another section puts the first button back and Stop in the new one's place.
    press(buttonNamed('Read feedback aloud'));
    await settle();
    expect([...row.children].indexOf(buttonNamed('Read steps aloud'))).toBe(place);
    expect(buttonNamed('Read feedback aloud')).toBeUndefined();
    press(buttonNamed('Stop'));
    expect(buttonNamed('Read feedback aloud')).toBeDefined();
    expect(buttonNamed('Stop')).toBeUndefined();
  });

  test('the status says Stopped after Stop, and Finished reading when the speech ends', async () => {
    await openCard();
    const status = () => card().querySelector('[role="status"]').textContent;
    press(buttonNamed('Read steps aloud'));
    await settle();
    press(buttonNamed('Stop'));
    expect(status()).toBe('Stopped.');
    press(buttonNamed('Read steps aloud'));
    await settle();
    window.speechSynthesis.speak.mock.calls.at(-1)[0].onend();
    expect(status()).toBe('Finished reading.');
  });
});

describe('Summarise in plain words', () => {
  test('hidden when AI is off', async () => {
    await openCard();
    expect(buttonNamed('Summarise in plain words')).toBeUndefined();
  });

  test('with AI on: shows the AI badge, sends the brief, shows the answer as text', async () => {
    getAIMode.mockResolvedValue(AI_LOCAL);
    generateWithAI.mockResolvedValue({
      text: 'Assignment Brief:\nYou write an essay.\n<img src=x onerror=alert(1)>',
    });
    await openCard();
    const badge = card().querySelector('.assist-ai-badge');
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain('Local AI');

    press(buttonNamed('Summarise in plain words'));
    await settle();
    const [prompt, mode] = generateWithAI.mock.calls[0];
    expect(prompt).toContain('Write 1500 words on a designer.');
    expect(mode).toBe(AI_LOCAL);
    // Spoken to the student, not as the lecturer, with no label of its own, in UK spelling.
    expect(prompt).toMatch(/"you"/);
    expect(prompt).toMatch(/not the lecturer/i);
    expect(prompt).toMatch(/no title, label or greeting/i);
    expect(prompt).toMatch(/UK English/);
    const steps = section('Steps');
    expect(steps.textContent).toContain('You write an essay.');
    expect(steps.textContent).not.toContain('Assignment Brief');
    expect(steps.querySelector('img')).toBeNull();
  });

  test('the prompt keeps every rule, deadline and penalty, said calmly', async () => {
    getAIMode.mockResolvedValue(AI_LOCAL);
    generateWithAI.mockResolvedValue({ text: 'ok' });
    await openCard();
    press(buttonNamed('Summarise in plain words'));
    await settle();
    const [prompt] = generateWithAI.mock.calls[0];
    expect(prompt).not.toMatch(/leave out/i);
    expect(prompt).toMatch(/keep every rule, deadline and penalty/i);
    expect(prompt).toMatch(/calm/i);
  });

  test("the prompt carries the student's profile and reading-level addenda", async () => {
    getAIMode.mockResolvedValue(AI_LOCAL);
    generateWithAI.mockResolvedValue({ text: 'ok' });
    getProfileAddendum.mockResolvedValue('\n\nAdapt the response to this learner: ADHD.');
    getReadingLevelAddendum.mockResolvedValue('\n\nWrite at reading age 12.');
    await openCard();
    press(buttonNamed('Summarise in plain words'));
    await settle();
    const [prompt] = generateWithAI.mock.calls[0];
    expect(getReadingLevelAddendum).toHaveBeenCalledWith('summary');
    expect(prompt).toContain('Adapt the response to this learner: ADHD.');
    expect(prompt).toContain('Write at reading age 12.');
    expect(prompt.indexOf('reading age 12')).toBeLessThan(prompt.indexOf('Brief:'));
  });

  test('a failed request says so and leaves the steps alone', async () => {
    getAIMode.mockResolvedValue(AI_LOCAL);
    generateWithAI.mockRejectedValue(new Error('nope'));
    await openCard();
    press(buttonNamed('Summarise in plain words'));
    await settle();
    expect(card().querySelector('[role="status"]').textContent).toMatch(/did not finish/);
    expect(section('Steps').textContent).toContain('Write 1500 words on a designer.');
  });

  test('a reading level that cannot be read says so, and asks nothing', async () => {
    getAIMode.mockResolvedValue(AI_LOCAL);
    getReadingLevelAddendum.mockRejectedValue(new Error('storage'));
    await openCard();
    press(buttonNamed('Summarise in plain words'));
    await settle();
    expect(card().querySelector('[role="status"]').textContent).toMatch(/did not finish/);
    expect(generateWithAI).not.toHaveBeenCalled();
  });
});

describe('the card on Moodle', () => {
  const MOODLE_PAGE = `
    <div id="region-main">
      <h2>Lab report</h2>
      <div data-region="activity-dates" class="activity-dates">
        <div><strong>Due:</strong> Friday, 31 October 2036, 5:00 PM</div>
      </div>
      <div class="activity-description" id="intro"><div class="no-overflow"><p>Write up the lab.</p></div></div>
      <div class="feedback"><table class="generaltable"><tbody>
        <tr><td class="cell c0">Grade</td><td class="cell c1">18.00 / 25.00</td></tr>
        <tr><td class="cell c0">Feedback comments</td><td class="cell c1"><p>Good method.</p></td></tr>
      </tbody></table></div>
    </div>`;

  beforeEach(() => {
    window.history.pushState({}, '', '/mod/assign/view.php?id=31');
    detectLms.mockReturnValue('moodle');
  });

  test('reads the page it is on, with no request', async () => {
    await thisAssignment.init();
    document.body.insertAdjacentHTML('afterbegin', MOODLE_PAGE);
    await openFromHome('This assignment');
    await settle();
    expect(getSharedCanvasClient).not.toHaveBeenCalled();
    expect(section('Steps').textContent).toContain('Write up the lab.');
    expect(section('Steps').textContent).toContain('Lab report');
    expect(section('Feedback').textContent).not.toContain('18.00 / 25.00');
    press(buttonNamed('Show my grade'));
    expect(section('Feedback').textContent).toContain('18.00 / 25.00');
    expect(section('Feedback').textContent).toContain('Your lecturer');
    expect(section('Feedback').textContent).toContain('Good method.');
  });

  test('a Moodle page that is not an assignment: not on the home', async () => {
    window.history.pushState({}, '', '/course/view.php?id=3');
    await thisAssignment.init();
    expect(await homeAbsent()).toBe(true);
  });
});

describe('cleanup()', () => {
  test('closes the card, takes it off the AssisT home and stops its own reading', async () => {
    await openCard();
    press(buttonNamed('Read steps aloud'));
    await settle();
    window.speechSynthesis.cancel.mockClear();
    thisAssignment.cleanup();
    expect(card()).toBeNull();
    expect(panelTab('thisAssignment')).toBeNull();
    expect(await homeAbsent()).toBe(true);
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
  });

  test('adds no Escape listener of its own to the page', async () => {
    const on = jest.spyOn(document, 'addEventListener');
    await openCard();
    expect(on.mock.calls.some(([type, , capture]) => type === 'keydown' && !capture)).toBe(false);
    on.mockRestore();
  });
});

describe('planning sections', () => {
  const readBlob = blob =>
    new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(blob);
    });

  const itemsOf = name => Array.from(section(name).querySelectorAll('ol li'));
  const downloadName = 'Download a calendar file (.ics)';

  test('Reading time sits under The brief', async () => {
    await openCard();
    const heading = Array.from(section('Steps').querySelectorAll('h4')).find(
      h => h.textContent === 'The brief'
    );
    expect(heading.nextElementSibling.textContent).toBe('Under a minute to read');
  });

  test('a longer brief says about how many minutes', async () => {
    const long = Array.from({ length: 5 }, () => `<p>${'word '.repeat(150)}</p>`).join('');
    client.getAssignment.mockResolvedValue({
      ok: true,
      data: { ...assignment(), description: long },
    });
    await openCard();
    expect(section('Steps').textContent).toContain('About 4 minutes to read');
  });

  test('no brief: no reading time', async () => {
    client.getAssignment.mockResolvedValue({
      ok: true,
      data: { ...assignment(), description: '' },
    });
    await openCard();
    expect(section('Steps').textContent).not.toMatch(/to read/);
  });

  test('Plan backwards lists dated steps ending on the due day', async () => {
    await openCard();
    expect(section('Plan backwards').hidden).toBe(false);
    const items = itemsOf('Plan backwards');
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items[0].textContent).toMatch(/today/i);
    expect(items[items.length - 1].textContent).toMatch(/hand it in/i);
  });

  test.each([
    ['no due date', { due_at: null }],
    ['a due date that has passed', { due_at: new Date(Date.now() - DAY).toISOString() }],
  ])('Plan backwards is hidden for %s', async (_name, over) => {
    client.getAssignment.mockResolvedValue({ ok: true, data: { ...assignment(), ...over } });
    await openCard();
    expect(section('Plan backwards').hidden).toBe(true);
  });

  test('a quiz title gets quiz wording', async () => {
    client.getAssignment.mockResolvedValue({
      ok: true,
      data: {
        ...assignment(),
        name: 'Week 3 quiz',
        due_at: new Date(Date.now() + 14 * DAY).toISOString(),
      },
    });
    await openCard();
    expect(section('Plan backwards').textContent).toMatch(/quiz/i);
  });

  describe('Download a calendar file (.ics)', () => {
    let clicks;
    beforeEach(() => {
      clicks = [];
      URL.createObjectURL = jest.fn(() => 'blob:assist-test');
      URL.revokeObjectURL = jest.fn();
      jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() {
        clicks.push({ download: this.download, href: this.href });
      });
    });
    afterEach(() => {
      jest.restoreAllMocks();
      delete URL.createObjectURL;
      delete URL.revokeObjectURL;
    });

    test('says what it will do, downloads a text/calendar blob, then revokes the URL', async () => {
      await openCard();
      const button = buttonNamed(downloadName);
      expect(button).toBeDefined();
      expect(section('Plan backwards').contains(button)).toBe(true);
      press(button);
      await settle();

      expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
      const blob = URL.createObjectURL.mock.calls[0][0];
      expect(blob.type).toMatch(/^text\/calendar/);
      const ics = await readBlob(blob);
      expect(ics).toContain('BEGIN:VCALENDAR\r\n');
      expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(itemsOf('Plan backwards').length);
      expect(ics).toContain('Design history essay');
      expect(ics).toMatch(/UID:[^\r\n]+@/);

      expect(clicks).toEqual([
        { download: 'design-history-essay-plan.ics', href: 'blob:assist-test' },
      ]);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:assist-test');
      expect(document.querySelector('a[download]')).toBeNull();
      await settle();
      expect(card().querySelector('[role="status"]').textContent).toMatch(/calendar file/i);
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    test('works from the keyboard', async () => {
      await openCard();
      buttonNamed(downloadName).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
      await settle();
      expect(clicks).toHaveLength(1);
    });

    test('the same plan gives the same UIDs each time', async () => {
      await openCard();
      press(buttonNamed(downloadName));
      press(buttonNamed(downloadName));
      const uids = await Promise.all(
        URL.createObjectURL.mock.calls.map(async ([blob]) =>
          (await readBlob(blob)).match(/UID:[^\r\n]+/g)
        )
      );
      expect(uids[0]).toEqual(uids[1]);
      expect(new Set(uids[0]).size).toBe(uids[0].length);
    });
  });

  test('Before you submit lists what the brief asks for as a tick-list kept in memory only', async () => {
    await openCard();
    const submit = section('Before you submit');
    expect(submit.hidden).toBe(false);
    const boxes = submit.querySelectorAll('input[type="checkbox"]');
    const labels = Array.from(boxes).map(b => b.closest('label').textContent);
    expect(labels).toEqual(['About 1,500 words', 'Use at least 3 sources']);
    expect(submit.textContent).toMatch(/3 days left/);

    boxes[0].click();
    await settle();
    expect(boxes[0].checked).toBe(true);
    expect(card().querySelector('[role="status"]').textContent).toMatch(/1 of 2/);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  test('Before you submit follows the rubric ticks', async () => {
    await openCard();
    const submit = section('Before you submit');
    expect(submit.textContent).toMatch(/0 of 2 marking points ticked/);
    section('Steps').querySelectorAll('ul input[type="checkbox"]')[0].click();
    expect(submit.textContent).toMatch(/1 of 2 marking points ticked/);
  });

  test('Before you submit hides when the brief names nothing and there is no rubric', async () => {
    client.getAssignment.mockResolvedValue({
      ok: true,
      data: { ...assignment(), description: '<p>Be creative.</p>', rubric: [] },
    });
    await openCard();
    expect(section('Before you submit').hidden).toBe(true);
  });

  describe('file types Canvas states', () => {
    const withTypes = (description, extensions) => ({
      ok: true,
      data: { ...assignment(), description, rubric: [], allowed_extensions: extensions },
    });
    const labelsOf = () =>
      Array.from(section('Before you submit').querySelectorAll('input[type="checkbox"]')).map(
        b => b.closest('label').textContent
      );

    test('a brief that names no requirement still shows Hand in as the types Canvas allows', async () => {
      client.getAssignment.mockResolvedValue(
        withTypes('<p>Be creative.</p>', ['jpg', 'pdf', 'mp4'])
      );
      await openCard();
      expect(section('Before you submit').hidden).toBe(false);
      expect(labelsOf()).toEqual(['Hand in as jpg, pdf or mp4']);
    });

    test('one allowed type reads Hand in as pdf', async () => {
      client.getAssignment.mockResolvedValue(withTypes('<p>Be creative.</p>', ['pdf']));
      await openCard();
      expect(labelsOf()).toEqual(['Hand in as pdf']);
    });

    test('a file type already found in the brief is not listed twice', async () => {
      client.getAssignment.mockResolvedValue(
        withTypes('<p>Submit your report as a PDF.</p>', ['pdf'])
      );
      await openCard();
      const labels = labelsOf();
      expect(labels).toHaveLength(1);
      expect(labels[0]).toMatch(/pdf/i);
      expect(labels[0]).not.toMatch(/Hand in as/);
    });

    test('the other requirements keep their place beside it', async () => {
      client.getAssignment.mockResolvedValue(
        withTypes('<p>Write 1500 words.</p>', ['docx', 'pdf'])
      );
      await openCard();
      expect(labelsOf()).toEqual(['About 1,500 words', 'Hand in as docx or pdf']);
    });

    test('reading the checklist aloud includes it', async () => {
      client.getAssignment.mockResolvedValue(withTypes('<p>Be creative.</p>', ['jpg', 'pdf']));
      await openCard();
      press(buttonNamed('Read checklist aloud'));
      await settle();
      expect(createSavedUtterance.mock.calls.at(-1)[0]).toContain('Hand in as jpg or pdf.');
    });
  });

  test('Before you submit shows the rubric count even when the brief names no requirements', async () => {
    client.getAssignment.mockResolvedValue({
      ok: true,
      data: { ...assignment(), description: '<p>Be creative.</p>' },
    });
    await openCard();
    const submit = section('Before you submit');
    expect(submit.hidden).toBe(false);
    expect(submit.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect(submit.textContent).toMatch(/0 of 2 marking points ticked/);
  });

  test('each new section reads aloud through the saved voice', async () => {
    await openCard();
    press(buttonNamed('Read plan aloud'));
    await settle();
    expect(createSavedUtterance).toHaveBeenLastCalledWith(
      expect.stringMatching(/Plan backwards.*hand it in/s)
    );
    press(buttonNamed('Read checklist aloud'));
    await settle();
    expect(createSavedUtterance).toHaveBeenLastCalledWith(
      expect.stringContaining('About 1,500 words')
    );
  });

  test('the new sections use no em dashes and no shame words', async () => {
    await openCard();
    for (const name of ['Plan backwards', 'Before you submit']) {
      expect(section(name).textContent).not.toMatch(/—/);
      expect(section(name).textContent).not.toMatch(SHAME);
    }
  });
});

describe('outline and ask sections', () => {
  test('sit after Before you submit and before Feedback, outline first', async () => {
    await openCard();
    const names = Array.from(card().querySelectorAll('section h3')).map(h => h.textContent);
    expect(names.slice(-3)).toEqual(['Make an outline', 'Ask your lecturer', 'Feedback']);
  });

  test('with AI off the AI buttons are absent; with AI on they appear', async () => {
    await openCard();
    expect(buttonNamed('Make a fuller outline')).toBeUndefined();
    thisAssignment.cleanup();

    getAIMode.mockResolvedValue(AI_LOCAL);
    await openCard();
    await settle();
    expect(buttonNamed('Make a fuller outline')).toBeDefined();
    expect(getAIMode).toHaveBeenCalledWith('thisAssignment');
  });

  test('closing the card runs both cleanups', async () => {
    await openCard();
    thisAssignment.cleanup();
    expect(card()).toBeNull();
    expect(document.querySelector('h3')).toBeNull();
  });
});

describe('feedback library save', () => {
  test('saves the lecturer feedback once the detail loads, keyed to the Canvas assignment', async () => {
    await openCard();
    expect(saveFeedback).toHaveBeenCalledTimes(1);
    const entry = saveFeedback.mock.calls[0][0];
    expect(entry.key).toBe(`${window.location.origin}|canvas|22`);
    expect(entry.url).toBe(window.location.href);
    expect(entry.comments.map(c => c.author)).not.toContain('You');
  });

  test('names the course read from the breadcrumbs in the saved entry and the lecturer draft', async () => {
    document.body.innerHTML = `<nav id="breadcrumbs" aria-label="breadcrumbs"><ul>
      <li class="home"><a href="/">Home</a></li>
      <li><a href="/courses/7">ART101: History of Design</a></li></ul></nav>`;
    await openCard();
    expect(saveFeedback.mock.calls[0][0].courseName).toBe('ART101: History of Design');
    expect(section('Ask your lecturer').querySelector('textarea').value).toContain(
      'in ART101: History of Design'
    );
  });

  describe('the course name from Canvas', () => {
    const crumbs = `<nav id="breadcrumbs" aria-label="breadcrumbs"><ul>
      <li class="home"><a href="/">Home</a></li>
      <li><a href="/courses/7">Y2T2-MID</a></li></ul></nav>`;

    test('is read through the same client and signal as the assignment, and named in the draft and the saved entry', async () => {
      document.body.innerHTML = crumbs;
      client.getCourse.mockResolvedValue({
        ok: true,
        data: { id: 7, name: 'Y2 T2 Moving Image Design', course_code: 'Y2T2-MID' },
      });
      await openCard();
      const assignmentCall = client.getAssignment.mock.calls[0][0];
      expect(client.getCourse).toHaveBeenCalledWith(
        expect.objectContaining({ courseId: '7', signal: assignmentCall.signal })
      );
      expect(saveFeedback.mock.calls[0][0].courseName).toBe('Y2 T2 Moving Image Design');
      const draft = section('Ask your lecturer').querySelector('textarea').value;
      expect(draft).toContain('in Y2 T2 Moving Image Design');
      expect(draft).not.toContain('Y2T2-MID');
    });

    test('a failed course read leaves the card working and falls back to the breadcrumb', async () => {
      document.body.innerHTML = crumbs;
      client.getCourse.mockResolvedValue({ ok: false, reason: 'forbidden' });
      await openCard();
      expect(section('Steps').textContent).toContain('Design history essay');
      expect(saveFeedback.mock.calls[0][0].courseName).toBe('Y2T2-MID');
      expect(section('Ask your lecturer').querySelector('textarea').value).toContain('in Y2T2-MID');
    });

    test('a course read that rejects does not fail the card either', async () => {
      client.getCourse.mockRejectedValue(new Error('boom'));
      await openCard();
      expect(section('Steps').textContent).toContain('Design history essay');
    });
  });

  test('no course on the page: the entry has no course name', async () => {
    await openCard();
    expect(saveFeedback.mock.calls[0][0].courseName).toBe('');
  });

  test('nothing to keep: no save', async () => {
    client.getOwnSubmission.mockResolvedValue({ ok: true, data: emptySubmission() });
    await openCard();
    expect(saveFeedback).not.toHaveBeenCalled();
  });

  test('a failed save is swallowed and the card still renders', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    saveFeedback.mockRejectedValue(new Error('storage gone'));
    await openCard();
    expect(section('Feedback').textContent).toMatch(/A thoughtful start/);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  test('the card never asks the device question itself', async () => {
    await openCard();
    expect(card().textContent).not.toMatch(/your own device|shared computer|this device/i);
  });
});

describe('submitted state', () => {
  test('says so plainly once handed in', async () => {
    client.getOwnSubmission.mockResolvedValue({
      ok: true,
      data: { ...submission(), workflow_state: 'submitted', submitted_at: '2026-10-20T10:00:00Z' },
    });
    await openCard();
    expect(section('Before you submit').textContent).toContain("You've handed this in.");
  });

  test('says nothing when unknown or not yet submitted', async () => {
    await openCard();
    expect(section('Before you submit').textContent).not.toContain('handed this in');
    thisAssignment.cleanup();
    client.getOwnSubmission.mockResolvedValue({
      ok: true,
      data: { ...submission(), workflow_state: 'unsubmitted', submitted_at: null },
    });
    await openCard();
    expect(section('Before you submit').textContent).not.toContain('handed this in');
  });
});
