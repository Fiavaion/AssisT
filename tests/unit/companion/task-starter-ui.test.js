jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  isCompanionEnabled: jest.fn(),
}));

jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isCanvasAssignmentPage: jest.fn(() => true),
}));

jest.mock('../../../src/features/shared/ai-feature-client.js', () => ({
  getAIMode: jest.fn(),
  generateWithAI: jest.fn(),
}));

import { init, cleanup } from '../../../src/features/companion/task-starter-ui.js';
import { isCompanionEnabled } from '../../../src/features/companion/companion-settings.js';
import { isCanvasAssignmentPage } from '../../../src/features/companion/companion-ui.js';
import { getAIMode, generateWithAI } from '../../../src/features/shared/ai-feature-client.js';
import { STARTER_TIMER_MINUTES } from '../../../src/features/companion/task-starter.js';

const CARD_ID = 'assist-companion-task-starter';

function mountFixture() {
  document.body.innerHTML = `
    <h1>Reflective Essay on Climate Policy</h1>
    <div class="description">Write a 1500-word essay discussing the causes of climate policy failure.</div>
  `;
}

function flushPromises() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function dispatchClick(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

describe('task-starter-ui', () => {
  beforeEach(() => {
    mountFixture();
    isCompanionEnabled.mockResolvedValue(true);
    isCanvasAssignmentPage.mockReturnValue(true);
    getAIMode.mockResolvedValue({ isOff: true });
    generateWithAI.mockReset();
  });

  afterEach(async () => {
    cleanup();
    document.body.innerHTML = '';
    jest.useRealTimers();
  });

  test('does nothing when the feature is disabled', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    await init();
    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('does nothing off a Canvas assignment page', async () => {
    isCanvasAssignmentPage.mockReturnValue(false);
    await init();
    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('renders the card with exactly 3 checklist items when enabled', async () => {
    await init();
    const card = document.getElementById(CARD_ID);
    expect(card).not.toBeNull();
    const checkboxes = card.querySelectorAll('input[type="checkbox"]');
    expect(checkboxes.length).toBe(3);
    // Every checkbox has an associated visible label.
    checkboxes.forEach(cb => {
      const label = card.querySelector(`label[for="${cb.id}"]`);
      expect(label).not.toBeNull();
      expect(label.textContent.trim().length).toBeGreaterThan(0);
    });
  });

  test('inserts the card in-flow after the description element', async () => {
    await init();
    const desc = document.querySelector('.description');
    const card = document.getElementById(CARD_ID);
    expect(desc.nextElementSibling).toBe(card);
  });

  test('renders a timer button referencing the starter duration', async () => {
    await init();
    const card = document.getElementById(CARD_ID);
    const timerBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes(`${STARTER_TIMER_MINUTES} minutes`)
    );
    expect(timerBtn).toBeDefined();
  });

  test('cleanup() removes the card', async () => {
    await init();
    expect(document.getElementById(CARD_ID)).not.toBeNull();
    cleanup();
    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('init() is idempotent — calling it twice leaves a single card', async () => {
    await init();
    await init();
    expect(document.querySelectorAll(`#${CARD_ID}`).length).toBe(1);
  });

  test('hides the AI refine button when aiMode is off', async () => {
    getAIMode.mockResolvedValue({ isOff: true });
    await init();
    const card = document.getElementById(CARD_ID);
    const aiBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Refine steps with AI')
    );
    expect(aiBtn).toBeUndefined();
  });

  test('shows the AI refine button and replaces the checklist on success', async () => {
    getAIMode.mockResolvedValue({ isOff: false, modelKey: 'local' });
    generateWithAI.mockResolvedValue({
      text: JSON.stringify(['Do the AI thing one', 'Do the AI thing two', 'Do the AI thing three']),
      json: null,
    });

    await init();
    const card = document.getElementById(CARD_ID);
    const aiBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Refine steps with AI')
    );
    expect(aiBtn).toBeDefined();

    dispatchClick(aiBtn);
    await flushPromises();

    const labels = Array.from(card.querySelectorAll('.assist-task-starter-checklist label')).map(
      l => l.textContent
    );
    expect(labels).toEqual([
      'Do the AI thing one',
      'Do the AI thing two',
      'Do the AI thing three',
    ]);
    const status = card.querySelector('[role="status"]');
    expect(status.textContent.toLowerCase()).toContain('refined');
  });

  test('AI refine failure shows a friendly message and never throws', async () => {
    getAIMode.mockResolvedValue({ isOff: false, modelKey: 'local' });
    generateWithAI.mockRejectedValue(new Error('network down'));

    await init();
    const card = document.getElementById(CARD_ID);
    const aiBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Refine steps with AI')
    );

    expect(() => dispatchClick(aiBtn)).not.toThrow();
    await flushPromises();

    const status = card.querySelector('[role="status"]');
    expect(status.textContent.length).toBeGreaterThan(0);
    expect(status.textContent.toLowerCase()).toMatch(/couldn't|still work fine/);
    // The deterministic checklist must still be present and untouched.
    expect(card.querySelectorAll('.assist-task-starter-checklist input[type="checkbox"]').length).toBe(3);
  });

  test('timer start announces a beginning message, and Stop can be triggered anytime', async () => {
    jest.useFakeTimers();
    await init();
    const card = document.getElementById(CARD_ID);
    const timerBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes(`${STARTER_TIMER_MINUTES} minutes`)
    );
    const status = card.querySelector('[role="status"]');

    dispatchClick(timerBtn);
    expect(status.textContent.toLowerCase()).toContain('starting');
    expect(timerBtn.textContent).toContain('Stop');

    jest.advanceTimersByTime(1000);
    expect(status.textContent).toMatch(/\d{2}:\d{2}/);

    dispatchClick(timerBtn); // stop anytime
    expect(status.textContent.toLowerCase()).toContain('stopped');
    expect(timerBtn.textContent).toContain(`${STARTER_TIMER_MINUTES} minutes`);
  });

  test('cleanup() clears a running timer interval so it cannot keep ticking', async () => {
    jest.useFakeTimers();
    const clearSpy = jest.spyOn(global, 'clearInterval');
    await init();
    const card = document.getElementById(CARD_ID);
    const timerBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes(`${STARTER_TIMER_MINUTES} minutes`)
    );
    dispatchClick(timerBtn);

    cleanup();
    expect(clearSpy).toHaveBeenCalled();
    expect(document.getElementById(CARD_ID)).toBeNull();

    // Advancing timers post-cleanup must not throw even though the DOM is gone.
    expect(() => jest.advanceTimersByTime(60000)).not.toThrow();
    clearSpy.mockRestore();
  });
});
