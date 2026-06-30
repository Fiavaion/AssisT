/**
 * Tests for the onboarding queue module.
 */

import {
  QUEUE_STORAGE_KEY,
  TRACK_ORDER,
  TRACK_CONFIG,
  buildQueue,
  markDone,
  nextStep,
  isComplete,
  remainingCount,
  requiresAISetup,
  saveQueue,
  loadQueue,
  clearQueue,
  applyTrackEnables,
} from '../../../src/pages/onboarding/onboarding-queue.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

describe('QUEUE_STORAGE_KEY', () => {
  it('is a non-empty string', () => {
    expect(typeof QUEUE_STORAGE_KEY).toBe('string');
    expect(QUEUE_STORAGE_KEY.length).toBeGreaterThan(0);
  });
});

describe('TRACK_ORDER', () => {
  it('contains all four canonical tracks', () => {
    expect(TRACK_ORDER).toEqual(['accessibility', 'coursework', 'citations', 'writing']);
  });
});

describe('TRACK_CONFIG', () => {
  it('has entries for all four tracks', () => {
    expect(Object.keys(TRACK_CONFIG).sort()).toEqual(
      ['accessibility', 'citations', 'coursework', 'writing'],
    );
  });

  it('coursework has requiresAI:true', () => {
    expect(TRACK_CONFIG.coursework.requiresAI).toBe(true);
  });

  it('accessibility has requiresAI:false and kind:external', () => {
    expect(TRACK_CONFIG.accessibility.requiresAI).toBe(false);
    expect(TRACK_CONFIG.accessibility.kind).toBe('external');
    expect(typeof TRACK_CONFIG.accessibility.url).toBe('string');
  });

  it('citations has kind:inline and correct feature/visibility arrays', () => {
    expect(TRACK_CONFIG.citations.kind).toBe('inline');
    expect(TRACK_CONFIG.citations.features).toContain('citation.enabled');
    expect(TRACK_CONFIG.citations.visibility).toContain('show_citations');
  });

  it('writing has kind:inline and correct feature/visibility arrays', () => {
    expect(TRACK_CONFIG.writing.kind).toBe('inline');
    expect(TRACK_CONFIG.writing.features).toContain('stt.enabled');
    expect(TRACK_CONFIG.writing.visibility).toContain('show_stt');
  });
});

// ---------------------------------------------------------------------------
// buildQueue
// ---------------------------------------------------------------------------

describe('buildQueue', () => {
  it('returns [] for non-array input', () => {
    expect(buildQueue(null)).toEqual([]);
    expect(buildQueue(undefined)).toEqual([]);
    expect(buildQueue('citations')).toEqual([]);
    expect(buildQueue(42)).toEqual([]);
  });

  it('returns [] for empty array', () => {
    expect(buildQueue([])).toEqual([]);
  });

  it('drops unknown track ids silently', () => {
    const result = buildQueue(['unknown', 'bogus']);
    expect(result).toEqual([]);
  });

  it('orders steps by TRACK_ORDER, not selection order', () => {
    const result = buildQueue(['writing', 'citations', 'accessibility']);
    expect(result.map(s => s.trackId)).toEqual(['accessibility', 'citations', 'writing']);
  });

  it('deduplicates repeated ids', () => {
    const result = buildQueue(['citations', 'citations', 'writing']);
    expect(result.map(s => s.trackId)).toEqual(['citations', 'writing']);
  });

  it('sets status:pending on every step', () => {
    const result = buildQueue(['citations', 'writing']);
    expect(result.every(s => s.status === 'pending')).toBe(true);
  });

  it('external steps include a url', () => {
    const result = buildQueue(['accessibility', 'coursework']);
    result.forEach(step => {
      expect(typeof step.url).toBe('string');
      expect(step.url.length).toBeGreaterThan(0);
    });
  });

  it('inline steps do NOT include a url', () => {
    const result = buildQueue(['citations', 'writing']);
    result.forEach(step => {
      expect(step.url).toBeUndefined();
    });
  });

  it('step shape is correct for external track', () => {
    const [step] = buildQueue(['accessibility']);
    expect(step).toEqual({
      trackId: 'accessibility',
      kind: 'external',
      label: TRACK_CONFIG.accessibility.label,
      requiresAI: false,
      status: 'pending',
      url: TRACK_CONFIG.accessibility.url,
    });
  });

  it('step shape is correct for inline track', () => {
    const [step] = buildQueue(['citations']);
    expect(step).toEqual({
      trackId: 'citations',
      kind: 'inline',
      label: TRACK_CONFIG.citations.label,
      requiresAI: false,
      status: 'pending',
    });
  });

  it('builds all four tracks in TRACK_ORDER order', () => {
    const result = buildQueue(['writing', 'coursework', 'citations', 'accessibility']);
    expect(result.map(s => s.trackId)).toEqual(TRACK_ORDER);
  });

  it('mixes known and unknown ids, keeps only known in order', () => {
    const result = buildQueue(['ghost', 'writing', 'phantom', 'citations']);
    expect(result.map(s => s.trackId)).toEqual(['citations', 'writing']);
  });
});

