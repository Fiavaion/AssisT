/**
 * Voice-capture tests — trigger detection, paragraph snapshot into a draft, non-trigger pass, and
 * debounce of repeat fires.
 */

import {
  matchesTrigger,
  createVoiceCapture,
} from '../../../src/features/citations/capture/voice-capture.js';
import { getDrafts } from '../../../src/features/citations/capture/draft-buffer.js';

let sessionStore;

beforeEach(() => {
  sessionStore = {};
  chrome.storage.session = {
    get: jest.fn(async key =>
      typeof key === 'string'
        ? key in sessionStore
          ? { [key]: sessionStore[key] }
          : {}
        : { ...sessionStore }
    ),
    set: jest.fn(async obj => {
      Object.assign(sessionStore, obj);
    }),
  };
});

afterEach(() => {
  delete chrome.storage.session;
});

describe('voice-capture', () => {
  it('matchesTrigger detects trigger phrases case-insensitively', () => {
    expect(matchesTrigger('please cite this now')).toBe(true);
    expect(matchesTrigger('capture SOURCE')).toBe(true);
    expect(matchesTrigger('just reading aloud')).toBe(false);
  });

  it('handleResult snapshots the paragraph into a voice draft on a trigger', async () => {
    const vc = createVoiceCapture({
      getContext: async () => ({ url: 'https://x', title: 'T', paragraph: 'A paragraph about memory.' }),
    });

    const draft = await vc.handleResult('cite this');
    expect(draft).toMatchObject({
      source: 'voice',
      url: 'https://x',
      quotedText: 'A paragraph about memory.',
    });

    expect(await getDrafts()).toHaveLength(1);
  });

  it('returns null for non-trigger speech', async () => {
    const vc = createVoiceCapture({ getContext: async () => ({}) });
    expect(await vc.handleResult('unrelated speech')).toBeNull();
  });

  it('debounces repeat fires of the same trigger', async () => {
    const vc = createVoiceCapture({ getContext: async () => ({ paragraph: 'p' }) });
    const a = await vc.handleResult('cite this');
    const b = await vc.handleResult('cite this');
    expect(a).not.toBeNull();
    expect(b).toBeNull();
  });
});
