/**
 * Floating-card stacking — simultaneously-open companion cards must never cover each other.
 */
import {
  createCompanionCard,
  fitFloatingCard,
  restackFloatingCards,
} from '../../../src/features/companion/companion-ui.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

test('two floating cards get distinct bottom offsets', () => {
  const a = createCompanionCard({ id: 'card-a', title: 'A', floating: true });
  document.body.appendChild(a.root);
  const b = createCompanionCard({ id: 'card-b', title: 'B', floating: true });
  document.body.appendChild(b.root);

  restackFloatingCards();

  expect(a.root.style.bottom).not.toBe('');
  expect(b.root.style.bottom).not.toBe('');
  expect(a.root.style.bottom).not.toBe(b.root.style.bottom);
});

test('closing a card restacks the remainder back toward the base offset', () => {
  const a = createCompanionCard({ id: 'card-a', title: 'A', floating: true });
  document.body.appendChild(a.root);
  const b = createCompanionCard({ id: 'card-b', title: 'B', floating: true });
  document.body.appendChild(b.root);
  restackFloatingCards();

  a.close();

  expect(document.getElementById('card-a')).toBeNull();
  expect(b.root.style.bottom).toBe('16px');
});

test('a card replaced by one with the same id stops listening, and only the new one closes', () => {
  const firstClosed = jest.fn();
  const secondClosed = jest.fn();
  const first = createCompanionCard({
    id: 'card-a',
    title: 'A',
    floating: true,
    escapeCloses: true,
    onClose: firstClosed,
  });
  document.body.appendChild(first.root);
  const second = createCompanionCard({
    id: 'card-a',
    title: 'A',
    floating: true,
    escapeCloses: true,
    onClose: secondClosed,
  });
  document.body.appendChild(second.root);
  expect(first.root.isConnected).toBe(false);

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  expect(second.root.isConnected).toBe(false);
  expect(secondClosed).toHaveBeenCalledTimes(1);
  expect(firstClosed).not.toHaveBeenCalled();
});

test('in-flow cards are untouched by restacking', () => {
  const inflow = createCompanionCard({ id: 'card-inflow', title: 'In flow' });
  document.body.appendChild(inflow.root);
  restackFloatingCards();
  expect(inflow.root.style.bottom).toBe('');
});

/**
 * A fixed card cannot be scrolled back into view, so a card that does not fit has to be capped and
 * brought down the screen. The sizes here are the ones measured on the overnight run: the first-run
 * study tip was 280px tall above a 207px rail in a 400px-high window, and 448px tall at 320x640.
 */
describe('fitting a floating card to a small window', () => {
  test('caps a card to the room above the controls below it', () => {
    const fit = fitFloatingCard(207, 280, 400);
    expect(fit.maxHeight).toBe(177);
    expect(fit.height).toBe(177);
    expect(400 - fit.bottom - fit.height).toBeGreaterThanOrEqual(0);
  });

  test('never places a card off the top of the screen', () => {
    for (const [base, height, viewport] of [
      [207, 280, 400],
      [85, 448, 640],
      [500, 280, 400],
      [16, 900, 640],
    ]) {
      const fit = fitFloatingCard(base, height, viewport);
      expect(viewport - fit.bottom - fit.height).toBeGreaterThanOrEqual(0);
      expect(fit.bottom).toBeGreaterThanOrEqual(16);
    }
  });

  test('brings a card down the screen when the room left is below the readable minimum', () => {
    const fit = fitFloatingCard(500, 280, 400);
    expect(fit.height).toBe(120);
    expect(fit.bottom).toBeLessThan(500);
  });

  test('leaves the stylesheet to size a card that already fits', () => {
    const fit = fitFloatingCard(16, 280, 800);
    expect(fit.maxHeight).toBeNull();
    expect(fit.bottom).toBe(16);
  });

  test('changes nothing when the window cannot be measured', () => {
    expect(fitFloatingCard(16, 280, 0)).toEqual({ bottom: 16, height: 280, maxHeight: null });
  });

  test('never lets a card grow past the stylesheet cap, however much room there is', () => {
    const fit = fitFloatingCard(16, 900, 1000, 560);
    expect(fit.height).toBe(560);
    expect(fit.maxHeight === null || fit.maxHeight <= 560).toBe(true);
  });

  test('still caps to the room when the room is smaller than the stylesheet cap', () => {
    const fit = fitFloatingCard(207, 280, 400, 280);
    expect(fit.maxHeight).toBe(177);
    expect(fit.height).toBe(177);
  });

  test('the close button sits outside the part of a floating card that scrolls', () => {
    const card = createCompanionCard({ id: 'card-scroll', title: 'Tall', floating: true });
    document.body.appendChild(card.root);

    const header = card.root.querySelector('.assist-companion-card__header');
    expect(header.contains(card.root.querySelector('.assist-companion-card__close'))).toBe(true);
    expect(card.body.classList.contains('assist-companion-card__body')).toBe(true);
    expect(header.parentElement).toBe(card.root);
    expect(card.body.contains(header)).toBe(false);
  });
});

