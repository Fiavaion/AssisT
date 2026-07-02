jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  isCompanionEnabled: jest.fn(),
}));

jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isCanvasGradesPage: jest.fn(),
}));

jest.mock('../../../src/features/shared/ai-feature-client.js', () => ({
  getAIMode: jest.fn(),
  generateWithAI: jest.fn(),
}));

import { isCompanionEnabled } from '../../../src/features/companion/companion-settings.js';
import { isCanvasGradesPage } from '../../../src/features/companion/companion-ui.js';
import { getAIMode, generateWithAI } from '../../../src/features/shared/ai-feature-client.js';
import { init, cleanup } from '../../../src/features/companion/feedback-buffer-ui.js';

const CARD_SELECTOR = '#assist-companion-feedback';
const COVERED_CLASS = 'assist-feedback-covered';
const OVERLAY_SELECTOR = '.assist-feedback-overlay';

function buildComment(text) {
  const el = document.createElement('div');
  el.className = 'submission_comment';
  el.textContent = text;
  return el;
}

function mountFixture(count = 2) {
  const container = document.createElement('div');
  for (let i = 0; i < count; i += 1) {
    container.appendChild(buildComment(`Comment ${i + 1}: good effort, but check your citations.`));
  }
  document.body.appendChild(container);
  return container;
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('feedback-buffer-ui', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    isCompanionEnabled.mockResolvedValue(true);
    isCanvasGradesPage.mockReturnValue(true);
    getAIMode.mockResolvedValue({ isOff: false });
    generateWithAI.mockResolvedValue({ text: 'You did well; fix the citations next.', json: null });

    // jsdom doesn't implement SpeechSynthesisUtterance — mock it like tts-controller.test.js does.
    global.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    global.speechSynthesis = { speak: jest.fn(), cancel: jest.fn() };
    window.speechSynthesis = global.speechSynthesis;

    chrome.storage.local.get.mockResolvedValue({});
  });

  afterEach(() => {
    cleanup();
  });

  test('covers every found comment container: blur class, aria-hidden, wrapped with overlay buttons', async () => {
    const container = mountFixture(2);
    await init();
    await flushMicrotasks();

    const comments = container.querySelectorAll('.submission_comment');
    expect(comments).toHaveLength(2);

    comments.forEach(comment => {
      expect(comment.classList.contains(COVERED_CLASS)).toBe(true);
      expect(comment.getAttribute('aria-hidden')).toBe('true');
      const overlay = comment.parentElement.querySelector(OVERLAY_SELECTOR);
      expect(overlay).not.toBeNull();
      expect(overlay.textContent).toContain('Feedback is here');
      const buttons = overlay.querySelectorAll('button');
      const labels = Array.from(buttons).map(b => b.textContent);
      expect(labels).toContain('👀 Show feedback');
      expect(labels).toContain('🔊 Listen instead');
    });
  });

  test('"Show feedback" on one comment reveals only that one', async () => {
    const container = mountFixture(2);
    await init();
    await flushMicrotasks();

    const comments = container.querySelectorAll('.submission_comment');
    const firstOverlay = comments[0].parentElement.querySelector(OVERLAY_SELECTOR);
    const showBtn = Array.from(firstOverlay.querySelectorAll('button')).find(
      b => b.textContent === '👀 Show feedback'
    );
    showBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    expect(comments[0].classList.contains(COVERED_CLASS)).toBe(false);
    expect(comments[0].hasAttribute('aria-hidden')).toBe(false);
    expect(comments[0].parentElement.querySelector(OVERLAY_SELECTOR)).toBeNull();

    // The second comment must remain untouched.
    expect(comments[1].classList.contains(COVERED_CLASS)).toBe(true);
    expect(comments[1].getAttribute('aria-hidden')).toBe('true');
    expect(comments[1].parentElement.querySelector(OVERLAY_SELECTOR)).not.toBeNull();
  });

  test('"Listen instead" speaks the comment text without revealing it', async () => {
    const container = mountFixture(1);
    await init();
    await flushMicrotasks();

    const comment = container.querySelector('.submission_comment');
    const overlay = comment.parentElement.querySelector(OVERLAY_SELECTOR);
    const listenBtn = Array.from(overlay.querySelectorAll('button')).find(
      b => b.textContent === '🔊 Listen instead'
    );
    listenBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    expect(global.speechSynthesis.speak).toHaveBeenCalledTimes(1);
    // still covered — listening must not visually reveal the comment
    expect(comment.classList.contains(COVERED_CLASS)).toBe(true);
    expect(comment.getAttribute('aria-hidden')).toBe('true');
  });

  test('renders a top in-flow card with title and a "Show all" button', async () => {
    mountFixture(2);
    await init();
    await flushMicrotasks();

    const card = document.querySelector(CARD_SELECTOR);
    expect(card).not.toBeNull();
    expect(card.textContent).toContain('💛 Feedback buffer');
    const showAllBtn = Array.from(card.querySelectorAll('button')).find(
      b => b.textContent === 'Show all'
    );
    expect(showAllBtn).toBeDefined();

    // Card is the first element in the body (in-flow at the top).
    expect(document.body.firstElementChild).toBe(card);
  });

  test('"Show all" reveals every covered comment', async () => {
    const container = mountFixture(3);
    await init();
    await flushMicrotasks();

    const card = document.querySelector(CARD_SELECTOR);
    const showAllBtn = Array.from(card.querySelectorAll('button')).find(
      b => b.textContent === 'Show all'
    );
    showAllBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    container.querySelectorAll('.submission_comment').forEach(comment => {
      expect(comment.classList.contains(COVERED_CLASS)).toBe(false);
      expect(comment.hasAttribute('aria-hidden')).toBe(false);
    });
    expect(container.querySelectorAll(OVERLAY_SELECTOR)).toHaveLength(0);
  });

  test('shows the "Gentle summary first" button and fills the status region on success', async () => {
    mountFixture(2);
    chrome.storage.local.get.mockResolvedValue({ aiMode: 'cloud' });
    await init();
    await flushMicrotasks();

    const card = document.querySelector(CARD_SELECTOR);
    const summaryBtn = Array.from(card.querySelectorAll('button')).find(
      b => b.textContent === '✨ Gentle summary first'
    );
    expect(summaryBtn).toBeDefined();

    summaryBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await flushMicrotasks();

    const statusRegion = card.querySelector('[role="status"]');
    expect(statusRegion.textContent).toBe('You did well; fix the citations next.');
    expect(generateWithAI).toHaveBeenCalledTimes(1);
  });

  test('AI summary failure shows a friendly message, not a crash', async () => {
    mountFixture(1);
    chrome.storage.local.get.mockResolvedValue({ aiMode: 'local' });
    generateWithAI.mockRejectedValue(new Error('network down'));
    await init();
    await flushMicrotasks();

    const card = document.querySelector(CARD_SELECTOR);
    const summaryBtn = Array.from(card.querySelectorAll('button')).find(
      b => b.textContent === '✨ Gentle summary first'
    );
    summaryBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await flushMicrotasks();

    const statusRegion = card.querySelector('[role="status"]');
    expect(statusRegion.textContent).toMatch(/couldn't get a gentle summary/i);
  });

  test('does not show the AI summary button when aiMode is unset (default {})', async () => {
    mountFixture(1);
    chrome.storage.local.get.mockResolvedValue({});
    await init();
    await flushMicrotasks();

    const card = document.querySelector(CARD_SELECTOR);
    const summaryBtn = Array.from(card.querySelectorAll('button')).find(
      b => b.textContent === '✨ Gentle summary first'
    );
    expect(summaryBtn).toBeUndefined();
  });

  test('does not show the AI summary button when aiMode is "off"', async () => {
    mountFixture(1);
    chrome.storage.local.get.mockResolvedValue({ aiMode: 'off' });
    await init();
    await flushMicrotasks();

    const card = document.querySelector(CARD_SELECTOR);
    const summaryBtn = Array.from(card.querySelectorAll('button')).find(
      b => b.textContent === '✨ Gentle summary first'
    );
    expect(summaryBtn).toBeUndefined();
  });

  test('renders nothing when no comment containers are found', async () => {
    await init();
    await flushMicrotasks();
    expect(document.querySelector(CARD_SELECTOR)).toBeNull();
  });

  test('does nothing when the companion feature is disabled', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    const container = mountFixture(2);
    await init();
    await flushMicrotasks();

    expect(document.querySelector(CARD_SELECTOR)).toBeNull();
    container.querySelectorAll('.submission_comment').forEach(comment => {
      expect(comment.classList.contains(COVERED_CLASS)).toBe(false);
      expect(comment.hasAttribute('aria-hidden')).toBe(false);
    });
  });

  test('does nothing when not on a Canvas grades page', async () => {
    isCanvasGradesPage.mockReturnValue(false);
    const container = mountFixture(2);
    await init();
    await flushMicrotasks();

    expect(document.querySelector(CARD_SELECTOR)).toBeNull();
    container.querySelectorAll('.submission_comment').forEach(comment => {
      expect(comment.classList.contains(COVERED_CLASS)).toBe(false);
    });
  });

  test('is idempotent: calling init twice does not duplicate the card or double-wrap comments', async () => {
    const container = mountFixture(2);
    await init();
    await flushMicrotasks();
    await init();
    await flushMicrotasks();

    expect(document.querySelectorAll(CARD_SELECTOR)).toHaveLength(1);
    expect(container.querySelectorAll('.assist-feedback-wrapper')).toHaveLength(2);
  });

  test('cleanup unwraps and reveals every comment, removes the card, and cancels speech', async () => {
    const container = mountFixture(2);
    await init();
    await flushMicrotasks();

    expect(document.querySelector(CARD_SELECTOR)).not.toBeNull();

    cleanup();

    expect(document.querySelector(CARD_SELECTOR)).toBeNull();
    expect(document.querySelectorAll('.assist-feedback-wrapper')).toHaveLength(0);
    container.querySelectorAll('.submission_comment').forEach(comment => {
      expect(comment.classList.contains(COVERED_CLASS)).toBe(false);
      expect(comment.hasAttribute('aria-hidden')).toBe(false);
    });
    expect(global.speechSynthesis.cancel).toHaveBeenCalled();
  });
});
