/**
 * Duplicate-detection tests — citationKey signal priority, URL/DOI normalisation,
 * content fingerprinting, findDuplicateGroups, and dedupeCitations. Pure and
 * deterministic (no chrome, no AI).
 */

import {
  citationKey,
  findDuplicateGroups,
  dedupeCitations,
} from '../../../src/features/citations/citation-dedupe.js';

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const base = {
  type: 'website',
  title: 'A Good Source',
  authors: ['Smith, J.'],
  publicationDate: '2021',
  url: 'https://example.com/article',
  accessDate: '2024-01-01',
};

const withDoi = { ...base, doi: '10.1000/xyz123' };
const withDoiUrl = { ...base, doi: 'https://doi.org/10.1000/xyz123' };

// ---------------------------------------------------------------------------
// citationKey — signal priority
// ---------------------------------------------------------------------------

describe('citationKey — DOI wins over URL and content', () => {
  it('returns a doi: key when DOI is present', () => {
    expect(citationKey(withDoi)).toBe('doi:10.1000/xyz123');
  });

  it('strips https://doi.org/ prefix before keying', () => {
    expect(citationKey(withDoiUrl)).toBe('doi:10.1000/xyz123');
  });

  it('strips http://doi.org/ prefix', () => {
    const c = { ...base, doi: 'http://doi.org/10.1000/xyz123' };
    expect(citationKey(c)).toBe('doi:10.1000/xyz123');
  });

  it('strips bare doi.org/ prefix', () => {
    const c = { ...base, doi: 'doi.org/10.1000/xyz123' };
    expect(citationKey(c)).toBe('doi:10.1000/xyz123');
  });

  it('doi: key is the same whether doi.org prefix is present or not', () => {
    expect(citationKey(withDoi)).toBe(citationKey(withDoiUrl));
  });

  it('falls through to URL when DOI is absent', () => {
    const k = citationKey(base);
    expect(k).toMatch(/^url:/);
  });

  it('falls through to content fingerprint when both DOI and URL are absent', () => {
    const c = { ...base, doi: undefined, url: '' };
    const k = citationKey(c);
    expect(k).toMatch(/^c:/);
  });
});

// ---------------------------------------------------------------------------
// citationKey — URL normalisation
// ---------------------------------------------------------------------------

describe('citationKey — URL normalisation', () => {
  it('removes trailing slash', () => {
    const a = { ...base, doi: undefined, url: 'https://example.com/article' };
    const b = { ...base, doi: undefined, url: 'https://example.com/article/' };
    expect(citationKey(a)).toBe(citationKey(b));
  });

  it('ignores querystring', () => {
    const a = { ...base, doi: undefined, url: 'https://example.com/article' };
    const b = { ...base, doi: undefined, url: 'https://example.com/article?ref=newsletter' };
    expect(citationKey(a)).toBe(citationKey(b));
  });

  it('ignores fragment/hash', () => {
    const a = { ...base, doi: undefined, url: 'https://example.com/article' };
    const b = { ...base, doi: undefined, url: 'https://example.com/article#section2' };
    expect(citationKey(a)).toBe(citationKey(b));
  });

  it('ignores URL case differences in host', () => {
    const a = { ...base, doi: undefined, url: 'https://Example.COM/article' };
    const b = { ...base, doi: undefined, url: 'https://example.com/article' };
    expect(citationKey(a)).toBe(citationKey(b));
  });

  it('falls back gracefully when URL is unparseable', () => {
    const c = { ...base, doi: undefined, url: 'not a valid url @@' };
    const k = citationKey(c);
    expect(k).toMatch(/^url:/);
    expect(k).toBe('url:not a valid url @@');
  });
});

// ---------------------------------------------------------------------------
// citationKey — content fingerprint
// ---------------------------------------------------------------------------

describe('citationKey — content fingerprint (no doi, no url)', () => {
  const noLink = { ...base, doi: undefined, url: '' };

  it('starts with c:', () => {
    expect(citationKey(noLink)).toMatch(/^c:/);
  });

  it('matches two records with same title, author, and year', () => {
    const a = { ...noLink };
    const b = { ...noLink, accessDate: '2023-12-31', notes: 'different note' };
    expect(citationKey(a)).toBe(citationKey(b));
  });

  it('different year produces a different key', () => {
    const a = { ...noLink, publicationDate: '2021' };
    const b = { ...noLink, publicationDate: '2022' };
    expect(citationKey(a)).not.toBe(citationKey(b));
  });

  it('collapses extra whitespace in title before keying', () => {
    const a = { ...noLink, title: 'A  Good   Source' };
    const b = { ...noLink, title: 'A Good Source' };
    expect(citationKey(a)).toBe(citationKey(b));
  });

  it('extracts family name before the comma for "Family, Given" authors', () => {
    const a = { ...noLink, authors: ['Smith, J.'] };
    const b = { ...noLink, authors: ['Smith, Jane'] };
    expect(citationKey(a)).toBe(citationKey(b));
  });

  it('uses the last word as family name when no comma ("Jane Smith")', () => {
    const a = { ...noLink, authors: ['Smith, J.'] };
    const b = { ...noLink, authors: ['Jane Smith'] };
    expect(citationKey(a)).toBe(citationKey(b));
  });

  it('handles missing authors gracefully', () => {
    const k = citationKey({ ...noLink, authors: [] });
    expect(k).toMatch(/^c:/);
    expect(k).toContain('||');
  });

  it('handles missing publicationDate gracefully (year becomes empty)', () => {
    const k = citationKey({ ...noLink, publicationDate: '' });
    expect(k).toMatch(/^c:/);
    expect(k).toContain('|');
  });

  it('extracts year from a full date string "2021-05-03"', () => {
    const a = { ...noLink, publicationDate: '2021' };
    const b = { ...noLink, publicationDate: '2021-05-03' };
    expect(citationKey(a)).toBe(citationKey(b));
  });
});