/**
 * A card's content can grow after it opens (a list finishes loading, a transcript runs on, the
 * student applies wide text spacing). The card has to be fitted again then, or it grows off the top
 * of the screen. jsdom has no layout, so each card gets a small layout model: a 50px header and
 * padding, a body whose content is `content` px tall, and a rendered height capped by the inline
 * max-height when there is one and otherwise by the stylesheet's own cap,
 * min(70vh, 100vh - 32px, 560px), the way a flex column with an overflow:auto body behaves.
 */
describe('re-fitting a floating card whose content changes after it opens', () => {
  const CHROME = 50;
  let observers;
  let originalInnerHeight;

  class FakeResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.targets = new Set();
      this.disconnected = false;
      observers.push(this);
    }
    observe(target) {
      this.targets.add(target);
    }
    unobserve(target) {
      this.targets.delete(target);
    }
    disconnect() {
      this.targets.clear();
      this.disconnected = true;
    }
  }

  /** Tell every observer watching `card` that its size changed. */
  function resized(card) {
    for (const observer of observers) {
      if (observer.targets.has(card.root)) {
        observer.callback([{ target: card.root }], observer);
      }
    }
  }

  function modelLayout(card, layout) {
    const rendered = () => {
      const inline = parseFloat(card.root.style.maxHeight);
      const vh = window.innerHeight;
      const cap = Number.isNaN(inline) ? Math.min(0.7 * vh, vh - 32, 560) : inline;
      return Math.min(CHROME + layout.content, cap);
    };
    Object.defineProperty(card.root, 'offsetHeight', { get: rendered, configurable: true });
    Object.defineProperty(card.body, 'clientHeight', {
      get: () => rendered() - CHROME,
      configurable: true,
    });
    Object.defineProperty(card.body, 'scrollHeight', {
      get: () => Math.max(layout.content, rendered() - CHROME),
      configurable: true,
    });
  }

  function openCard(id, content) {
    const card = createCompanionCard({ id, title: id, floating: true });
    const layout = { content };
    modelLayout(card, layout);
    document.body.appendChild(card.root);
    restackFloatingCards();
    return { card, layout };
  }

  const topOf = card =>
    window.innerHeight - parseFloat(card.root.style.bottom) - card.root.offsetHeight;

  beforeEach(() => {
    observers = [];
    global.ResizeObserver = FakeResizeObserver;
    global.requestAnimationFrame = callback => callback();
    originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { value: 400, configurable: true });
  });

  afterEach(() => {
    delete global.ResizeObserver;
    delete global.requestAnimationFrame;
    Object.defineProperty(window, 'innerHeight', {
      value: originalInnerHeight,
      configurable: true,
    });
  });

  const setViewport = height =>
    Object.defineProperty(window, 'innerHeight', { value: height, configurable: true });

  test('a card whose content grows after opening is capped to stay on screen', () => {
    openCard('card-below', 100);
    const { card, layout } = openCard('card-grows', 60);
    expect(card.root.style.maxHeight).toBe('');

    layout.content = 600;
    resized(card);

    expect(parseFloat(card.root.style.maxHeight)).toBeLessThan(280);
    expect(topOf(card)).toBeGreaterThanOrEqual(0);
  });

  test('a long card never grows past the stylesheet cap in a tall window', () => {
    setViewport(1000);
    const { card, layout } = openCard('card-long', 100);

    layout.content = 2000;
    resized(card);

    expect(card.root.offsetHeight).toBeLessThanOrEqual(560);
    const inline = parseFloat(card.root.style.maxHeight);
    expect(Number.isNaN(inline) || inline <= 560).toBe(true);
    expect(topOf(card)).toBeGreaterThanOrEqual(0);
  });

  test('a long card alone in a short window keeps the stylesheet cap of 70vh', () => {
    const { card, layout } = openCard('card-short-window', 100);

    layout.content = 600;
    resized(card);

    expect(card.root.offsetHeight).toBeLessThanOrEqual(280);
    expect(topOf(card)).toBeGreaterThanOrEqual(0);
  });

  test('a growing card stacked above another stays below the top of the screen', () => {
    openCard('card-below', 100);
    const { card, layout } = openCard('card-above', 60);

    layout.content = 600;
    resized(card);

    expect(topOf(card)).toBeGreaterThanOrEqual(0);
  });

  test('fitting settles: passes after the first change nothing', async () => {
    const { card, layout } = openCard('card-settles', 100);
    layout.content = 600;
    resized(card);
    const settled = card.root.getAttribute('style');

    const writes = [];
    const watcher = new MutationObserver(records => writes.push(...records));
    watcher.observe(card.root, { attributes: true });
    resized(card);
    resized(card);
    await Promise.resolve();
    watcher.disconnect();

    expect(card.root.getAttribute('style')).toBe(settled);
    expect(writes).toHaveLength(0);
  });

  test('a card that holds a card scrolling in its own body stays capped and settles', async () => {
    // The AssisT panel on a learning site: its own body does not scroll, the card inside it does,
    // so the hidden part of the content is in the inner body. Measuring the outer body alone made
    // the cap come off on the next pass, the card grow back, and the two alternate.
    openCard('card-below', 100);
    const outer = createCompanionCard({ id: 'panel', title: 'panel', floating: true });
    const inner = createCompanionCard({ id: 'inner', title: 'inner' });
    outer.body.appendChild(inner.root);
    const layout = { content: 600 };
    const INNER_CHROME = 40;
    const rendered = () => {
      const inline = parseFloat(outer.root.style.maxHeight);
      const vh = window.innerHeight;
      const cap = Number.isNaN(inline) ? Math.min(0.7 * vh, vh - 32, 560) : inline;
      return Math.min(CHROME + INNER_CHROME + layout.content, cap);
    };
    Object.defineProperty(outer.root, 'offsetHeight', { get: rendered, configurable: true });
    for (const prop of ['clientHeight', 'scrollHeight']) {
      Object.defineProperty(outer.body, prop, { get: () => rendered() - CHROME, configurable: true });
    }
    Object.defineProperty(inner.body, 'clientHeight', {
      get: () => rendered() - CHROME - INNER_CHROME,
      configurable: true,
    });
    Object.defineProperty(inner.body, 'scrollHeight', {
      get: () => Math.max(layout.content, rendered() - CHROME - INNER_CHROME),
      configurable: true,
    });
    document.body.appendChild(outer.root);
    restackFloatingCards();
    resized(outer);
    const capped = outer.root.style.maxHeight;
    expect(capped).not.toBe('');
    expect(topOf(outer)).toBeGreaterThanOrEqual(0);

    resized(outer);
    resized(outer);
    await Promise.resolve();
    expect(outer.root.style.maxHeight).toBe(capped);
  });

  test('a capped card is released when its content shrinks again', () => {
    openCard('card-below', 100);
    const { card, layout } = openCard('card-shrinks', 600);
    expect(card.root.style.maxHeight).not.toBe('');

    layout.content = 100;
    resized(card);

    expect(card.root.style.maxHeight).toBe('');
  });

  test('closing a card stops watching its size', () => {
    const { card } = openCard('card-closes', 100);
    const watching = observers.filter(observer => observer.targets.has(card.root));
    expect(watching.length).toBeGreaterThan(0);

    card.close();

    for (const observer of watching) {
      expect(observer.targets.has(card.root)).toBe(false);
    }
  });
});

