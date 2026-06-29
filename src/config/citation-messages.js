/**
 * Citation messaging contract — single source of truth for the message-type strings used by the
 * canonical citation store (Phase 1, Road to 1.0).
 *
 * Why this exists: the `AssistCitations` Dexie DB now lives in ONE shared extension-origin offscreen
 * document instead of in each visited page's origin (which siloed citations per website). Content
 * scripts and the popup no longer touch Dexie directly — they call the RPC client
 * (`citation-rpc.js`), which sends `CITATION_DB_OP` to the service worker; the SW relays it to the
 * offscreen document and returns the reply.
 *
 * Flow:
 *   caller (content/popup)            SW                         offscreen doc (extension origin)
 *   ── { type: CITATION_DB_OP,  ──▶  relays as  ── { target: OFFSCREEN_TARGET_CITATIONS,
 *        op, args }                              action: op, requestId, args } ──▶ runs Dexie op
 *   ◀── { ok, result?, error? } ◀──  matches requestId ◀── { action: CITATION_OFFSCREEN_RESPONSE,
 *                                                            requestId, ok, result?, error? }
 *
 * The WebLLM offscreen path uses inline string literals; we deliberately centralise here instead
 * (zero-debt). Keep this the only place these strings are defined.
 */

/** Caller → service worker: a single envelope carrying one citation-DB operation. */
export const CITATION_DB_OP = 'CITATION_DB_OP';

/** Service worker → offscreen document: routes a message to the citation handler. */
export const OFFSCREEN_TARGET_CITATIONS = 'offscreen-citations';

/** Offscreen document → service worker: a reply matched back to a pending request by `requestId`. */
export const CITATION_OFFSCREEN_RESPONSE = 'CITATION_OFFSCREEN_RESPONSE';

/**
 * Operation codes (the `op` / `action` value). Mirror the `CitationStorage` / `ProjectStorage`
 * surfaces so the RPC client can present an identical interface to existing consumers.
 */
export const CIT = Object.freeze({
  // CitationStorage
  ADD: 'CIT_ADD',
  GET: 'CIT_GET',
  GET_ALL: 'CIT_GET_ALL',
  GET_BY_URL: 'CIT_GET_BY_URL',
  UPDATE: 'CIT_UPDATE',
  DELETE: 'CIT_DELETE',
  SEARCH: 'CIT_SEARCH',
  GET_ALL_TAGS: 'CIT_GET_ALL_TAGS',
  COUNT: 'CIT_COUNT',
  CLEAR: 'CIT_CLEAR',
  EXPORT: 'CIT_EXPORT',
  IMPORT: 'CIT_IMPORT',
  EXISTS: 'CIT_EXISTS',

  // ProjectStorage
  PROJECT_CREATE: 'CIT_PROJECT_CREATE',
  PROJECT_GET_ALL: 'CIT_PROJECT_GET_ALL',
  PROJECT_GET: 'CIT_PROJECT_GET',
  PROJECT_UPDATE: 'CIT_PROJECT_UPDATE',
  PROJECT_DELETE: 'CIT_PROJECT_DELETE',
  PROJECT_GET_CITATIONS: 'CIT_PROJECT_GET_CITATIONS',
  PROJECT_COUNT_CITATIONS: 'CIT_PROJECT_COUNT_CITATIONS',
  PROJECT_GET_ANNOTATIONS: 'CIT_PROJECT_GET_ANNOTATIONS',
  PROJECT_GET_ALL_RESOURCES: 'CIT_PROJECT_GET_ALL_RESOURCES',

  // Migration (first run after the canonical-store upgrade)
  MIGRATE_GET_STATUS: 'CIT_MIGRATE_GET_STATUS',
  MIGRATE_START_FRESH: 'CIT_MIGRATE_START_FRESH',
  MIGRATE_BEST_EFFORT: 'CIT_MIGRATE_BEST_EFFORT',
});
