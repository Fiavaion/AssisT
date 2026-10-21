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
 * max-height, the way a flex column with an overflow:auto body behaves.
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
      const cap = parseFloat(card.root.style.maxHeight);
      const natural = CHROME + layout.content;
      return Number.isNaN(cap) ? natural : Math.min(natural, cap);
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
    Object.defineProperty(window, 'innerHeight', { value: originalInnerHeight, configurable: true });
  });

  test('a card whose content grows after opening is capped to stay on screen', () => {
    const { card, layout } = openCard('card-grows', 100);
    expect(card.root.style.maxHeight).toBe('');

    layout.content = 600;
    resized(card);

    expect(card.root.style.maxHeight).toBe('368px');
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

  test('a capped card is released when its content shrinks again', () => {
    const { card, layout } = openCard('card-shrinks', 600);
    expect(card.root.style.maxHeight).toBe('368px');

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
