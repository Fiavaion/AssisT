/**
 * @jest-environment jsdom
 */
import {
  LMS_DATA_NAMES,
  LMS_DATA_LABELS,
  readLmsData,
  writeLmsData,
  clearLmsData,
  clearAllLmsData,
  getDeviceAnswer,
  setDeviceAnswer,
  renderDeviceQuestion,
} from '../../../src/features/companion/lms-data-store.js';
import { nextFrame } from '../../../src/features/companion/companion-ui.js';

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

const press = button => button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
/** The status is written a frame after it is emptied. */
const afterFrame = () => new Promise(resolve => nextFrame(resolve));

describe('lms-data-store', () => {
  test('a write that crosses a change to a shared device is taken back', async () => {
    await setDeviceAnswer('own');
    const realSet = chrome.storage.local.set.getMockImplementation();
    // The student answers "shared" in the popup while the card's write is on its way.
    chrome.storage.local.set.mockImplementation(async items => {
      await realSet(items);
      if ('lmsData:weekSnapshot' in items || Object.keys(items).some(k => /weekSnapshot/.test(k))) {
        chrome.storage.local.set.mockImplementation(realSet);
        await setDeviceAnswer('shared');
      }
    });

    expect(await writeLmsData('weekSnapshot', { a: 1 })).toBe(false);
    expect(Object.keys(stored).filter(k => /weekSnapshot/.test(k))).toEqual([]);
  });

  test('every store has a plain-words label, and no label is left over', () => {
    expect(Object.keys(LMS_DATA_LABELS).sort()).toEqual([...LMS_DATA_NAMES].sort());
    for (const name of LMS_DATA_NAMES) {
      expect(LMS_DATA_LABELS[name].trim().length).toBeGreaterThan(0);
    }
  });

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
    // The question names what a "yes" keeps, so the answer is given knowing it.
    expect(container.textContent).toMatch(/what was due/i);
    expect(container.textContent).toMatch(/your feedback/i);
    expect(container.textContent).toMatch(/course pages you opened/i);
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

  test('an answer storage refuses keeps the question up and says so', async () => {
    chrome.storage.local.set.mockImplementation(async () => {
      throw new Error('QUOTA_BYTES quota exceeded');
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const container = document.createElement('div');
    document.body.appendChild(container);
    const onAnswer = jest.fn();
    const setStatus = jest.fn();
    renderDeviceQuestion(container, { onAnswer, setStatus });

    press(container.querySelector('button'));
    await settle();
    await afterFrame();

    expect(onAnswer).not.toHaveBeenCalled();
    expect(setStatus).toHaveBeenCalledWith(expect.stringMatching(/could not be saved/i));
    expect(container.querySelectorAll('button')).toHaveLength(2);
    warn.mockRestore();
  });

  test('a second failed answer is announced again, not left as the same text', async () => {
    chrome.storage.local.set.mockImplementation(async () => {
      throw new Error('QUOTA_BYTES quota exceeded');
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const container = document.createElement('div');
    document.body.appendChild(container);
    const setStatus = jest.fn();
    renderDeviceQuestion(container, { onAnswer: jest.fn(), setStatus });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      press(container.querySelector('button'));
      await settle();
      await afterFrame();
    }

    const calls = setStatus.mock.calls.map(([text]) => text);
    expect(calls).toHaveLength(4);
    expect(calls[0]).toBe('');
    expect(calls[2]).toBe('');
    expect(calls[1]).toMatch(/could not be saved/i);
    expect(calls[3]).toBe(calls[1]);
    warn.mockRestore();
  });

  test('"shared" resolves true once kept data is gone, false when it could not be deleted', async () => {
    await expect(setDeviceAnswer('shared')).resolves.toBe(true);

    chrome.storage.local.remove.mockImplementation(async () => {
      throw new Error('IO error');
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(setDeviceAnswer('shared')).resolves.toBe(false);
    expect(stored.lmsDataDevice).toBe('shared');
    warn.mockRestore();
  });

  test('"shared" saved but old data not deleted: the question goes, and the student is told', async () => {
    chrome.storage.local.remove.mockImplementation(async () => {
      throw new Error('IO error');
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const container = document.createElement('div');
    document.body.appendChild(container);
    const onAnswer = jest.fn();
    const setStatus = jest.fn();
    renderDeviceQuestion(container, { onAnswer, setStatus });

    press(container.querySelectorAll('button')[1]);
    await settle();
    await settle();

    expect(onAnswer).toHaveBeenCalledWith('shared');
    expect(container.querySelectorAll('button')).toHaveLength(0);
    const said = setStatus.mock.calls.map(([text]) => text).join(' ');
    expect(said).toMatch(/could not be deleted/i);
    expect(said).not.toMatch(/could not be saved/i);
    warn.mockRestore();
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

  describe('focus after the question goes', () => {
    const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex="0"]';
    beforeEach(() => {
      document.body.replaceChildren();
    });
    const setup = () => {
      const card = document.createElement('div');
      card.className = 'assist-companion-card';
      const other = document.createElement('button');
      other.textContent = 'Refresh';
      const container = document.createElement('div');
      card.append(other, container);
      document.body.appendChild(card);
      return { card, other, container };
    };
    const answerYes = async container => {
      const yes = container.querySelector('button');
      yes.focus();
      press(yes);
      await settle();
    };

    test('moves focus to the focusAfter element', async () => {
      const { other, container } = setup();
      const spare = document.createElement('button');
      document.body.appendChild(spare);
      renderDeviceQuestion(container, {
        onAnswer: () => {},
        setStatus: () => {},
        focusAfter: spare,
      });
      await answerYes(container);
      expect(document.activeElement).toBe(spare);
      expect(document.activeElement).not.toBe(other);
    });

    test('accepts a function that returns the element', async () => {
      const { other, container } = setup();
      renderDeviceQuestion(container, {
        onAnswer: () => {},
        setStatus: () => {},
        focusAfter: () => other,
      });
      await answerYes(container);
      expect(document.activeElement).toBe(other);
    });

    test('with none given, focuses something focusable in the same card', async () => {
      const { other, container } = setup();
      renderDeviceQuestion(container, { onAnswer: () => {}, setStatus: () => {} });
      await answerYes(container);
      expect(document.activeElement).toBe(other);
      expect(document.activeElement.matches(FOCUSABLE)).toBe(true);
    });

    test('with nothing else to focus, focuses the container, never the body', async () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      renderDeviceQuestion(container, { onAnswer: () => {}, setStatus: () => {} });
      await answerYes(container);
      expect(document.activeElement).toBe(container);
    });

    test('never focuses a control of the LMS page outside the card', async () => {
      const page = document.createElement('button');
      page.textContent = 'LMS control';
      const card = document.createElement('section');
      card.className = 'assist-companion-card';
      const container = document.createElement('div');
      card.appendChild(container);
      document.body.append(page, card);
      renderDeviceQuestion(container, { onAnswer: () => {}, setStatus: () => {} });
      await answerYes(container);
      expect(document.activeElement).not.toBe(page);
      expect(document.activeElement).toBe(container);
    });

    test('a focusAfter that is gone from the page falls back', async () => {
      const { other, container } = setup();
      const gone = document.createElement('button');
      renderDeviceQuestion(container, {
        onAnswer: () => {},
        setStatus: () => {},
        focusAfter: gone,
      });
      await answerYes(container);
      expect(document.activeElement).toBe(other);
    });
  });
});
