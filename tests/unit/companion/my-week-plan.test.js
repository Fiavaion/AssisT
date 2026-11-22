/**
 * @jest-environment jsdom
 *
 * The planning layer of the My week card: the busy note, Start in ten minutes and what changed
 * since the student last looked. The LMS clients, the data store and the clock are stand-ins.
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

jest.mock('../../../src/features/companion/lms-data-store.js', () => ({
  getDeviceAnswer: jest.fn(),
  renderDeviceQuestion: jest.fn(),
  readLmsData: jest.fn(),
  writeLmsData: jest.fn(),
  clearLmsData: jest.fn(),
}));

const { isCompanionEnabled } = require('../../../src/features/companion/companion-settings.js');
const { detectLms } = require('../../../src/adapters/lms-detect.js');
const { getSharedCanvasClient } = require('../../../src/adapters/canvas-api.js');
const store = require('../../../src/features/companion/lms-data-store.js');
const myWeek = require('../../../src/features/companion/my-week-ui.js');

const { openFromHome } = require('./lms-home-helpers.js');
const CARD_ID = 'assist-companion-my-week';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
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

const client = {};
const enter = el =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));

async function settle() {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

const card = () => document.getElementById(CARD_ID);
const buttonNamed = text =>
  Array.from(card().querySelectorAll('button')).find(b => b.textContent.includes(text));
const status = () => card().querySelector('[role="status"]').textContent;
const cardText = () => card().textContent;

async function openWith(planned) {
  client.getPlannerItems.mockResolvedValue({ ok: true, data: planned });
  await myWeek.init();
  await openFromHome('My week');
  await settle();
}

const threeBusy = () => [
  planner(1, 'Essay one', DAY),
  planner(2, 'Essay two', 2 * DAY),
  planner(3, 'Lab report', 3 * DAY),
];

beforeEach(() => {
  client.getPlannerItems = jest.fn().mockResolvedValue({ ok: true, data: [] });
  client.getMissingSubmissions = jest.fn().mockResolvedValue({ ok: true, data: [] });
  client.forgetSignedOut = jest.fn();
  client.observeRequests = jest.fn(() => () => {});
  getSharedCanvasClient.mockReturnValue(client);
  isCompanionEnabled.mockResolvedValue(true);
  detectLms.mockReturnValue('canvas');
  store.getDeviceAnswer.mockResolvedValue('own');
  store.readLmsData.mockResolvedValue(null);
  store.writeLmsData.mockResolvedValue(true);
  store.clearLmsData.mockResolvedValue(undefined);
  store.renderDeviceQuestion.mockReset();
  document.body.innerHTML = '';
});

afterEach(() => {
  myWeek.cleanup();
  jest.useRealTimers();
});

describe('busy-week note', () => {
  test('one calm note when three things fall inside a week', async () => {
    await openWith(threeBusy());
    expect(cardText()).toMatch(/A busy stretch ahead: 3 things are due between/);
    expect(cardText()).toMatch(/Starting one early spreads it out/);
    expect(cardText()).not.toMatch(SHAME);
  });

  test('nothing when the week is light', async () => {
    await openWith([planner(1, 'Essay one', DAY)]);
    expect(cardText()).not.toMatch(/busy stretch/i);
  });
});

describe('Start in ten minutes', () => {
  test('no button when nothing is waiting', async () => {
    await openWith([]);
    expect(buttonNamed('Start in ten minutes')).toBeUndefined();
  });

  test('shows the nearest item, a first step and a ten minute clock, and announces the start', async () => {
    await openWith(threeBusy());
    jest.useFakeTimers();
    enter(buttonNamed('Start in ten minutes'));
    jest.advanceTimersByTime(50);
    expect(cardText()).toContain('Start with: Essay one');
    const clock = card().querySelector('[role="timer"]');
    expect(clock.textContent).toBe('10:00');
    expect(clock.getAttribute('aria-live')).toBe('off');
    expect(status()).toMatch(/^Ten minutes started\. First small step: /);
    expect(document.activeElement).toBe(buttonNamed('Pause'));
  });

  test('ticks are not announced; pause and resume work from the keyboard', async () => {
    await openWith(threeBusy());
    jest.useFakeTimers();
    enter(buttonNamed('Start in ten minutes'));
    jest.advanceTimersByTime(50);
    const announced = status();
    jest.advanceTimersByTime(65000);
    const clock = card().querySelector('[role="timer"]');
    expect(clock.textContent).toBe('8:55');
    expect(status()).toBe(announced);

    enter(buttonNamed('Pause'));
    jest.advanceTimersByTime(30000);
    expect(clock.textContent).toBe('8:55');
    expect(buttonNamed('Resume')).toBeDefined();
    enter(buttonNamed('Resume'));
    jest.advanceTimersByTime(5000);
    expect(clock.textContent).toBe('8:50');
  });

  test('the end is announced once and the Start button comes back', async () => {
    await openWith(threeBusy());
    jest.useFakeTimers();
    enter(buttonNamed('Start in ten minutes'));
    jest.advanceTimersByTime(10 * 60 * 1000 + 100);
    expect(status()).toMatch(/^Ten minutes is up\. Well done for starting/);
    expect(card().querySelector('[role="timer"]')).toBeNull();
    expect(buttonNamed('Start in ten minutes')).toBeDefined();
    expect(status()).not.toMatch(SHAME);
  });

  test('Stop clears the timer and puts focus back on Start', async () => {
    await openWith(threeBusy());
    jest.useFakeTimers();
    enter(buttonNamed('Start in ten minutes'));
    enter(buttonNamed('Stop'));
    jest.advanceTimersByTime(50);
    expect(jest.getTimerCount()).toBe(0);
    expect(document.activeElement).toBe(buttonNamed('Start in ten minutes'));
    expect(status()).toMatch(/^Stopped/);
  });

  test('closing the card clears the timer', async () => {
    await openWith(threeBusy());
    jest.useFakeTimers();
    enter(buttonNamed('Start in ten minutes'));
    jest.advanceTimersByTime(50);
    expect(jest.getTimerCount()).toBeGreaterThan(0);
    enter(card().querySelector('.assist-companion-card__close'));
    // The AssisT panel notes the press for one task (a zero timer); the countdown must be gone.
    jest.advanceTimersByTime(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('cleanup() clears the timer', async () => {
    await openWith(threeBusy());
    jest.useFakeTimers();
    enter(buttonNamed('Start in ten minutes'));
    jest.advanceTimersByTime(50);
    myWeek.cleanup();
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('what changed since you last looked', () => {
  const origin = () => window.location.origin;
  const stored = items => ({
    [origin()]: {
      at: Date.now(),
      items,
      window: { start: Date.now() - 14 * DAY, end: Date.now() + 14 * DAY },
    },
  });

  test('first visit on an own device: no line, and the week is kept without titles', async () => {
    await openWith(threeBusy());
    expect(cardText()).not.toContain('Since you last looked');
    expect(store.writeLmsData).toHaveBeenCalledTimes(1);
    const [name, value] = store.writeLmsData.mock.calls[0];
    expect(name).toBe('weekSnapshot');
    expect(JSON.stringify(value)).not.toContain('Essay');
    expect(value[origin()].items).toHaveLength(3);
  });

  test('storage that cannot be read leaves the week shown and raises nothing', async () => {
    const unhandled = [];
    const onUnhandled = reason => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      store.getDeviceAnswer.mockRejectedValue(new Error('Extension context invalidated.'));
      await openWith(threeBusy());
      await new Promise(resolve => setTimeout(resolve, 0));
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(cardText()).toContain('Essay one');
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  test('the loaded window is kept with the snapshot', async () => {
    const before = Date.now();
    await openWith(threeBusy());
    const { window: kept } = store.writeLmsData.mock.calls[0][1][origin()];
    expect(kept.end - kept.start).toBe(28 * DAY);
    expect(kept.start).toBeGreaterThanOrEqual(before - 14 * DAY);
    expect(kept.end).toBeLessThanOrEqual(Date.now() + 14 * DAY);
  });

  test('an old item sliding into the rolling window is not counted as new', async () => {
    // One instant for both sides: two Date.now() calls a millisecond apart read as a moved date.
    const due = Date.now() + DAY;
    store.readLmsData.mockResolvedValue(
      stored([{ id: 'canvas:assignment:1', dueAt: due, state: 'open' }])
    );
    const essay = planner(1, 'Essay one', DAY);
    essay.plannable.due_at = new Date(due).toISOString();
    await openWith([essay, planner(2, 'Slid in', 20 * DAY)]);
    // The week loads 14 days either side, so a date 20 days out is outside the window of the
    // earlier visit and cannot be seen as new.
    expect(cardText()).toContain('Since you last looked: nothing has changed.');
  });

  test('a returning student sees counts and the changed titles', async () => {
    const planned = [planner(1, 'Essay one', DAY), planner(2, 'Essay two', 2 * DAY)];
    store.readLmsData.mockResolvedValue(
      stored([{ id: 'canvas:assignment:1', dueAt: Date.now() + 5 * DAY, state: 'open' }])
    );
    await openWith(planned);
    expect(cardText()).toMatch(/Since you last looked: 1 new, 1 with a new date\./);
    expect(cardText()).toContain('Essay two');
    expect(cardText()).not.toMatch(SHAME);
  });

  test('more than a couple of changes go behind an expandable list', async () => {
    store.readLmsData.mockResolvedValue(stored([{ id: 'x', dueAt: null, state: 'open' }]));
    await openWith(threeBusy());
    const details = card().querySelector('details');
    expect(details).not.toBeNull();
    expect(details.querySelector('summary').textContent).toBe('Show what changed');
    expect(details.querySelectorAll('li')).toHaveLength(3);
  });

  test('nothing changed says so, calmly', async () => {
    const planned = [planner(1, 'Essay one', DAY)];
    await openWith(planned);
    const first = store.writeLmsData.mock.calls[0][1];
    myWeek.cleanup();
    document.body.innerHTML = '';
    store.readLmsData.mockResolvedValue(first);
    await openWith(planned);
    expect(cardText()).toContain('Since you last looked: nothing has changed.');
  });

  test('a shared device keeps nothing and shows no line', async () => {
    store.getDeviceAnswer.mockResolvedValue('shared');
    await openWith(threeBusy());
    expect(store.writeLmsData).not.toHaveBeenCalled();
    expect(store.readLmsData).not.toHaveBeenCalled();
    expect(cardText()).not.toContain('Since you last looked');
    expect(store.renderDeviceQuestion).not.toHaveBeenCalled();
  });

  test('an unanswered device question is asked once, below the list, and nothing is kept yet', async () => {
    store.getDeviceAnswer.mockResolvedValue(null);
    store.renderDeviceQuestion.mockImplementation(container => {
      container.appendChild(document.createElement('div'));
      return jest.fn();
    });
    await openWith(threeBusy());
    expect(store.renderDeviceQuestion).toHaveBeenCalledTimes(1);
    expect(store.writeLmsData).not.toHaveBeenCalled();
    const question = store.renderDeviceQuestion.mock.calls[0][0];
    const list = card().querySelector('section')?.parentElement;
    expect(list.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // A refresh does not ask twice.
    enter(buttonNamed('Refresh'));
    await settle();
    expect(store.renderDeviceQuestion).toHaveBeenCalledTimes(1);
  });

  test('the device question hands focus back to Refresh once it goes', async () => {
    store.getDeviceAnswer.mockResolvedValue(null);
    store.renderDeviceQuestion.mockImplementation(() => jest.fn());
    await openWith(threeBusy());
    const { focusAfter } = store.renderDeviceQuestion.mock.calls[0][1];
    expect(focusAfter()).toBe(buttonNamed('Refresh'));
  });

  test('answering "own" keeps this week as the first snapshot', async () => {
    store.getDeviceAnswer.mockResolvedValue(null);
    store.renderDeviceQuestion.mockImplementation(() => jest.fn());
    await openWith(threeBusy());
    await store.renderDeviceQuestion.mock.calls[0][1].onAnswer('own');
    expect(store.writeLmsData).toHaveBeenCalledTimes(1);
    expect(cardText()).not.toContain('Since you last looked');
  });

  test('a partial load keeps nothing', async () => {
    client.getMissingSubmissions.mockResolvedValue({ ok: false, reason: 'error' });
    await openWith(threeBusy());
    expect(store.writeLmsData).not.toHaveBeenCalled();
  });

  test('a failed load keeps nothing', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: false, reason: 'offline' });
    await myWeek.init();
    await openFromHome('My week');
    await settle();
    expect(store.writeLmsData).not.toHaveBeenCalled();
  });

  test('Forget what I have seen clears the snapshot, the line, and says so', async () => {
    store.readLmsData.mockResolvedValue(stored([{ id: 'x', dueAt: null, state: 'open' }]));
    await openWith(threeBusy());
    expect(cardText()).toContain('Since you last looked');
    enter(buttonNamed("Forget what I've seen"));
    await settle();
    expect(store.clearLmsData).toHaveBeenCalledWith('weekSnapshot');
    expect(cardText()).not.toContain('Since you last looked');
    expect(status()).toMatch(/^Forgotten/);
  });
});

describe('pick up where you left off', () => {
  const origin = () => window.location.origin;
  const entry = (courseId, name, title, extra = {}) => ({
    courseId,
    courseName: name,
    title,
    url: `${origin()}/courses/${courseId}/pages/${title.toLowerCase().replace(/\W+/g, '-')}`,
    ...extra,
  });
  const keep = entries =>
    store.readLmsData.mockImplementation(async name =>
      name === 'lastPages' ? { [origin()]: entries } : null
    );
  const lastPagesWrites = () =>
    store.writeLmsData.mock.calls.filter(([name]) => name === 'lastPages');
  const group = () =>
    Array.from(card().querySelectorAll('section')).find(
      s => s.querySelector('h3')?.textContent === 'Pick up where you left off'
    );

  afterEach(() => {
    window.history.pushState({}, '', '/');
    document.title = '';
  });

  test('shows the last page per course as a real link, at most three, in order', async () => {
    keep([
      entry('7', 'Art History', 'Week 3 reading'),
      entry('8', 'Studio Practice', 'Brief'),
      entry('9', 'Biology', 'Cell notes'),
      entry('10', 'Maths', 'Sets'),
    ]);
    await openWith([planner(1, 'Essay one', DAY)]);
    const links = Array.from(group().querySelectorAll('li a'));
    expect(links.map(a => a.textContent)).toEqual([
      'Art History: Week 3 reading',
      'Studio Practice: Brief',
      'Biology: Cell notes',
    ]);
    expect(links[0].getAttribute('href')).toBe(`${origin()}/courses/7/pages/week-3-reading`);
    expect(group().querySelector('h3')).not.toBeNull();
    expect(cardText()).not.toMatch(SHAME);
  });

  test('a course with no known name shows the title alone', async () => {
    keep([entry('7', '', 'Week 3 reading')]);
    await openWith([]);
    expect(group().querySelector('a').textContent).toBe('Week 3 reading');
  });

  test('is there even when the week has nothing in it', async () => {
    keep([entry('7', 'Art History', 'Week 3 reading')]);
    await openWith([]);
    expect(group()).toBeDefined();
  });

  test('a hostile title is text, and a link on another origin is refused', async () => {
    keep([
      entry('7', 'Art History', '<img src=x onerror=alert(1)>'),
      entry('8', 'Biology', 'Elsewhere', { url: 'https://evil.example/x' }),
    ]);
    await openWith([]);
    expect(group().querySelector('img')).toBeNull();
    expect(group().textContent).toContain('<img src=x onerror=alert(1)>');
    expect(group().textContent).not.toContain('Elsewhere');
  });

  test('no line before the device question is answered, and nothing is read or written for it', async () => {
    store.getDeviceAnswer.mockResolvedValue(null);
    store.renderDeviceQuestion.mockImplementation(() => jest.fn());
    keep([entry('7', 'Art History', 'Week 3 reading')]);
    window.history.pushState({}, '', '/courses/7/pages/week-3-reading');
    await openWith([planner(1, 'Essay one', DAY)]);
    expect(group()).toBeUndefined();
    expect(cardText()).not.toContain('Pick up where you left off');
    expect(lastPagesWrites()).toHaveLength(0);
    expect(store.readLmsData).not.toHaveBeenCalledWith('lastPages');
  });

  test('with the shared answer: no line, and nothing about visited pages is read or written', async () => {
    store.getDeviceAnswer.mockResolvedValue('shared');
    keep([entry('7', 'Art History', 'Week 3 reading')]);
    window.history.pushState({}, '', '/courses/7/pages/week-3-reading');
    await openWith([planner(1, 'Essay one', DAY)]);
    expect(group()).toBeUndefined();
    expect(store.writeLmsData).not.toHaveBeenCalled();
    expect(store.readLmsData).not.toHaveBeenCalled();
  });

  test('notes the open course page when the chip goes on, on an own device', async () => {
    window.history.pushState({}, '', '/courses/7/pages/week-3-reading');
    document.title = 'Week 3 reading';
    await myWeek.init();
    await settle();
    expect(lastPagesWrites()).toHaveLength(1);
    const [, value] = lastPagesWrites()[0];
    expect(value[origin()][0]).toMatchObject({ courseId: '7', title: 'Week 3 reading' });
  });

  test('does not note it before the answer, and does not ask the question by itself', async () => {
    store.getDeviceAnswer.mockResolvedValue(null);
    window.history.pushState({}, '', '/courses/7/pages/week-3-reading');
    document.title = 'Week 3 reading';
    await myWeek.init();
    await settle();
    expect(lastPagesWrites()).toHaveLength(0);
    expect(store.renderDeviceQuestion).not.toHaveBeenCalled();
  });

  test('does not note anything while My week is switched off', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    window.history.pushState({}, '', '/courses/7/pages/week-3-reading');
    document.title = 'Week 3 reading';
    await myWeek.init();
    await settle();
    expect(store.writeLmsData).not.toHaveBeenCalled();
  });

  test('cleanup() stops a note that has not been written yet', async () => {
    let release;
    store.readLmsData.mockImplementation(() => new Promise(resolve => (release = resolve)));
    window.history.pushState({}, '', '/courses/7/pages/week-3-reading');
    document.title = 'Week 3 reading';
    await myWeek.init();
    await settle();
    myWeek.cleanup();
    release(null);
    await settle();
    expect(lastPagesWrites()).toHaveLength(0);
  });

  test('answering own notes the page the student is on straight away', async () => {
    store.getDeviceAnswer.mockResolvedValue(null);
    store.renderDeviceQuestion.mockImplementation(() => jest.fn());
    window.history.pushState({}, '', '/courses/7/pages/week-3-reading');
    document.title = 'Week 3 reading';
    await openWith(threeBusy());
    store.getDeviceAnswer.mockResolvedValue('own');
    await store.renderDeviceQuestion.mock.calls[0][1].onAnswer('own');
    await settle();
    expect(lastPagesWrites()).toHaveLength(1);
  });

  test('the page the student is on is not offered back to them', async () => {
    window.history.pushState({}, '', '/courses/7/pages/week-3-reading');
    keep([entry('7', 'Art History', 'Week 3 reading'), entry('8', 'Biology', 'Cell notes')]);
    await openWith([]);
    expect(Array.from(group().querySelectorAll('a')).map(a => a.textContent)).toEqual([
      'Biology: Cell notes',
    ]);
  });

  test('Forget what I have seen clears it too, and says so', async () => {
    keep([entry('7', 'Art History', 'Week 3 reading')]);
    await openWith([planner(1, 'Essay one', DAY)]);
    expect(group()).toBeDefined();
    enter(buttonNamed("Forget what I've seen"));
    await settle();
    expect(store.clearLmsData).toHaveBeenCalledWith('lastPages');
    expect(group()).toBeUndefined();
    expect(status()).toMatch(/^Forgotten/);
  });

  test('opening the card makes no request for it', async () => {
    keep([entry('7', 'Art History', 'Week 3 reading')]);
    await openWith([]);
    expect(client.getPlannerItems).toHaveBeenCalledTimes(1);
    expect(client.getMissingSubmissions).toHaveBeenCalledTimes(1);
  });
});
