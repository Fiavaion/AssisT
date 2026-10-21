/**
 * @jest-environment jsdom
 *
 * Unit tests for my-week-ui.js: the "My week" card on Canvas pages. Buttons use
 * attachAccessibleHandler, which acts on mousedown and on Enter/Space.
 */

jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-settings.js'),
  isCompanionEnabled: jest.fn(),
}));

jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isCanvasHost: jest.fn(),
}));

jest.mock('../../../src/adapters/canvas-api.js', () => ({
  createCanvasClient: jest.fn(),
}));

jest.mock('../../../src/utils/speech-voice.js', () => ({
  createSavedUtterance: jest.fn(),
}));

const { isCompanionEnabled } = require('../../../src/features/companion/companion-settings.js');
const { isCanvasHost } = require('../../../src/features/companion/companion-ui.js');
const { createCanvasClient } = require('../../../src/adapters/canvas-api.js');
const { createSavedUtterance } = require('../../../src/utils/speech-voice.js');
const myWeek = require('../../../src/features/companion/my-week-ui.js');

const TOGGLE_ID = 'assist-companion-my-week-toggle';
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

// One object for the whole file: the card keeps one client per page, so the methods are swapped
// in beforeEach rather than the object.
const client = {};

function mousedown(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

async function settle() {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
}

const card = () => document.getElementById(CARD_ID);
const buttonNamed = text =>
  Array.from(card().querySelectorAll('button')).find(b => b.textContent.includes(text));

async function openCard() {
  await myWeek.init();
  mousedown(document.getElementById(TOGGLE_ID));
  await settle();
}

beforeEach(() => {
  client.getPlannerItems = jest.fn().mockResolvedValue({ ok: true, data: [] });
  client.getMissingSubmissions = jest.fn().mockResolvedValue({ ok: true, data: [] });
  createCanvasClient.mockReturnValue(client);
  isCompanionEnabled.mockResolvedValue(true);
  isCanvasHost.mockReturnValue(true);
  createSavedUtterance.mockResolvedValue({ spoken: true });
  window.speechSynthesis = { cancel: jest.fn(), speak: jest.fn() };
  document.body.innerHTML = '';
});

afterEach(() => {
  myWeek.cleanup();
  delete window.speechSynthesis;
});

describe('init()', () => {
  test('puts a chip on a Canvas page and makes no request', async () => {
    await myWeek.init();
    expect(document.getElementById(TOGGLE_ID)).not.toBeNull();
    expect(createCanvasClient).not.toHaveBeenCalled();
    expect(client.getPlannerItems).not.toHaveBeenCalled();
    expect(client.getMissingSubmissions).not.toHaveBeenCalled();
  });

  test('switched off: nothing on the page, no request', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    await myWeek.init();
    expect(document.getElementById(TOGGLE_ID)).toBeNull();
    expect(client.getPlannerItems).not.toHaveBeenCalled();
  });

  test('not a Canvas host: nothing on the page', async () => {
    isCanvasHost.mockReturnValue(false);
    await myWeek.init();
    expect(document.getElementById(TOGGLE_ID)).toBeNull();
  });

  test('the chip and the card carry no long dashes in what they say', async () => {
    await openCard();
    const chip = document.getElementById(TOGGLE_ID);
    expect(chip.getAttribute('aria-label')).not.toMatch(/[—–]/);
    expect(chip.getAttribute('aria-label')).toMatch(/^my week/i);
    expect(card().getAttribute('aria-label')).not.toMatch(/[—–]/);
  });

  test('is idempotent', async () => {
    await myWeek.init();
    await myWeek.init();
    expect(document.querySelectorAll(`#${TOGGLE_ID}`)).toHaveLength(1);
  });
});

