/**
 * @jest-environment jsdom
 *
 * The first-use consent panel (ADR 0006): the first time a student uses a feature that sends
 * something to an outside service, a short panel names the service, says what is sent, and asks.
 *
 * It is a dialog like the extension's others: focus goes in and comes back, Escape means "not
 * now", every control works from the keyboard, and page text never reaches its markup unescaped.
 * One thing is particular to it: it sits in the page's DOM, where the page's own scripts can reach
 * it, so a click the page manufactured must never count as the student's yes.
 */

import {
  askForConsent,
  createDeclinedNotice,
} from '../../../src/utils/consent-panel.js';
import { CONSENT_STORAGE_KEY } from '../../../src/utils/consent.js';
import { Z } from '../../../src/utils/z-index.js';

const trusted = () => true;
let stored;

function panel() {
  return document.querySelector('[data-assist-consent-panel]');
}

function dialog() {
  return panel() && panel().querySelector('[role="dialog"]');
}

function button(name) {
  return Array.from((panel() || document).querySelectorAll('button')).find(
    b => b.textContent.trim() === name
  );
}

function press(key, target = document.activeElement || document.body) {
  const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
}

function mousedown(target) {
  target.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

async function settle() {
  jest.advanceTimersByTime(10);
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  stored = {};
  chrome.storage.local.get = jest.fn(async key => (key in stored ? { [key]: stored[key] } : {}));
  chrome.storage.local.set = jest.fn(async values => Object.assign(stored, values));
  document.body.innerHTML = '<button id="opener">Look up</button>';
  document.getElementById('opener').focus();
});

afterEach(() => {
  if (panel()) {
    press('Escape');
  }
  jest.useRealTimers();
});

describe('what the panel says', () => {
  test('names the service, says what is sent, and offers Allow and Not now', async () => {
    askForConsent('dictionary', { detail: 'dyslexia', acceptsEvent: trusted });
    await settle();

    const text = dialog().textContent;
    expect(text).toMatch(/Free Dictionary/);
    expect(text).toMatch(/the word you selected/);
    expect(text).toMatch(/dyslexia/);
    expect(text).toMatch(/not your name/i);
    expect(button('Allow')).toBeTruthy();
    expect(button('Not now')).toBeTruthy();
  });

  test('shows page text as text, never as markup', async () => {
    askForConsent('dictionary', {
      detail: '<img src=x onerror="window.pwned=1">',
      acceptsEvent: trusted,
    });
    await settle();

    expect(dialog().querySelector('img')).toBeNull();
    expect(dialog().textContent).toContain('<img src=x');
  });

  test('shortens a long selection rather than filling the screen with it', async () => {
    askForConsent('translation', { detail: 'word '.repeat(200), acceptsEvent: trusted });
    await settle();
    const quoted = dialog().querySelector('[data-assist-consent-detail]');
    expect(quoted.textContent.length).toBeLessThan(140);
  });
});

describe('a dialog like every other', () => {
  test('is a labelled, described modal dialog, above the feature dialogs', async () => {
    askForConsent('translation', { acceptsEvent: trusted });
    await settle();

    const d = dialog();
    expect(d.getAttribute('aria-modal')).toBe('true');
    const title = document.getElementById(d.getAttribute('aria-labelledby'));
    const body = document.getElementById(d.getAttribute('aria-describedby'));
    expect(title.textContent).toMatch(/MyMemory/);
    expect(body.textContent).toMatch(/text you selected/);
    expect(panel().style.zIndex).toBe(String(Z.MODAL));
  });

  test('moves focus in, on the choice that sends nothing', async () => {
    askForConsent('dictionary', { acceptsEvent: trusted });
    await settle();
    expect(document.activeElement).toBe(button('Not now'));
  });

  test('Escape means not now: records a no, closes, and gives focus back', async () => {
    const answer = askForConsent('dictionary', { acceptsEvent: trusted });
    await settle();

    press('Escape');
    await expect(answer).resolves.toBe('declined');
    expect(panel()).toBeNull();
    expect(stored[CONSENT_STORAGE_KEY].dictionary.granted).toBe(false);
    expect(document.activeElement).toBe(document.getElementById('opener'));
  });

  test('Not now from the keyboard records a no', async () => {
    const answer = askForConsent('citations', { acceptsEvent: trusted });
    await settle();
    press('Enter', button('Not now'));
    await expect(answer).resolves.toBe('declined');
    expect(stored[CONSENT_STORAGE_KEY].citations.granted).toBe(false);
  });

  test('Allow from the keyboard records a yes, closes, and gives focus back', async () => {
    const answer = askForConsent('translation', { acceptsEvent: trusted });
    await settle();
    button('Allow').focus();
    press(' ', button('Allow'));
    await expect(answer).resolves.toBe('granted');
    expect(stored[CONSENT_STORAGE_KEY].translation.granted).toBe(true);
    expect(stored[CONSENT_STORAGE_KEY].translation.at).toEqual(expect.any(String));
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(document.getElementById('opener'));
  });

  test('Allow with the mouse records a yes', async () => {
    const answer = askForConsent('dictionary', { acceptsEvent: trusted });
    await settle();
    mousedown(button('Allow'));
    await expect(answer).resolves.toBe('granted');
  });

  test('two lookups at once share one panel and one answer', async () => {
    const first = askForConsent('dictionary', { acceptsEvent: trusted });
    const second = askForConsent('dictionary', { acceptsEvent: trusted });
    await settle();
    expect(document.querySelectorAll('[data-assist-consent-panel]')).toHaveLength(1);
    mousedown(button('Allow'));
    await expect(first).resolves.toBe('granted');
    await expect(second).resolves.toBe('granted');
  });
});

describe('a yes the page made up is not a yes', () => {
  test('a synthetic click on Allow, by default, records nothing and leaves the panel up', async () => {
    const answer = askForConsent('dictionary');
    let settled = false;
    answer.then(() => {
      settled = true;
    });
    await settle();

    mousedown(button('Allow'));
    press('Enter', button('Allow'));
    await settle();

    expect(settled).toBe(false);
    expect(panel()).not.toBeNull();
    expect(stored[CONSENT_STORAGE_KEY]).toBeUndefined();
  });
});

describe('the message after a "not now"', () => {
  test('says plainly that nothing was sent, and why, and offers Allow in place', () => {
    const notice = createDeclinedNotice('dictionary', { onAllowed: jest.fn() });
    document.body.appendChild(notice);
    expect(notice.textContent).toMatch(/nothing was sent/i);
    expect(notice.textContent).toMatch(/Free Dictionary/);
    expect(notice.querySelector('button').textContent).toMatch(/Allow Free Dictionary/);
  });

  test('its Allow records a yes and runs the lookup again', async () => {
    const onAllowed = jest.fn();
    const notice = createDeclinedNotice('dictionary', { onAllowed, acceptsEvent: trusted });
    document.body.appendChild(notice);

    press('Enter', notice.querySelector('button'));
    await settle();

    expect(stored[CONSENT_STORAGE_KEY].dictionary.granted).toBe(true);
    expect(onAllowed).toHaveBeenCalledTimes(1);
  });

  test('its Allow ignores a click the page made up', async () => {
    const onAllowed = jest.fn();
    const notice = createDeclinedNotice('dictionary', { onAllowed });
    document.body.appendChild(notice);

    mousedown(notice.querySelector('button'));
    await settle();

    expect(stored[CONSENT_STORAGE_KEY]).toBeUndefined();
    expect(onAllowed).not.toHaveBeenCalled();
  });
});
