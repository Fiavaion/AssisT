/**
 * @jest-environment jsdom
 *
 * Tests for the provenance mark CrossRef leaves on the metadata it returns.
 *
 * The mark is what the wizard's verification lock reads, so it has to survive the merge with
 * whatever the page already knew, and it has to be CrossRef's own — a stale mark on the incoming
 * record must not be allowed to outlive a fresh lookup.
 */

import { fetchDOIMetadata, enrichMetadataWithDOI } from '../../../src/features/citations/crossref-api.js';

const CROSSREF_WORK = {
  message: {
    type: 'journal-article',
    title: ['Attention Is All You Need'],
    author: [{ family: 'Vaswani', given: 'Ashish' }],
    'container-title': ['NeurIPS'],
    publisher: 'Curran',
    DOI: '10.1000/xyz123',
    volume: '30',
    published: { 'date-parts': [[2017, 6, 12]] },
    URL: 'https://doi.org/10.1000/xyz123',
  },
};

// jsdom has no AbortSignal.timeout; the request carries one, so give it a real signal.
beforeAll(() => {
  if (typeof AbortSignal.timeout !== 'function') {
    AbortSignal.timeout = () => new AbortController().signal;
  }
});

function mockCrossRefOk(work = CROSSREF_WORK) {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => work,
  });
}

describe('fetchDOIMetadata()', () => {
  test('marks what it returns as verified by CrossRef, with the time of the lookup', async () => {
    mockCrossRefOk();
    const metadata = await fetchDOIMetadata('10.1000/xyz123');
    expect(metadata.extra.verified.source).toBe('crossref');
    expect(Date.parse(metadata.extra.verified.at)).not.toBeNaN();
  });
});

describe('enrichMetadataWithDOI()', () => {
  test('carries the mark onto the page metadata it enriches', async () => {
    mockCrossRefOk();
    const enriched = await enrichMetadataWithDOI(
      { title: 'Attention is all you need', extra: { source: 'page' } },
      '10.1000/xyz123'
    );
    expect(enriched.extra.verified.source).toBe('crossref');
    expect(enriched.extra.source).toBe('page');
  });

  test('replaces a stale mark rather than letting the incoming one win', async () => {
    mockCrossRefOk();
    const enriched = await enrichMetadataWithDOI(
      { title: 'X', extra: { verified: { source: 'crossref', at: '1999-01-01T00:00:00.000Z' } } },
      '10.1000/xyz123'
    );
    expect(enriched.extra.verified.at).not.toBe('1999-01-01T00:00:00.000Z');
  });

  test('leaves the record untouched, and unmarked, when CrossRef has nothing', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 404 });
    const original = { title: 'X', extra: { source: 'page' } };
    const enriched = await enrichMetadataWithDOI(original, '10.1000/nope');
    expect(enriched).toBe(original);
    expect(enriched.extra.verified).toBeUndefined();
  });
});
