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

describe('draft-buffer — concurrent pushes and flushes in one realm', () => {
  // Real storage answers on a later task, so a read-modify-write can interleave with another.
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));

  beforeEach(() => {
    chrome.storage.session.get = jest.fn(async key => {
      await tick();
      return key in sessionStore ? { [key]: [...sessionStore[key]] } : {};
    });
    chrome.storage.session.set = jest.fn(async obj => {
      await tick();
      Object.assign(sessionStore, obj);
    });
  });

  it('loses no draft when several captures land at once', async () => {
    await Promise.all(['a', 'b', 'c', 'd'].map(q => pushDraft({ quotedText: q })));
    expect((await getDrafts()).map(d => d.quotedText)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('loses no draft when captures land during a flush', async () => {
    const results = await Promise.all([
      pushDraft({ quotedText: 'a' }),
      pushDraft({ quotedText: 'b' }),
      flushDrafts(),
      pushDraft({ quotedText: 'c' }),
      flushDrafts(),
      pushDraft({ quotedText: 'd' }),
    ]);
    const flushed = [...results[2], ...results[4]].map(d => d.quotedText);
    const left = (await getDrafts()).map(d => d.quotedText);
    expect(flushed).toEqual(['a', 'b', 'c']);
    expect(left).toEqual(['d']);
  });

  it('keeps working after a storage write fails', async () => {
    chrome.storage.session.set.mockImplementationOnce(async () => {
      throw new Error('quota');
    });
    await expect(pushDraft({ quotedText: 'lost' })).rejects.toThrow('quota');
    await pushDraft({ quotedText: 'kept' });
    expect((await getDrafts()).map(d => d.quotedText)).toEqual(['kept']);
  });
});
