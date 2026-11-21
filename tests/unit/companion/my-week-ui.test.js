/**
 * @jest-environment jsdom
 *
 * Unit tests for my-week-ui.js: the "My week" card on LMS pages (Canvas, Moodle, Brightspace,
 * Google Classroom, Blackboard Ultra). Buttons use attachAccessibleHandler, which acts on click
 * and on Enter/Space.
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

jest.mock('../../../src/adapters/moodle-api.js', () => ({
  createMoodleClient: jest.fn(),
}));

jest.mock('../../../src/adapters/brightspace-api.js', () => ({
  createBrightspaceClient: jest.fn(),
}));

jest.mock('../../../src/adapters/classroom-study-items.js', () => ({
  classroomTodoView: jest.fn(),
  parseClassroomTodo: jest.fn(),
}));

jest.mock('../../../src/utils/speech-voice.js', () => ({
  createSavedUtterance: jest.fn(),
}));

const { isCompanionEnabled } = require('../../../src/features/companion/companion-settings.js');
const { detectLms } = require('../../../src/adapters/lms-detect.js');
const { getSharedCanvasClient } = require('../../../src/adapters/canvas-api.js');
const { createMoodleClient } = require('../../../src/adapters/moodle-api.js');
const { createBrightspaceClient } = require('../../../src/adapters/brightspace-api.js');
const {
  classroomTodoView,
  parseClassroomTodo,
} = require('../../../src/adapters/classroom-study-items.js');
const { createSavedUtterance } = require('../../../src/utils/speech-voice.js');
const myWeek = require('../../../src/features/companion/my-week-ui.js');
const {
  homeAbsent,
  homeToggle,
  homeMenuItem,
  homeOffers,
  homePanel,
  openFromHome,
  panelCard,
  panelTab,
} = require('./lms-home-helpers.js');

const CARD_ID = 'assist-companion-my-week';
const DAY = 24 * 60 * 60 * 1000;
const SHAME = /overdue|\blate\b|missed|failed|\bfail\b|urgent|alarm/i;

const iso = offsetMs => new Date(Date.now() + offsetMs).toISOString();

function planner(id, title, offsetMs, extra = {}) {
  return {
    plannable_id: id,
    plannable_type: 'assignment',
    course_id: 7,
    context_name: 'Art History',
    html_url: `${window.location.origin}/courses/7/assignments/${id}`,
    plannable: { title, due_at: iso(offsetMs) },
    submissions: false,
    ...extra,
  };
}

function missing(id, name, offsetMs) {
  return {
    id,
    name,
    course_id: 8,
    course: { name: 'Studio Practice' },
    due_at: iso(offsetMs),
    html_url: `${window.location.origin}/courses/8/assignments/${id}`,
  };
}

// One object for the whole file, standing in for the content script's shared Canvas client; the
// methods are swapped in beforeEach rather than the object.
const client = {};

function press(el) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

async function settle() {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
}

const card = () => document.getElementById(CARD_ID);
const buttonNamed = text =>
  Array.from(card().querySelectorAll('button')).find(b => b.textContent.includes(text));

const closeButton = () => card().querySelector('.assist-companion-card__close');

async function openCard() {
  await myWeek.init();
  await openFromHome('My week');
  await settle();
}

beforeEach(() => {
  client.getPlannerItems = jest.fn().mockResolvedValue({ ok: true, data: [] });
  client.getMissingSubmissions = jest.fn().mockResolvedValue({ ok: true, data: [] });
  client.forgetSignedOut = jest.fn();
  client.observeRequests = jest.fn(() => () => {});
  getSharedCanvasClient.mockReturnValue(client);
  isCompanionEnabled.mockResolvedValue(true);
  detectLms.mockReturnValue('canvas');
  createSavedUtterance.mockResolvedValue({ spoken: true });
  window.speechSynthesis = { cancel: jest.fn(), speak: jest.fn() };
  document.body.innerHTML = '';
});

afterEach(() => {
  myWeek.cleanup();
  delete window.speechSynthesis;
});

describe('init()', () => {
  test('puts My week on the AssisT home of a Canvas page, with no chip, and makes no request', async () => {
    await myWeek.init();
    expect(await homeOffers('My week')).toBe(true);
    expect(document.getElementById('assist-companion-my-week-toggle')).toBeNull();
    expect(document.getElementById('assist-companion-dock')).toBeNull();
    expect(getSharedCanvasClient).not.toHaveBeenCalled();
    expect(client.getPlannerItems).not.toHaveBeenCalled();
    expect(client.getMissingSubmissions).not.toHaveBeenCalled();
  });

  test('switched off: nothing on the page, no request', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    await myWeek.init();
    expect(await homeAbsent()).toBe(true);
    expect(client.getPlannerItems).not.toHaveBeenCalled();
  });

  test('not an LMS page: nothing on the page', async () => {
    detectLms.mockReturnValue(null);
    await myWeek.init();
    expect(await homeAbsent()).toBe(true);
  });

  test('the menu item and the card carry no long dashes in what they say', async () => {
    await openCard();
    expect(panelTab('myWeek').textContent).not.toMatch(/[—–]/);
    expect(card().getAttribute('aria-label')).not.toMatch(/[—–]/);
    expect(card().getAttribute('aria-label')).toMatch(/my week/i);
  });

  test('is idempotent', async () => {
    await myWeek.init();
    await myWeek.init();
    await homeMenuItem('My week');
    const items = [...document.querySelectorAll('#assist-lms-home-menu button')].filter(
      btn => btn.textContent === 'My week'
    );
    expect(items).toHaveLength(1);
  });
});

describe('opening the card', () => {
  test('fetches only when opened, a two-week window each way, and moves focus to the card', async () => {
    await myWeek.init();
    expect(client.getPlannerItems).not.toHaveBeenCalled();
    await openFromHome('My week');
    await settle();

    expect(client.getPlannerItems).toHaveBeenCalledTimes(1);
    expect(client.getMissingSubmissions).toHaveBeenCalledTimes(1);
    const { start, end } = client.getPlannerItems.mock.calls[0][0];
    expect(Date.parse(end) - Date.parse(start)).toBeGreaterThan(27 * DAY);
    expect(Date.parse(end) - Date.parse(start)).toBeLessThan(29 * DAY);
    expect(homePanel().contains(card())).toBe(true);
    expect(card().classList.contains('assist-companion-card--floating')).toBe(false);
    expect(document.activeElement).toBe(panelCard('myWeek'));
  });

  test('opens from the keyboard (Enter on the menu item)', async () => {
    await myWeek.init();
    (await homeMenuItem('My week')).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    await settle();
    expect(card()).not.toBeNull();
  });

  test('opening it again selects its tab and keeps the card as it is', async () => {
    await openCard();
    const first = card();
    panelCard('myWeek').blur();
    await openFromHome('My week');
    await settle();
    expect(card()).toBe(first);
    expect(client.getPlannerItems).toHaveBeenCalledTimes(1);
    expect(panelTab('myWeek').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(panelCard('myWeek'));
  });

  test('its own close removes the card and returns focus to the AssisT button', async () => {
    await openCard();
    closeButton().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    await settle();
    expect(card()).toBeNull();
    expect(homePanel()).toBeNull();
    expect(document.activeElement).toBe(homeToggle());
  });

  test('Escape in the panel closes the card and returns focus to the AssisT button', async () => {
    await openCard();
    expect(card()).not.toBeNull();
    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(homeToggle());
  });

  test('Escape outside the panel leaves the card open', async () => {
    await openCard();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(card()).not.toBeNull();
  });

  test('Refresh fetches again, by keyboard', async () => {
    await openCard();
    buttonNamed('Refresh').dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    );
    await settle();
    expect(client.getPlannerItems).toHaveBeenCalledTimes(2);
  });

  test('a loading message is announced on the frame after the live region is in the page', async () => {
    const frames = [];
    const realFrame = window.requestAnimationFrame;
    window.requestAnimationFrame = callback => frames.push(callback);
    try {
      let release;
      client.getPlannerItems.mockReturnValue(new Promise(resolve => (release = resolve)));
      await openCard();
      const status = card().querySelector('[role="status"]');
      expect(status.getAttribute('aria-live')).toBe('polite');
      // Text written in the same task the region is inserted is often not announced.
      expect(status.textContent).toBe('');

      frames.splice(0).forEach(callback => callback());
      expect(status.textContent).toMatch(/looking/i);

      release({ ok: true, data: [] });
      await settle();
      expect(status.textContent).not.toMatch(/looking/i);
    } finally {
      window.requestAnimationFrame = realFrame;
    }
  });

  test('a fast answer is not overwritten by a late loading message', async () => {
    const frames = [];
    const realFrame = window.requestAnimationFrame;
    window.requestAnimationFrame = callback => frames.push(callback);
    try {
      await openCard();
      frames.splice(0).forEach(callback => callback());
      expect(card().querySelector('[role="status"]').textContent).toMatch(/nothing due/i);
    } finally {
      window.requestAnimationFrame = realFrame;
    }
  });
});

describe('load on Canvas', () => {
  const never = () => new Promise(() => {});

  test('Refresh while a load is out does nothing', async () => {
    client.getPlannerItems.mockImplementation(never);
    client.getMissingSubmissions.mockImplementation(never);
    await openCard();
    press(buttonNamed('Refresh'));
    press(buttonNamed('Refresh'));
    await settle();
    expect(client.getPlannerItems).toHaveBeenCalledTimes(1);
    expect(client.getMissingSubmissions).toHaveBeenCalledTimes(1);
  });

  test('reads through the shared Canvas client, observed only while it loads', async () => {
    const stop = jest.fn();
    client.observeRequests.mockReturnValue(stop);
    await openCard();
    expect(getSharedCanvasClient).toHaveBeenCalled();
    expect(client.getPlannerItems).toHaveBeenCalledTimes(1);
    expect(client.observeRequests).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test('opening and Refresh each forget an earlier signed-out answer before asking', async () => {
    client.getPlannerItems.mockResolvedValueOnce({ ok: false, reason: 'signed-out' });
    await openCard();
    expect(card().querySelector('[role="status"]').textContent).toMatch(/signed out of Canvas/);
    expect(client.forgetSignedOut.mock.invocationCallOrder[0]).toBeLessThan(
      client.getPlannerItems.mock.invocationCallOrder[0]
    );
    press(buttonNamed('Refresh'));
    await settle();
    expect(client.forgetSignedOut).toHaveBeenCalledTimes(2);
    expect(card().querySelector('[role="status"]').textContent).not.toMatch(/signed out/);
  });

  test.each([
    ['closing the card', () => press(closeButton())],
    [
      'closing the AssisT panel',
      () =>
        panelTab('myWeek').dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        ),
    ],
    ['cleanup (switch-off or navigation)', () => myWeek.cleanup()],
  ])('%s cancels the load in flight', async (_name, close) => {
    client.getPlannerItems.mockImplementation(never);
    client.getMissingSubmissions.mockImplementation(never);
    await openCard();
    const plannerSignal = client.getPlannerItems.mock.calls[0][0].signal;
    const missingSignal = client.getMissingSubmissions.mock.calls[0][0].signal;
    expect(plannerSignal.aborted).toBe(false);
    expect(missingSignal).toBe(plannerSignal);

    close();
    expect(plannerSignal.aborted).toBe(true);
  });

  test('reopening after a cancelled load starts a fresh one', async () => {
    client.getPlannerItems.mockImplementation(never);
    await openCard();
    press(closeButton());
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    await openFromHome('My week');
    await settle();
    expect(client.getPlannerItems).toHaveBeenCalledTimes(2);
    expect(card().textContent).toContain('Essay');
  });
});

describe('the list', () => {
  test('groups due and missing work into calm buckets with headings and lists', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [
        planner(1, 'Essay draft', 2 * 60 * 60 * 1000),
        planner(2, 'Reading log', 4 * DAY),
        planner(3, 'Sketchbook', 10 * DAY),
      ],
    });
    client.getMissingSubmissions.mockResolvedValue({
      ok: true,
      data: [missing(9, 'Portfolio plan', -3 * DAY)],
    });
    await openCard();

    const headings = Array.from(card().querySelectorAll('h3')).map(h => h.textContent);
    expect(headings).toContain('Ready when you are');
    expect(headings).toContain('Next week');
    const text = card().textContent;
    expect(text).toContain('Essay draft');
    expect(text).toContain('Portfolio plan');
    expect(text).toContain('Studio Practice');
    expect(text).toContain('Art History');
    expect(card().querySelectorAll('ul li').length).toBe(4);
    const ready = Array.from(card().querySelectorAll('section')).find(
      s => s.querySelector('h3')?.textContent === 'Ready when you are'
    );
    expect(ready.textContent).toContain('Portfolio plan');
    expect(ready.textContent).toMatch(/ready when you are/i);
    expect(card().textContent).not.toMatch(/[—–]/);
  });

  test('an item both planned and missing appears once', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [planner(9, 'Portfolio plan', -DAY)],
    });
    client.getMissingSubmissions.mockResolvedValue({
      ok: true,
      data: [missing(9, 'Portfolio plan', -DAY)],
    });
    await openCard();
    expect(card().querySelectorAll('li')).toHaveLength(1);
  });

  test('submitted work says so; submitted work in the past is not listed as to do', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [
        planner(1, 'Handed in already', 2 * DAY, { submissions: { submitted: true } }),
        planner(2, 'Old and done', -5 * DAY, { submissions: { submitted: true } }),
      ],
    });
    await openCard();
    expect(card().textContent).toMatch(/Handed in already/);
    expect(card().textContent).toMatch(/Submitted/);
    expect(card().textContent).not.toMatch(/Old and done/);
  });

  test('past events and notes, and work marked done, are not waiting for the student', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [
        planner(1, 'Old lecture', -2 * DAY, {
          plannable_type: 'calendar_event',
          plannable: { title: 'Old lecture', start_at: iso(-2 * DAY), due_at: iso(-2 * DAY) },
        }),
        planner(2, 'Old reminder', -2 * DAY, {
          plannable_type: 'planner_note',
          plannable: { title: 'Old reminder', todo_date: iso(-2 * DAY) },
        }),
        planner(3, 'Done by hand', -2 * DAY, { planner_override: { marked_complete: true } }),
        planner(4, 'Still waiting', -2 * DAY),
        planner(5, 'Next crit', 3 * DAY, {
          plannable_type: 'calendar_event',
          plannable: { title: 'Next crit', due_at: iso(3 * DAY) },
        }),
      ],
    });
    await openCard();
    const text = card().textContent;
    expect(text).not.toContain('Old lecture');
    expect(text).not.toContain('Old reminder');
    expect(text).not.toContain('Done by hand');
    expect(text).toContain('Still waiting');
    expect(text).toContain('Next crit');
  });

  test('upcoming work marked done says so', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [planner(1, 'Ticked off', 2 * DAY, { planner_override: { marked_complete: true } })],
    });
    await openCard();
    expect(card().textContent).toContain('Ticked off');
    expect(card().textContent).toMatch(/marked done/i);
  });

  test('a missing classic quiz in both lists appears once', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [
        planner(77, 'Colour quiz', -DAY, {
          plannable_type: 'quiz',
          plannable: { title: 'Colour quiz', due_at: iso(-DAY) },
        }),
      ],
    });
    client.getMissingSubmissions.mockResolvedValue({
      ok: true,
      data: [{ ...missing(9001, 'Colour quiz', -DAY), quiz_id: 77 }],
    });
    await openCard();
    expect(card().querySelectorAll('li')).toHaveLength(1);
  });

  test('links only to same-origin assignments', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [
        planner(1, 'Local one', DAY),
        planner(2, 'Elsewhere', DAY, { html_url: 'https://evil.example/phish' }),
        planner(3, 'Script', DAY, { html_url: 'javascript:alert(1)' }),
      ],
    });
    await openCard();
    const links = Array.from(card().querySelectorAll('a'));
    expect(links).toHaveLength(1);
    expect(links[0].textContent).toBe('Local one');
    expect(new URL(links[0].href).origin).toBe(window.location.origin);
    expect(card().textContent).toContain('Elsewhere');
  });

  test('page text is never rendered as markup', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [planner(1, '<img src=x onerror=alert(1)>', DAY, { context_name: '<b>bold</b>' })],
    });
    await openCard();
    expect(card().querySelector('img')).toBeNull();
    expect(card().querySelector('b')).toBeNull();
    expect(card().textContent).toContain('<img src=x onerror=alert(1)>');
  });

  test('no shame words anywhere in a full list', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [planner(1, 'A', -4 * DAY), planner(2, 'B', 0), planner(3, 'C', DAY)],
    });
    client.getMissingSubmissions.mockResolvedValue({ ok: true, data: [missing(5, 'D', -9 * DAY)] });
    await openCard();
    expect(card().textContent).not.toMatch(SHAME);
    expect(card().getAttribute('aria-label')).not.toMatch(SHAME);
  });
});

describe('states, each plain and kind', () => {
  const cases = [
    ['signed out', { ok: false, reason: 'signed-out' }, /sign(ed)? in|signed out/i],
    ['offline', { ok: false, reason: 'offline' }, /offline|connection/i],
    ['rate limited', { ok: false, reason: 'rate-limited' }, /slow down|wait/i],
    ['error', { ok: false, reason: 'error' }, /something went wrong|try again/i],
    ['forbidden', { ok: false, reason: 'forbidden' }, /try again|permission|couldn/i],
  ];
  test.each(cases)('%s', async (_name, result, expected) => {
    client.getPlannerItems.mockResolvedValue(result);
    await openCard();
    const text = card().querySelector('[role="status"]').textContent;
    expect(text).toMatch(expected);
    expect(text).not.toMatch(SHAME);
    expect(card().querySelectorAll('li')).toHaveLength(0);
  });

  test('nothing due', async () => {
    await openCard();
    const text = card().querySelector('[role="status"]').textContent;
    expect(text).toMatch(/nothing due/i);
    expect(text).not.toMatch(SHAME);
  });

  test('a failed missing-work request still shows what did load, and says so kindly', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    client.getMissingSubmissions.mockResolvedValue({ ok: false, reason: 'offline' });
    await openCard();
    expect(card().textContent).toContain('Essay');
    expect(card().querySelector('[role="status"]').textContent).not.toMatch(SHAME);
  });
});

describe('read aloud', () => {
  test('speaks the list with the saved voice settings, by keyboard', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay draft', DAY)] });
    await openCard();
    buttonNamed('Read aloud').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    await settle();
    expect(createSavedUtterance).toHaveBeenCalledTimes(1);
    const spoken = createSavedUtterance.mock.calls[0][0];
    expect(spoken).toContain('Essay draft');
    expect(spoken).toContain('Art History');
    expect(spoken).not.toMatch(SHAME);
    expect(window.speechSynthesis.speak).toHaveBeenCalledWith(
      expect.objectContaining({ spoken: true })
    );
  });

  test('with nothing to read it says so instead of going silent', async () => {
    await openCard();
    press(buttonNamed('Read aloud'));
    await settle();
    expect(window.speechSynthesis.speak).not.toHaveBeenCalled();
    expect(card().querySelector('[role="status"]').textContent).toMatch(/nothing/i);
  });

  test('Read aloud carries no emoji glyph, so the label carries the meaning', async () => {
    await openCard();
    expect(buttonNamed('Read aloud').textContent).toBe('Read aloud');
  });

  test('Stop is absent until reading starts, then cancels speech', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    await openCard();
    expect(buttonNamed('Stop')).toBeUndefined();
    press(buttonNamed('Read aloud'));
    await settle();
    expect(buttonNamed('Stop')).toBeDefined();
    window.speechSynthesis.cancel.mockClear();
    press(buttonNamed('Stop'));
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
  });

  test('stopping while Stop has focus moves focus to Read aloud', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    await openCard();
    press(buttonNamed('Read aloud'));
    await settle();
    buttonNamed('Stop').focus();
    press(buttonNamed('Stop'));
    expect(buttonNamed('Stop')).toBeUndefined();
    expect(document.activeElement).toBe(buttonNamed('Read aloud'));
  });

  test('Stop goes away when the speech ends on its own', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    const utterance = {};
    createSavedUtterance.mockResolvedValue(utterance);
    await openCard();
    press(buttonNamed('Read aloud'));
    await settle();
    expect(buttonNamed('Stop')).toBeDefined();
    utterance.onend();
    expect(buttonNamed('Stop')).toBeUndefined();
  });

  test('pressing Read aloud twice reads the week once, and Stop stays until that reading ends', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    const utterances = [];
    createSavedUtterance.mockImplementation(async () => {
      const utterance = {};
      utterances.push(utterance);
      return utterance;
    });
    await openCard();
    press(buttonNamed('Read aloud'));
    press(buttonNamed('Read aloud'));
    await settle();
    expect(window.speechSynthesis.speak).toHaveBeenCalledTimes(1);
    expect(buttonNamed('Stop')).toBeDefined();

    window.speechSynthesis.cancel.mockClear();
    press(buttonNamed('Stop'));
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
    expect(buttonNamed('Stop')).toBeUndefined();
  });

  test('closing the card while the voice is still being prepared means nothing is spoken', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    let ready;
    createSavedUtterance.mockReturnValue(new Promise(resolve => (ready = resolve)));
    await openCard();
    press(buttonNamed('Read aloud'));
    await settle();
    press(closeButton());
    ready({});
    await settle();
    expect(window.speechSynthesis.speak).not.toHaveBeenCalled();
  });

  test('closing the card stops its own reading, and only that', async () => {
    await openCard();
    myWeek.cleanup();
    expect(window.speechSynthesis.cancel).not.toHaveBeenCalled();

    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    await openCard();
    press(buttonNamed('Read aloud'));
    await settle();
    window.speechSynthesis.cancel.mockClear();
    myWeek.cleanup();
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
  });

  test('Stop takes the place of Read aloud, at least as wide, so nothing after it moves', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    await openCard();
    const read = buttonNamed('Read aloud');
    const row = read.parentElement;
    const place = [...row.children].indexOf(read);
    Object.defineProperty(read, 'offsetWidth', { configurable: true, value: 96 });
    press(read);
    await settle();
    expect(buttonNamed('Read aloud')).toBeUndefined();
    expect([...row.children].indexOf(buttonNamed('Stop'))).toBe(place);
    expect(buttonNamed('Stop').style.minWidth).toBe('96px');
    press(buttonNamed('Stop'));
    expect([...row.children].indexOf(buttonNamed('Read aloud'))).toBe(place);
  });

  test('the status says Stopped after Stop, and Finished reading when the speech ends', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    const utterance = {};
    createSavedUtterance.mockResolvedValue(utterance);
    await openCard();
    const status = () => card().querySelector('[role="status"]').textContent;
    press(buttonNamed('Read aloud'));
    await settle();
    press(buttonNamed('Stop'));
    expect(status()).toBe('Stopped.');
    press(buttonNamed('Read aloud'));
    await settle();
    utterance.onend();
    expect(status()).toBe('Finished reading.');
  });
});

describe('on Moodle', () => {
  const moodle = {};
  const event = (id, name, offsetMs, extra = {}) => ({
    id,
    name: `${name} is due`,
    activityname: name,
    modulename: 'assign',
    course: { id: 3, fullname: 'Biology' },
    timesort: Math.floor((Date.now() + offsetMs) / 1000),
    action: { url: `${window.location.origin}/mod/assign/view.php?id=${id}` },
    ...extra,
  });

  beforeEach(() => {
    detectLms.mockReturnValue('moodle');
    moodle.getActionEvents = jest.fn().mockResolvedValue({ ok: true, data: [] });
    createMoodleClient.mockReturnValue(moodle);
  });

  test('reads the timeline through the Moodle client, cancellable, and never Canvas', async () => {
    moodle.getActionEvents.mockResolvedValue({
      ok: true,
      data: [event(1, 'Lab report', 2 * DAY), event(2, 'Reflection', -DAY, { overdue: true })],
    });
    await openCard();
    expect(moodle.getActionEvents).toHaveBeenCalledTimes(1);
    expect(moodle.getActionEvents.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
    expect(getSharedCanvasClient).not.toHaveBeenCalled();
    const text = card().textContent;
    expect(text).toContain('Lab report');
    expect(text).toContain('Biology');
    expect(text).toContain('Reflection');
    expect(text).toContain('Ready when you are');
    expect(text).not.toMatch(SHAME);
    // The timeline carries no announcements, so the group never appears.
    expect(text).not.toContain('From your lecturers');
    expect(card().querySelector('[role="status"]').textContent).toMatch(/2 items/);
  });

  test('on a course page, that course comes first', async () => {
    moodle.getActionEvents.mockResolvedValue({
      ok: true,
      data: [
        event(1, 'Lab report', DAY),
        event(2, 'Titration', DAY, { course: { id: 4, fullname: 'Chemistry' } }),
      ],
    });
    window.history.pushState({}, '', '/course/view.php?id=4');
    try {
      await openCard();
      const h3s = Array.from(card().querySelectorAll('h3')).map(h => h.textContent);
      expect(h3s).toEqual(['Chemistry', 'Your other courses']);
      const [here, others] = Array.from(card().querySelectorAll('section')).filter(s =>
        s.querySelector(':scope > h3')
      );
      expect(here.textContent).toContain('Titration');
      expect(others.textContent).toContain('Lab report');
    } finally {
      window.history.pushState({}, '', '/');
    }
  });

  test('says Moodle, not Canvas, when the student is signed out', async () => {
    moodle.getActionEvents.mockResolvedValue({ ok: false, reason: 'signed-out' });
    await openCard();
    const text = card().querySelector('[role="status"]').textContent;
    expect(text).toMatch(/signed out of Moodle/);
    expect(text).not.toMatch(/Canvas/);
  });

  test('closing the card cancels the Moodle load', async () => {
    moodle.getActionEvents.mockImplementation(() => new Promise(() => {}));
    await openCard();
    const { signal } = moodle.getActionEvents.mock.calls[0][0];
    press(closeButton());
    expect(signal.aborted).toBe(true);
  });
});

describe('on Brightspace', () => {
  const brightspace = {};
  const folder = (id, name, dueOffsetMs) => ({
    course: { id: '5', name: 'Chemistry' },
    folder: {
      Id: id,
      Name: name,
      DueDate: dueOffsetMs === null ? null : iso(dueOffsetMs),
    },
  });
  const NOTE = /handed in/i;

  beforeEach(() => {
    detectLms.mockReturnValue('brightspace');
    brightspace.getAssignmentFolders = jest
      .fn()
      .mockResolvedValue({ ok: true, data: [], skipped: 0, truncated: false });
    brightspace.forgetSignedOut = jest.fn();
    createBrightspaceClient.mockReturnValue(brightspace);
  });

  test('opening and Refresh each forget an earlier signed-out answer', async () => {
    await openCard();
    press(buttonNamed('Refresh'));
    await settle();
    expect(brightspace.forgetSignedOut).toHaveBeenCalledTimes(2);
    expect(brightspace.forgetSignedOut.mock.invocationCallOrder[1]).toBeLessThan(
      brightspace.getAssignmentFolders.mock.invocationCallOrder[1]
    );
  });

  test('lists assignment folders due in the two weeks either side', async () => {
    brightspace.getAssignmentFolders.mockResolvedValue({
      ok: true,
      data: [
        folder(1, 'Titration write-up', 3 * DAY),
        folder(2, 'End of year project', 60 * DAY),
        folder(3, 'Open folder', null),
      ],
      skipped: 0,
      truncated: false,
    });
    await openCard();
    expect(brightspace.getAssignmentFolders.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
    const text = card().textContent;
    expect(text).toContain('Titration write-up');
    expect(text).toContain('Chemistry');
    expect(text).not.toContain('End of year project');
    expect(text).not.toContain('Open folder');
    expect(card().querySelector('li a').href).toContain('/d2l/lms/dropbox/');
  });

  test('says once, gently and outside the live region, that handed-in work is not known', async () => {
    await openCard();
    press(buttonNamed('Refresh'));
    await settle();
    const notes = Array.from(card().querySelectorAll('p')).filter(p => NOTE.test(p.textContent));
    expect(notes).toHaveLength(1);
    expect(notes[0].getAttribute('role')).toBeNull();
    expect(notes[0].textContent).not.toMatch(SHAME);
    expect(notes[0].textContent).not.toMatch(/[—–]/);
  });

  test('courses it could not read make a kind partial message', async () => {
    brightspace.getAssignmentFolders.mockResolvedValue({
      ok: true,
      data: [folder(1, 'Titration write-up', DAY)],
      skipped: 2,
      truncated: false,
    });
    await openCard();
    expect(card().textContent).toContain('Titration write-up');
    expect(card().querySelector('[role="status"]').textContent).toMatch(/couldn't be checked/);
  });

  test('says Brightspace when the student is signed out', async () => {
    brightspace.getAssignmentFolders.mockResolvedValue({ ok: false, reason: 'signed-out' });
    await openCard();
    expect(card().querySelector('[role="status"]').textContent).toMatch(
      /signed out of Brightspace/
    );
  });
});

describe('on Google Classroom', () => {
  const studyItem = (id, title, offsetMs) => ({
    id: `classroom:${id}`,
    source: 'classroom',
    courseId: '1',
    courseName: 'Geography',
    title,
    kind: 'assignment',
    dueAt: Date.now() + offsetMs,
    assignedAt: null,
    url: `${window.location.origin}/c/1/a/${id}/details`,
    state: 'open',
    points: null,
  });

  beforeEach(() => {
    detectLms.mockReturnValue('classroom');
  });

  test('on a To-do page, reads the page itself and fetches nothing', async () => {
    global.fetch = jest.fn();
    classroomTodoView.mockReturnValue('not-turned-in');
    parseClassroomTodo.mockReturnValue({
      ok: true,
      view: 'not-turned-in',
      items: [studyItem(9, 'River map', DAY)],
    });
    try {
      await openCard();
      expect(parseClassroomTodo).toHaveBeenCalledWith(
        document,
        expect.objectContaining({ url: window.location.href })
      );
      expect(card().textContent).toContain('River map');
      expect(card().textContent).toContain('Geography');
      expect(global.fetch).not.toHaveBeenCalled();
    } finally {
      delete global.fetch;
    }
  });

  test('anywhere else, says where to look and links to the To-do page', async () => {
    classroomTodoView.mockReturnValue(null);
    await openCard();
    expect(parseClassroomTodo).not.toHaveBeenCalled();
    const status = card().querySelector('[role="status"]').textContent;
    expect(status).toMatch(/To-do/);
    expect(status).not.toMatch(/[—–]/);
    const link = card().querySelector('a');
    expect(link.href).toBe(`${window.location.origin}/a/not-turned-in/all`);
    expect(card().querySelectorAll('li')).toHaveLength(0);
  });

  test('the To-do link keeps the account the student is signed in as', async () => {
    window.history.pushState({}, '', '/u/2/c/MTIz');
    try {
      classroomTodoView.mockReturnValue(null);
      await openCard();
      expect(card().querySelector('a').href).toBe(
        `${window.location.origin}/u/2/a/not-turned-in/all`
      );
    } finally {
      window.history.pushState({}, '', '/');
    }
  });

  test("reads the page but never the card's own links", async () => {
    classroomTodoView.mockReturnValue('not-turned-in');
    parseClassroomTodo.mockReturnValue({ ok: true, view: 'not-turned-in', items: [] });
    await openCard();
    expect(parseClassroomTodo).toHaveBeenCalledWith(
      document,
      expect.objectContaining({ exclude: card() })
    );
  });

  test('an empty To-do page says so without promising two weeks', async () => {
    classroomTodoView.mockReturnValue('not-turned-in');
    parseClassroomTodo.mockReturnValue({ ok: true, view: 'not-turned-in', items: [] });
    await openCard();
    const status = card().querySelector('[role="status"]').textContent;
    expect(status).toMatch(/To-do/);
    expect(status).not.toMatch(/two weeks/);
  });
});

describe('on Blackboard Ultra', () => {
  beforeEach(() => {
    detectLms.mockReturnValue('blackboard');
  });

  test('explains kindly that it cannot read Blackboard yet and links to its calendar', async () => {
    global.fetch = jest.fn();
    try {
      await openCard();
      const text = card().textContent;
      expect(text).toMatch(/Blackboard/);
      expect(text).not.toMatch(SHAME);
      expect(text).not.toMatch(/[—–]/);
      expect(card().querySelector('a').href).toBe(`${window.location.origin}/ultra/calendar`);
      expect(global.fetch).not.toHaveBeenCalled();
      expect(getSharedCanvasClient).not.toHaveBeenCalled();
    } finally {
      delete global.fetch;
    }
  });

  test('offers no Refresh, since there is nothing to fetch, and still moves focus to the card', async () => {
    await openCard();
    expect(buttonNamed('Refresh')).toBeUndefined();
    expect(document.activeElement).toBe(panelCard('myWeek'));
  });
});

describe('Copy test report is for support, not students', () => {
  test('is not offered while Debug mode is off', async () => {
    await openCard();
    expect(buttonNamed('Copy test report')).toBeUndefined();
    expect(card().textContent).not.toMatch(/test report/i);
  });
});

describe('Copy test report (Debug mode on)', () => {
  const FORBIDDEN = ['Sam Jones', 'Art History', 'Studio Practice', 'Essay draft', 'k3yS3sk3y'];

  function setClipboard(writeText) {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  }

  // These tests load a fresh copy of the card (and of the mocks it uses) so the shared client's
  // stand-in can call the observer the card registers, as the real one does.
  let fresh;
  let freshDetect;

  async function openFresh() {
    await fresh.init();
    await openFromHome('My week');
    await settle();
  }

  beforeEach(() => {
    jest.resetModules();
    fresh = require('../../../src/features/companion/my-week-ui.js');
    require('../../../src/utils/debug-log.js').setDebugLoggingForTests(true);
    freshDetect = require('../../../src/adapters/lms-detect.js').detectLms;
    require('../../../src/features/companion/companion-settings.js').isCompanionEnabled.mockResolvedValue(
      true
    );
    freshDetect.mockReturnValue('canvas');
    const freshShared = require('../../../src/adapters/canvas-api.js').getSharedCanvasClient;
    global.chrome = {
      ...(global.chrome || {}),
      runtime: { getManifest: () => ({ version: '1.1.0', version_name: '1.1.0-pilot' }) },
    };
    // The card observes the shared client while it loads; this client tells its observers of
    // each request as the real one does.
    const observers = new Set();
    const freshClient = {
      forgetSignedOut: jest.fn(),
      observeRequests: jest.fn(observer => {
        observers.add(observer);
        return () => observers.delete(observer);
      }),
      getPlannerItems: jest.fn(async ({ signal }) => {
        const url = '/api/v1/planner/items?access_token=k3yS3sk3y';
        const init = { method: 'GET', signal };
        const answer = global.fetch(url, init);
        observers.forEach(observer => observer(url, init, answer));
        const text = await (await answer).clone().text();
        return { ok: true, data: JSON.parse(text.replace(/^while\(1\);/, '')) };
      }),
      getMissingSubmissions: jest.fn().mockResolvedValue({ ok: true, data: [] }),
    };
    freshShared.mockReturnValue(freshClient);
    const body =
      'while(1);' +
      JSON.stringify([
        planner(48213, 'Essay draft', DAY),
        planner(2, 'Sam Jones reading', 2 * DAY),
      ]);
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      clone: () => ({ text: async () => body }),
    });
  });

  afterEach(() => {
    fresh.cleanup();
    require('../../../src/utils/debug-log.js').setDebugLoggingForTests(false);
    delete global.fetch;
    delete navigator.clipboard;
  });

  test('copies a report with the LMS and statuses and none of the personal data', async () => {
    const writeText = jest.fn().mockResolvedValue();
    setClipboard(writeText);
    await openFresh();
    press(buttonNamed('Copy test report'));
    await settle();

    expect(writeText).toHaveBeenCalledTimes(1);
    const text = writeText.mock.calls[0][0];
    expect(text).toContain('LMS: Canvas (matched by host)');
    expect(text).toContain('GET /api/v1/planner/items | status 200 | ok | items 2');
    expect(text).toContain('while(1) prefix yes');
    expect(text).toContain('Extension: 1.1.0 (1.1.0-pilot)');
    for (const word of FORBIDDEN) {
      expect(text).not.toContain(word);
    }
    expect(card().querySelector('[role="status"]').textContent).toBe('Report copied');
    expect(card().querySelector('textarea')).toBeNull();
  });

  test('says markers when the host alone does not identify the LMS', async () => {
    freshDetect.mockImplementation((loc, doc) => (doc && doc !== document ? null : 'canvas'));
    const writeText = jest.fn().mockResolvedValue();
    setClipboard(writeText);
    await openFresh();
    press(buttonNamed('Copy test report'));
    await settle();
    expect(writeText.mock.calls[0][0]).toContain('matched by markers');
  });

  test('when the clipboard refuses, shows the report in a labelled read-only box', async () => {
    setClipboard(jest.fn().mockRejectedValue(new Error('denied')));
    await openFresh();
    press(buttonNamed('Copy test report'));
    await settle();

    const box = card().querySelector('textarea');
    expect(box).not.toBeNull();
    expect(box.readOnly).toBe(true);
    expect(box.value).toContain('AssisT My week test report');
    expect(card().querySelector(`label[for="${box.id}"]`).textContent).toMatch(/Test report/);
    expect(document.activeElement).toBe(box);
    expect(card().querySelector('[role="status"]').textContent).not.toMatch(/[—–]/);
    for (const word of FORBIDDEN) {
      expect(box.value).not.toContain(word);
    }
  });

  test('with no clipboard at all, falls back the same way', async () => {
    await openFresh();
    press(buttonNamed('Copy test report'));
    await settle();
    expect(card().querySelector('textarea')).not.toBeNull();
  });

  test('works from the keyboard (Enter and Space)', async () => {
    const writeText = jest.fn().mockResolvedValue();
    setClipboard(writeText);
    await openFresh();
    const button = buttonNamed('Copy test report');
    button.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    await settle();
    button.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    );
    await settle();
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  test('is offered on Blackboard too, with no requests listed', async () => {
    freshDetect.mockReturnValue('blackboard');
    const writeText = jest.fn().mockResolvedValue();
    setClipboard(writeText);
    await openFresh();
    press(buttonNamed('Copy test report'));
    await settle();
    expect(writeText.mock.calls[0][0]).toContain('Requests:\n  none');
  });
});

describe('cleanup()', () => {
  test('closes the card, drops its tab and takes My week off the AssisT home', async () => {
    await openCard();
    myWeek.cleanup();
    expect(card()).toBeNull();
    expect(panelTab('myWeek')).toBeNull();
    // My week was the only card, so the home has nothing left to offer and goes.
    expect(await homeAbsent()).toBe(true);
  });

  test('a card that was never opened is still taken off the home', async () => {
    await myWeek.init();
    expect(await homeOffers('My week')).toBe(true);
    myWeek.cleanup();
    expect(await homeAbsent()).toBe(true);
  });

  test('adds no Escape listener of its own to the page', async () => {
    const on = jest.spyOn(document, 'addEventListener');
    await openCard();
    expect(on.mock.calls.some(([type, , capture]) => type === 'keydown' && !capture)).toBe(false);
    on.mockRestore();
  });
});

describe('announcements from lecturers (Canvas)', () => {
  function announcement(id, title, offsetMs, extra = {}) {
    return {
      plannable_id: id,
      plannable_type: 'announcement',
      plannable_date: iso(offsetMs),
      course_id: 7,
      context_name: 'Art History',
      html_url: `${window.location.origin}/courses/7/discussion_topics/${id}`,
      plannable: { id, title, created_at: iso(offsetMs), message: '<p>BODY TEXT</p>' },
      ...extra,
    };
  }
  const group = () =>
    Array.from(card().querySelectorAll('section')).find(
      s => s.querySelector('h3')?.textContent === 'From your lecturers'
    );

  test('lists recent announcements from the planner items already fetched, adding no request', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [planner(1, 'Essay draft', DAY), announcement(50, 'Studio closed on Friday', -2 * DAY)],
    });
    await openCard();
    expect(client.getPlannerItems).toHaveBeenCalledTimes(1);
    expect(client.getMissingSubmissions).toHaveBeenCalledTimes(1);
    // Nothing on the client beyond the two reads My week always made.
    expect(Object.keys(client).filter(k => client[k]?.mock?.calls.length)).toEqual([
      'getPlannerItems',
      'getMissingSubmissions',
      'forgetSignedOut',
      'observeRequests',
    ]);
    const section = group();
    expect(section).toBeDefined();
    const link = section.querySelector('a');
    expect(link.textContent).toBe('Studio closed on Friday');
    expect(link.getAttribute('href')).toBe(
      `${window.location.origin}/courses/7/discussion_topics/50`
    );
    expect(section.textContent).toContain('Art History');
    expect(section.textContent).not.toContain('BODY TEXT');
    expect(section.querySelector('ul')).not.toBeNull();
  });

  test('an announcement is not listed as work, and is not counted as an item', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [planner(1, 'Essay draft', DAY), announcement(50, 'Studio closed on Friday', -2 * DAY)],
    });
    await openCard();
    expect(card().textContent).not.toContain('No due date');
    expect(card().querySelector('[role="status"]').textContent).toBe('Your week is ready: 1 item.');
  });

  test('older than two weeks, or not posted yet, is left out; no group when none are left', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [announcement(50, 'Old news', -20 * DAY), announcement(51, 'Not out yet', 2 * DAY)],
    });
    await openCard();
    expect(group()).toBeUndefined();
    expect(card().textContent).not.toContain('From your lecturers');
  });

  test('shows the newest five at most, newest first', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: Array.from({ length: 7 }, (_, i) =>
        announcement(60 + i, `Notice ${i}`, -(i + 1) * DAY)
      ),
    });
    await openCard();
    const titles = Array.from(group().querySelectorAll('li a')).map(a => a.textContent);
    expect(titles).toEqual(['Notice 0', 'Notice 1', 'Notice 2', 'Notice 3', 'Notice 4']);
  });

  test('a hostile title is text, and a link off the origin is not a link', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [
        announcement(50, '<img src=x onerror=alert(1)>', -DAY),
        announcement(51, 'Elsewhere', -DAY, { html_url: 'https://evil.example/x' }),
      ],
    });
    await openCard();
    expect(group().querySelector('img')).toBeNull();
    expect(group().textContent).toContain('<img src=x onerror=alert(1)>');
    const elsewhere = Array.from(group().querySelectorAll('li')).find(li =>
      li.textContent.includes('Elsewhere')
    );
    expect(elsewhere.querySelector('a')).toBeNull();
  });

  test('uses the heading level and calm wording of the other groups', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [announcement(50, 'Studio closed on Friday', -DAY)],
    });
    await openCard();
    expect(group().querySelector('h3')).not.toBeNull();
    expect(card().textContent).not.toMatch(SHAME);
    expect(card().textContent).not.toMatch(/[—–]/);
    expect(group().getAttribute('style') || '').not.toMatch(/(^|;)\s*(height|width)\s*:/);
  });

  test('Read aloud includes the group, and works when there is only announcements', async () => {
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [announcement(50, 'Studio closed on Friday', -DAY)],
    });
    await openCard();
    press(buttonNamed('Read aloud'));
    await settle();
    const spoken = createSavedUtterance.mock.calls[0][0];
    expect(spoken).toContain('From your lecturers.');
    expect(spoken).toContain('Studio closed on Friday');
    expect(spoken).toContain('Art History');
    expect(spoken).not.toContain('BODY TEXT');
  });

  test('Refresh replaces the group with the new answer', async () => {
    client.getPlannerItems.mockResolvedValueOnce({
      ok: true,
      data: [announcement(50, 'First notice', -DAY)],
    });
    await openCard();
    expect(group()).toBeDefined();
    client.getPlannerItems.mockResolvedValueOnce({ ok: true, data: [] });
    press(buttonNamed('Refresh'));
    await settle();
    expect(group()).toBeUndefined();
  });

  test('a failed load leaves no stale announcements behind', async () => {
    client.getPlannerItems.mockResolvedValueOnce({
      ok: true,
      data: [announcement(50, 'First notice', -DAY)],
    });
    await openCard();
    client.getPlannerItems.mockResolvedValueOnce({ ok: false, reason: 'offline' });
    press(buttonNamed('Refresh'));
    await settle();
    expect(card().textContent).not.toContain('From your lecturers');
  });
});

// My week reads the whole account. Opened inside one course, a student expects that course first:
// its work and its announcements at the top under its name, the other courses below.
describe('inside a course', () => {
  const headings = selector =>
    Array.from(card().querySelectorAll(selector)).map(h => h.textContent);
  const part = name =>
    Array.from(card().querySelectorAll('section')).find(
      s => s.querySelector('h3')?.textContent === name
    );
  const status = () => card().querySelector('[role="status"]').textContent;
  const announcement = (id, title, courseId, courseName) => ({
    plannable_id: id,
    plannable_type: 'announcement',
    plannable_date: iso(-DAY),
    course_id: courseId,
    context_name: courseName,
    html_url: `${window.location.origin}/courses/${courseId}/discussion_topics/${id}`,
    plannable: { id, title, created_at: iso(-DAY) },
  });

  afterEach(() => {
    window.history.pushState({}, '', '/');
  });

  test('this course comes first under its name, the rest under Your other courses', async () => {
    window.history.pushState({}, '', '/courses/8/assignments');
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay draft', DAY)] });
    client.getMissingSubmissions.mockResolvedValue({
      ok: true,
      data: [missing(2, 'Studio log', -DAY)],
    });
    await openCard();
    expect(headings('h3')).toEqual(['Studio Practice', 'Your other courses']);
    expect(part('Studio Practice').textContent).toContain('Studio log');
    expect(part('Studio Practice').textContent).not.toContain('Essay draft');
    expect(part('Your other courses').textContent).toContain('Essay draft');
    // The buckets sit one level below the course they belong to.
    expect(headings('h4')).toEqual(['Ready when you are', 'Tomorrow']);
    expect(status()).toBe('Your week is ready: 2 items.');
  });

  test('it is at the top with nothing due, named as the page names it', async () => {
    window.history.pushState({}, '', '/courses/9/assignments');
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay draft', DAY)] });
    await myWeek.init();
    document.body.insertAdjacentHTML(
      'afterbegin',
      '<nav id="breadcrumbs"><a href="/courses/9">MID Y+ 2027</a></nav>'
    );
    await openFromHome('My week');
    await settle();
    expect(headings('h3')).toEqual(['MID Y+ 2027', 'Your other courses']);
    expect(part('MID Y+ 2027').textContent).toContain(
      'Nothing due here in the next two weeks, and nothing waiting.'
    );
    expect(card().textContent).not.toMatch(SHAME);
  });

  test('with no name on the page or in its work, it is This course', async () => {
    window.history.pushState({}, '', '/courses/9');
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay draft', DAY)] });
    await openCard();
    expect(headings('h3')).toEqual(['This course', 'Your other courses']);
  });

  test("each course's announcements go with it", async () => {
    window.history.pushState({}, '', '/courses/7/pages/week-1');
    client.getPlannerItems.mockResolvedValue({
      ok: true,
      data: [
        announcement(50, 'Studio closed on Friday', 7, 'Art History'),
        announcement(51, 'Crit moved', 8, 'Studio Practice'),
      ],
    });
    await openCard();
    expect(headings('h3')).toEqual(['Art History', 'Your other courses']);
    const here = part('Art History');
    expect(Array.from(here.querySelectorAll('h4')).map(h => h.textContent)).toContain(
      'From your lecturers'
    );
    expect(here.textContent).toContain('Studio closed on Friday');
    expect(here.textContent).not.toContain('Crit moved');
    expect(part('Your other courses').textContent).toContain('Crit moved');
  });

  test('Read aloud reads this course first', async () => {
    window.history.pushState({}, '', '/courses/8');
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay draft', DAY)] });
    client.getMissingSubmissions.mockResolvedValue({
      ok: true,
      data: [missing(2, 'Studio log', -DAY)],
    });
    await openCard();
    press(buttonNamed('Read aloud'));
    await settle();
    const spoken = createSavedUtterance.mock.calls[0][0];
    expect(spoken.indexOf('Studio Practice.')).toBeGreaterThan(-1);
    expect(spoken.indexOf('Studio log')).toBeLessThan(spoken.indexOf('Your other courses.'));
    expect(spoken.indexOf('Your other courses.')).toBeLessThan(spoken.indexOf('Essay draft'));
  });

  test('with nothing in any course, only the calm status shows', async () => {
    window.history.pushState({}, '', '/courses/9');
    await openCard();
    expect(headings('h3')).toEqual([]);
    expect(status()).toBe(
      'Nothing due in the next two weeks, and nothing waiting. Enjoy the space.'
    );
  });

  test('a failed load says so and shows no course part', async () => {
    window.history.pushState({}, '', '/courses/9');
    client.getPlannerItems.mockResolvedValue({ ok: false, reason: 'offline' });
    await openCard();
    expect(headings('h3')).toEqual([]);
    expect(card().textContent).not.toContain('Nothing due here');
  });

  test('off a course page the list is one week, as before', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay draft', DAY)] });
    await openCard();
    expect(headings('h3')).toEqual(['Tomorrow']);
  });
});
