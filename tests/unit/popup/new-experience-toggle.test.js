/**
 * Tests for the popup "Try the new AssisT" toggle controller (Phase 4, Slice 1).
 *
 * The new-experience MODULE is tested separately; this covers the popup WIRING only:
 * initial state read, persisting on user change, cross-context sync, and cleanup.
 */

// jest.config has resetMocks:true → set mock implementations in beforeEach, not the factory.
jest.mock('../../../src/features/new-experience/new-experience.js', () => ({
  isNewExperienceEnabled: jest.fn(),
  setNewExperienceEnabled: jest.fn(),
  onNewExperienceChanged: jest.fn(),
}));

import {
  isNewExperienceEnabled,
  setNewExperienceEnabled,
  onNewExperienceChanged,
} from '../../../src/features/new-experience/new-experience.js';
import {
  initNewExperienceToggle,
  applyNewExperienceClass,
} from '../../../src/popup/new-experience-toggle.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('initNewExperienceToggle', () => {
  let checkbox;
  let unsubscribe;

  beforeEach(() => {
    checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    unsubscribe = jest.fn();
    isNewExperienceEnabled.mockResolvedValue(false);
    setNewExperienceEnabled.mockResolvedValue(undefined);
    onNewExperienceChanged.mockReturnValue(unsubscribe);
  });

  it('returns a no-op cleanup and does not throw when no checkbox is given', () => {
    const cleanup = initNewExperienceToggle({});
    expect(typeof cleanup).toBe('function');
    expect(() => cleanup()).not.toThrow();
    expect(onNewExperienceChanged).not.toHaveBeenCalled();
  });

  it('reflects the stored ON state into the checkbox on init', async () => {
    isNewExperienceEnabled.mockResolvedValue(true);
    initNewExperienceToggle({ checkbox });
    await flush();
    expect(checkbox.checked).toBe(true);
  });

  it('reflects the stored OFF state into the checkbox on init', async () => {
    isNewExperienceEnabled.mockResolvedValue(false);
    checkbox.checked = true; // stale
    initNewExperienceToggle({ checkbox });
    await flush();
    expect(checkbox.checked).toBe(false);
  });

  it('persists the new value and reports status when the user toggles it on', async () => {
    const onStatus = jest.fn();
    initNewExperienceToggle({ checkbox, onStatus });
    await flush();

    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));

    expect(setNewExperienceEnabled).toHaveBeenCalledWith(true);
    expect(onStatus).toHaveBeenCalledTimes(1);
    expect(onStatus.mock.calls[0][0]).toEqual(expect.any(String));
  });

  it('persists OFF when the user toggles it off', async () => {
    initNewExperienceToggle({ checkbox });
    await flush();

    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change'));

    expect(setNewExperienceEnabled).toHaveBeenCalledWith(false);
  });

  it('syncs the checkbox from a cross-context change without re-persisting (no loop)', async () => {
    initNewExperienceToggle({ checkbox });
    await flush();
    expect(onNewExperienceChanged).toHaveBeenCalledTimes(1);

    const externalListener = onNewExperienceChanged.mock.calls[0][0];
    externalListener(true);

    expect(checkbox.checked).toBe(true);
    // Programmatic .checked must not fire 'change' → no extra persist from the sync.
    expect(setNewExperienceEnabled).not.toHaveBeenCalled();
  });

  it('cleanup removes the change listener and unsubscribes from cross-context changes', async () => {
    const cleanup = initNewExperienceToggle({ checkbox });
    await flush();

    cleanup();
    expect(unsubscribe).toHaveBeenCalledTimes(1);

    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
    expect(setNewExperienceEnabled).not.toHaveBeenCalled();
  });
});

describe('applyNewExperienceClass', () => {
  let root;
  let unsubscribe;

  beforeEach(() => {
    root = document.createElement('div');
    root.className = 'popup-container';
    unsubscribe = jest.fn();
    isNewExperienceEnabled.mockResolvedValue(false);
    onNewExperienceChanged.mockReturnValue(unsubscribe);
  });

  it('returns a no-op cleanup and does not subscribe when no root is given', () => {
    const cleanup = applyNewExperienceClass({});
    expect(typeof cleanup).toBe('function');
    expect(() => cleanup()).not.toThrow();
    expect(onNewExperienceChanged).not.toHaveBeenCalled();
  });

  it('adds the new-experience class when the flag is on at init', async () => {
    isNewExperienceEnabled.mockResolvedValue(true);
    applyNewExperienceClass({ root });
    await flush();
    expect(root.classList.contains('new-experience')).toBe(true);
  });

  it('does not add the class when the flag is off at init', async () => {
    isNewExperienceEnabled.mockResolvedValue(false);
    applyNewExperienceClass({ root });
    await flush();
    expect(root.classList.contains('new-experience')).toBe(false);
  });

  it('reflects cross-context changes live (on then off)', async () => {
    applyNewExperienceClass({ root });
    await flush();
    const listener = onNewExperienceChanged.mock.calls[0][0];

    listener(true);
    expect(root.classList.contains('new-experience')).toBe(true);

    listener(false);
    expect(root.classList.contains('new-experience')).toBe(false);
  });

  it('cleanup unsubscribes from cross-context changes', async () => {
    const cleanup = applyNewExperienceClass({ root });
    await flush();
    cleanup();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