// ---------------------------------------------------------------------------
// markDone
// ---------------------------------------------------------------------------

describe('markDone', () => {
  it('marks the matching step as done', () => {
    const queue = buildQueue(['citations', 'writing']);
    const updated = markDone(queue, 'citations');
    expect(updated[0].status).toBe('done');
    expect(updated[1].status).toBe('pending');
  });

  it('does not mutate the input queue', () => {
    const queue = buildQueue(['citations', 'writing']);
    const copy = queue.map(s => ({ ...s }));
    markDone(queue, 'citations');
    expect(queue).toEqual(copy);
  });

  it('does not mutate individual step objects in the input', () => {
    const queue = buildQueue(['citations']);
    const original = queue[0];
    markDone(queue, 'citations');
    expect(original.status).toBe('pending');
  });

  it('returns an equivalent copy for unknown trackId', () => {
    const queue = buildQueue(['citations', 'writing']);
    const updated = markDone(queue, 'unknown');
    expect(updated.every(s => s.status === 'pending')).toBe(true);
    expect(updated).not.toBe(queue);
  });

  it('all other steps remain unchanged', () => {
    const queue = buildQueue(['accessibility', 'citations', 'writing']);
    const updated = markDone(queue, 'citations');
    expect(updated[0].status).toBe('pending');
    expect(updated[2].status).toBe('pending');
  });
});

// ---------------------------------------------------------------------------
// nextStep
// ---------------------------------------------------------------------------

