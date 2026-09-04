/**
 * CSL-JSON adapter tests.
 *
 * Locks the three guarantees:
 *   1. Internal round-trip is lossless: fromCSL(toCSL(x)) === normalizeCitation(x).
 *   2. toCSL emits well-formed CSL (type map, structured authors, date-parts).
 *   3. A foreign CSL item (no overflow bag) still converts to a sensible flat record.
 */

import { toCSL, fromCSL } from '../../../src/features/citations/csl-adapter.js';
import { normalizeCitation } from '../../../src/features/citations/citation-types.js';

describe('CSL adapter — lossless internal round-trip', () => {
  it('fromCSL(toCSL(flat)) equals normalizeCitation(flat)', () => {
    const flat = {
      type: 'journal',
      url: 'https://example.org/a',
      title: 'Working Memory in Dyslexia',
      authors: ['Smith, Jane', 'Doe, John'],
      publicationDate: '2021',
      accessDate: '2024-01-15',
      publisher: 'Elsevier',
      siteName: 'Journal of Learning',
      doi: '10.1/x',
      isbn: '',
      issn: '1234-5678',
      extra: { volume: '12', issue: '3', pages: '45-60', subtype: 'journal-article' },
      notes: 'key source',
      tags: ['memory', 'dyslexia'],
      projectId: 'p1',
      createdAt: 1700000000000,
      updatedAt: 1700000001000,
    };
    expect(fromCSL(toCSL(flat))).toEqual(normalizeCitation(flat));
  });

  it('emits CSL chapter and thesis for the two book-adjacent types', () => {
    const chapter = normalizeCitation({
      type: 'chapter',
      title: 'A chapter',
      siteName: 'The Handbook',
      publicationDate: '2015',
    });
    const thesis = normalizeCitation({ type: 'thesis', title: 'A thesis', publicationDate: '2022' });
    expect(toCSL(chapter).type).toBe('chapter');
    expect(toCSL(thesis).type).toBe('thesis');
    expect(fromCSL(toCSL(chapter)).type).toBe('chapter');
    expect(fromCSL(toCSL(thesis)).type).toBe('thesis');
  });

  it('preserves the canonical type for pdf/other (which both collapse to CSL webpage/document)', () => {
    const pdf = normalizeCitation({ type: 'pdf', title: 'T', url: 'https://x', accessDate: '2024-01-01' });
    const other = normalizeCitation({ type: 'other', title: 'T', url: 'https://x', accessDate: '2024-01-01' });
    expect(fromCSL(toCSL(pdf)).type).toBe('pdf');
    expect(fromCSL(toCSL(other)).type).toBe('other');
  });
});

describe('CSL adapter — toCSL emits well-formed CSL', () => {
  it('maps canonical type, structures a single-token org as literal, and emits date-parts', () => {
    const csl = toCSL({
      type: 'book',
      title: 'World Report',
      authors: ['UNESCO'],
      publicationDate: '2020',
      url: 'https://x',
      publisher: 'UN Press',
    });
    expect(csl.type).toBe('book');
    expect(csl.author).toEqual([{ literal: 'UNESCO' }]);
    expect(csl.issued).toEqual({ 'date-parts': [[2020]] });
    expect(csl.publisher).toBe('UN Press');
  });

  it('splits a "Family, Given" author into structured parts', () => {
    const csl = toCSL({ type: 'journal', title: 'T', authors: ['Okonkwo, Amara'], url: 'https://x' });
    expect(csl.author).toEqual([{ family: 'Okonkwo', given: 'Amara' }]);
  });
});

describe('CSL adapter — foreign CSL import', () => {
  it('converts an externally-authored CSL item with no overflow bag', () => {
    const foreign = {
      type: 'article-journal',
      title: 'External Paper',
      author: [{ family: 'Lee', given: 'Kim' }],
      issued: { 'date-parts': [[2019, 5]] },
      DOI: '10.2/y',
      'container-title': 'Nature',
    };
    const flat = fromCSL(foreign);
    expect(flat.type).toBe('journal');
    expect(flat.authors).toEqual(['Lee, Kim']);
    expect(flat.publicationDate).toBe('2019-05');
    expect(flat.doi).toBe('10.2/y');
    expect(flat.siteName).toBe('Nature');
  });
});
