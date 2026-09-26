/**
 * @jest-environment jsdom
 *
 * After Allow on the first-use question, the keyboard ends up in the definition the student asked
 * for (ADR 0006, SC 2.4.3). Found in headed Chrome: the definition appeared and focus was not in
 * it, because each dictionary dialog took focus only on a timer after it was drawn, so for a
 * moment focus sat on the page behind (and before the panel opened, the panel could remember the
 * page rather than the dialog as the place to go back to). Driven with the real dictionary and
 * the real consent panel; only the panel's check that a press came from real input is relaxed,
 * because jsdom cannot produce a trusted event.
 */

jest.mock('../../../src/utils/consent-panel.js', () => {
  const actual = jest.requireActual('../../../src/utils/consent-panel.js');
  return {
    ...actual,
    askForConsent: (destination, options) =>
      actual.askForConsent(destination, { ...options, acceptsEvent: () => true }),
  };
});

const settle = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));

const DEFINITION = {
  success: true,
  data: [
    {
      word: 'dyslexia',
      phonetics: [],
      meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A reading difficulty' }] }],
    },
  ],
};

let lookup;
let hide;

beforeAll(() => {
  chrome.storage.local.get = jest.fn(() => Promise.resolve({}));
  require('../../../src/features/dictionary/dictionary.js');
  ({ lookup, hide } = window.assistFeatures.dictionary);
});

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  chrome.storage.local.get = jest.fn(() => Promise.resolve({}));
  chrome.storage.local.set = jest.fn(() => Promise.resolve());
  document.body.innerHTML = '<p id="para">People with <span id="word">dyslexia</span></p>';
});

afterEach(() => {
  hide();
});

function button(label) {
  const { shadowRootForTests } = jest.requireActual('../../../src/utils/consent-panel.js');
  const root = shadowRootForTests(document.querySelector('[data-assist-consent-panel]'));
  return [...(root ? root.querySelectorAll('button') : [])].find(
    b => b.textContent === label
  );
}

test('Allow leaves the keyboard in the definition', async () => {
  chrome.runtime.sendMessage = jest
    .fn()
    .mockResolvedValueOnce({ success: false, code: 'consent-unasked', destination: 'dictionary' })
    .mockResolvedValueOnce(DEFINITION);

  const done = lookup('dyslexia', { returnFocus: document.getElementById('para') });
  await settle();
  button('Allow').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  await done;

  // The moment the definition is on screen, not a tick later: in Chrome a check made as soon as
  // the text appeared found focus outside it, because the dialog only took focus on a timer.
  const modal = document.getElementById('assist-dictionary-modal');
  expect(modal.textContent).toMatch(/A reading difficulty/);
  expect(modal.contains(document.activeElement)).toBe(true);

  await settle();
  expect(modal.contains(document.activeElement)).toBe(true);
});

test('the waiting dialog holds the keyboard from the moment it opens', async () => {
  chrome.runtime.sendMessage = jest.fn(() => new Promise(() => {}));
  lookup('dyslexia', { returnFocus: document.getElementById('para') });
  const modal = document.getElementById('assist-dictionary-modal');
  expect(modal.contains(document.activeElement)).toBe(true);
});