describe('nextStep', () => {
  it('returns the first pending step', () => {
    const queue = buildQueue(['citations', 'writing']);
    expect(nextStep(queue).trackId).toBe('citations');
  });

  it('skips done steps to find the first pending', () => {
    const queue = markDone(buildQueue(['citations', 'writing']), 'citations');
    expect(nextStep(queue).trackId).toBe('writing');
  });

  it('returns null when all steps are done', () => {
    let queue = buildQueue(['citations', 'writing']);
    queue = markDone(queue, 'citations');
    queue = markDone(queue, 'writing');
    expect(nextStep(queue)).toBeNull();
  });

  it('returns null for empty queue', () => {
    expect(nextStep([])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// isComplete
// ---------------------------------------------------------------------------

describe('isComplete', () => {
  it('returns true for empty array', () => {
    expect(isComplete([])).toBe(true);
  });

  it('returns false while any step is pending', () => {
    const queue = buildQueue(['citations', 'writing']);
    expect(isComplete(queue)).toBe(false);
  });

  it('returns false when only some steps are done', () => {
    const queue = markDone(buildQueue(['citations', 'writing']), 'citations');
    expect(isComplete(queue)).toBe(false);
  });

  it('returns true when all steps are done', () => {
    let queue = buildQueue(['citations', 'writing']);
    queue = markDone(queue, 'citations');
    queue = markDone(queue, 'writing');
    expect(isComplete(queue)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// remainingCount
// ---------------------------------------------------------------------------

describe('remainingCount', () => {
  it('returns 0 for empty queue', () => {
    expect(remainingCount([])).toBe(0);
  });

  it('returns total count when all are pending', () => {
    const queue = buildQueue(['citations', 'writing']);
    expect(remainingCount(queue)).toBe(2);
  });

  it('decrements when a step is marked done', () => {
    const queue = markDone(buildQueue(['citations', 'writing']), 'citations');
    expect(remainingCount(queue)).toBe(1);
  });

  it('returns 0 when all done', () => {
    let queue = buildQueue(['citations', 'writing']);
    queue = markDone(queue, 'citations');
    queue = markDone(queue, 'writing');
    expect(remainingCount(queue)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// requiresAISetup
// ---------------------------------------------------------------------------

describe('requiresAISetup', () => {
  it('returns false for non-array input', () => {
    expect(requiresAISetup(null)).toBe(false);
    expect(requiresAISetup(undefined)).toBe(false);
    expect(requiresAISetup('coursework')).toBe(false);
  });

  it('returns false for empty array', () => {
    expect(requiresAISetup([])).toBe(false);
  });

  it('returns false when no selected track requiresAI', () => {
    expect(requiresAISetup(['citations', 'writing', 'accessibility'])).toBe(false);
  });

  it('returns true when coursework (requiresAI:true) is selected', () => {
    expect(requiresAISetup(['coursework'])).toBe(true);
  });

  it('returns true even when mixed with non-AI tracks', () => {
    expect(requiresAISetup(['citations', 'coursework', 'writing'])).toBe(true);
  });

  it('ignores unknown ids — still returns false if no known AI track', () => {
    expect(requiresAISetup(['unknown', 'ghost'])).toBe(false);
  });

  it('ignores unknown ids — still returns true if a known AI track is present', () => {
    expect(requiresAISetup(['unknown', 'coursework'])).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// saveQueue
// ---------------------------------------------------------------------------

describe('saveQueue', () => {
  it('calls chrome.storage.local.set with the queue under QUEUE_STORAGE_KEY', async () => {
    const queue = buildQueue(['citations']);
    await saveQueue(queue);
    expect(chrome.storage.local.set).toHaveBeenCalledWith({ [QUEUE_STORAGE_KEY]: queue });
  });
});

// ---------------------------------------------------------------------------
// loadQueue
// ---------------------------------------------------------------------------

describe('loadQueue', () => {
  it('returns the stored array when present', async () => {
    const queue = buildQueue(['citations', 'writing']);
    chrome.storage.local.get.mockResolvedValue({ [QUEUE_STORAGE_KEY]: queue });
    const result = await loadQueue();
    expect(result).toEqual(queue);
  });

  it('returns null when key is absent', async () => {
    chrome.storage.local.get.mockResolvedValue({});
    const result = await loadQueue();
    expect(result).toBeNull();
  });

  it('returns null when stored value is not an array', async () => {
    chrome.storage.local.get.mockResolvedValue({ [QUEUE_STORAGE_KEY]: 'oops' });
    const result = await loadQueue();
    expect(result).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// clearQueue
// ---------------------------------------------------------------------------

describe('clearQueue', () => {
  it('calls chrome.storage.local.remove with QUEUE_STORAGE_KEY', async () => {
    await clearQueue();
    expect(chrome.storage.local.remove).toHaveBeenCalledWith(QUEUE_STORAGE_KEY);
  });
});

// ---------------------------------------------------------------------------
// applyTrackEnables
// ---------------------------------------------------------------------------

describe('applyTrackEnables', () => {
  it('sets citation.enabled and ui_visibility.show_citations for citations track', async () => {
    chrome.storage.local.get.mockResolvedValue({ assist_settings: {} });
    let written = null;
    chrome.storage.local.set.mockImplementation(async obj => {
      written = obj;
    });

    await applyTrackEnables('citations');

    expect(written.assist_settings.citation.enabled).toBe(true);
    expect(written.assist_settings.ui_visibility.show_citations).toBe(true);
  });

  it('sets stt.enabled and ui_visibility.show_stt for writing track', async () => {
    chrome.storage.local.get.mockResolvedValue({ assist_settings: {} });
    let written = null;
    chrome.storage.local.set.mockImplementation(async obj => {
      written = obj;
    });

    await applyTrackEnables('writing');

    expect(written.assist_settings.stt.enabled).toBe(true);
    expect(written.assist_settings.ui_visibility.show_stt).toBe(true);
  });

  it('merges without clobbering existing unrelated keys', async () => {
    chrome.storage.local.get.mockResolvedValue({
      assist_settings: {
        tts: { rate: 1.5 },
        ui_visibility: { show_tts: true },
      },
    });
    let written = null;
    chrome.storage.local.set.mockImplementation(async obj => {
      written = obj;
    });

    await applyTrackEnables('citations');

    expect(written.assist_settings.tts).toEqual({ rate: 1.5 });
    expect(written.assist_settings.ui_visibility.show_tts).toBe(true);
    expect(written.assist_settings.citation.enabled).toBe(true);
    expect(written.assist_settings.ui_visibility.show_citations).toBe(true);
  });

  it('does not throw and makes no write for an external track (accessibility)', async () => {
    chrome.storage.local.get.mockResolvedValue({ assist_settings: {} });
    chrome.storage.local.set.mockClear();

    await applyTrackEnables('accessibility');

    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  it('does not throw and makes no write for an external track (coursework)', async () => {
    chrome.storage.local.get.mockResolvedValue({ assist_settings: {} });
    chrome.storage.local.set.mockClear();

    await applyTrackEnables('coursework');

    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  it('does not throw for an unknown trackId', async () => {
    chrome.storage.local.set.mockClear();
    await expect(applyTrackEnables('unknown')).resolves.toBeUndefined();
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  it('works when assist_settings is absent from storage', async () => {
    chrome.storage.local.get.mockResolvedValue({});
    let written = null;
    chrome.storage.local.set.mockImplementation(async obj => {
      written = obj;
    });

    await applyTrackEnables('writing');

    expect(written.assist_settings.stt.enabled).toBe(true);
    expect(written.assist_settings.ui_visibility.show_stt).toBe(true);
  });

  it('preserves existing ui_visibility keys when adding new one', async () => {
    chrome.storage.local.get.mockResolvedValue({
      assist_settings: {
        ui_visibility: { show_dictionary: true },
      },
    });
    let written = null;
    chrome.storage.local.set.mockImplementation(async obj => {
      written = obj;
    });

    await applyTrackEnables('citations');

    expect(written.assist_settings.ui_visibility.show_dictionary).toBe(true);
    expect(written.assist_settings.ui_visibility.show_citations).toBe(true);
  });
});
