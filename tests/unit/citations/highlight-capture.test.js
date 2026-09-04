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

  it('carries the whole record: a journal page keeps its type, journal fields and ISSN', () => {
    document.head.innerHTML = `
      <meta name="citation_title" content="Array programming with NumPy">
      <meta name="citation_author" content="Harris, Charles R.">
      <meta name="citation_journal_title" content="Nature">
      <meta name="citation_volume" content="585">
      <meta name="citation_issue" content="7825">
      <meta name="citation_firstpage" content="357">
      <meta name="citation_lastpage" content="362">
      <meta name="citation_issn" content="1476-4687">
      <meta name="citation_doi" content="10.1038/s41586-020-2649-2">
    `;

    const draft = buildHighlightDraft({
      doc: document,
      win: fakeWin('an important sentence', 'https://ex.com/numpy'),
    });

    expect(draft.type).toBe('journal');
    expect(draft.title).toBe('Array programming with NumPy');
    expect(draft.siteName).toBe('Nature');
    expect(draft.extra.volume).toBe('585');
    expect(draft.extra.issue).toBe('7825');
    expect(draft.extra.pages).toBe('357-362');
    expect(draft.issn).toBe('1476-4687');
    expect(draft.doi).toBe('10.1038/s41586-020-2649-2');
    expect(draft.quotedText).toBe('an important sentence');

    document.head.innerHTML = '';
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
