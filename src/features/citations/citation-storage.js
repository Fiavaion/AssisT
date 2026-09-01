/**
 * Citation Storage Module
 *
 * Manages citation persistence using Dexie.js (IndexedDB wrapper)
 * Follows the storage adapter pattern established in Feature 5 (Annotations)
 *
 * Features:
 * - IndexedDB for unlimited storage (better than chrome.storage.local 5MB limit)
 * - Indexed fields: url, authors, publicationDate, projectId, tags
 * - Full-text search across title, authors, publisher
 * - Project organization
 * - Export/import functionality
 */

import Dexie from 'dexie';
import { createCitation, validateCitation } from './citation-model.js';
import { normalizeCitation } from './citation-types.js';

/**
 * Tokenise free text into deduped, lowercased word tokens for the prefix-search index.
 * @param {...(string|string[])} parts
 * @returns {string[]}
 */
export function tokenize(...parts) {
  const text = parts.flat().filter(Boolean).join(' ').toLowerCase();
  return [...new Set(text.split(/[^a-z0-9]+/i).filter(Boolean))];
}

/**
 * Build the `searchTokens` index array for a citation record (title, authors, publisher,
 * siteName, notes). Normalises first so legacy/malformed rows still index cleanly.
 * @param {Object} record
 * @returns {string[]}
 */
export function tokenizeRecord(record) {
  const c = normalizeCitation(record) || {};
  return tokenize(c.title, c.authors, c.publisher, c.siteName, c.notes);
}

// ---------------------------------------------------------------------------
// In-realm change signal. IndexedDB has no cross-context change event, so mutations notify
// same-realm listeners synchronously; citation-index.js turns this into the cross-context
// chrome.storage projection. Storage never imports its listeners — no circular dependency.
// ---------------------------------------------------------------------------
const _changeListeners = new Set();

/**
 * Subscribe to citation mutations in this JS realm (add/update/delete/import/clear).
 * @param {() => void} listener
 * @returns {() => void} unsubscribe
 */
export function onCitationsChanged(listener) {
  _changeListeners.add(listener);
  return () => _changeListeners.delete(listener);
}

function notifyChanged() {
  for (const fn of _changeListeners) {
    try {
      fn();
    } catch (error) {
      console.error('[citation-storage] change listener failed:', error);
    }
  }
}

/**
 * Initialize Dexie database for citations
 */
class CitationDatabase extends Dexie {
  constructor() {
    super('AssistCitations');

    // v1 — original schema (retained so existing installs upgrade cleanly to v2).
    this.version(1).stores({
      citations: '++id, url, *authors, publicationDate, projectId, *tags, createdAt',
      projects: '++id, name, createdAt',
    });

    // v2 — add the multi-entry `searchTokens` index for index-backed prefix search, and backfill
    // it on existing rows. Idempotent: re-running the backfill produces identical tokens.
    this.version(2)
      .stores({
        citations:
          '++id, url, *authors, publicationDate, projectId, *tags, createdAt, *searchTokens',
        projects: '++id, name, createdAt',
      })
      .upgrade(tx =>
        tx
          .table('citations')
          .toCollection()
          .modify(row => {
            row.searchTokens = tokenizeRecord(row);
          })
      );

    this.citations = this.table('citations');
    this.projects = this.table('projects');
  }
}

// Singleton instance
const db = new CitationDatabase();

/**
 * Citation Storage API
 */
