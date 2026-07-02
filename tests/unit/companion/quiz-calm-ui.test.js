jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  isCompanionEnabled: jest.fn(),
}));

jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isCanvasQuizTakePage: jest.fn(() => true),
}));

import { init, cleanup } from '../../../src/features/companion/quiz-calm-ui.js';
import { isCompanionEnabled } from '../../../src/features/companion/companion-settings.js';
import { isCanvasQuizTakePage } from '../../../src/features/companion/companion-ui.js';

const CARD_ID = 'assist-companion-quiz-calm';

/** No panic language, ever — matches the quiz-pacing calm-language rule. */
const FORBIDDEN = /hurry|running out|time is|only \d+ left|!/i;

function mountQuizFixture() {
  document.body.innerHTML = `
    <div class="question" id="q1">
      <input type="radio" name="q1" checked>
      <input type="radio" name="q1">
    </div>
    <div class="question" id="q2">
      <textarea>My answer</textarea>
    </div>
    <div class="question" id="q3">
      <input type="radio" name="q3">
      <input type="radio" name="q3">
    </div>
    <div class="question" id="q4">
      <input type="text" value="">
    </div>
  `;
}

function dispatchMousedown(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

function findButton(card, textFragment) {
  return Array.from(card.querySelectorAll('button')).find(b => b.textContent.includes(textFragment));
}

describe('quiz-calm-ui', () => {
  beforeEach(() => {
    mountQuizFixture();
    isCompanionEnabled.mockResolvedValue(true);
    isCanvasQuizTakePage.mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
    jest.useRealTimers();
  });

  test('does nothing when the feature is disabled', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    await init();
    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('does nothing off a Canvas quiz-take page', async () => {
    isCanvasQuizTakePage.mockReturnValue(false);
    await init();
    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('renders the card and reports progress as "2 of 4" from the live DOM', async () => {
    await init();
    const card = document.getElementById(CARD_ID);
    expect(card).not.toBeNull();
    const status = card.querySelector('[role="status"]');
    expect(status.textContent).toContain('2 of 4');
  });

  test('never renders panic language or exclamation marks anywhere in the card', async () => {
    await init();
    const card = document.getElementById(CARD_ID);
    expect(card.textContent).not.toMatch(FORBIDDEN);
  });

  test('a change event in the quiz form recomputes status after the debounce', async () => {
    jest.useFakeTimers();
    await init();
    const card = document.getElementById(CARD_ID);
    const status = card.querySelector('[role="status"]');

    // Answer the remaining radio question -> 3 of 4.
    const q3Radio = document.querySelector('#q3 input[type="radio"]');
    q3Radio.checked = true;
    q3Radio.dispatchEvent(new Event('change', { bubbles: true }));

    // Not yet updated before the debounce elapses.
    expect(status.textContent).toContain('2 of 4');

    jest.advanceTimersByTime(1000);
    expect(status.textContent).toContain('3 of 4');
  });

  test('the breather button walks through calm breathing phases as timers advance', async () => {
    jest.useFakeTimers();
    await init();
    const card = document.getElementById(CARD_ID);
    const status = card.querySelector('[role="status"]');
    const breatherBtn = findButton(card, 'breather');
    expect(breatherBtn).toBeDefined();

    dispatchMousedown(breatherBtn);
    expect(status.textContent).toBe('Breathe in… 4');

    jest.advanceTimersByTime(4000);
    expect(status.textContent).toBe('Hold… 4');

    // 2 full 16s cycles = 32s from the start of the breather.
    jest.advanceTimersByTime(28000);
    expect(status.textContent).toBe("Back when you're ready");
    expect(status.textContent).not.toMatch(FORBIDDEN);
  });

  test('cleanup() removes the card and stops the periodic recompute', async () => {
    jest.useFakeTimers();
    const clearSpy = jest.spyOn(global, 'clearInterval');
    await init();
    expect(document.getElementById(CARD_ID)).not.toBeNull();

    cleanup();
    expect(clearSpy).toHaveBeenCalled();
    expect(document.getElementById(CARD_ID)).toBeNull();

    // Advancing timers after cleanup must not throw or resurrect the card.
    expect(() => jest.advanceTimersByTime(60000)).not.toThrow();
    expect(document.getElementById(CARD_ID)).toBeNull();
    clearSpy.mockRestore();
  });

  test('init() is idempotent — calling it twice leaves a single card', async () => {
    await init();
    await init();
    expect(document.querySelectorAll(`#${CARD_ID}`).length).toBe(1);
  });
});
