/**
 * @jest-environment jsdom
 *
 * The AssisT home on a learning site: one button in the bottom-right corner, the page's main action
 * beside it, a disclosure menu, and one panel that holds the learning-site cards as tabs.
 *
 * jsdom reports every box as 0x0, so the lift clear of the page's own footer button is checked by
 * giving the elements involved real rectangles; nothing here asserts a layout jsdom cannot measure.
 *
 * EVENT DISPATCH NOTE: every control uses attachAccessibleHandler(), which wires click plus
 * Enter/Space. Trigger them with click() or a keydown.
 */

import {
  registerLmsCard,
  setPageAction,
  showInPanel,
  isInPanel,
  closeInPanel,
  cleanupLmsHome,
} from '../../../src/features/companion/lms-home.js';
import { createCompanionCard } from '../../../src/features/companion/companion-ui.js';
import { CORNER, EDGE_INSET, layoutRail, railExtent, resetRails } from '../../../src/utils/corner-slots.js';
import { attachAccessibleHandler } from '../../../src/utils/event-handlers.js';

const HOME = '#assist-lms-home';
const MENU = '#assist-lms-home-menu';
const PANEL = '#assist-lms-home-panel';
const LEVEL_KEY = 'lmsHomeLevelSites';

let stored;
let storageListeners;

function installChrome(initial = {}) {
  stored = { ...initial };
  storageListeners = new Set();
  const get = jest.fn((key, callback) => {
    const keys = Array.isArray(key) ? key : [key];
    const out = {};
    for (const k of keys) {
      if (k in stored) {
        out[k] = stored[k];
      }
    }
    if (typeof callback === 'function') {
      callback(out);
    }
    return Promise.resolve(out);
  });
  const set = jest.fn(values => {
    Object.assign(stored, values);
    return Promise.resolve();
  });
  global.chrome = {
    storage: {
      local: { get, set },
      onChanged: {
        addListener: fn => storageListeners.add(fn),
        removeListener: fn => storageListeners.delete(fn),
      },
    },
  };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function setViewport(width, height = 800) {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true, writable: true });
}

const $ = selector => document.querySelector(selector);
const isShown = el => Boolean(el) && el.closest('[hidden]') === null;
const homeButtons = () => [...$(HOME).querySelectorAll('button')].filter(isShown);
const toggle = () => $('.assist-lms-home__toggle');
const handle = () => $('.assist-lms-home__handle');
const mainBtn = () => $('.assist-lms-home__main');
const menu = () => $(MENU);
const menuItem = text =>
  [...menu().querySelectorAll('button')].find(btn => btn.textContent.includes(text));
const tabs = () => [...$(PANEL).querySelectorAll('[role="tab"]')];

function key(target, keyName, extra = {}) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: keyName, bubbles: true, ...extra }));
}

function altShift(letter) {
  document.activeElement.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: letter.toUpperCase(),
      code: `Key${letter.toUpperCase()}`,
      altKey: true,
      shiftKey: true,
      bubbles: true,
    })
  );
}

function card(keyName, label, open = jest.fn()) {
  return { key: keyName, label, short: label.split(' ')[0], open };
}

/** A card root as the card modules will build it: a non-floating companion card. */
function adoptedCard(keyName, title) {
  const built = createCompanionCard({ id: `test-card-${keyName}`, title, escapeCloses: false });
  built.body.textContent = `${title} content`;
  const close = jest.fn(() => built.close());
  showInPanel({ key: keyName, title, root: built.root, close });
  return { ...built, close };
}

beforeEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  resetRails();
  setViewport(1200, 800);
  installChrome();
});

afterEach(() => cleanupLmsHome());

describe('mounting', () => {
  test('nothing is on the page until a card or a page action arrives', () => {
    expect($(HOME)).toBeNull();
  });

  test('the first card mounts one home in the bottom-right rail slot', async () => {
    registerLmsCard(card('myWeek', 'My week'));
    registerLmsCard(card('thisPage', 'This page'));
    await flush();

    expect(document.querySelectorAll(HOME)).toHaveLength(1);
    expect($(HOME).style.position).toBe('fixed');
    expect($(HOME).style.right).toBe(`${EDGE_INSET}px`);
    expect(railExtent(CORNER.BOTTOM_RIGHT)).toBeGreaterThan(EDGE_INSET);
  });

  test('a page action on its own mounts the home, and clearing it unmounts it', async () => {
    const clear = setPageAction({ label: 'Read this page', short: 'Read', run: jest.fn() });
    await flush();
    expect($(HOME)).not.toBeNull();

    clear();
    expect($(HOME)).toBeNull();
    expect(railExtent(CORNER.BOTTOM_RIGHT)).toBe(EDGE_INSET);
  });

  test('unregistering the last card leaves the corner to the page', async () => {
    const offA = registerLmsCard(card('myWeek', 'My week'));
    const offB = registerLmsCard(card('thisPage', 'This page'));
    await flush();
    offA();
    expect($(HOME)).not.toBeNull();
    offB();
    expect($(HOME)).toBeNull();
    expect(railExtent(CORNER.BOTTOM_RIGHT)).toBe(EDGE_INSET);
  });

  test('a key that is not a learning-site card is refused', () => {
    expect(() => registerLmsCard(card('timer', 'Timer'))).toThrow();
  });
});

