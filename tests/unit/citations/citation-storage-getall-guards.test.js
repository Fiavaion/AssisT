/**
 * @jest-environment jsdom
 *
 * Regression tests for CitationStorage.getAll() robustness against malformed records.
 *
 * Records imported via bulkAdd (BibTeX/RIS/CSL import, legacy data) bypass
 * normalizeCitation, so they can lack `tags` or `title`. getAll() must not crash
 * when filtering/sorting over them.
 *
 * fake-indexeddb/auto MUST be imported BEFORE the module under test.
 */

import 'fake-indexeddb/auto';
import { CitationStorage } from '../../../src/features/citations/citation-storage.js';

afterEach(async () => {
  await CitationStorage.clear();
});

describe('CitationStorage.getAll() — malformed-record guards', () => {
  test('tags filter does not crash when a record has no tags array', async () => {
    // bulkAdd bypasses validation, so this record has no `tags` key at all.
    await CitationStorage.import(
      [{ url: 'https://example.test/no-tags', title: 'No Tags', authors: ['Smith, J.'] }],
      false
    );

    await expect(CitationStorage.getAll({ tags: ['important'] })).resolves.toBeDefined();
  });

  test('sortBy:"title" does not crash when a record has a null/missing title', async () => {
    await CitationStorage.import(
      [
        { url: 'https://example.test/a', title: null, authors: ['Smith, J.'] },
        { url: 'https://example.test/b', authors: ['Jones, A.'] }, // title missing entirely
        { url: 'https://example.test/c', title: 'Has Title', authors: [] },
      ],
      false
    );

    const result = await CitationStorage.getAll({ sortBy: 'title' });
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBe(3);
  });

  test('sortBy:"author" does not crash when authors is missing or empty', async () => {
    await CitationStorage.import(
      [
        { url: 'https://example.test/x', title: 'X' }, // no authors
        { url: 'https://example.test/y', title: 'Y', authors: [] },
        { url: 'https://example.test/z', title: 'Z', authors: ['Adams, B.'] },
      ],
      false
    );

    const result = await CitationStorage.getAll({ sortBy: 'author' });
    expect(result.length).toBe(3);
  });

  test('sortBy:"date" does not crash when both dates are missing', async () => {
    await CitationStorage.import(
      [
        { url: 'https://example.test/d1', title: 'D1' },
        { url: 'https://example.test/d2', title: 'D2', publicationDate: '2020-01-01' },
      ],
      false
    );

    const result = await CitationStorage.getAll({ sortBy: 'date' });
    expect(result.length).toBe(2);
  });
});
