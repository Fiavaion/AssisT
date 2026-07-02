/**
 * Citation store — the single state container for the citation UI.
 *
 * Holds the loaded citations/projects plus view state (text filter, active project, style) and is
 * the only thing the UI components read from or mutate through. It wraps CitationStorage so no
 * component touches IndexedDB directly, and it refreshes when citations change in this realm (the
 * popup's own edits) or in another (a content-script save, seen via the `citationIndex` projection).
 *
 * State / render separation: components call `getState()` and `subscribe(fn)`; they never read
 * storage. Cross-context wiring is guarded so the store also works where `chrome.storage.onChanged`
 * is unavailable (tests, restricted pages).
 */

import {
  CitationStorageRPC as CitationStorage,
  ProjectStorageRPC as ProjectStorage,
} from './citation-rpc.js';
import { normalizeCitation } from './citation-types.js';
import { INDEX_KEY } from './citation-index.js';

/** chrome.storage.local key persisting the chosen citation style across sessions and surfaces. */
export const STYLE_KEY = 'citationStyle';

/**
 * Create an isolated citation store instance.
 * @returns {Object} store API
 */
export function createCitationStore() {
  const state = {
    citations: [],
    projects: [],
    filter: '',
    activeProjectId: null,
    style: 'harvard',
    loading: false,
  };

  const listeners = new Set();
  let storageChangedHandler = null;

  function getState() {
    return {
      ...state,
      citations: [...state.citations],
      projects: [...state.projects],
    };
  }

  function emit() {
    const snapshot = getState();
    for (const fn of listeners) {
      try {
        fn(snapshot);
      } catch (error) {
        console.error('[citation-store] subscriber failed:', error);
      }
    }
  }

  /**
   * Subscribe to state changes.
   * @param {(state: Object) => void} fn
   * @returns {() => void} unsubscribe
   */
  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  // Coalescing reload — concurrent refresh() calls collapse into at most one trailing reload, so
  // an own-edit plus its echoing onChanged event don't stampede the database.
  let _refreshing = false;
  let _again = false;
  async function refresh() {
    if (_refreshing) {
      _again = true;
      return;
    }
    _refreshing = true;
    try {
      do {
        _again = false;
        const [citations, projects] = await Promise.all([
          CitationStorage.getAll(),
          ProjectStorage.getAll(),
        ]);
        state.citations = citations.map(normalizeCitation);
        state.projects = projects;
      } while (_again);
    } finally {
      _refreshing = false;
    }
    emit();
  }

  /** Load initial data and start listening for cross-context changes. */
  async function init() {
    state.loading = true;
    emit();
    await refresh();
    state.loading = false;

    // Restore the student's chosen citation style — their department's style is a per-course
    // fact, not a per-session choice; resetting to Harvard each open was silently wrong for
    // every APA/MLA student.
    try {
      const stored = await chrome.storage.local.get(STYLE_KEY);
      if (typeof stored?.[STYLE_KEY] === 'string' && stored[STYLE_KEY]) {
        state.style = stored[STYLE_KEY];
      }
    } catch {
      // Storage unavailable — keep the default.
    }

    if (chrome?.storage?.onChanged?.addListener) {
      storageChangedHandler = (changes, area) => {
        if (area === 'local' && changes[INDEX_KEY]) {
          refresh();
        }
      };
      chrome.storage.onChanged.addListener(storageChangedHandler);
    }
    emit();
  }

  /** Tear down listeners. */
  function destroy() {
    if (storageChangedHandler && chrome?.storage?.onChanged?.removeListener) {
      chrome.storage.onChanged.removeListener(storageChangedHandler);
    }
    storageChangedHandler = null;
    listeners.clear();
  }

  // ─── Intents (the only write path the UI uses) ────────────────────────────
  async function add(data) {
    const id = await CitationStorage.add(data);
    await refresh();
    return id;
  }
  async function update(id, updates) {
    await CitationStorage.update(id, updates);
    await refresh();
  }
  async function remove(id) {
    await CitationStorage.delete(id);
    await refresh();
  }
  function setFilter(query) {
    state.filter = String(query || '');
    emit();
  }
  function setActiveProject(projectId) {
    state.activeProjectId = projectId ?? null;
    emit();
  }
  function setStyle(style) {
    state.style = style;
    try {
      chrome?.storage?.local?.set?.({ [STYLE_KEY]: style });
    } catch {
      // Best-effort persistence — the in-memory state is already correct.
    }
    emit();
  }

  /**
   * The citations visible under the current project + text filter. Filters the already-loaded
   * in-memory list (instant, no DB round-trip) by token-prefix-free substring across the visible
   * fields — the deep index-backed search lives in CitationStorage.search for library-wide queries.
   * @returns {Array}
   */
  function getVisibleCitations() {
    let list = state.citations;
    if (state.activeProjectId) {
      list = list.filter(c => c.projectId === state.activeProjectId);
    }
    const f = state.filter.trim().toLowerCase();
    if (f) {
      const tokens = f.split(/\s+/).filter(Boolean);
      list = list.filter(c => {
        const hay =
          `${c.title} ${(c.authors || []).join(' ')} ${c.siteName} ${c.publisher} ${(c.tags || []).join(' ')}`.toLowerCase();
        return tokens.every(t => hay.includes(t));
      });
    }
    return list;
  }

  return {
    init,
    destroy,
    subscribe,
    getState,
    refresh,
    add,
    update,
    remove,
    setFilter,
    setActiveProject,
    setStyle,
    getVisibleCitations,
  };
}

export default { createCitationStore };
