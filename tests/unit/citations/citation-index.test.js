/**
 * Citation popup-index tests — projection shape, library build, the chrome.storage projection
 * write, and the read-back helper.
 */

import 'fake-indexeddb/auto';
import { CitationStorage } from '../../../src/features/citations/citation-storage.js';
import {
  projectCitation,
  buildIndex,
  rebuildIndex,
  readIndex,
  INDEX_KEY,
} from '../../../src/features/citations/citation-index.js';

afterEach(async () => {
  await CitationStorage.clear();
});

describe('projectCitation', () => {
  it('projects the small popup shape', () => {
    const p = projectCitation({
      id: 7,
      type: 'journal',
      title: 'Memory',
      authors: ['Okonkwo, Amara'],
      publicationDate: '2021',
      url: 'https://x',
      accessDate: '2024-01-01',
    });
    expect(p).toEqual({
      id: '7',
      title: 'Memory',
      firstAuthor: 'Okonkwo',
      year: '2021',
      assistType: 'journal',
      projectId: null,
      sentinelState: null,
    });
  });

  it('reads sentinel state from extra when present', () => {
    const p = projectCitation({
      id: 1,
      title: 'T',
      url: 'https://x',
      authors: ['A'],
      extra: { sentinel: { state: 'Supported' } },
    });
    expect(p.sentinelState).toBe('Supported');
  });
});

describe('buildIndex / rebuildIndex / readIndex', () => {
  it('buildIndex projects every stored citation', async () => {
    await CitationStorage.add({ title: 'Alpha', url: 'https://a', authors: ['Smith, J.'] });
    await CitationStorage.add({ title: 'Beta', url: 'https://b', authors: ['Doe, A.'] });

    const idx = await buildIndex();
    expect(idx).toHaveLength(2);
    expect(idx.map(e => e.title).sort()).toEqual(['Alpha', 'Beta']);
    expect(idx.every(e => typeof e.id === 'string' && e.id)).toBe(true);
  });

  it('rebuildIndex writes the projection to chrome.storage.local', async () => {
    await CitationStorage.add({ title: 'Gamma', url: 'https://g', authors: ['Lee, K.'] });

    await rebuildIndex();

    expect(chrome.storage.local.set).toHaveBeenCalledWith(
      expect.objectContaining({
        [INDEX_KEY]: expect.arrayContaining([
          expect.objectContaining({ title: 'Gamma', firstAuthor: 'Lee' }),
        ]),
      })
    );
  });

  it('readIndex returns [] when unset and the stored value when set', async () => {
    chrome.storage.local.get.mockResolvedValueOnce({});
    expect(await readIndex()).toEqual([]);

    chrome.storage.local.get.mockResolvedValueOnce({ [INDEX_KEY]: [{ id: '1', title: 'X' }] });
    expect(await readIndex()).toEqual([{ id: '1', title: 'X' }]);
  });
});
