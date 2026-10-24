/**
 * @jest-environment jsdom
 */
import {
  LMS_DATA_NAMES,
  readLmsData,
  writeLmsData,
  clearLmsData,
  clearAllLmsData,
  getDeviceAnswer,
  setDeviceAnswer,
  renderDeviceQuestion,
} from '../../../src/features/companion/lms-data-store.js';

let stored;

beforeEach(() => {
  stored = {};
  chrome.storage.local.get.mockImplementation(async key => {
    const keys = Array.isArray(key) ? key : [key];
    return Object.fromEntries(keys.filter(k => k in stored).map(k => [k, stored[k]]));
  });
  chrome.storage.local.set.mockImplementation(async items => {
    Object.assign(stored, items);
  });
  chrome.storage.local.remove.mockImplementation(async key => {
    for (const k of Array.isArray(key) ? key : [key]) {
      delete stored[k];
    }
  });
});

const press = button => button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('lms-data-store', () => {
  test('saves nothing until the student says this is their own device', async () => {
    expect(await getDeviceAnswer()).toBeNull();
    expect(await writeLmsData('weekSnapshot', { a: 1 })).toBe(false);
    expect(stored).toEqual({});
    await setDeviceAnswer('own');
    expect(await writeLmsData('weekSnapshot', { a: 1 })).toBe(true);
    expect(await readLmsData('weekSnapshot')).toEqual({ a: 1 });
  });

  test('a shared device saves nothing and drops anything already saved', async () => {
    await setDeviceAnswer('own');
    await writeLmsData('feedbackLibrary', [1]);
    await setDeviceAnswer('shared');
    expect(await readLmsData('feedbackLibrary')).toBeNull();
    expect(await writeLmsData('feedbackLibrary', [2])).toBe(false);
    expect(await getDeviceAnswer()).toBe('shared');
    expect(stored.lmsData_feedbackLibrary).toBeUndefined();
  });

  test('refuses names it does not know, so clearing all really clears all', async () => {
    await setDeviceAnswer('own');
    await expect(writeLmsData('somethingElse', 1)).rejects.toThrow(/unknown/i);
    for (const name of LMS_DATA_NAMES) {
      await writeLmsData(name, name);
    }
    expect(await clearAllLmsData()).toBe(LMS_DATA_NAMES.length);
    for (const name of LMS_DATA_NAMES) {
      expect(await readLmsData(name)).toBeNull();
    }
  });

  test('clears one store', async () => {
    await setDeviceAnswer('own');
    await writeLmsData('weekSnapshot', 1);
    await clearLmsData('weekSnapshot');
    expect(await readLmsData('weekSnapshot')).toBeNull();
  });

  test('ignores an answer that is not own or shared', async () => {
    await setDeviceAnswer('maybe');
    expect(await getDeviceAnswer()).toBeNull();
  });

  test('asks the question with two accessible buttons and records the answer', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const onAnswer = jest.fn();
    const setStatus = jest.fn();
    const cleanup = renderDeviceQuestion(container, { onAnswer, setStatus });
    expect(container.textContent).toMatch(/your own device/i);
    const buttons = container.querySelectorAll('button');
    expect([...buttons].map(b => b.textContent)).toEqual(["Yes, it's mine", "No, it's shared"]);
    press(buttons[1]);
    await settle();
    expect(await getDeviceAnswer()).toBe('shared');
    expect(onAnswer).toHaveBeenCalledWith('shared');
    expect(setStatus).toHaveBeenCalledWith(expect.stringMatching(/won't keep/i));
    expect(container.querySelector('button')).toBeNull();
    cleanup();
  });

  test('Enter on the yes button answers too', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const onAnswer = jest.fn();
    renderDeviceQuestion(container, { onAnswer, setStatus: () => {} });
    container
      .querySelector('button')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(onAnswer).toHaveBeenCalledWith('own');
  });
});