describe('the main action', () => {
  test('the page action wins, shown with its label, and pressing it runs it', async () => {
    const run = jest.fn();
    registerLmsCard(card('myWeek', 'My week'));
    setPageAction({ label: 'Read this assignment', short: 'Read', run });
    await flush();

    expect(mainBtn().textContent).toContain('Read this assignment');
    mainBtn().click();
    expect(run).toHaveBeenCalledTimes(1);
  });

  test('without a page action My week is the main action, wherever it registered', async () => {
    const myWeek = card('myWeek', 'My week');
    registerLmsCard(card('thisPage', 'This page'));
    registerLmsCard(myWeek);
    await flush();

    expect(mainBtn().textContent).toBe('My week');
    mainBtn().click();
    expect(myWeek.open).toHaveBeenCalledTimes(1);
  });

  test('without My week the first registered card is the main action', async () => {
    registerLmsCard(card('thisPage', 'This page'));
    registerLmsCard(card('feedbackLibrary', 'Feedback library'));
    await flush();
    expect(mainBtn().textContent).toBe('This page');
  });

  test('the latest page action wins, and a stale clear leaves the newer one alone', async () => {
    const clearFirst = setPageAction({ label: 'Read the stream', short: 'Read', run: jest.fn() });
    setPageAction({ label: 'Read the classwork', short: 'Read', run: jest.fn() });
    await flush();
    clearFirst();
    expect(mainBtn().textContent).toContain('Read the classwork');
  });

  test('clearing the page action falls back to My week', async () => {
    registerLmsCard(card('myWeek', 'My week'));
    const clear = setPageAction({ label: 'Read this page', short: 'Read', run: jest.fn() });
    await flush();
    clear();
    expect(mainBtn().textContent).toBe('My week');
  });

  test('on a narrow screen the main button shows its short label', async () => {
    setViewport(400);
    setPageAction({ label: 'Read this assignment', short: 'Read', run: jest.fn() });
    await flush();
    expect(mainBtn().textContent).toContain('Read');
    expect(mainBtn().textContent).not.toContain('this assignment');
  });

  // Fails if: every registration rebuilds the buttons, so the one a student is on is replaced.
  test('a card that registers later leaves the main button in place', async () => {
    setPageAction({ label: 'Read this assignment', short: 'Read', run: jest.fn() });
    await flush();
    const before = mainBtn();
    registerLmsCard(card('citations', 'Citations'));
    await flush();
    expect(mainBtn()).toBe(before);
  });

  test('a page action set again with the same label runs the new one', async () => {
    const first = jest.fn();
    const second = jest.fn();
    setPageAction({ label: 'Read this page', short: 'Read', run: first });
    setPageAction({ label: 'Read this page', short: 'Read', run: second });
    await flush();
    mainBtn().click();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('how much AssisT shows', () => {
  let library;

  beforeEach(() => {
    library = card('feedbackLibrary', 'Feedback library');
    registerLmsCard(card('myWeek', 'My week'));
    registerLmsCard(card('thisAssignment', 'This assignment'));
    registerLmsCard(library);
  });

  test('Quiet, the default: the main action and the AssisT disclosure button', () => {
    expect(homeButtons()).toEqual([mainBtn(), toggle()]);
    expect(toggle().textContent).toContain('AssisT');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(toggle().getAttribute('aria-controls')).toBe('assist-lms-home-menu');
  });

  test('Full adds one button per other registered card, each opening its card', () => {
    toggle().click();
    menuItem('Full').click();

    const labels = homeButtons().map(btn => btn.textContent);
    expect(labels).toEqual([
      'My week',
      'This assignment',
      'Feedback library',
      expect.stringContaining('AssisT'),
    ]);

    homeButtons()
      .find(btn => btn.textContent === 'Feedback library')
      .click();
    expect(library.open).toHaveBeenCalledTimes(1);
  });

  test('Away leaves one handle that opens the menu', () => {
    toggle().click();
    menuItem('Away').click();

    expect(homeButtons()).toEqual([handle()]);
    expect(handle().textContent).toBe('A');
    expect(handle().getAttribute('aria-label')).toBe(
      'AssisT, put away on this site. Opens the menu'
    );
    handle().click();
    expect(isShown(menu())).toBe(true);
    expect(handle().getAttribute('aria-expanded')).toBe('true');
  });

  test('the level is remembered for this site, and Quiet forgets it', async () => {
    toggle().click();
    menuItem('Full').click();
    await flush();
    expect(stored[LEVEL_KEY]).toEqual({ [location.origin]: 'full' });

    toggle().click();
    menuItem('Quiet').click();
    await flush();
    expect(stored[LEVEL_KEY]).toEqual({});
  });
});

test('a remembered level is restored when the home mounts', async () => {
  installChrome({ [LEVEL_KEY]: { [location.origin]: 'away', 'https://other.example': 'full' } });
  registerLmsCard(card('myWeek', 'My week'));
  await flush();
  expect(homeButtons()).toEqual([handle()]);
});

describe('the menu', () => {
  beforeEach(() => {
    registerLmsCard(card('myWeek', 'My week'));
    registerLmsCard(card('thisPage', 'This page'));
    setPageAction({ label: 'Read this assignment', short: 'Read', run: jest.fn() });
  });

  test('is a disclosure, not a menu, grouped in order with registered items only', () => {
    toggle().click();

    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(isShown(menu())).toBe(true);
    expect(menu().getAttribute('role')).not.toBe('menu');
    expect(menu().querySelector('[role^="menuitem"]')).toBeNull();

    const headings = [...menu().querySelectorAll('.assist-lms-home__group-title')].map(
      h => h.textContent
    );
    expect(headings).toEqual(['On this page', 'Your course', 'How much AssisT shows']);

    const groups = [...menu().querySelectorAll('.assist-lms-home__group')];
    const itemsOf = group => [...group.querySelectorAll('button')].map(b => b.textContent);
    expect(itemsOf(groups[0])).toEqual([expect.stringContaining('Read this assignment'), 'This page']);
    expect(itemsOf(groups[1])).toEqual(['My week']);
    expect(itemsOf(groups[2])).toEqual(['Full', 'Quiet', 'Away']);
    expect(menuItem('Quiet').getAttribute('aria-pressed')).toBe('true');
    expect(menuItem('Full').getAttribute('aria-pressed')).toBe('false');
  });

  test('a group with nothing in it is left out', async () => {
    cleanupLmsHome();
    registerLmsCard(card('myWeek', 'My week'));
    await flush();
    toggle().click();
    const headings = [...menu().querySelectorAll('.assist-lms-home__group-title')].map(
      h => h.textContent
    );
    expect(headings).toEqual(['Your course', 'How much AssisT shows']);
  });

  test('Escape closes it and puts focus back on the AssisT button', () => {
    toggle().click();
    menuItem('My week').focus();
    key(document.activeElement, 'Escape');

    expect(isShown(menu())).toBe(false);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle());
  });

  test('opened with the mouse, Escape from the page closes it', async () => {
    registerLmsCard(card('myWeek', 'My week'));
    await flush();
    // A mouse press through the shared helper never focuses the button: focus stays on the body.
    toggle().click();
    document.body.focus();
    expect(isShown(menu())).toBe(true);

    key(document.body, 'Escape');

    expect(isShown(menu())).toBe(false);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
  });

  test('opened with the mouse over the panel, Escape closes the menu and leaves the panel', async () => {
    registerLmsCard(card('myWeek', 'My week'));
    await flush();
    adoptedCard('myWeek', 'My week');
    tabs()[0].focus();
    toggle().click();
    tabs()[0].focus();

    key(tabs()[0], 'Escape');

    expect(isShown(menu())).toBe(false);
    expect($(PANEL)).not.toBeNull();
  });

  test('while it is open the AssisT button stacks above the panel it would open under', async () => {
    registerLmsCard(card('myWeek', 'My week'));
    await flush();
    toggle().click();
    expect($(HOME).classList.contains('assist-lms-home--menu-open')).toBe(true);
    key(menu(), 'Escape');
    expect($(HOME).classList.contains('assist-lms-home--menu-open')).toBe(false);
  });

  test('a press outside closes it and puts focus back on the AssisT button', () => {
    const pageButton = document.createElement('div');
    document.body.appendChild(pageButton);
    toggle().click();
    menuItem('My week').focus();

    pageButton.click();

    expect(isShown(menu())).toBe(false);
    expect(document.activeElement).toBe(toggle());
  });

  test('a press inside does not close it, and pressing the button again does', () => {
    toggle().click();
    menu().click();
    expect(isShown(menu())).toBe(true);
    toggle().click();
    expect(isShown(menu())).toBe(false);
  });

  test('choosing an item opens it and closes the menu', async () => {
    cleanupLmsHome();
    const thisPage = card('thisPage', 'This page');
    registerLmsCard(card('myWeek', 'My week'));
    registerLmsCard(thisPage);
    await flush();
    toggle().click();
    menuItem('This page').click();

    expect(thisPage.open).toHaveBeenCalledTimes(1);
    expect(isShown(menu())).toBe(false);
  });

  test('choosing a level applies it and closes the menu', () => {
    toggle().click();
    menuItem('Full').click();
    expect(isShown(menu())).toBe(false);
    toggle().click();
    expect(menuItem('Full').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('the panel', () => {
  beforeEach(() => {
    registerLmsCard(card('myWeek', 'My week'));
    registerLmsCard(card('thisPage', 'This page'));
    registerLmsCard(card('feedbackLibrary', 'Feedback library'));
  });

  const panelHeader = () => $(PANEL).querySelector(':scope > .assist-companion-card__header');
  const tablist = () => $(PANEL).querySelector('.assist-lms-home__tablist');

  test('with one card it shows only that card: one heading, one close, no tab, focus on the card', () => {
    const week = adoptedCard('myWeek', 'My week');
    const panel = $(PANEL);

    expect(panel.classList.contains('assist-companion-card--floating')).toBe(true);
    expect(panel.contains(week.root)).toBe(true);
    expect(isShown(tablist())).toBe(false);
    expect(isShown(panelHeader())).toBe(false);
    const shownTitles = [...panel.querySelectorAll('.assist-companion-card__title')].filter(isShown);
    expect(shownTitles.map(t => t.textContent)).toEqual(['My week']);
    const shownCloses = [...panel.querySelectorAll('.assist-companion-card__close')].filter(isShown);
    expect(shownCloses).toEqual([week.root.querySelector('.assist-companion-card__close')]);
    // No tab to label it, so it is not a tab panel; the card is named by its own title.
    expect(panel.querySelector('[role="tabpanel"]')).toBeNull();
    expect(document.activeElement).toBe(week.root);
    expect(isInPanel('myWeek')).toBe(true);
    expect(isInPanel('thisPage')).toBe(false);
  });

  test('a second card brings the tabs and the panel header back, and is selected', () => {
    const week = adoptedCard('myWeek', 'My week');
    const page = adoptedCard('thisPage', 'This page');
    const panel = $(PANEL);

    expect(document.querySelectorAll(PANEL)).toHaveLength(1);
    expect(isShown(tablist())).toBe(true);
    expect(tablist().getAttribute('role')).toBe('tablist');
    expect(isShown(panelHeader())).toBe(true);
    expect(panelHeader().querySelector('.assist-companion-card__title').textContent).toBe('AssisT');
    expect(
      panelHeader().querySelector('.assist-companion-card__close').getAttribute('aria-label')
    ).toBe('Close the AssisT panel');
    expect(tabs().map(t => t.textContent)).toEqual(['My week', 'This page']);
    expect(tabs().map(t => t.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    expect(isShown(week.root)).toBe(false);
    expect(isShown(page.root)).toBe(true);
    expect(tabs().map(t => t.tabIndex)).toEqual([-1, 0]);
    for (const [tab, root] of [
      [tabs()[0], week.root],
      [tabs()[1], page.root],
    ]) {
      const tabpanel = root.closest('[role="tabpanel"]');
      expect(panel.contains(tabpanel)).toBe(true);
      expect(tabpanel.getAttribute('aria-labelledby')).toBe(tab.id);
      expect(tab.getAttribute('aria-controls')).toBe(tabpanel.id);
    }
  });

  test('showing a card that is already in the panel selects its tab', () => {
    const week = adoptedCard('myWeek', 'My week');
    adoptedCard('thisPage', 'This page');
    showInPanel({ key: 'myWeek', title: 'My week', root: week.root, close: week.close });

    expect(tabs()).toHaveLength(2);
    expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
    expect(isShown(week.root)).toBe(true);
  });

  test('pressing a tab selects it', () => {
    const week = adoptedCard('myWeek', 'My week');
    adoptedCard('thisPage', 'This page');
    tabs()[0].click();
    expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
    expect(isShown(week.root)).toBe(true);
  });

  test('arrow keys, Home and End move between tabs, wrapping, and select', () => {
    adoptedCard('myWeek', 'My week');
    adoptedCard('thisPage', 'This page');
    adoptedCard('feedbackLibrary', 'Feedback library');
    const [a, b, c] = tabs();
    c.focus();

    key(c, 'ArrowRight');
    expect(document.activeElement).toBe(a);
    expect(a.getAttribute('aria-selected')).toBe('true');
    key(a, 'ArrowLeft');
    expect(document.activeElement).toBe(c);
    key(c, 'Home');
    expect(document.activeElement).toBe(a);
    key(a, 'End');
    expect(document.activeElement).toBe(c);
    key(c, 'ArrowLeft');
    expect(document.activeElement).toBe(b);
    expect(b.getAttribute('aria-selected')).toBe('true');
  });

  test("a card's own close drops its tab and focuses the neighbour", async () => {
    adoptedCard('myWeek', 'My week');
    adoptedCard('thisPage', 'This page');
    const library = adoptedCard('feedbackLibrary', 'Feedback library');
    library.root.querySelector('.assist-companion-card__close').click();
    await flush();

    expect(tabs().map(t => t.textContent)).toEqual(['My week', 'This page']);
    expect(document.activeElement).toBe(tabs()[1]);
    expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
    expect(isInPanel('feedbackLibrary')).toBe(false);
  });

  test('closing back down to one card hides the tabs again and focuses that card', async () => {
    const week = adoptedCard('myWeek', 'My week');
    const page = adoptedCard('thisPage', 'This page');
    page.root.querySelector('.assist-companion-card__close').click();
    await flush();

    expect(isShown(tablist())).toBe(false);
    expect(isShown(panelHeader())).toBe(false);
    expect(isShown(week.root)).toBe(true);
    expect($(PANEL).querySelector('[role="tabpanel"]')).toBeNull();
    expect(document.activeElement).toBe(week.root);
    expect(isInPanel('thisPage')).toBe(false);
  });

  test('closing the last card closes the panel and focuses the AssisT button', async () => {
    const week = adoptedCard('myWeek', 'My week');
    week.root.querySelector('.assist-companion-card__close').click();
    await flush();

    expect($(PANEL)).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  test('Escape in the panel closes every card and the panel, focus to the AssisT button', () => {
    const week = adoptedCard('myWeek', 'My week');
    const page = adoptedCard('thisPage', 'This page');
    tabs()[1].focus();
    key(tabs()[1], 'Escape');

    expect(week.close).toHaveBeenCalled();
    expect(page.close).toHaveBeenCalled();
    expect($(PANEL)).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  test('Escape with one card closes it and the panel', () => {
    const week = adoptedCard('myWeek', 'My week');
    key(document.activeElement, 'Escape');

    expect(week.close).toHaveBeenCalled();
    expect($(PANEL)).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  test("the panel's own close button does the same", () => {
    const week = adoptedCard('myWeek', 'My week');
    const page = adoptedCard('thisPage', 'This page');
    panelHeader().querySelector('.assist-companion-card__close').click();

    expect(week.close).toHaveBeenCalled();
    expect(page.close).toHaveBeenCalled();
    expect($(PANEL)).toBeNull();
    expect(document.activeElement).toBe(toggle());
    expect(isInPanel('myWeek')).toBe(false);
  });

  test('closeInPanel closes that card and drops its tab', () => {
    adoptedCard('myWeek', 'My week');
    const page = adoptedCard('thisPage', 'This page');
    closeInPanel('thisPage');

    expect(page.close).toHaveBeenCalledTimes(1);
    expect(isInPanel('thisPage')).toBe(false);
    expect(tabs()).toHaveLength(1);
  });

  test('a card shown in the panel takes focus: on the card while it is alone, then on its tab', () => {
    const week = adoptedCard('myWeek', 'My week');
    expect(document.activeElement).toBe(week.root);
    adoptedCard('thisPage', 'This page');
    expect(document.activeElement).toBe(tabs()[1]);
    showInPanel({ key: 'myWeek', title: 'My week', root: week.root, close: week.close });
    expect(document.activeElement).toBe(tabs()[0]);
  });
});

describe('on a narrow screen', () => {
  let offsetParent;

  beforeEach(() => {
    setViewport(400);
    // jsdom lays nothing out, so offsetParent is null everywhere and the focus trap would see no
    // focusable controls. Give every connected, shown element a parent box.
    offsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent');
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get() {
        return this.isConnected && !this.closest('[hidden]') ? this.parentNode : null;
      },
    });
    registerLmsCard(card('myWeek', 'My week'));
    registerLmsCard(card('thisPage', 'This page'));
  });

  afterEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', offsetParent);
  });

  test('the menu is a modal dialog that holds focus, with a way out', async () => {
    toggle().click();
    await flush();

    expect(menu().getAttribute('role')).toBe('dialog');
    expect(menu().getAttribute('aria-modal')).toBe('true');
    expect(menu().contains(document.activeElement)).toBe(true);

    const focusable = [...menu().querySelectorAll('button')].filter(isShown);
    focusable[focusable.length - 1].focus();
    key(document.activeElement, 'Tab');
    expect(document.activeElement).toBe(focusable[0]);

    const closeMenu = menu().querySelector('.assist-lms-home__menu-close');
    expect(isShown(closeMenu)).toBe(true);
    closeMenu.click();
    expect(isShown(menu())).toBe(false);
    expect(document.activeElement).toBe(toggle());
  });

  test('the panel is a modal dialog that holds focus', async () => {
    adoptedCard('myWeek', 'My week');
    await flush();
    const panel = $(PANEL);

    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-modal')).toBe('true');
    expect(panel.contains(document.activeElement)).toBe(true);

    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();
    key(outside, 'Tab');
    expect(panel.contains(document.activeElement)).toBe(true);
  });

  const settleFrame = () => new Promise(resolve => setTimeout(resolve, 50));

  test('crossing 480 px while working in a card leaves focus where it is, both ways', async () => {
    const built = adoptedCard('myWeek', 'My week');
    const field = document.createElement('button');
    field.textContent = 'Refresh';
    built.body.appendChild(field);
    await flush();
    field.focus();

    setViewport(1200);
    window.dispatchEvent(new Event('resize'));
    await settleFrame();
    expect($(PANEL).getAttribute('role')).not.toBe('dialog');
    expect(document.activeElement).toBe(field);

    setViewport(400);
    window.dispatchEvent(new Event('resize'));
    await settleFrame();
    expect($(PANEL).getAttribute('role')).toBe('dialog');
    expect(document.activeElement).toBe(field);
  });

  test('the shortcut with the panel open closes the panel, so the menu is not under it', async () => {
    adoptedCard('myWeek', 'My week');
    await flush();

    altShift('h');
    await flush();

    expect($(PANEL)).toBeNull();
    expect(isShown(menu())).toBe(true);
    expect(menu().contains(document.activeElement)).toBe(true);
  });

  test('on a wide screen neither is a dialog', async () => {
    cleanupLmsHome();
    setViewport(1200);
    registerLmsCard(card('myWeek', 'My week'));
    await flush();
    toggle().click();
    expect(menu().getAttribute('role')).not.toBe('dialog');
    adoptedCard('myWeek', 'My week');
    expect($(PANEL).getAttribute('role')).not.toBe('dialog');
    expect(isShown(menu().querySelector('.assist-lms-home__menu-close'))).toBe(false);
  });
});

describe('the shortcut', () => {
  test('Alt+Shift+H opens the menu with focus inside, and closes it again', async () => {
    registerLmsCard(card('myWeek', 'My week'));
    await flush();
    document.body.focus();

    altShift('h');
    expect(isShown(menu())).toBe(true);
    expect(menu().contains(document.activeElement)).toBe(true);

    altShift('h');
    expect(isShown(menu())).toBe(false);
    expect(document.activeElement).toBe(toggle());
  });

  test("follows the student's saved binding and a live remap", async () => {
    installChrome({ assist_settings: { keyboardShortcuts: { lms_home_menu: 'Alt+Shift+J' } } });
    registerLmsCard(card('myWeek', 'My week'));
    await flush();

    altShift('h');
    expect(isShown(menu())).toBe(false);
    altShift('j');
    expect(isShown(menu())).toBe(true);
    altShift('j');

    storageListeners.forEach(fn =>
      fn(
        { assist_settings: { newValue: { keyboardShortcuts: { lms_home_menu: 'Alt+Shift+K' } } } },
        'local'
      )
    );
    altShift('j');
    expect(isShown(menu())).toBe(false);
    altShift('k');
    expect(isShown(menu())).toBe(true);
  });

  test('a binding the student cleared opens nothing', async () => {
    installChrome({ assist_settings: { keyboardShortcuts: { lms_home_menu: '' } } });
    registerLmsCard(card('myWeek', 'My week'));
    await flush();
    altShift('h');
    expect(isShown(menu())).toBe(false);
  });
});

test("the home lifts clear of the page's own footer button (Moodle's ?)", async () => {
  setViewport(1200, 800);
  const footer = document.createElement('button');
  footer.textContent = '?';
  footer.getBoundingClientRect = () => ({
    left: 1140, right: 1184, top: 740, bottom: 784, width: 44, height: 44,
  });
  document.body.appendChild(footer);

  registerLmsCard(card('myWeek', 'My week'));
  await flush();
  const home = $(HOME);
  Object.defineProperty(home, 'offsetHeight', { value: 44, configurable: true });
  Object.defineProperty(home, 'offsetWidth', { value: 200, configurable: true });
  home.getBoundingClientRect = () => ({
    left: 984, right: 1184, top: 740, bottom: 784, width: 200, height: 44,
  });
  layoutRail(CORNER.BOTTOM_RIGHT);

  // 800 - 740 + the 12px slot gap: the home sits just above the footer button.
  expect(home.style.bottom).toBe('72px');
});

describe('the Learning sites switch', () => {
  const COMPANION_KEY = 'companionFeatures';

  function switchLearningSites(on) {
    const newValue = { ...(stored[COMPANION_KEY] || {}), learningSites: on };
    stored[COMPANION_KEY] = newValue;
    storageListeners.forEach(fn => fn({ [COMPANION_KEY]: { newValue } }, 'local'));
  }

  test('stored off: the home never reaches the page, not even before the switch is read', async () => {
    installChrome({ [COMPANION_KEY]: { learningSites: false } });
    const added = [];
    const observer = new MutationObserver(records =>
      records.forEach(record => added.push(...record.addedNodes))
    );
    observer.observe(document.body, { childList: true });
    registerLmsCard(card('myWeek', 'My week'));
    setPageAction({ label: 'Read this page', short: 'Read', run: jest.fn() });
    expect($(HOME)).toBeNull();
    await flush();
    observer.disconnect();

    expect(added.some(node => node.id === 'assist-lms-home')).toBe(false);
    expect($(HOME)).toBeNull();
    expect(railExtent(CORNER.BOTTOM_RIGHT)).toBe(EDGE_INSET);
    adoptedCard('myWeek', 'My week');
    expect($(PANEL)).toBeNull();
  });

  test('stored on: the home arrives as soon as the switch is read', async () => {
    registerLmsCard(card('myWeek', 'My week'));
    expect($(HOME)).toBeNull();
    await flush();
    expect($(HOME)).not.toBeNull();
  });

  test('a page change that swaps the last reader for the next keeps the home, with no wait', async () => {
    const clear = setPageAction({ label: 'Read the stream', short: 'Read', run: jest.fn() });
    await flush();
    clear();
    setPageAction({ label: 'Read the classwork', short: 'Read', run: jest.fn() });
    expect(mainBtn().textContent).toContain('Read the classwork');
  });

  test('switched off while nothing is registered, the next reader stays off the page', async () => {
    const clear = setPageAction({ label: 'Read the stream', short: 'Read', run: jest.fn() });
    await flush();
    clear();
    switchLearningSites(false);
    setPageAction({ label: 'Read the classwork', short: 'Read', run: jest.fn() });
    await flush();
    expect($(HOME)).toBeNull();
  });

  test('after a cleanup the switch is read again before the home comes back', async () => {
    registerLmsCard(card('myWeek', 'My week'));
    await flush();
    cleanupLmsHome();
    stored[COMPANION_KEY] = { learningSites: false };
    registerLmsCard(card('myWeek', 'My week'));
    await flush();
    expect($(HOME)).toBeNull();
  });

  test('switched off on the page: the home, its menu and its panel go; on again, they come back as they were', async () => {
    registerLmsCard(card('myWeek', 'My week'));
    setPageAction({ label: 'Read this page', short: 'Read', run: jest.fn() });
    await flush();
    adoptedCard('myWeek', 'My week');
    toggle().click();
    expect($(PANEL)).not.toBeNull();

    switchLearningSites(false);
    expect($(HOME)).toBeNull();
    expect($(MENU)).toBeNull();
    expect($(PANEL)).toBeNull();

    switchLearningSites(true);
    expect($(HOME)).not.toBeNull();
    expect(mainBtn().textContent).toContain('Read this page');
    toggle().click();
    expect(menuItem('My week')).toBeDefined();
  });

  test('cleanup stops listening', async () => {
    registerLmsCard(card('myWeek', 'My week'));
    await flush();
    cleanupLmsHome();
    expect(storageListeners.size).toBe(0);
  });
});

describe('citations', () => {
  test('is listed under On this page, after This page', async () => {
    registerLmsCard(card('citations', 'Citations'));
    registerLmsCard(card('thisPage', 'This page'));
    await flush();
    toggle().click();
    const onPage = [...menu().querySelectorAll('.assist-lms-home__group')][0];
    expect(onPage.querySelector('.assist-lms-home__group-title').textContent).toBe('On this page');
    expect([...onPage.querySelectorAll('button')].map(b => b.textContent)).toEqual([
      'This page',
      'Citations',
    ]);
  });

  test('shows as its own button at Full', async () => {
    registerLmsCard(card('myWeek', 'My week'));
    registerLmsCard(card('citations', 'Citations'));
    await flush();
    toggle().click();
    menuItem('Full').click();
    expect(homeButtons().map(b => b.textContent)).toContain('Citations');
  });
});

describe('the lecture companion', () => {
  test('is a card of the home, listed under Your course after the others', async () => {
    registerLmsCard(card('lecture', 'Lecture notes'));
    registerLmsCard(card('myWeek', 'My week'));
    registerLmsCard(card('feedbackLibrary', 'My feedback library'));
    await flush();
    toggle().click();
    const course = [...menu().querySelectorAll('.assist-lms-home__group')][0];
    expect([...course.querySelectorAll('button')].map(b => b.textContent)).toEqual([
      'My week',
      'My feedback library',
      'Lecture notes',
    ]);
  });

  test('opens as a tab of the panel', async () => {
    registerLmsCard(card('lecture', 'Lecture notes'));
    await flush();
    adoptedCard('lecture', 'Lecture notes');
    expect(tabs().map(tab => tab.textContent)).toEqual(['Lecture notes']);
  });
});

describe('cleanup', () => {
  test('leaves nothing behind: no element, no listener, the rail released', async () => {
    // The shared helper watches each document once, on the first press anywhere, for the life of
    // the page. Make that first press here, before counting, so this test does not depend on
    // whether an earlier test pressed something.
    const warmUp = document.createElement('button');
    document.body.appendChild(warmUp);
    const detach = attachAccessibleHandler(warmUp, 'warm-up', () => {});
    warmUp.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    warmUp.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    detach();
    warmUp.remove();

    const added = [];
    const removed = [];
    for (const target of [document, window]) {
      const add = target.addEventListener.bind(target);
      const remove = target.removeEventListener.bind(target);
      jest.spyOn(target, 'addEventListener').mockImplementation((type, fn, opts) => {
        added.push([target, type, fn]);
        return add(type, fn, opts);
      });
      jest.spyOn(target, 'removeEventListener').mockImplementation((type, fn, opts) => {
        removed.push([target, type, fn]);
        return remove(type, fn, opts);
      });
    }

    registerLmsCard(card('myWeek', 'My week'));
    setPageAction({ label: 'Read this page', short: 'Read', run: jest.fn() });
    await flush();
    toggle().click();
    adoptedCard('myWeek', 'My week');

    cleanupLmsHome();
    cleanupLmsHome();

    expect($(HOME)).toBeNull();
    expect($(MENU)).toBeNull();
    expect($(PANEL)).toBeNull();
    expect(document.getElementById('assist-lms-home-styles')).toBeNull();
    expect(railExtent(CORNER.BOTTOM_RIGHT)).toBe(EDGE_INSET);
    expect(storageListeners.size).toBe(0);
    const leftover = added.filter(
      ([t, type, fn]) => !removed.some(([rt, rtype, rfn]) => rt === t && rtype === type && rfn === fn)
    );
    expect(leftover).toEqual([]);

    jest.restoreAllMocks();
  });

  test('after cleanup the shortcut does nothing and a new registration starts fresh', async () => {
    registerLmsCard(card('myWeek', 'My week'));
    await flush();
    cleanupLmsHome();
    altShift('h');
    expect($(HOME)).toBeNull();

    registerLmsCard(card('thisPage', 'This page'));
    await flush();
    expect(mainBtn().textContent).toBe('This page');
  });
});