// ---------------------------------------------------------------------------
// findDuplicateGroups
// ---------------------------------------------------------------------------

describe('findDuplicateGroups', () => {
  it('returns an empty array for an empty input', () => {
    expect(findDuplicateGroups([])).toEqual([]);
  });

  it('returns an empty array when all citations are unique', () => {
    const a = { ...base, url: 'https://example.com/a' };
    const b = { ...base, url: 'https://example.com/b' };
    expect(findDuplicateGroups([a, b])).toEqual([]);
  });

  it('returns only groups with more than one member', () => {
    const a = { ...base, url: 'https://example.com/a' };
    const b = { ...base, url: 'https://example.com/a' }; // duplicate of a
    const c = { ...base, url: 'https://example.com/c' }; // singleton
    const groups = findDuplicateGroups([a, b, c]);
    expect(groups).toHaveLength(1);
    expect(groups[0].members).toHaveLength(2);
  });

  it('group members are in input order', () => {
    const a = { ...base, url: 'https://example.com/x', id: 'first' };
    const b = { ...base, url: 'https://example.com/x', id: 'second' };
    const groups = findDuplicateGroups([a, b]);
    expect(groups[0].members[0].id).toBe('first');
    expect(groups[0].members[1].id).toBe('second');
  });

  it('groups appear in the order of their first member', () => {
    const a1 = { ...base, url: 'https://example.com/a', id: 'a1' };
    const b1 = { ...base, url: 'https://example.com/b', id: 'b1' };
    const a2 = { ...base, url: 'https://example.com/a', id: 'a2' };
    const b2 = { ...base, url: 'https://example.com/b', id: 'b2' };
    const groups = findDuplicateGroups([a1, b1, a2, b2]);
    expect(groups).toHaveLength(2);
    expect(groups[0].members[0].id).toBe('a1');
    expect(groups[1].members[0].id).toBe('b1');
  });

  it('exposes the shared key on each group', () => {
    const a = { ...base, doi: '10.1/test' };
    const b = { ...base, doi: '10.1/test' };
    const groups = findDuplicateGroups([a, b]);
    expect(groups[0].key).toBe('doi:10.1/test');
  });
});

// ---------------------------------------------------------------------------
// dedupeCitations
// ---------------------------------------------------------------------------

describe('dedupeCitations', () => {
  it('returns {kept:[],removed:[]} for empty input', () => {
    expect(dedupeCitations([])).toEqual({ kept: [], removed: [] });
  });

  it('keeps all when there are no duplicates', () => {
    const a = { ...base, url: 'https://example.com/a' };
    const b = { ...base, url: 'https://example.com/b' };
    const { kept, removed } = dedupeCitations([a, b]);
    expect(kept).toHaveLength(2);
    expect(removed).toHaveLength(0);
  });

  it('keeps the first occurrence and removes subsequent duplicates', () => {
    const a = { ...base, url: 'https://example.com/x', id: 'first' };
    const b = { ...base, url: 'https://example.com/x', id: 'second' };
    const c = { ...base, url: 'https://example.com/x', id: 'third' };
    const { kept, removed } = dedupeCitations([a, b, c]);
    expect(kept).toHaveLength(1);
    expect(kept[0].id).toBe('first');
    expect(removed).toHaveLength(2);
    expect(removed.map(r => r.id)).toEqual(['second', 'third']);
  });

  it('invariant: kept.length + removed.length === citations.length', () => {
    const citations = [
      { ...base, url: 'https://example.com/a' },
      { ...base, url: 'https://example.com/a' },
      { ...base, url: 'https://example.com/b' },
      { ...base, url: 'https://example.com/c' },
      { ...base, url: 'https://example.com/c' },
    ];
    const { kept, removed } = dedupeCitations(citations);
    expect(kept.length + removed.length).toBe(citations.length);
  });

  it('preserves relative order in kept', () => {
    const a = { ...base, url: 'https://example.com/a', id: 'a' };
    const b = { ...base, url: 'https://example.com/b', id: 'b' };
    const a2 = { ...base, url: 'https://example.com/a', id: 'a2' };
    const c = { ...base, url: 'https://example.com/c', id: 'c' };
    const { kept } = dedupeCitations([a, b, a2, c]);
    expect(kept.map(k => k.id)).toEqual(['a', 'b', 'c']);
  });

  it('preserves relative order in removed', () => {
    const a1 = { ...base, url: 'https://example.com/a', id: 'a1' };
    const a2 = { ...base, url: 'https://example.com/a', id: 'a2' };
    const b1 = { ...base, url: 'https://example.com/b', id: 'b1' };
    const b2 = { ...base, url: 'https://example.com/b', id: 'b2' };
    const { removed } = dedupeCitations([a1, a2, b1, b2]);
    expect(removed.map(r => r.id)).toEqual(['a2', 'b2']);
  });

  it('handles a single citation with no duplicates', () => {
    const { kept, removed } = dedupeCitations([base]);
    expect(kept).toHaveLength(1);
    expect(removed).toHaveLength(0);
  });
});
