/**
 * @jest-environment jsdom
 *
 * My week against the real Canvas client, with a fetch that never answers until it is aborted.
 * Instructure's API policy forbids undue load, so however the student opens, closes, refreshes or
 * switches the card off, no more than two requests may be out at once, and none once it is closed.
 */

jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-settings.js'),
  isCompanionEnabled: jest.fn(),
}));

jest.mock('../../../src/adapters/lms-detect.js', () => ({
  isCanvasPage: () => true,
  isMoodlePage: () => true,
  isBrightspacePage: () => true,
  detectLms: jest.fn(),
}));

jest.mock('../../../src/features/shared/ai-feature-client.js', () => ({
  getAIMode: jest.fn(),
  generateWithAI: jest.fn(),
  getFailureMessage: jest.fn(),
}));

const { getAIMode } = require('../../../src/features/shared/ai-feature-client.js');
const { isCompanionEnabled } = require('../../../src/features/companion/companion-settings.js');
const { detectLms } = require('../../../src/adapters/lms-detect.js');
const myWeek = require('../../../src/features/companion/my-week-ui.js');
const thisAssignment = require('../../../src/features/companion/this-assignment-ui.js');
const { setDebugLoggingForTests } = require('../../../src/utils/debug-log.js');
const { openFromHome } = require('./lms-home-helpers.js');

const CARD_ID = 'assist-companion-my-week';

let net;

function stalledFetch() {
  return jest.fn((_url, init) => {
    net.calls += 1;
    net.inFlight += 1;
    net.peak = Math.max(net.peak, net.inFlight);
    return new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        net.inFlight -= 1;
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });
  });
}

const settle = async () => {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
};
const enter = el =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
const card = () => document.getElementById(CARD_ID);
const closeCard = () => enter(card().querySelector('.assist-companion-card__close'));
/** What the old chip did: open My week from the AssisT home, or close it when it is open. */
const toggle = () => (card() ? closeCard() : openFromHome('My week'));
const refresh = () =>
  Array.from(document.querySelectorAll(`#${CARD_ID} button`)).find(b =>
    b.textContent.includes('Refresh')
  );

beforeEach(async () => {
  net = { calls: 0, inFlight: 0, peak: 0 };
  global.fetch = stalledFetch();
  isCompanionEnabled.mockResolvedValue(true);
  detectLms.mockReturnValue('canvas');
  document.body.innerHTML = '';
  await myWeek.init();
});

afterEach(() => {
  myWeek.cleanup();
  delete global.fetch;
});

test('opening and closing eleven times never has more than two requests out', async () => {
  for (let i = 0; i < 11; i += 1) {
    await toggle();
    await settle();
  }
  expect(document.getElementById(CARD_ID)).not.toBeNull();
  expect(net.peak).toBeLessThanOrEqual(2);
  expect(net.inFlight).toBeLessThanOrEqual(2);
});

test('a load that throws says so, and Refresh still sends', async () => {
  // A response with no headers makes the client throw outside its own error handling.
  global.fetch = jest.fn(async () => ({ status: 200, ok: true }));
  await openFromHome('My week');
  await settle();
  expect(card().querySelector('[role="status"]').textContent).toBe(
    'Something went wrong getting your week. Press Refresh to try again.'
  );
  const sent = global.fetch.mock.calls.length;
  enter(refresh());
  await settle();
  expect(global.fetch.mock.calls.length).toBeGreaterThan(sent);
});

test('Refresh pressed again and again while loading sends nothing more', async () => {
  await openFromHome('My week');
  await settle();
  const sent = net.calls;
  for (let i = 0; i < 5; i += 1) {
    enter(refresh());
    await settle();
  }
  expect(net.calls).toBe(sent);
  expect(net.peak).toBeLessThanOrEqual(2);
});

test('closing the card leaves nothing in flight', async () => {
  await openFromHome('My week');
  await settle();
  expect(net.inFlight).toBeGreaterThan(0);
  closeCard();
  await settle();
  expect(document.getElementById(CARD_ID)).toBeNull();
  expect(net.inFlight).toBe(0);
});

