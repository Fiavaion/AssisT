/**
 * @jest-environment jsdom
 *
 * Highlight-capture tests — selection extraction, pairing page metadata with the quote, and
 * pushing the draft to the buffer.
 */

import {
  getSelectionText,
  buildHighlightDraft,
  captureSelection,
} from '../../../src/features/citations/capture/highlight-capture.js';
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

function fakeWin(selectionText, href = 'https://example.com/page') {
  return {
    getSelection: () => ({ toString: () => selectionText }),
    location: { href },
  };
}

describe('highlight-capture', () => {
  it('getSelectionText trims the selection and tolerates no selection API', () => {
    expect(getSelectionText(fakeWin('  hello  '))).toBe('hello');
    expect(getSelectionText({})).toBe('');
  });

  it('buildHighlightDraft pairs page metadata with the quoted text', () => {
    document.title = 'Test Article';
    const draft = buildHighlightDraft({
      doc: document,
      win: fakeWin('an important sentence', 'https://ex.com/a'),
    });

    expect(draft.source).toBe('highlight');
    expect(draft.quotedText).toBe('an important sentence');
    expect(draft.url).toBe('https://ex.com/a');
    expect(typeof draft.title).toBe('string');
    expect(draft.title.length).toBeGreaterThan(0);
    expect(Array.isArray(draft.authors)).toBe(true);
  });

  it('captureSelection pushes the draft to the buffer', async () => {
    const entry = await captureSelection({
      doc: document,
      win: fakeWin('quote text', 'https://ex.com/b'),
    });
    expect(entry.id).toBeTruthy();

    const drafts = await getDrafts();
    expect(drafts.some(d => d.quotedText === 'quote text')).toBe(true);
  });
});
