/**
 * @jest-environment jsdom
 *
 * Every floating control AssisT injects must occupy its own place, and none of them may sit on
 * the page's own controls.
 *
 * Regression for two defects caught in real Chrome, not by unit tests. First: on a Canvas page
 * with Maths Support on, the lecture companion toggle was drawn over the Maths tools FAB and
 * swallowed its pointer events, so the button was visible and unpressable (WCAG 2.2 SC 2.5.8).
 * Then, once each control had a slot of its own, the three small chips stacked up the left edge
 * and covered the page's Submit button — `elementFromPoint` over it returned
 * `assist-companion-lecture-toggle` and a real click never reached the page. The chips now share
 * one collapsible dock, which takes a single slot on the rail. The lecture companion has since moved
 * into the AssisT home on a learning site, so it is in neither.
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
import { dockExtent, unmountDock } from '../../../src/features/companion/chip-dock.js';
import {
  mountMathCalculator,
  unmountMathCalculator,
} from '../../../src/features/maths/math-calculator.js';
import * as lectureUi from '../../../src/features/companion/lecture-ui.js';
import { cleanupLmsHome } from '../../../src/features/companion/lms-home.js';
import * as authorshipUi from '../../../src/features/authorship/authorship-ui.js';
import { createCaptureButtons } from '../../../src/features/citations/capture/citation-capture-buttons.js';

const DOCK_ID = 'assist-companion-dock';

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
  cleanupLmsHome();
  authorshipUi.cleanup();
  unmountDock();
});

test('every small chip on an LMS page sits inside the one dock', async () => {
  const capture = createCaptureButtons();

  await lectureUi.init();
  await flush();

  const textarea = document.createElement('textarea');
  document.body.appendChild(textarea);
  await authorshipUi.init();
  await flush();

  const dock = document.getElementById(DOCK_ID);
  expect(dock).not.toBeNull();

  const chips = [capture.el, document.querySelector('.assist-authorship-indicator')];
  for (const chip of chips) {
    expect(chip).not.toBeNull();
    expect(dock.contains(chip)).toBe(true);
    // A chip inside the dock is laid out by the dock, so it must not place itself.
    expect(chip.style.position).toBe('');
  }

  // Fixed order, whatever order the features started in.
  const order = [...dock.querySelectorAll('.assist-companion-dock__chips > *')];
  expect(order).toEqual([capture.el, document.querySelector('.assist-authorship-indicator')]);
  // The lecture companion is in the AssisT home now, not a chip.
  expect(document.getElementById('assist-companion-lecture-toggle')).toBeNull();
  expect(document.getElementById('assist-lms-home')).not.toBeNull();
});

test('the Maths tools button is a chip in the dock, after citation capture, with no rail slot of its own', async () => {
  mountMathCalculator();
  const capture = createCaptureButtons();
  await flush();

  const maths = document.getElementById('assist-mathcalc-chip');
  const dock = document.getElementById(DOCK_ID);

  expect(SLOTS['maths-fab']).toBeUndefined();
  expect(SLOTS['chip-dock'].corner).toBe(CORNER.BOTTOM_LEFT);
  expect(dock.contains(maths)).toBe(true);
  expect(maths.style.position).toBe('');
  expect(dock.style.bottom).toBe('16px');

  const order = [...dock.querySelectorAll('.assist-companion-dock__chips > *')];
  expect(order).toEqual([capture.el, maths]);
});

test('the Maths panel opens clear of the dock', async () => {
  const handle = mountMathCalculator();
  createCaptureButtons();
  await flush();

  handle.open();

  const panel = document.getElementById('assist-mathcalc-panel');
  expect(parseFloat(panel.style.bottom)).toBeGreaterThanOrEqual(dockExtent());
  expect(dockExtent()).toBeGreaterThanOrEqual(16 + MIN_SLOT_SIZE);
});

test('turning the calculator off takes its chip out of the dock and leaves the others', async () => {
  mountMathCalculator();
  const capture = createCaptureButtons();
  await flush();

  unmountMathCalculator();

  const dock = document.getElementById(DOCK_ID);
  expect(document.getElementById('assist-mathcalc-chip')).toBeNull();
  expect(dock.contains(capture.el)).toBe(true);
});

test('a companion card clears the chip dock instead of covering it', async () => {
  createCaptureButtons();
  await flush();

  const card = createCompanionCard({ id: 'assist-test-card', title: 'A card', floating: true });
  document.body.appendChild(card.root);
  restackFloatingCards();

  expect(dockExtent()).toBeGreaterThan(16);
  expect(parseFloat(card.root.style.bottom)).toBeGreaterThanOrEqual(dockExtent());
});

test('companion cards stack above the learning-site button, never over it', () => {
  const home = document.createElement('div');
  Object.defineProperty(home, 'offsetHeight', { value: 70, configurable: true });
  document.body.appendChild(home);
  placeInRail(home, 'lms-home');

  const card = createCompanionCard({ id: 'assist-test-card', title: 'A card', floating: true });
  document.body.appendChild(card.root);
  restackFloatingCards();

  expect(home.style.bottom).toBe('16px');
  expect(parseFloat(card.root.style.bottom)).toBeGreaterThanOrEqual(70 + 16);
});

test('a card follows the control below it when that control hides or comes back', () => {
  const home = document.createElement('div');
  Object.defineProperty(home, 'offsetHeight', { value: 70, configurable: true });
  document.body.appendChild(home);
  placeInRail(home, 'lms-home');

  const card = createCompanionCard({ id: 'assist-test-card', title: 'A card', floating: true });
  document.body.appendChild(card.root);
  restackFloatingCards();
  expect(parseFloat(card.root.style.bottom)).toBeGreaterThanOrEqual(86);

  // Hiding it lets the card drop to the corner...
  home.style.display = 'none';
  placeInRail(home, 'lms-home');
  expect(card.root.style.bottom).toBe('16px');

  // ...and bringing it back pushes the card up rather than letting the two overlap.
  home.style.display = 'block';
  placeInRail(home, 'lms-home');
  expect(parseFloat(card.root.style.bottom)).toBeGreaterThanOrEqual(86);
});

test('a card returns to the corner when nothing is below it', () => {
  const card = createCompanionCard({ id: 'assist-test-card', title: 'A card', floating: true });
  document.body.appendChild(card.root);
  restackFloatingCards();

  expect(card.root.style.bottom).toBe('16px');
});
