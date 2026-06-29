/**
 * Tests for the new-experience master toggle (default OFF; gates the staged 1.0 surfaces).
 */

import {
  newExperienceEnabledFrom,
  isNewExperienceEnabled,
  setNewExperienceEnabled,
  onNewExperienceChanged,
  NEW_EXPERIENCE_KEY,
} from '../../../src/features/new-experience/new-experience.js';

describe('newExperienceEnabledFrom (pure, default OFF)', () => {
  it('is false for absent settings / absent key / not explicitly true', () => {
    expect(newExperienceEnabledFrom(undefined)).toBe(false);
    expect(newExperienceEnabledFrom({})).toBe(false);
    expect(newExperienceEnabledFrom({ [NEW_EXPERIENCE_KEY]: {} })).toBe(false);
    expect(newExperienceEnabledFrom({ [NEW_EXPERIENCE_KEY]: { enabled: false } })).toBe(false);
    expect(newExperienceEnabledFrom({ [NEW_EXPERIENCE_KEY]: { enabled: 'yes' } })).toBe(false);
  });

  it('is true only when explicitly enabled', () => {
    expect(newExperienceEnabledFrom({ [NEW_EXPERIENCE_KEY]: { enabled: true } })).toBe(true);
  });
});

describe('isNewExperienceEnabled (async read)', () => {
  it('reads the flag from chrome.storage.local', async () => {
    chrome.storage.local.get.mockResolvedValue({
      assist_settings: { [NEW_EXPERIENCE_KEY]: { enabled: true } },
    });
    expect(await isNewExperienceEnabled()).toBe(true);
  });

  it('defaults to false when unset', async () => {
    chrome.storage.local.get.mockResolvedValue({});
    expect(await isNewExperienceEnabled()).toBe(false);
  });

  it('resolves false if storage throws', async () => {
    chrome.storage.local.get.mockRejectedValue(new Error('no storage'));
    expect(await isNewExperienceEnabled()).toBe(false);
  });
});

describe('setNewExperienceEnabled (merge, never clobber)', () => {
  it('merges the flag without touching other assist_settings keys', async () => {
    chrome.storage.local.get.mockResolvedValue({
      assist_settings: { citation: { enabled: true }, tts: { rate: 1.2 } },
    });
    let written = null;
    chrome.storage.local.set.mockImplementation(async obj => {
      written = obj;
    });

    await setNewExperienceEnabled(true);

    expect(written.assist_settings.citation).toEqual({ enabled: true });
    expect(written.assist_settings.tts).toEqual({ rate: 1.2 });
    expect(written.assist_settings[NEW_EXPERIENCE_KEY]).toEqual({ enabled: true });
  });

  it('coerces truthiness to a strict boolean', async () => {
    chrome.storage.local.get.mockResolvedValue({});
    let written = null;
    chrome.storage.local.set.mockImplementation(async obj => {
      written = obj;
    });
    await setNewExperienceEnabled('truthy');
    expect(written.assist_settings[NEW_EXPERIENCE_KEY]).toEqual({ enabled: false });
  });
});

describe('onNewExperienceChanged', () => {
  // setup.js does not define chrome.storage.onChanged; inject a mock for these tests.
  let saved;
  beforeEach(() => {
    saved = chrome.storage.onChanged;
    chrome.storage.onChanged = { addListener: jest.fn(), removeListener: jest.fn() };
  });
  afterEach(() => {
    chrome.storage.onChanged = saved;
  });

  it('fires with the new value when assist_settings changes', () => {
    const seen = [];
    onNewExperienceChanged(v => seen.push(v));
    const handler = chrome.storage.onChanged.addListener.mock.calls[0][0];

    handler({ assist_settings: { newValue: { [NEW_EXPERIENCE_KEY]: { enabled: true } } } }, 'local');
    handler({ unrelated: { newValue: 1 } }, 'local'); // ignored — wrong key
    handler({ assist_settings: { newValue: {} } }, 'sync'); // ignored — wrong area

    expect(seen).toEqual([true]);
  });

  it('unsubscribe removes the listener', () => {
    const off = onNewExperienceChanged(() => {});
    off();
    expect(chrome.storage.onChanged.removeListener).toHaveBeenCalled();
  });

  it('returns a no-op unsubscribe where onChanged is unavailable', () => {
    chrome.storage.onChanged = undefined;
    const off = onNewExperienceChanged(() => {});
    expect(typeof off).toBe('function');
    expect(() => off()).not.toThrow();
  });
});