export const CitationStorage = {
  /**
   * Add a new citation
   * @param {Partial<CitationMetadata>} citationData
   * @returns {Promise<string>} - Citation ID
   */
  async add(citationData) {
    const citation = createCitation(citationData);
    const validation = validateCitation(citation);

    if (!validation.valid) {
      throw new Error(`Invalid citation: ${validation.errors.join(', ')}`);
    }

    // Let Dexie assign the numeric auto-increment key. The model's UUID `id` would otherwise
    // be used as an inbound key, breaking the Number(id) lookups in get/update/delete.
    const { id: _modelId, ...record } = citation;
    record.searchTokens = tokenizeRecord(record);
    const id = await db.citations.add(record);
    notifyChanged();
    return String(id);
  },

  /**
   * Get citation by ID
   * @param {string} id
   * @returns {Promise<CitationMetadata|null>}
   */
  async get(id) {
    const citation = await db.citations.get(Number(id));
    return citation || null;
  },

  /**
   * Get all citations
   * @param {Object} options - Query options
   * @param {string} options.projectId - Filter by project
   * @param {Array<string>} options.tags - Filter by tags
   * @param {string} options.sortBy - Sort field (createdAt, title, author, date)
   * @param {string} options.sortOrder - asc or desc
   * @returns {Promise<Array<CitationMetadata>>}
   */
  async getAll(options = {}) {
    let collection = db.citations.toCollection();

    // Filter by project
    if (options.projectId) {
      collection = db.citations.where('projectId').equals(options.projectId);
    }

    // Filter by tags
    if (options.tags && options.tags.length > 0) {
      collection = collection.filter(citation =>
        options.tags.some(tag => (citation.tags || []).includes(tag))
      );
    }

    // Get all citations
    const citations = await collection.toArray();

    // Sort
    const sortBy = options.sortBy || 'createdAt';
    const sortOrder = options.sortOrder || 'desc';

    citations.sort((a, b) => {
      let aVal, bVal;

      switch (sortBy) {
        case 'title':
          aVal = (a.title || '').toLowerCase();
          bVal = (b.title || '').toLowerCase();
          break;
        case 'author':
          aVal = (a.authors && a.authors[0] ? a.authors[0] : '').toLowerCase();
          bVal = (b.authors && b.authors[0] ? b.authors[0] : '').toLowerCase();
          break;
        case 'date':
          aVal = a.publicationDate || a.accessDate || '';
          bVal = b.publicationDate || b.accessDate || '';
          break;
        default:
          aVal = a.createdAt;
          bVal = b.createdAt;
      }

      if (sortOrder === 'asc') {
        return aVal < bVal ? -1 : aVal > bVal ? 1 : 0;
      } else {
        return aVal > bVal ? -1 : aVal < bVal ? 1 : 0;
      }
    });

    return citations;
  },

  /**
   * Get citations for a specific URL
   * @param {string} url
   * @returns {Promise<Array<CitationMetadata>>}
   */
  async getByURL(url) {
    return await db.citations.where('url').equals(url).toArray();
  },

  /**
   * Update citation
   * @param {string} id
   * @param {Partial<CitationMetadata>} updates
   * @returns {Promise<void>}
   */
  async update(id, updates) {
    const existing = await this.get(id);
    if (!existing) {
      throw new Error(`Citation ${id} not found`);
    }

    const updated = {
      ...existing,
      ...updates,
      updatedAt: Date.now(),
    };

    const validation = validateCitation(updated);
    if (!validation.valid) {
      throw new Error(`Invalid citation: ${validation.errors.join(', ')}`);
    }

    updated.searchTokens = tokenizeRecord(updated);
    await db.citations.update(Number(id), updated);
    notifyChanged();
  },

  /**
   * Delete citation
   * @param {string} id
   * @returns {Promise<void>}
   */
  async delete(id) {
    await db.citations.delete(Number(id));
    notifyChanged();
  },

  /**
   * Search citations by text query (index-backed, token-prefix AND-match).
   *
   * The query is tokenised; a citation matches when, for EVERY query token, one of its indexed
   * tokens (from title/authors/publisher/siteName/notes) starts with that query token. The first
   * token is resolved through the `searchTokens` index (narrowing the candidate set); the rest are
   * AND-filtered in memory. This is word-boundary aware — it does not match mid-word substrings.
   * @param {string} query
   * @returns {Promise<Array<CitationMetadata>>}
   */
  async search(query) {
    const tokens = tokenize(query);
    if (tokens.length === 0) {
      return [];
    }
    const [first, ...rest] = tokens;
    const candidates = await db.citations
      .where('searchTokens')
      .startsWith(first)
      .distinct()
      .toArray();
    if (rest.length === 0) {
      return candidates;
    }
    return candidates.filter(c => {
      const ct = c.searchTokens && c.searchTokens.length ? c.searchTokens : tokenizeRecord(c);
      return rest.every(qt => ct.some(t => t.startsWith(qt)));
    });
  },

  /**
   * Get all unique tags
   * @returns {Promise<Array<string>>}
   */
  async getAllTags() {
    const citations = await db.citations.toArray();
    const tagSet = new Set();

    citations.forEach(citation => {
      citation.tags.forEach(tag => tagSet.add(tag));
    });

    return Array.from(tagSet).sort();
  },

  /**
   * Count total citations
   * @returns {Promise<number>}
   */
  async count() {
    return await db.citations.count();
  },

  /**
   * Clear all citations
   * @returns {Promise<void>}
   */
  async clear() {
    await db.citations.clear();
    notifyChanged();
  },

  /**
   * Export all citations as JSON
   * @returns {Promise<Array<CitationMetadata>>}
   */
  async export() {
    const rows = await db.citations.toArray();
    // Strip the internal search index from user-facing backups.
    return rows.map(row => {
      // eslint-disable-next-line no-unused-vars
      const { searchTokens, ...rest } = row;
      return rest;
    });
  },

  /**
   * Import citations from JSON array
   * @param {Array<CitationMetadata>} citations
   * @param {boolean} replace - Replace existing citations (default: false)
   * @returns {Promise<number>} - Count of imported citations
   */
  async import(citations, replace = false) {
    if (replace) {
      await this.clear();
    }

    // Normalize each row to the canonical shape (fills tags:[], required fields) so bulk
    // imports/restores can't store malformed records; regenerate IDs and rebuild the index.
    const citationsWithoutIds = citations.map(citation => {
      const normalized = normalizeCitation(citation) || citation;
      // eslint-disable-next-line no-unused-vars
      const { id, searchTokens, ...rest } = normalized;
      rest.searchTokens = tokenizeRecord(rest);
      return rest;
    });

    await db.citations.bulkAdd(citationsWithoutIds);
    notifyChanged();
    return citationsWithoutIds.length;
  },

  /**
   * Check if citation with URL already exists
   * @param {string} url
   * @returns {Promise<boolean>}
   */
  async exists(url) {
    const count = await db.citations.where('url').equals(url).count();
    return count > 0;
  },
};

