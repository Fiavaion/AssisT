/**
 * @jest-environment jsdom
 *
 * Every floating control AssisT injects must occupy its own place.
 *
 * Regression for a defect caught in real Chrome, not by unit tests: on a Canvas page with
 * Maths Support on, the lecture companion toggle was drawn over the Maths tools FAB and
 * swallowed its pointer events, so the button was visible and unpressable (WCAG 2.2
 * SC 2.5.8). Each control was individually correct; they simply all claimed the bottom-left
 * corner. This mounts the real controls together and checks they land on distinct offsets.
 */

jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-settings.js'),
  isCompanionEnabled: jest.fn(async () => true),
}));

jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isLmsHost: jest.fn(() => true),
}));

import { isCompanionEnabled } from '../../../src/features/companion/companion-settings.js';
import { isLmsHost } from '../../../src/features/companion/companion-ui.js';
import {
  CORNER,
  MIN_SLOT_SIZE,
  SLOTS,
  placeInRail,
  resetRails,
} from '../../../src/utils/corner-slots.js';
import {
  createCompanionCard,
  restackFloatingCards,
} from '../../../src/features/companion/companion-ui.js';
import {
  mountMathCalculator,
  unmountMathCalculator,
} from '../../../src/features/maths/math-calculator.js';
import * as lectureUi from '../../../src/features/companion/lecture-ui.js';
import * as authorshipUi from '../../../src/features/authorship/authorship-ui.js';
import { createCaptureButtons } from '../../../src/features/citations/capture/citation-capture-buttons.js';

/** Flush the promise chains the companion features run before they mount. */
async function flush() {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  resetRails();
  // jest.config sets resetMocks, so the factory implementations are re-applied here.
  isCompanionEnabled.mockResolvedValue(true);
  isLmsHost.mockReturnValue(true);
  chrome.storage.local.get.mockResolvedValue({});
  chrome.storage.local.set.mockResolvedValue(undefined);
});

afterEach(() => {
  unmountMathCalculator();
  lectureUi.cleanup();
  authorshipUi.cleanup();
});

test('the bottom-left controls that share an LMS page never share an offset', async () => {
  mountMathCalculator();

  const capture = createCaptureButtons();
  document.body.appendChild(capture.el);

  await lectureUi.init();
  await flush();

  const textarea = document.createElement('textarea');
  document.body.appendChild(textarea);
  await authorshipUi.init();
  await flush();

  const controls = {
    'maths-fab': document.querySelector('button[aria-label="Maths tools"]'),
    'citation-capture-bar': capture.el,
    'lecture-toggle': document.getElementById('assist-companion-lecture-toggle'),
    'authorship-indicator': document.querySelector('.assist-authorship-indicator'),
  };

  for (const [id, el] of Object.entries(controls)) {
    expect(el).not.toBeNull();
    expect(SLOTS[id].corner).toBe(CORNER.BOTTOM_LEFT);
    expect(el.style.position).toBe('fixed');
    expect(el.style.left).toBe('16px');
    expect(el.style.bottom).toMatch(/^\d+px$/);
  }

  const offsets = Object.values(controls)
    .map(el => parseFloat(el.style.bottom))
    .sort((a, b) => a - b);
  expect(new Set(offsets).size).toBe(offsets.length);
  for (let i = 1; i < offsets.length; i++) {
    expect(offsets[i] - offsets[i - 1]).toBeGreaterThanOrEqual(MIN_SLOT_SIZE);
  }
});

test('the Maths panel opens clear of every control on the rail', async () => {
  const handle = mountMathCalculator();
  await lectureUi.init();
  await flush();

  handle.open();

  const panel = document.getElementById('assist-mathcalc-panel');
  const toggle = document.getElementById('assist-companion-lecture-toggle');
  expect(parseFloat(panel.style.bottom)).toBeGreaterThan(parseFloat(toggle.style.bottom));
});

test('closing a control lets the one above it move down to the corner', async () => {
  mountMathCalculator();
  await lectureUi.init();
  await flush();

  const toggle = document.getElementById('assist-companion-lecture-toggle');
  expect(parseFloat(toggle.style.bottom)).toBeGreaterThan(16);

  unmountMathCalculator();
  expect(toggle.style.bottom).toBe('16px');
});

test('companion cards stack above the text statistics badge, never over it', () => {
  const badge = document.createElement('div');
  Object.defineProperty(badge, 'offsetHeight', { value: 70, configurable: true });
  document.body.appendChild(badge);
  placeInRail(badge, 'text-stats-badge');

  const card = createCompanionCard({ id: 'assist-test-card', title: 'A card', floating: true });
  document.body.appendChild(card.root);
  restackFloatingCards();

  expect(badge.style.bottom).toBe('16px');
  expect(parseFloat(card.root.style.bottom)).toBeGreaterThanOrEqual(70 + 16);
});

test('a card follows the badge when the student closes or reopens it', () => {
  const badge = document.createElement('div');
  Object.defineProperty(badge, 'offsetHeight', { value: 70, configurable: true });
  document.body.appendChild(badge);
  placeInRail(badge, 'text-stats-badge');

  const card = createCompanionCard({ id: 'assist-test-card', title: 'A card', floating: true });
  document.body.appendChild(card.root);
  restackFloatingCards();
  expect(parseFloat(card.root.style.bottom)).toBeGreaterThanOrEqual(86);

  // Closing the badge lets the card drop to the corner...
  badge.style.display = 'none';
  placeInRail(badge, 'text-stats-badge');
  expect(card.root.style.bottom).toBe('16px');

  // ...and reopening it pushes the card back up rather than letting the two overlap.
  badge.style.display = 'block';
  placeInRail(badge, 'text-stats-badge');
  expect(parseFloat(card.root.style.bottom)).toBeGreaterThanOrEqual(86);
});

test('a card returns to the corner when the badge is not on screen', () => {
  const card = createCompanionCard({ id: 'assist-test-card', title: 'A card', floating: true });
  document.body.appendChild(card.root);
  restackFloatingCards();

  expect(card.root.style.bottom).toBe('16px');
});
