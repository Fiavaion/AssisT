/**
 * Citation popup index.
 *
 * A cheap projection of the citation library into `chrome.storage.local` under `citationIndex`.
 * It serves two purposes:
 *   1. Cross-context change signal — IndexedDB changes do NOT broadcast across extension contexts,
 *      so a citation saved from a content script can't otherwise reach an open popup. Writing this
 *      projection on every mutation fires `chrome.storage.onChanged` in every context.
 *   2. Cheap popup render — the popup can show the list from this small projection without opening
 *      the full Dexie database.
 *
 * One-way dependency: this module imports storage; storage never imports it (no cycle). The
 * subscription that drives rebuilds (`initCitationIndex`) is created per writing context — wired in
 * M6 alongside the UI; the module logic here is complete and tested independently.
 */

import { CitationStorage, onCitationsChanged } from './citation-storage.js';
import { normalizeCitation } from './citation-types.js';
import { extractYear } from './citation-model.js';
import { parseAuthor } from './citation-styles/shared.js';

/** chrome.storage.local key holding the projection array. */
export const INDEX_KEY = 'citationIndex';

/** Debounce window for coalescing bursts of mutations into one projection write. */
const DEBOUNCE_MS = 250;

/**
 * Project a full citation record down to the small shape the popup list needs.
 * @param {Object} record - stored citation (with Dexie `id`)
 * @returns {{id:string, title:string, firstAuthor:string, year:string, assistType:string, projectId:(string|null), sentinelState:(string|null)}}
 */
export function projectCitation(record) {
  const c = normalizeCitation(record) || {};
  const first = (c.authors && c.authors[0]) || '';
  return {
    id: record && record.id !== undefined && record.id !== null ? String(record.id) : '',
    title: c.title || '',
    firstAuthor: parseAuthor(first).family || first || '',
    year: extractYear(c.publicationDate) || extractYear(c.accessDate) || '',
    assistType: c.type,
    projectId: c.projectId ?? null,
    sentinelState: (c.extra && c.extra.sentinel && c.extra.sentinel.state) || null,
  };
}

/**
 * Build (but do not persist) the projection for the whole library.
 * @returns {Promise<Array>}
 */
export async function buildIndex() {
  const all = await CitationStorage.export();
  return all.map(projectCitation);
}

/**
 * Build the projection and write it to chrome.storage.local.
 * @returns {Promise<Array>} the projection written
 */
export async function rebuildIndex() {
  const projection = await buildIndex();
  await chrome.storage.local.set({ [INDEX_KEY]: projection });
  return projection;
}

/**
 * Read the current projection (empty array when unset).
 * @returns {Promise<Array>}
 */
export async function readIndex() {
  const result = await chrome.storage.local.get(INDEX_KEY);
  return (result && result[INDEX_KEY]) || [];
}

let _timer = null;

/** Debounced projection rebuild — coalesces a burst of mutations into one write. */
export function scheduleRebuild() {
  if (_timer) {
    clearTimeout(_timer);
  }
  _timer = setTimeout(() => {
    _timer = null;
    rebuildIndex().catch(error => console.error('[citation-index] rebuild failed:', error));
  }, DEBOUNCE_MS);
}

/**
 * Subscribe the projection to in-realm citation mutations. Call once per context that writes
 * citations (popup + content script). Returns an unsubscribe function.
 * @returns {() => void}
 */
export function initCitationIndex() {
  return onCitationsChanged(scheduleRebuild);
}

export default {
  INDEX_KEY,
  projectCitation,
  buildIndex,
  rebuildIndex,
  readIndex,
  scheduleRebuild,
  initCitationIndex,
};
