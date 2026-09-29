/**
 * @jest-environment jsdom
 *
 * The accordion's companion checkboxes: what they show on open, and what they store.
 *
 * Flat draws a switch per companion feature and drives the accordion checkbox of the same id, so
 * that checkbox has to carry the stored state when the popup opens and write the student's change
 * to `companionFeatures` the moment it happens. Content scripts watch that key and start or stop the
 * feature in open tabs (companion-init.js).
 */

import { bindCompanionSwitches } from '../../../src/popup/companion-switches.js';
import { COMPANION_FEATURES } from '../../../src/features/companion/companion-settings.js';
import { READING_LEVELS } from '../../../src/features/companion/reading-level.js';

let store;

function markup() {
  document.body.innerHTML = `
    ${COMPANION_FEATURES.map(f => `<input type="checkbox" id="companion-${f.key}" />`).join('')}
    <select id="companion-reading-level"></select>
  `;
}

beforeEach(() => {
  store = {};
  chrome.storage.local.get.mockImplementation(async key => {
    const k = typeof key === 'string' ? key : key[0];
    return k in store ? { [k]: store[k] } : {};
  });
  chrome.storage.local.set.mockImplementation(async obj => {
    Object.assign(store, obj);
  });
  markup();
});

const box = key => document.getElementById(`companion-${key}`);

describe('bindCompanionSwitches', () => {
  it('shows what is stored, and on for anything never touched', async () => {
    store.companionFeatures = { flashcards: false, lecture: false };
    await bindCompanionSwitches(document);

    COMPANION_FEATURES.forEach(f => {
      expect(box(f.key).checked).toBe(!['flashcards', 'lecture'].includes(f.key));
    });
  });

  it('stores a switch the moment it changes, leaving the others alone', async () => {
    store.companionFeatures = { flashcards: false };
    await bindCompanionSwitches(document);

    box('authorship').checked = false;
    box('authorship').dispatchEvent(new Event('change'));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(store.companionFeatures).toEqual({ flashcards: false, authorship: false });
  });

  it('fills the reading-level dial, shows the stored level and stores a new one', async () => {
    store.companionReadingLevel = 'plain';
    await bindCompanionSwitches(document);

    const dial = document.getElementById('companion-reading-level');
    expect([...dial.options].map(o => o.value)).toEqual(READING_LEVELS.map(l => l.id));
    expect(dial.value).toBe('plain');

    dial.value = 'very-plain';
    dial.dispatchEvent(new Event('change'));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(store.companionReadingLevel).toBe('very-plain');
  });

  it('does nothing when the markup is absent', async () => {
    document.body.innerHTML = '';
    await expect(bindCompanionSwitches(document)).resolves.toBeUndefined();
  });
});
