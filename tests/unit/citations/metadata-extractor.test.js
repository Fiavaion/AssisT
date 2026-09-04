/**
 * @jest-environment jsdom
 *
 * Tests for citation metadata extraction — focused on the Highwire Press (citation_*) academic
 * tags (the standard the old extractor ignored) and the title fallback that guarantees a save
 * never fails validation with "Title is required".
 */

import {
  extractMetadata,
  mergeMetadata,
  extractPDFMetadata,
} from '../../../src/features/citations/metadata-extractor.js';

function setHead(html) {
  document.head.innerHTML = html;
}

afterEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('Highwire citation_* extraction', () => {
  test('auto-fills title, authors, journal, doi, volume/issue/pages and infers journal type', () => {
    setHead(`
      <meta name="citation_title" content="Attention Is All You Need">
      <meta name="citation_author" content="Vaswani, Ashish">
      <meta name="citation_author" content="Shazeer, Noam">
      <meta name="citation_journal_title" content="Advances in Neural Information Processing Systems">
      <meta name="citation_publication_date" content="2017/06/12">
      <meta name="citation_doi" content="10.5555/3295222.3295349">
      <meta name="citation_volume" content="30">
      <meta name="citation_issue" content="2">
      <meta name="citation_firstpage" content="5998">
      <meta name="citation_lastpage" content="6008">
    `);

    const merged = mergeMetadata(extractMetadata(document), 'https://example.org/paper');

    expect(merged.title).toBe('Attention Is All You Need');
    expect(merged.authors).toEqual(['Vaswani, Ashish', 'Shazeer, Noam']);
    expect(merged.siteName).toBe('Advances in Neural Information Processing Systems');
    expect(merged.doi).toBe('10.5555/3295222.3295349');
    expect(merged.publicationDate).toBe('2017-06-12'); // separators normalised
    // Volume, issue and pages live on `extra` because that is where the four styles read them.
    // They used to be written flat, which `createCitation` silently dropped.
    expect(merged.extra.volume).toBe('30');
    expect(merged.extra.issue).toBe('2');
    expect(merged.extra.pages).toBe('5998-6008');
    expect(merged.type).toBe('journal');
  });

  test('strips a doi.org prefix from citation_doi', () => {
    setHead(`
      <meta name="citation_title" content="X">
      <meta name="citation_doi" content="https://doi.org/10.1/abc">
    `);
    const merged = mergeMetadata(extractMetadata(document), 'https://e.org/x');
    expect(merged.doi).toBe('10.1/abc');
  });
});

describe('title fallback (never empty)', () => {
  test('uses an <h1> when there is no <title> or citation_title', () => {
    document.body.innerHTML = '<h1>  Heading As Title  </h1>';
    const merged = mergeMetadata(extractMetadata(document), 'https://host.test/a');
    expect(merged.title).toBe('Heading As Title');
  });

  test('falls back to the hostname when no title is available anywhere', () => {
    // No <title>, no <h1>, no meta — title must still be non-empty for validation.
    const merged = mergeMetadata(extractMetadata(document), 'https://news.example.com/story');
    expect(merged.title).toBe('news.example.com');
  });

  test('falls back to "Untitled page" when the URL cannot be parsed', () => {
    const merged = mergeMetadata(extractMetadata(document), 'not a url');
    expect(merged.title).toBe('Untitled page');
  });
});

describe('HTML entity decoding in merged text fields', () => {
  test("decodes numeric character references in a JSON-LD title (the &#x27; leak)", () => {
    const merged = mergeMetadata(
      { jsonLD: { headline: "Spain crash &#x27;devastating&#x27;" } },
      'https://news.example.com/x'
    );
    expect(merged.title).toBe("Spain crash 'devastating'");
  });

  test('decodes named references in authors and publisher', () => {
    const merged = mergeMetadata(
      {
        jsonLD: {
          headline: 'Tom &amp; Jerry',
          // Not "Smith &amp; Jones": a decoded "&" is an author separator, so this asserts the
          // decoding on a name that carries an entity of its own.
          author: 'Durkheim, &Eacute;mile',
          publisher: { name: 'Faber &amp; Faber' },
        },
      },
      'https://example.org/a'
    );
    expect(merged.title).toBe('Tom & Jerry');
    expect(merged.authors).toContain('Durkheim, Émile');
    expect(merged.publisher).toBe('Faber & Faber');
  });

  test('leaves a literal ampersand (not an entity) untouched', () => {
    const merged = mergeMetadata(
      { jsonLD: { headline: 'Marks & Spencer report' } },
      'https://example.org/b'
    );
    expect(merged.title).toBe('Marks & Spencer report');
  });

  test('leaves plain text with no entities unchanged (fast path)', () => {
    const merged = mergeMetadata(
      { jsonLD: { headline: 'A perfectly ordinary title' } },
      'https://example.org/c'
    );
    expect(merged.title).toBe('A perfectly ordinary title');
  });
});

describe('provenance', () => {
  test('records that a merged citation was read off the page', () => {
    const merged = mergeMetadata({ jsonLD: { headline: 'A paper' } }, 'https://example.org/d');
    expect(merged.extra.source).toBe('page');
  });

  test('records the same for a PDF, whose details come from its filename', () => {
    expect(extractPDFMetadata().extra.source).toBe('page');
  });
});
