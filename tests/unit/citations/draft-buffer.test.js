/**
 * Draft-buffer tests — append/read order, flush, clear, and graceful degradation when
 * chrome.storage.session is unavailable.
 */

import {
  getDrafts,
  pushDraft,
  flushDrafts,
  clearDrafts,
} from '../../../src/features/citations/capture/draft-buffer.js';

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

describe('draft-buffer', () => {
  it('pushDraft appends with id + ts; getDrafts returns oldest-first', async () => {
    const a = await pushDraft({ source: 'highlight', quotedText: 'one' });
    await pushDraft({ source: 'voice', quotedText: 'two' });

    expect(a.id).toBeTruthy();
    expect(a.ts).toBeGreaterThan(0);

    const drafts = await getDrafts();
    expect(drafts.map(d => d.quotedText)).toEqual(['one', 'two']);
  });

  it('flushDrafts returns all and empties the buffer', async () => {
    await pushDraft({ quotedText: 'x' });
    const flushed = await flushDrafts();
    expect(flushed).toHaveLength(1);
    expect(await getDrafts()).toEqual([]);
  });

  it('clearDrafts empties the buffer', async () => {
    await pushDraft({ quotedText: 'y' });
    await clearDrafts();
    expect(await getDrafts()).toEqual([]);
  });

  it('degrades to a no-op entry when session storage is unavailable', async () => {
    delete chrome.storage.session;
    const entry = await pushDraft({ quotedText: 'z' });
    expect(entry.quotedText).toBe('z');
    expect(await getDrafts()).toEqual([]);
  });
});