describe('opening the card', () => {
  test('fetches only when opened, a two-week window each way, and moves focus in', async () => {
    await myWeek.init();
    expect(client.getPlannerItems).not.toHaveBeenCalled();
    mousedown(document.getElementById(TOGGLE_ID));
    await settle();

    expect(client.getPlannerItems).toHaveBeenCalledTimes(1);
    expect(client.getMissingSubmissions).toHaveBeenCalledTimes(1);
    const { start, end } = client.getPlannerItems.mock.calls[0][0];
    expect(Date.parse(end) - Date.parse(start)).toBeGreaterThan(27 * DAY);
    expect(Date.parse(end) - Date.parse(start)).toBeLessThan(29 * DAY);
    expect(card().contains(document.activeElement)).toBe(true);
  });

  test('opens from the keyboard (Enter on the chip)', async () => {
    await myWeek.init();
    const chip = document.getElementById(TOGGLE_ID);
    chip.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    await settle();
    expect(card()).not.toBeNull();
  });

  test('closing returns focus to the chip', async () => {
    await myWeek.init();
    const chip = document.getElementById(TOGGLE_ID);
    chip.focus();
    mousedown(chip);
    await settle();
    const close = card().querySelector('.assist-companion-card__close');
    close.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(chip);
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
    mousedown(buttonNamed('Refresh'));
    mousedown(buttonNamed('Refresh'));
    await settle();
    expect(client.getPlannerItems).toHaveBeenCalledTimes(1);
    expect(client.getMissingSubmissions).toHaveBeenCalledTimes(1);
  });

  test('the card keeps one client for the page, however often it opens', async () => {
    await openCard();
    const chip = document.getElementById(TOGGLE_ID);
    for (let i = 0; i < 4; i += 1) {
      mousedown(chip);
      await settle();
    }
    myWeek.cleanup();
    await openCard();
    expect(createCanvasClient.mock.calls.length).toBeLessThanOrEqual(1);
  });

  test.each([
    ['closing the card', () => mousedown(document.getElementById(TOGGLE_ID))],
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
    const chip = document.getElementById(TOGGLE_ID);
    mousedown(chip);
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    mousedown(chip);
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
    mousedown(buttonNamed('Read aloud'));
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
    mousedown(buttonNamed('Read aloud'));
    await settle();
    expect(buttonNamed('Stop')).toBeDefined();
    window.speechSynthesis.cancel.mockClear();
    mousedown(buttonNamed('Stop'));
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
  });

  test('stopping while Stop has focus moves focus to Read aloud', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    await openCard();
    mousedown(buttonNamed('Read aloud'));
    await settle();
    buttonNamed('Stop').focus();
    mousedown(buttonNamed('Stop'));
    expect(buttonNamed('Stop')).toBeUndefined();
    expect(document.activeElement).toBe(buttonNamed('Read aloud'));
  });

  test('Stop goes away when the speech ends on its own', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    const utterance = {};
    createSavedUtterance.mockResolvedValue(utterance);
    await openCard();
    mousedown(buttonNamed('Read aloud'));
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
    mousedown(buttonNamed('Read aloud'));
    mousedown(buttonNamed('Read aloud'));
    await settle();
    expect(window.speechSynthesis.speak).toHaveBeenCalledTimes(1);

    // A second press while reading starts again; the first utterance's end (fired by the
    // cancel) must not hide Stop for the reading that replaced it.
    mousedown(buttonNamed('Read aloud'));
    await settle();
    expect(window.speechSynthesis.speak).toHaveBeenCalledTimes(2);
    const spoken = window.speechSynthesis.speak.mock.calls.map(([u]) => u);
    spoken[0].onend?.();
    expect(buttonNamed('Stop')).toBeDefined();

    window.speechSynthesis.cancel.mockClear();
    mousedown(buttonNamed('Stop'));
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
    expect(buttonNamed('Stop')).toBeUndefined();
  });

  test('closing the card while the voice is still being prepared means nothing is spoken', async () => {
    client.getPlannerItems.mockResolvedValue({ ok: true, data: [planner(1, 'Essay', DAY)] });
    let ready;
    createSavedUtterance.mockReturnValue(new Promise(resolve => (ready = resolve)));
    await openCard();
    mousedown(buttonNamed('Read aloud'));
    await settle();
    mousedown(document.getElementById(TOGGLE_ID));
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
    mousedown(buttonNamed('Read aloud'));
    await settle();
    window.speechSynthesis.cancel.mockClear();
    myWeek.cleanup();
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
  });
});

describe('cleanup()', () => {
  test('removes the chip and the card', async () => {
    await openCard();
    myWeek.cleanup();
    expect(document.getElementById(TOGGLE_ID)).toBeNull();
    expect(card()).toBeNull();
  });
});
