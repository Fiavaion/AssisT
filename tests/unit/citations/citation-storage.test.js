/**
 * @jest-environment jsdom
 *
 * Unit tests for CitationStorage and ProjectStorage (Dexie / fake-indexeddb).
 *
 * fake-indexeddb/auto MUST be imported BEFORE the module under test so that
 * the global indexedDB shim is in place when Dexie initialises its database.
 */

import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import {
  CitationStorage,
  ProjectStorage,
  tokenizeRecord,
} from '../../../src/features/citations/citation-storage.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let urlCounter = 0;

/** Build a minimal valid citation. Each call gets a unique URL. */
function makeCitation(overrides = {}) {
  urlCounter += 1;
  return {
    title: `Test Citation ${urlCounter}`,
    url: `https://example.test/${urlCounter}`,
    authors: ['Smith, J.'],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Teardown — clear the citations table between every test so state is isolated.
// ---------------------------------------------------------------------------

afterEach(async () => {
  await CitationStorage.clear();
});

// ---------------------------------------------------------------------------
// CitationStorage
// ---------------------------------------------------------------------------

describe('CitationStorage', () => {
  // ── add / get round-trip ─────────────────────────────────────────────────

  describe('add() and get()', () => {
    test('add() returns a numeric-string id (not a UUID)', async () => {
      const id = await CitationStorage.add(makeCitation());

      // The returned value must be a string …
      expect(typeof id).toBe('string');
      // … whose round-trip through Number() is stable: String(Number(id)) === id.
      // This asserts Dexie assigned an auto-increment key, not the model's UUID.
      expect(String(Number(id))).toBe(id);
    });

    test('get(id) round-trips the stored title', async () => {
      const data = makeCitation({ title: 'Round-trip Title' });
      const id = await CitationStorage.add(data);

      const stored = await CitationStorage.get(id);

      expect(stored).not.toBeNull();
      expect(stored.title).toBe('Round-trip Title');
    });

    test('get() returns null for a non-existent id', async () => {
      const result = await CitationStorage.get('99999');
      expect(result).toBeNull();
    });

    test('add() strips the model UUID so Dexie owns the numeric key', async () => {
      const id = await CitationStorage.add(makeCitation());
      const stored = await CitationStorage.get(id);

      // The stored record's key (id field from Dexie) should equal the numeric id
      // returned by add(), not a UUID string like "xxxxxxxx-xxxx-4xxx-…".
      expect(stored.id).toBe(Number(id));
    });
  });

  // ── update / delete ──────────────────────────────────────────────────────

  describe('update()', () => {
    test('reflects changes when fetched after update', async () => {
      const id = await CitationStorage.add(makeCitation({ title: 'Original' }));
      await CitationStorage.update(id, { title: 'Updated' });

      const stored = await CitationStorage.get(id);
      expect(stored.title).toBe('Updated');
    });

    test('sets updatedAt to a later timestamp', async () => {
      const id = await CitationStorage.add(makeCitation());
      const before = await CitationStorage.get(id);
      const createdAt = before.updatedAt;

      // Small sleep to guarantee the timestamp advances.
      await new Promise(r => setTimeout(r, 10));
      await CitationStorage.update(id, { notes: 'changed' });

      const after = await CitationStorage.get(id);
      expect(after.updatedAt).toBeGreaterThan(createdAt);
    });

    test('throws when updating a non-existent id', async () => {
      await expect(CitationStorage.update('99999', { title: 'X' })).rejects.toThrow();
    });
  });

  describe('delete()', () => {
    test('get() returns null after delete()', async () => {
      const id = await CitationStorage.add(makeCitation());

      // Verify it exists first.
      expect(await CitationStorage.get(id)).not.toBeNull();

      await CitationStorage.delete(id);

      expect(await CitationStorage.get(id)).toBeNull();
    });
  });

  // ── getByURL / exists ────────────────────────────────────────────────────

  describe('getByURL()', () => {
    test('returns matching records for the given URL', async () => {
      const url = `https://unique-url.test/${Date.now()}`;
      await CitationStorage.add(makeCitation({ url }));

      const results = await CitationStorage.getByURL(url);

      expect(Array.isArray(results)).toBe(true);
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results[0].url).toBe(url);
    });

    test('returns an empty array for a URL that has no citations', async () => {
      const results = await CitationStorage.getByURL('https://never-added.test/nope');
      expect(results).toEqual([]);
    });
  });

  describe('exists()', () => {
    test('returns true when a citation with that URL exists', async () => {
      const url = `https://exists-check.test/${Date.now()}`;
      await CitationStorage.add(makeCitation({ url }));

      expect(await CitationStorage.exists(url)).toBe(true);
    });

    test('returns false when no citation with that URL exists', async () => {
      expect(await CitationStorage.exists('https://no-such-url.test/xyz')).toBe(false);
    });
  });

  // ── getAll / count ───────────────────────────────────────────────────────

  describe('getAll() and count()', () => {
    test('getAll() returns an array of all stored citations', async () => {
      await CitationStorage.add(makeCitation());
      await CitationStorage.add(makeCitation());

      const all = await CitationStorage.getAll();

      expect(Array.isArray(all)).toBe(true);
      expect(all.length).toBeGreaterThanOrEqual(2);
    });

    test('count() matches the number of stored records', async () => {
      await CitationStorage.add(makeCitation());
      await CitationStorage.add(makeCitation());
      await CitationStorage.add(makeCitation());

      const count = await CitationStorage.count();
      const all = await CitationStorage.getAll();

      expect(count).toBe(all.length);
    });

    test('getAll() returns empty array when store is empty', async () => {
      const all = await CitationStorage.getAll();
      expect(all).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------
// ProjectStorage
// ---------------------------------------------------------------------------

describe('ProjectStorage', () => {
  // We intentionally do NOT clear citations between project tests — the project
  // tests do not write citations so there is no cross-contamination.

  describe('create() and getAll()', () => {
    test('create() returns a numeric-string id', async () => {
      const id = await ProjectStorage.create('My Project');
      expect(typeof id).toBe('string');
      expect(String(Number(id))).toBe(id);
    });

    test('getAll() includes the created project', async () => {
      const id = await ProjectStorage.create('Research 101');
      const all = await ProjectStorage.getAll();

      const found = all.find(p => String(p.id) === id);
      expect(found).toBeDefined();
      expect(found.name).toBe('Research 101');
    });
  });

  describe('get()', () => {
    test('round-trips the name and description', async () => {
      const id = await ProjectStorage.create('BioPaper', 'Biology final');
      const project = await ProjectStorage.get(id);

      expect(project).not.toBeNull();
      expect(project.name).toBe('BioPaper');
      expect(project.description).toBe('Biology final');
    });

    test('returns null for a non-existent id', async () => {
      const result = await ProjectStorage.get('88888');
      expect(result).toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------
// search() — index-backed token-prefix AND-match
// ---------------------------------------------------------------------------

describe('CitationStorage.search()', () => {
  test('finds by a title token prefix', async () => {
    await CitationStorage.add(makeCitation({ title: 'Working Memory and Dyslexia' }));
    await CitationStorage.add(makeCitation({ title: 'Unrelated Topic' }));

    const hits = await CitationStorage.search('memo');
    expect(hits).toHaveLength(1);
    expect(hits[0].title).toBe('Working Memory and Dyslexia');
  });

  test('finds by an author token prefix', async () => {
    await CitationStorage.add(makeCitation({ authors: ['Okonkwo, Amara'] }));

    const hits = await CitationStorage.search('okon');
    expect(hits.map(h => h.authors[0])).toContain('Okonkwo, Amara');
  });

  test('AND-matches every query token', async () => {
    await CitationStorage.add(makeCitation({ title: 'Working Memory in ADHD' }));
    await CitationStorage.add(makeCitation({ title: 'Working Alone' }));

    const hits = await CitationStorage.search('working memory');
    expect(hits).toHaveLength(1);
    expect(hits[0].title).toBe('Working Memory in ADHD');
  });

  test('returns [] for an empty or punctuation-only query', async () => {
    await CitationStorage.add(makeCitation());
    expect(await CitationStorage.search('   ')).toEqual([]);
    expect(await CitationStorage.search('!!!')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// v1 → v2 migration — backfills the searchTokens index on existing rows.
// Reproduces the production upgrade (same schema + tokenizeRecord) on a throwaway db, since the
// singleton opens fresh at v2 (so its upgrade callback never runs in tests).
// ---------------------------------------------------------------------------

describe('schema migration v1 → v2', () => {
  test('backfills searchTokens on a pre-existing row and makes it index-searchable', async () => {
    const name = `MigrationProbe_${Math.random().toString(36).slice(2)}`;

    // Phase 1 — open at v1 (no searchTokens index) and insert a legacy row.
    const v1 = new Dexie(name);
    v1.version(1).stores({ citations: '++id, url', projects: '++id, name' });
    await v1.open();
    await v1.table('citations').add({
      title: 'Legacy Source',
      authors: ['Brown, B.'],
      url: 'https://legacy.test/1',
      publisher: '',
      siteName: '',
      notes: '',
    });
    v1.close();

    // Phase 2 — reopen at v2 with the index + the same backfill the production class uses.
    const v2 = new Dexie(name);
    v2.version(1).stores({ citations: '++id, url', projects: '++id, name' });
    v2.version(2)
      .stores({ citations: '++id, url, *searchTokens', projects: '++id, name' })
      .upgrade(tx =>
        tx
          .table('citations')
          .toCollection()
          .modify(row => {
            row.searchTokens = tokenizeRecord(row);
          })
      );
    await v2.open();

    const row = await v2.table('citations').toCollection().first();
    expect(row.searchTokens).toEqual(expect.arrayContaining(['legacy', 'source', 'brown']));

    const hit = await v2.table('citations').where('searchTokens').startsWith('legac').first();
    expect(hit.title).toBe('Legacy Source');

    v2.close();
  });
});