/**
 * The introduction and the study tip arrive on a first visit without being asked for, and they
 * used to hold the lane: at 1280x720 the card a student then opened got the 120px minimum and
 * overlapped the introduction. A hint steps aside while a card the student opened is open, and
 * comes back, unanswered, when it closes.
 */
describe('first-run hints step aside for a card the student opened', () => {
  const openHint = (id, opts = {}) => {
    const hint = createCompanionCard({ id, title: id, floating: true, hint: true, ...opts });
    document.body.appendChild(hint.root);
    return hint;
  };
  const openAsked = (id, opts = {}) => {
    const card = createCompanionCard({ id, title: id, floating: true, ...opts });
    document.body.appendChild(card.root);
    return card;
  };

  test('a hint is hidden while a card the student opened is open', () => {
    const hint = openHint('hint-a');
    const asked = openAsked('asked-a');
    restackFloatingCards();

    expect(hint.root.hidden).toBe(true);
    expect(asked.root.hidden).toBe(false);
  });

  test('a hidden hint takes no room in the lane', () => {
    const hint = openHint('hint-a');
    Object.defineProperty(hint.root, 'offsetHeight', { value: 398, configurable: true });
    const asked = openAsked('asked-a');
    restackFloatingCards();

    expect(asked.root.style.bottom).toBe('16px');
  });

  test('the hint comes back when that card closes, and has not been dismissed', () => {
    const onClose = jest.fn();
    const hint = openHint('hint-a', { onClose });
    const asked = openAsked('asked-a');
    restackFloatingCards();

    asked.close();

    expect(hint.root.isConnected).toBe(true);
    expect(hint.root.hidden).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  test('a hint stays hidden until the last card the student opened has closed', () => {
    const hint = openHint('hint-a');
    const first = openAsked('asked-a');
    const second = openAsked('asked-b');
    restackFloatingCards();

    first.close();
    expect(hint.root.hidden).toBe(true);

    second.close();
    expect(hint.root.hidden).toBe(false);
  });

  test('focus inside a hint moves to the card that took its place, not to nowhere', () => {
    const hint = openHint('hint-a');
    hint.root.querySelector('.assist-companion-card__close').focus();
    const asked = openAsked('asked-a');
    restackFloatingCards();

    expect(asked.root.contains(document.activeElement)).toBe(true);
  });

  test('focus the opened card has already taken is left where it is', () => {
    const hint = openHint('hint-a');
    hint.root.querySelector('.assist-companion-card__close').focus();
    const asked = openAsked('asked-a');
    const own = document.createElement('button');
    asked.body.appendChild(own);
    own.focus();
    restackFloatingCards();

    expect(document.activeElement).toBe(own);
  });

  test('hints do not hide each other', () => {
    const tip = openHint('hint-a');
    const intro = openHint('hint-b');
    restackFloatingCards();

    expect(tip.root.hidden).toBe(false);
    expect(intro.root.hidden).toBe(false);
    expect(tip.root.style.bottom).not.toBe(intro.root.style.bottom);
  });

  test('a card in the page flow does not hide a hint', () => {
    const hint = openHint('hint-a');
    const inflow = createCompanionCard({ id: 'card-inflow', title: 'In flow' });
    document.body.appendChild(inflow.root);
    restackFloatingCards();

    expect(hint.root.hidden).toBe(false);
  });

  test('an Escape meant for the open card does not dismiss a hidden hint', () => {
    const onClose = jest.fn();
    const hint = openHint('hint-a', { escapeCloses: true, onClose });
    const asked = openAsked('asked-a', { escapeCloses: true });
    restackFloatingCards();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(asked.root.isConnected).toBe(false);
    expect(hint.root.isConnected).toBe(true);
    expect(hint.root.hidden).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  test('nor a hint that arrived after the card was opened', () => {
    const onClose = jest.fn();
    const asked = openAsked('asked-a', { escapeCloses: true });
    const hint = openHint('hint-a', { escapeCloses: true, onClose });
    restackFloatingCards();
    expect(hint.root.hidden).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(asked.root.isConnected).toBe(false);
    expect(hint.root.isConnected).toBe(true);
    expect(hint.root.hidden).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  test('a hint on its own still closes on Escape', () => {
    const onClose = jest.fn();
    const hint = openHint('hint-a', { escapeCloses: true, onClose });
    restackFloatingCards();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(hint.root.isConnected).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('the stylesheet takes a hidden card out of the layout', () => {
    openHint('hint-a');
    const css = [...document.querySelectorAll('style')].map(s => s.textContent).join('\n');
    expect(css).toMatch(/\.assist-companion-card\[hidden\]\s*\{\s*display:\s*none/);
  });
});

/**
 * A page dialog that hides its siblings (Moodle's first-visit tour does) marks every other child of
 * the body aria-hidden="true" and takes the mark off when it closes. A hint left on screen then
 * sits over part of that dialog, unheard. It waits until the page has finished.
 */
describe('first-run hints wait while the page has a dialog of its own up', () => {
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) {
      await Promise.resolve();
    }
  };
  const openHint = id => {
    const hint = createCompanionCard({ id, title: id, floating: true, hint: true });
    document.body.appendChild(hint.root);
    restackFloatingCards();
    return hint;
  };

  test('a hint the page marks as hidden goes, with nobody asking the lane to look', async () => {
    const hint = openHint('hint-a');
    expect(hint.root.hidden).toBe(false);

    hint.root.setAttribute('aria-hidden', 'true');
    await settle();

    expect(hint.root.hidden).toBe(true);
  });

  test('it comes back when the page takes the mark off', async () => {
    const onClose = jest.fn();
    const hint = createCompanionCard({
      id: 'hint-a',
      title: 'a',
      floating: true,
      hint: true,
      onClose,
    });
    document.body.appendChild(hint.root);
    hint.root.setAttribute('aria-hidden', 'true');
    await settle();

    hint.root.removeAttribute('aria-hidden');
    await settle();

    expect(hint.root.hidden).toBe(false);
    expect(hint.root.isConnected).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  test('focus inside the hint is left to the page, which has moved it to its dialog', async () => {
    const hint = openHint('hint-a');
    hint.root.querySelector('.assist-companion-card__close').focus();

    hint.root.setAttribute('aria-hidden', 'true');
    await settle();

    expect(hint.root.hidden).toBe(true);
  });

  test('a card the student opened is never hidden by the mark', async () => {
    const asked = createCompanionCard({ id: 'asked-a', title: 'a', floating: true });
    document.body.appendChild(asked.root);
    asked.root.setAttribute('aria-hidden', 'true');
    await settle();
    restackFloatingCards();

    expect(asked.root.hidden).toBe(false);
  });

  test('a closed hint is no longer watched', async () => {
    const hint = openHint('hint-a');
    hint.close();
    hint.root.setAttribute('aria-hidden', 'true');
    await settle();

    expect(hint.root.hidden).toBe(false);
  });
});