test('switching the feature off leaves nothing in flight', async () => {
  await openFromHome('My week');
  await settle();
  myWeek.cleanup();
  await settle();
  expect(net.inFlight).toBe(0);
});

test('a closed card fetches no further pages', async () => {
  let answer;
  global.fetch = jest.fn((_url, init) => {
    net.calls += 1;
    return new Promise((resolve, reject) => {
      answer = resolve;
      init.signal?.addEventListener('abort', () =>
        reject(new DOMException('Aborted', 'AbortError'))
      );
    });
  });
  await openFromHome('My week');
  await settle();
  const sent = net.calls;
  closeCard();
  answer({
    status: 200,
    ok: true,
    headers: {
      get: name =>
        name === 'Link'
          ? `<${window.location.origin}/api/v1/planner/items?page=2>; rel="next"`
          : null,
    },
    text: async () => '[]',
  });
  await settle();
  expect(net.calls).toBe(sent);
});

describe.each([
  ['moodle', '<input type="hidden" name="sesskey" value="abc123">'],
  ['brightspace', ''],
])('on %s', (lms, html) => {
  beforeEach(async () => {
    myWeek.cleanup();
    detectLms.mockReturnValue(lms);
    document.body.innerHTML = html;
    await myWeek.init();
  });

  test('never more than two requests out, and none once the card closes', async () => {
    for (let i = 0; i < 5; i += 1) {
      await toggle();
      await settle();
    }
    expect(net.calls).toBeGreaterThan(0);
    expect(net.peak).toBeLessThanOrEqual(2);
    if (card()) {
      closeCard();
      await settle();
    }
    expect(net.inFlight).toBe(0);
  });
});

describe('My week and This assignment together on one Canvas page', () => {
  beforeEach(async () => {
    getAIMode.mockResolvedValue({ isOff: true });
    window.history.pushState({}, '', '/courses/7/assignments/22');
    await thisAssignment.init();
  });

  afterEach(() => {
    thisAssignment.cleanup();
    window.history.pushState({}, '', '/');
  });

  test('share one limit: never more than two requests out in total', async () => {
    await openFromHome('My week');
    await openFromHome('This assignment');
    await settle();
    expect(document.getElementById(CARD_ID)).not.toBeNull();
    expect(document.getElementById('assist-companion-this-assignment')).not.toBeNull();
    expect(net.calls).toBe(2);
    expect(net.peak).toBeLessThanOrEqual(2);
    closeCard();
    await settle();
    // My week's two slots went to the assignment card's queued reads, not to anything new.
    expect(net.inFlight).toBeLessThanOrEqual(2);
    expect(net.peak).toBeLessThanOrEqual(2);
  });

  test("the test report records My week's requests from the shared client, and only those", async () => {
    setDebugLoggingForTests(true);
    global.fetch = jest.fn(async url => ({
      status: 200,
      ok: true,
      headers: { get: () => null },
      text: async () => '[]',
      clone: () => ({ text: async () => '[]' }),
      url,
    }));
    const writeText = jest.fn().mockResolvedValue();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    global.chrome = {
      ...(global.chrome || {}),
      runtime: { getManifest: () => ({ version: '1' }) },
    };
    try {
      await openFromHome('This assignment');
      await openFromHome('My week');
      await settle();
      const copy = Array.from(document.querySelectorAll(`#${CARD_ID} button`)).find(b =>
        b.textContent.includes('Copy test report')
      );
      enter(copy);
      await settle();
      const report = writeText.mock.calls[0][0];
      expect(report).toContain('GET /api/v1/planner/items | status 200 | ok | items 0');
      expect(report).toContain('GET /api/v1/users/self/missing_submissions | status 200');
      expect(report).not.toContain('GET /api/v1/courses');
      expect(report).not.toMatch(/^ {2}3\./m);
    } finally {
      setDebugLoggingForTests(false);
      delete navigator.clipboard;
    }
  });
});
