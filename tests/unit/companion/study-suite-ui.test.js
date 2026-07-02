/**
 * Study-suite discovery tip — shows once, dismisses forever.
 */
jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  isCompanionEnabled: jest.fn(),
}));
jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isCanvasHost: jest.fn(() => true),
}));

import { isCompanionEnabled } from '../../../src/features/companion/companion-settings.js';
import { isCanvasHost } from '../../../src/features/companion/companion-ui.js';
import { init, cleanup } from '../../../src/features/companion/study-suite-ui.js';

let store;

beforeEach(() => {
  store = {};
  document.body.innerHTML = '';
  isCompanionEnabled.mockResolvedValue(true);
  isCanvasHost.mockReturnValue(true);
  chrome.storage.local.get.mockImplementation(async key => {
    return key in store ? { [key]: store[key] } : {};
  });
  chrome.storage.local.set.mockImplementation(async obj => {
    Object.assign(store, obj);
  });
});

afterEach(() => cleanup());

test('shows the tip card on first visit with the tool list', async () => {
  await init();
  const card = document.getElementById('assist-companion-study-tip');
  expect(card).not.toBeNull();
  expect(card.textContent).toContain('Summarize');
  expect(card.textContent).toContain('Tutor');
});

test('does nothing when the feature is toggled off', async () => {
  isCompanionEnabled.mockResolvedValue(false);
  await init();
  expect(document.getElementById('assist-companion-study-tip')).toBeNull();
});

test('never shows again after Got it', async () => {
  await init();
  const gotIt = [...document.querySelectorAll('button')].find(b =>
    b.textContent.includes('Got it')
  );
  gotIt.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  await Promise.resolve();
  expect(store.companionStudyTipSeen).toBe(true);
  expect(document.getElementById('assist-companion-study-tip')).toBeNull();

  await init();
  expect(document.getElementById('assist-companion-study-tip')).toBeNull();
});

test('double init does not duplicate the card', async () => {
  await init();
  await init();
  expect(document.querySelectorAll('#assist-companion-study-tip')).toHaveLength(1);
});
