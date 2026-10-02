/**
 * Reading-level dial — preference round-trip and prompt addendum gating.
 */
jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  isCompanionEnabled: jest.fn(),
}));

import { isCompanionEnabled } from '../../../src/features/companion/companion-settings.js';
import {
  READING_LEVELS,
  getReadingLevel,
  setReadingLevel,
  getReadingLevelAddendum,
} from '../../../src/features/companion/reading-level.js';

let store;

beforeEach(() => {
  store = {};
  isCompanionEnabled.mockResolvedValue(true);
  chrome.storage.local.get.mockImplementation(async key => {
    return key in store ? { [key]: store[key] } : {};
  });
  chrome.storage.local.set.mockImplementation(async obj => {
    Object.assign(store, obj);
  });
});

test('defaults to standard with an empty addendum', async () => {
  await expect(getReadingLevel()).resolves.toBe('standard');
  await expect(getReadingLevelAddendum()).resolves.toBe('');
});

// It used to ask for every technical term to be explained in brackets. That pulls against a
// "1-2 sentences" summary, and llama3.2:3b kept the brackets and dropped the brevity in 5 of 5 runs.
test('very plain swaps hard words for everyday ones rather than adding explanations', () => {
  const veryPlain = READING_LEVELS.find(level => level.id === 'very-plain').addendum;

  expect(veryPlain).not.toMatch(/bracket|explain/i);
  expect(veryPlain).toMatch(/everyday word in place of a technical term/);
});

test('round-trips a level and produces its addendum', async () => {
  await setReadingLevel('very-plain');
  await expect(getReadingLevel()).resolves.toBe('very-plain');
  const addendum = await getReadingLevelAddendum();
  expect(addendum).toContain('everyday words');
});

test('empty addendum when the summaryDial toggle is off', async () => {
  await setReadingLevel('plain');
  isCompanionEnabled.mockResolvedValue(false);
  await expect(getReadingLevelAddendum()).resolves.toBe('');
});

test('rejects unknown levels and falls back on corrupt storage', async () => {
  await expect(setReadingLevel('phd')).rejects.toThrow(/unknown/i);
  store.companionReadingLevel = 'garbage';
  await expect(getReadingLevel()).resolves.toBe('standard');
});

test('exposes the three levels for the popup select', () => {
  expect(READING_LEVELS.map(l => l.id)).toEqual(['standard', 'plain', 'very-plain']);
});
