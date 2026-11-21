/**
 * @jest-environment jsdom
 *
 * Unit tests for this-page-ui.js: the "This page" card on LMS pages, with the page's reading
 * time, a Calm mode switch, and Listen to the course. Buttons use attachAccessibleHandler, which
 * acts on click and on Enter/Space; the Calm mode switch is a checkbox bound on change.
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

const { isCompanionEnabled } = require('../../../src/features/companion/companion-settings.js');
const { detectLms } = require('../../../src/adapters/lms-detect.js');
const { getSharedCanvasClient } = require('../../../src/adapters/canvas-api.js');
const { createSavedUtterance } = require('../../../src/utils/speech-voice.js');
const { CALM_MODE_KEY, CALM_STYLE_ID } = require('../../../src/features/companion/calm-mode.js');
const thisPage = require('../../../src/features/companion/this-page-ui.js');

const {
  homeAbsent,
  homeToggle,
  homeOffers,
  homePanel,
  openFromHome,
  panelCard,
  panelTab,
} = require('./lms-home-helpers.js');
const CARD_ID = 'assist-companion-this-page';
const ORIGIN = window.location.origin;

const MODULES = [
  {
    id: 1,
    name: 'Week 1',
    items: [
      { type: 'Page', title: 'Introduction', page_url: 'introduction' },
      { type: 'File', title: 'Slides.pdf', html_url: `${ORIGIN}/courses/12/modules/items/3` },
      { type: 'Page', title: 'Colour', page_url: 'colour' },
    ],
  },
];

const PAGES = {
  introduction: '<p>Welcome to the course.</p><p>Here is the plan.</p>',
  colour: '<p>Colour has three parts.</p>',
};

const client = {};

function press(el) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

async function settle() {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

const card = () => document.getElementById(CARD_ID);
const status = () => card().querySelector('[role="status"]');
const calmSwitch = () => card().querySelector('input[type="checkbox"]');
const buttonNamed = text =>
  Array.from(card().querySelectorAll('button')).find(b => b.textContent.trim() === text);
const spoken = () => window.speechSynthesis.speak.mock.calls.map(call => call[0].text);
const lastUtterance = () => window.speechSynthesis.speak.mock.calls.at(-1)[0];

async function openCard() {
  await thisPage.init();
  await openFromHome('This page');
  await settle();
}

let realFrame;

beforeEach(() => {
  realFrame = window.requestAnimationFrame;
  window.requestAnimationFrame = callback => callback();
  client.getCourseModules = jest.fn().mockResolvedValue({ ok: true, data: MODULES });
  client.getCoursePage = jest.fn(({ pageUrl }) =>
    Promise.resolve({ ok: true, data: { title: pageUrl, body: PAGES[pageUrl] } })
  );
  client.forgetSignedOut = jest.fn();
  getSharedCanvasClient.mockReturnValue(client);
  isCompanionEnabled.mockResolvedValue(true);
  detectLms.mockReturnValue('canvas');
  createSavedUtterance.mockImplementation(async text => ({ text }));
  window.speechSynthesis = { cancel: jest.fn(), speak: jest.fn() };
  window.history.pushState({}, '', '/courses/12/pages/introduction');
  document.body.innerHTML = `
    <div id="application"><div id="content">
      <h1>Introduction</h1><p>${'word '.repeat(450)}</p>
    </div><aside id="right-side-wrapper">To Do ${'side '.repeat(900)}</aside></div>`;
});

afterEach(() => {
  thisPage.cleanup();
  window.requestAnimationFrame = realFrame;
  delete window.speechSynthesis;
  window.history.pushState({}, '', '/');
});

describe('init()', () => {
  test('puts This page on the AssisT home of an LMS page and makes no request', async () => {
    await thisPage.init();
    expect(isCompanionEnabled).toHaveBeenCalledWith('thisPage');
    expect(await homeOffers('This page')).toBe(true);
    expect(document.getElementById('assist-companion-this-page-toggle')).toBeNull();
    expect(document.getElementById('assist-companion-dock')).toBeNull();
    expect(client.getCourseModules).not.toHaveBeenCalled();
    expect(client.getCoursePage).not.toHaveBeenCalled();
  });

  test('switched off, or not an LMS page: not on the home and no calm mode', async () => {
    chrome.storage.local.get.mockResolvedValue({ [CALM_MODE_KEY]: true });
    isCompanionEnabled.mockResolvedValue(false);
    await thisPage.init();
    expect(await homeAbsent()).toBe(true);
    expect(document.getElementById(CALM_STYLE_ID)).toBeNull();

    isCompanionEnabled.mockResolvedValue(true);
    detectLms.mockReturnValue(null);
    await thisPage.init();
    expect(await homeAbsent()).toBe(true);
  });

  test('applies saved calm mode on page load, and cleanup takes it off', async () => {
    chrome.storage.local.get.mockResolvedValue({ [CALM_MODE_KEY]: true });
    await thisPage.init();
    expect(document.getElementById(CALM_STYLE_ID)).not.toBeNull();
    thisPage.cleanup();
    expect(document.getElementById(CALM_STYLE_ID)).toBeNull();
    expect(await homeAbsent()).toBe(true);
  });

  test('calm mode stays off when it was not turned on', async () => {
    await thisPage.init();
    expect(document.getElementById(CALM_STYLE_ID)).toBeNull();
  });

  test('a cleanup during init leaves nothing behind', async () => {
    chrome.storage.local.get.mockResolvedValue({ [CALM_MODE_KEY]: true });
    const pending = thisPage.init();
    thisPage.cleanup();
    await pending;
    expect(document.getElementById(CALM_STYLE_ID)).toBeNull();
    expect(await homeAbsent()).toBe(true);
  });

  test('idempotent: one menu item however often it runs', async () => {
    await thisPage.init();
    await thisPage.init();
    homeToggle().click();
    const items = [...document.querySelectorAll('#assist-lms-home-menu button')].filter(
      btn => btn.textContent === 'This page'
    );
    expect(items).toHaveLength(1);
  });
});

describe('the card', () => {
  test('opens in the AssisT panel with focus on the card, makes no request, and Escape closes it', async () => {
    await openCard();
    expect(card()).not.toBeNull();
    expect(homePanel().contains(card())).toBe(true);
    expect(card().classList.contains('assist-companion-card--floating')).toBe(false);
    expect(document.activeElement).toBe(panelCard('thisPage'));
    expect(client.getCourseModules).not.toHaveBeenCalled();
    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(homeToggle());
  });

  test('opening it again selects its tab and keeps the card as it is', async () => {
    await openCard();
    const first = card();
    await openFromHome('This page');
    await settle();
    expect(card()).toBe(first);
    expect(panelTab('thisPage').getAttribute('aria-selected')).toBe('true');
  });

  test('its own close drops the card and returns focus to the AssisT button', async () => {
    await openCard();
    press(card().querySelector('.assist-companion-card__close'));
    await settle();
    expect(card()).toBeNull();
    expect(homePanel()).toBeNull();
    expect(document.activeElement).toBe(homeToggle());
  });

  test('cleanup closes the card and takes This page off the home', async () => {
    await openCard();
    thisPage.cleanup();
    expect(card()).toBeNull();
    expect(panelTab('thisPage')).toBeNull();
    expect(await homeAbsent()).toBe(true);
  });

  test("shows the reading time of the page's main content only", async () => {
    await openCard();
    // 451 words in #content; the sidebar's words are not counted.
    expect(card().textContent).toContain('About 3 minutes to read');
  });

  test('says so when the page has no main text', async () => {
    document.body.innerHTML = '<div id="content"></div>';
    await openCard();
    expect(card().textContent).toMatch(/no text on this page to time/i);
  });

  test('AssisT UI inside the main content is not counted', async () => {
    document.body.innerHTML = `<main><p>${'word '.repeat(50)}</p>
      <div id="assist-note">${'extra '.repeat(900)}</div></main>`;
    detectLms.mockReturnValue('brightspace');
    await openCard();
    expect(card().textContent).toContain('Under a minute to read');
  });
});

describe('calm mode switch', () => {
  test('is a labelled switch that applies, removes and remembers calm mode', async () => {
    await openCard();
    const input = calmSwitch();
    expect(input.getAttribute('role')).toBe('switch');
    expect(input.labels[0].textContent).toMatch(/calm mode/i);
    expect(input.checked).toBe(false);

    input.checked = true;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(document.getElementById(CALM_STYLE_ID)).not.toBeNull();
    expect(chrome.storage.local.set).toHaveBeenCalledWith({ [CALM_MODE_KEY]: true });
    expect(status().textContent).toMatch(/calm mode on/i);

    input.checked = false;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(document.getElementById(CALM_STYLE_ID)).toBeNull();
    expect(chrome.storage.local.remove).toHaveBeenCalledWith(CALM_MODE_KEY);
    expect(status().textContent).toMatch(/calm mode off/i);
  });

  test('tells the student when calm mode is limited on a quiz or submission page', async () => {
    await openCard();
    expect(card().textContent).not.toMatch(/keeps quiz and submission panels/);
    thisPage.cleanup();

    window.history.pushState({}, '', '/courses/12/assignments/56');
    await openCard();
    expect(card().textContent).toContain(
      'Calm mode keeps quiz and submission panels on this page.'
    );
    expect(calmSwitch().getAttribute('aria-describedby')).toBeTruthy();
  });

  test('shows as on when calm mode is already on', async () => {
    chrome.storage.local.get.mockResolvedValue({ [CALM_MODE_KEY]: true });
    await openCard();
    expect(calmSwitch().checked).toBe(true);
  });
});

describe('listen to the course on Canvas', () => {
  test('outside a course, the card says where it works and offers no Start', async () => {
    window.history.pushState({}, '', '/calendar');
    await openCard();
    expect(buttonNamed('Start')).toBeUndefined();
    expect(card().textContent).toMatch(/open any page in one of your courses/i);
  });

  test('another LMS has no playlist and says so', async () => {
    detectLms.mockReturnValue('blackboard');
    await openCard();
    expect(buttonNamed('Start')).toBeUndefined();
    expect(card().textContent).toMatch(/isn't available on Blackboard/i);
  });

  test('Start reads the modules once and only the first page, in the saved voice', async () => {
    await openCard();
    press(buttonNamed('Start'));
    await settle();
    expect(client.forgetSignedOut).toHaveBeenCalled();
    expect(client.getCourseModules).toHaveBeenCalledTimes(1);
    expect(client.getCourseModules.mock.calls[0][0].courseId).toBe('12');
    expect(client.getCoursePage).toHaveBeenCalledTimes(1);
    expect(client.getCoursePage.mock.calls[0][0].pageUrl).toBe('introduction');
    expect(createSavedUtterance).toHaveBeenCalledWith('Welcome to the course.');
    expect(status().textContent).toBe('Now reading: Introduction (1 of 2)');
  });

  test('lists items it cannot read aloud, with a link to open them', async () => {
    await openCard();
    press(buttonNamed('Start'));
    await settle();
    const item = Array.from(card().querySelectorAll('li')).find(li =>
      li.textContent.includes('Slides.pdf')
    );
    expect(item.textContent).toMatch(/not read aloud: open it/i);
    expect(item.querySelector('a').getAttribute('href')).toBe(
      `${ORIGIN}/courses/12/modules/items/3`
    );
    const current = card().querySelector('[aria-current="true"]');
    expect(current.textContent).toContain('Introduction');
  });

  test('reads paragraph after paragraph, then moves on to the next page by itself', async () => {
    await openCard();
    press(buttonNamed('Start'));
    await settle();
    lastUtterance().onend();
    await settle();
    expect(spoken()).toEqual(['Welcome to the course.', 'Here is the plan.']);
    expect(client.getCoursePage).toHaveBeenCalledTimes(1);

    lastUtterance().onend();
    await settle();
    expect(client.getCoursePage).toHaveBeenCalledTimes(2);
    expect(spoken().at(-1)).toBe('Colour has three parts.');
    expect(status().textContent).toBe('Now reading: Colour (2 of 2)');

    lastUtterance().onend();
    await settle();
    expect(status().textContent).toMatch(/end of the course pages/i);
  });

  test('Next and Previous move between pages; Previous replays without asking again', async () => {
    await openCard();
    press(buttonNamed('Start'));
    await settle();
    press(buttonNamed('Next'));
    await settle();
    expect(status().textContent).toBe('Now reading: Colour (2 of 2)');
    press(buttonNamed('Next'));
    await settle();
    expect(status().textContent).toMatch(/last page/i);

    press(buttonNamed('Previous'));
    await settle();
    expect(status().textContent).toBe('Now reading: Introduction (1 of 2)');
    expect(client.getCoursePage).toHaveBeenCalledTimes(2);
    press(buttonNamed('Previous'));
    await settle();
    expect(status().textContent).toMatch(/first page/i);
  });

  test('Next before Start starts at the first page', async () => {
    await openCard();
    press(buttonNamed('Next'));
    await settle();
    expect(status().textContent).toBe('Now reading: Introduction (1 of 2)');
  });

  test('Stop cancels the speech and the page being fetched; a stale end changes nothing', async () => {
    let signal;
    await openCard();
    press(buttonNamed('Start'));
    await settle();
    const first = lastUtterance();
    client.getCoursePage.mockImplementation(options => {
      signal = options.signal;
      return new Promise(() => {});
    });
    press(buttonNamed('Next'));
    await settle();
    press(buttonNamed('Stop'));
    await settle();
    expect(signal.aborted).toBe(true);
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
    expect(status().textContent).toMatch(/stopped/i);

    const calls = window.speechSynthesis.speak.mock.calls.length;
    first.onend();
    await settle();
    expect(window.speechSynthesis.speak).toHaveBeenCalledTimes(calls);
    expect(status().textContent).toMatch(/stopped/i);
  });

  test('Stop clears the "now reading" marker from the list', async () => {
    await openCard();
    press(buttonNamed('Start'));
    await settle();
    expect(card().textContent).toContain('(now reading)');
    press(buttonNamed('Stop'));
    await settle();
    expect(card().textContent).not.toContain('(now reading)');
    expect(card().querySelector('[aria-current]')).toBeNull();
  });

  test('the marker goes when the last page has been read', async () => {
    await openCard();
    press(buttonNamed('Next'));
    await settle();
    press(buttonNamed('Next'));
    await settle();
    lastUtterance().onend();
    await settle();
    expect(status().textContent).toMatch(/end of the course pages/i);
    expect(card().querySelector('[aria-current]')).toBeNull();
  });

  test('an utterance still being prepared when Next is pressed is never spoken', async () => {
    let releaseFirst;
    createSavedUtterance.mockImplementationOnce(
      text =>
        new Promise(resolve => {
          releaseFirst = () => resolve({ text, first: true });
        })
    );
    await openCard();
    press(buttonNamed('Start'));
    await settle();
    press(buttonNamed('Next'));
    await settle();
    releaseFirst();
    await settle();
    expect(window.speechSynthesis.speak.mock.calls.some(call => call[0].first)).toBe(false);
    expect(spoken()).toEqual(['Colour has three parts.']);
  });

  test('a voice that cannot be set up stops the reading and says so', async () => {
    createSavedUtterance.mockRejectedValueOnce(new Error('storage'));
    await openCard();
    press(buttonNamed('Start'));
    await settle();
    expect(status().textContent).toBe('Reading stopped.');
    expect(window.speechSynthesis.speak).not.toHaveBeenCalled();
  });

  test('closing the card stops reading and cancels the modules read in flight', async () => {
    let signal;
    client.getCourseModules.mockImplementation(options => {
      signal = options.signal;
      return new Promise(() => {});
    });
    await openCard();
    press(buttonNamed('Start'));
    await settle();
    press(card().querySelector('.assist-companion-card__close'));
    expect(signal.aborted).toBe(true);
    expect(card()).toBeNull();
  });

  test('cleanup stops a reading in progress', async () => {
    await openCard();
    press(buttonNamed('Start'));
    await settle();
    window.speechSynthesis.cancel.mockClear();
    thisPage.cleanup();
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
  });

  test('a signed-out answer says so, without shame words', async () => {
    client.getCourseModules.mockResolvedValue({ ok: false, reason: 'signed-out' });
    await openCard();
    press(buttonNamed('Start'));
    await settle();
    expect(status().textContent).toMatch(/signed out of Canvas/i);
    expect(window.speechSynthesis.speak).not.toHaveBeenCalled();
  });

  test('a page with no text says so and waits for Next', async () => {
    client.getCoursePage.mockResolvedValue({ ok: true, data: { body: '' } });
    await openCard();
    press(buttonNamed('Start'));
    await settle();
    expect(status().textContent).toMatch(/no text to read aloud/i);
    expect(window.speechSynthesis.speak).not.toHaveBeenCalled();
  });

  test('the Now reading message is set on the frame after the change', async () => {
    const frames = [];
    window.requestAnimationFrame = callback => frames.push(callback);
    await openCard();
    press(buttonNamed('Start'));
    await settle();
    expect(status().textContent).not.toMatch(/now reading/i);
    frames.splice(0).forEach(callback => callback());
    expect(status().textContent).toBe('Now reading: Introduction (1 of 2)');
  });
});

describe('listen to the course on Moodle', () => {
  beforeEach(() => {
    detectLms.mockReturnValue('moodle');
    window.history.pushState({}, '', '/course/view.php?id=5');
    document.body.innerHTML = `
      <div id="page-wrapper"><div id="region-main"><div role="main">
        <h3 class="sectionname">Week 1</h3>
        <a href="${ORIGIN}/mod/page/view.php?id=11">Welcome</a>
        <a href="${ORIGIN}/mod/resource/view.php?id=12">Reading list</a>
        <a href="${ORIGIN}/mod/page/view.php?id=14">Colour theory</a>
      </div></div></div>`;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      redirected: false,
      url: `${ORIGIN}/mod/page/view.php?id=11`,
      text: () =>
        Promise.resolve('<div id="region-main"><div role="main"><p>Hello Moodle.</p></div></div>'),
    });
    window.fetch = global.fetch;
  });

  afterEach(() => {
    delete global.fetch;
    delete window.fetch;
  });

  test('Start reads the course page from the page and fetches only the first page', async () => {
    await openCard();
    expect(global.fetch).not.toHaveBeenCalled();
    press(buttonNamed('Start'));
    await settle();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch.mock.calls[0][0]).toBe(`${ORIGIN}/mod/page/view.php?id=11`);
    expect(global.fetch.mock.calls[0][1]).toMatchObject({
      method: 'GET',
      credentials: 'same-origin',
    });
    expect(createSavedUtterance).toHaveBeenCalledWith('Hello Moodle.');
    expect(status().textContent).toBe('Now reading: Welcome (1 of 2)');
  });
});