/**
 * Project Management API - Enhanced with annotation linking (Task 5.15)
 */
export const ProjectStorage = {
  /**
   * Create a new project
   */
  async create(name, description = '') {
    const project = { name, description, createdAt: Date.now() };
    const id = await db.projects.add(project);
    return String(id);
  },

  /**
   * Get annotations linked to a project (Task 5.15)
   */
  async getAnnotations(projectId) {
    try {
      const { getStorageAdapter } = await import('../annotations/storage-adapter.js');
      const result = await new Promise(resolve => {
        chrome.storage.local.get(['annotationStorageMode'], r => resolve(r));
      });
      const storageAdapter = getStorageAdapter(result.annotationStorageMode || 'local');
      return await storageAdapter.getByProjectId(projectId);
    } catch (error) {
      console.error(`[ProjectStorage] Error getting annotations:`, error);
      return [];
    }
  },

  /**
   * Get all resources (citations + annotations) for a project (Task 5.15)
   */
  async getAllResources(projectId) {
    const [citations, annotations] = await Promise.all([
      this.getCitations(projectId),
      this.getAnnotations(projectId),
    ]);
    return { citations, annotations };
  },

  /**
   * Get all projects
   */
  async getAll() {
    return await db.projects.toArray();
  },

  /**
   * Get project by ID
   * @param {string} id
   * @returns {Promise<Object|null>}
   */
  async get(id) {
    const project = await db.projects.get(Number(id));
    return project || null;
  },

  /**
   * Update project
   * @param {string} id
   * @param {Object} updates
   * @returns {Promise<void>}
   */
  async update(id, updates) {
    await db.projects.update(Number(id), updates);
  },

  /**
   * Delete a project (collection).
   *
   * Deleting a collection must NEVER delete the sources filed in it — a student who tidies up
   * their collections has not asked to lose their research. Every filed citation is unfiled
   * (its `projectId` cleared) and stays in the library; the count is returned so the caller can
   * say plainly what happened.
   *
   * `projectId` is written as a string by `create()`, but a record imported or hand-edited
   * elsewhere may carry the numeric key, so both are swept — a citation left pointing at a
   * collection that no longer exists would be invisible to every filter.
   *
   * @param {string} id
   * @returns {Promise<{ unfiled: number }>} how many citations were returned to the library
   */
  async delete(id) {
    const keys = [String(id)];
    const numericKey = Number(id);
    if (Number.isFinite(numericKey)) {
      keys.push(numericKey);
    }

    let unfiled = 0;
    for (const key of keys) {
      const filed = await db.citations.where('projectId').equals(key).toArray();
      for (const citation of filed) {
        await db.citations.update(citation.id, { projectId: null, updatedAt: Date.now() });
        unfiled += 1;
      }
    }

    await db.projects.delete(Number(id));

    // Unfiling edits citations, so the cross-context projection must be rebuilt; without this an
    // open popup would keep showing them filed under a collection that is gone.
    if (unfiled > 0) {
      notifyChanged();
    }

    return { unfiled };
  },

  /**
   * Get citations for a project
   * @param {string} projectId
   * @returns {Promise<Array<CitationMetadata>>}
   */
  async getCitations(projectId) {
    return await db.citations.where('projectId').equals(projectId).toArray();
  },

  /**
   * Count citations in project
   * @param {string} projectId
   * @returns {Promise<number>}
   */
  async countCitations(projectId) {
    return await db.citations.where('projectId').equals(projectId).count();
  },
};

export default {
  CitationStorage,
  ProjectStorage,
  db,
};
