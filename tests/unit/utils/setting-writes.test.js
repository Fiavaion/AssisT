/**
 * Tests for the shared settings writer.
 *
 * Two callers depend on this merge being exactly right — the discovery quiz switching supports on
 * and the onboarding clean setup switching them off — so the cases that matter are the ones where
 * a careless merge would quietly drop a student's other settings.
 */

import {
  applyNestedPath,
  localRoots,
  planWrites,
  applySettingWrites,
} from '../../../src/utils/setting-writes.js';

describe('applyNestedPath()', () => {
  it('sets a top-level key', () => {
    const target = {};
    applyNestedPath(target, 'enabled', true);
    expect(target).toEqual({ enabled: true });
  });

  it('creates the branches it needs', () => {
    const target = {};
    applyNestedPath(target, 'tts.highlight.enabled', false);
    expect(target).toEqual({ tts: { highlight: { enabled: false } } });
  });

  it('keeps the siblings of the key it sets', () => {
    const target = { tts: { enabled: true, rate: 1.4 } };
    applyNestedPath(target, 'tts.enabled', false);
    expect(target).toEqual({ tts: { enabled: false, rate: 1.4 } });
  });

  it('replaces a non-object standing where a branch should be', () => {
    const target = { tts: 'on' };
    applyNestedPath(target, 'tts.enabled', false);
    expect(target).toEqual({ tts: { enabled: false } });
  });
});

describe('localRoots()', () => {
  it('lists the top-level local keys, deduped', () => {
    expect(
      localRoots([
        { store: 'local', path: 'aiMode', value: 'off' },
        { store: 'local', path: 'companionFeatures.focus', value: false },
        { store: 'local', path: 'companionFeatures.quiz', value: false },
        { store: 'settings', path: 'tts.enabled', value: false },
      ])
    ).toEqual(['aiMode', 'companionFeatures']);
  });

  it('is empty for settings-only writes, and for nothing at all', () => {
    expect(localRoots([{ store: 'settings', path: 'tts.enabled', value: false }])).toEqual([]);
    expect(localRoots(undefined)).toEqual([]);
  });
});

describe('planWrites()', () => {
  it('merges settings paths into the stored object', () => {
    const payload = planWrites([{ store: 'settings', path: 'tts.enabled', value: false }], {
      assist_settings: { tts: { enabled: true, rate: 1.4 }, ocr: { enabled: true } },
    });
    expect(payload.assist_settings).toEqual({
      tts: { enabled: false, rate: 1.4 },
      ocr: { enabled: true },
    });
  });

  it('puts a bare local path at the top level of the payload', () => {
    const payload = planWrites([{ store: 'local', path: 'aiMode', value: 'off' }], {});
    expect(payload.aiMode).toBe('off');
    expect(payload.assist_settings).toEqual({});
  });

  it('merges a nested local path into its stored root', () => {
    const payload = planWrites([{ store: 'local', path: 'companionFeatures.focus', value: false }], {
      companionFeatures: { focus: true, quiz: true },
    });
    expect(payload.companionFeatures).toEqual({ focus: false, quiz: true });
  });

  it('carries the extra keys through', () => {
    const payload = planWrites([], {}, { discoveryProfile: { id: 'p1' } });
    expect(payload.discoveryProfile).toEqual({ id: 'p1' });
  });

  it('defaults an absent settings object rather than throwing', () => {
    expect(planWrites([{ store: 'settings', path: 'tts.enabled', value: false }]).assist_settings)
      .toEqual({ tts: { enabled: false } });
  });
});

describe('applySettingWrites()', () => {
  beforeEach(() => {
    chrome.storage.local.get.mockResolvedValue({});
    chrome.storage.local.set.mockResolvedValue(undefined);
  });

  it('reads assist_settings and every local root it is about to touch', async () => {
    await applySettingWrites([
      { store: 'settings', path: 'tts.enabled', value: false },
      { store: 'local', path: 'aiMode', value: 'off' },
    ]);
    expect(chrome.storage.local.get).toHaveBeenCalledWith(['assist_settings', 'aiMode']);
  });

  it('stores everything in one write', async () => {
    await applySettingWrites([
      { store: 'settings', path: 'tts.enabled', value: false },
      { store: 'local', path: 'aiMode', value: 'off' },
    ]);
    expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
    const [payload] = chrome.storage.local.set.mock.calls[0];
    expect(payload.assist_settings.tts.enabled).toBe(false);
    expect(payload.aiMode).toBe('off');
  });

  it('does nothing outside an extension context', async () => {
    const saved = global.chrome;
    global.chrome = undefined;
    await expect(
      applySettingWrites([{ store: 'settings', path: 'tts.enabled', value: false }])
    ).resolves.toBeUndefined();
    global.chrome = saved;
  });
});
