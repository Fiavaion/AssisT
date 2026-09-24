/**
 * @jest-environment jsdom
 *
 * The popup's two consent controls, driven the way a student drives them.
 *
 * Both had the same shape of defect. The opt-in wrote to storage and never looked at the result, so
 * a failed write left the box showing "off" while the content script carried on recording — the one
 * outcome the control exists to prevent. And the destructive delete asked with `confirm()`, three
 * times over, in a popup that traps focus: a native dialog opened from inside a trap freezes the
 * tab, which is why the profile panel and the annotations editor both moved to two presses.
 */

import fs from 'fs';
import path from 'path';

const ROOT = path.join(__dirname, '../../..');
const POPUP_HTML = fs.readFileSync(path.join(ROOT, 'src/popup/popup.html'), 'utf8');

const PROFILE_KEY = 'cognitiveProfileSettings';

jest.mock('../../../src/features/cognitiveProfile/profile-storage.js', () => ({
  PROFILE_SETTINGS_KEY: 'cognitiveProfileSettings',
  PROFILE_KEY: 'assist_cognitive_profile',
  eraseProfileData: jest.fn(async () => ['assist_cognitive_profile']),
  isProfileEnabled: jest.fn(async () => false),
}));

let PopupController;
let eraseProfileData;

beforeAll(async () => {
  chrome.storage.onChanged = { addListener: jest.fn(), removeListener: jest.fn() };
  ({ PopupController } = await import('../../../src/popup/popup.js'));
  ({ eraseProfileData } = await import(
    '../../../src/features/cognitiveProfile/profile-storage.js'
  ));
});

const el = id => document.getElementById(id);
const status = () => el('learning-profile-delete-status').textContent;
const deleteButton = () => el('btn-delete-learning-data');
const deleteLabel = () => deleteButton().querySelector('span:not(.btn-icon)').textContent.trim();

function press(button) {
  button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

function flip(checkbox, checked) {
  checkbox.checked = checked;
  checkbox.dispatchEvent(new Event('change', { bubbles: true }));
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function mount() {
  document.body.innerHTML = POPUP_HTML.slice(POPUP_HTML.indexOf('<div class="popup-container">'));
  window.matchMedia = jest.fn(() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  const popup = new PopupController();
  popup.settings = {};
  popup.setupLearningDataControls();
  return popup;
}

beforeEach(() => {
  jest.clearAllMocks();
  eraseProfileData.mockResolvedValue(['assist_cognitive_profile']);
  chrome.storage.local.get.mockResolvedValue({ [PROFILE_KEY]: { enabled: false } });
  chrome.storage.local.set.mockResolvedValue(undefined);
  window.confirm = jest.fn(() => true);
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

describe('the opt-in when the write fails', () => {
  test('switching recording OFF and failing puts the tick back and says so', async () => {
    mount();
    await flush();
    const toggle = el('learning-profile-enabled');
    toggle.checked = true;
    chrome.storage.local.set.mockRejectedValue(new Error('quota'));

    flip(toggle, false);
    await flush();

    expect(toggle.checked).toBe(true);
    expect(status()).toMatch(/did not save/i);
    expect(status()).toMatch(/still recording/i);
  });

  test('switching recording ON and failing leaves it unticked and says so', async () => {
    mount();
    await flush();
    const toggle = el('learning-profile-enabled');
    chrome.storage.local.set.mockRejectedValue(new Error('quota'));

    flip(toggle, true);
    await flush();

    expect(toggle.checked).toBe(false);
    expect(status()).toMatch(/did not save/i);
    expect(status()).toMatch(/nothing is being recorded/i);
  });

  test('a write that works says what changed, and what is still stored', async () => {
    mount();
    await flush();
    const toggle = el('learning-profile-enabled');

    flip(toggle, false);
    await flush();

    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      [PROFILE_KEY]: { enabled: false },
    });
    expect(status()).toMatch(/nothing new will be recorded/i);
    expect(status()).toMatch(/delete this record/i);
  });

  test('the same is true of the struggle-detection opt-in', async () => {
    mount();
    await flush();
    const toggle = el('struggle-detection-enabled');
    chrome.storage.local.set.mockRejectedValue(new Error('quota'));

    flip(toggle, true);
    await flush();

    expect(toggle.checked).toBe(false);
    expect(status()).toMatch(/did not save/i);
  });

  test('failing to read the stored state says so rather than guessing', async () => {
    chrome.storage.local.get.mockRejectedValue(new Error('no storage'));
    mount();
    await flush();

    expect(el('learning-profile-enabled').checked).toBe(false);
    expect(status()).toMatch(/could not read/i);
  });
});

describe('deleting the record', () => {
  test('takes two presses and never opens a native dialog', async () => {
    mount();
    await flush();

    press(deleteButton());
    await flush();
    expect(eraseProfileData).not.toHaveBeenCalled();
    expect(deleteLabel()).toBe('Press again to delete');
    expect(status()).toMatch(/press again/i);

    press(deleteButton());
    await flush();
    expect(eraseProfileData).toHaveBeenCalledTimes(1);
    expect(status()).toMatch(/deleted/i);
    expect(window.confirm).not.toHaveBeenCalled();
  });

  test('the accessible name still starts with the visible words while armed (SC 2.5.3)', async () => {
    mount();
    await flush();

    press(deleteButton());
    await flush();

    const name = deleteButton().getAttribute('aria-label');
    expect(name.toLowerCase()).toContain(deleteLabel().toLowerCase());
  });

  test('moving away disarms it, so the record survives a stray press', async () => {
    mount();
    await flush();

    press(deleteButton());
    await flush();
    deleteButton().dispatchEvent(new FocusEvent('blur'));
    expect(deleteLabel()).toBe('Delete this record');

    press(deleteButton());
    await flush();
    expect(eraseProfileData).not.toHaveBeenCalled();
  });

  test('a delete that fails says the record is still there', async () => {
    mount();
    await flush();
    eraseProfileData.mockRejectedValue(new Error('locked'));

    press(deleteButton());
    press(deleteButton());
    await flush();

    expect(status()).toMatch(/still here/i);
  });
});
