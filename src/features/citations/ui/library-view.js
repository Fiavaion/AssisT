/**
 * Library View Component
 *
 * The shell that composes the citation library: a toolbar (search input, "New citation"
 * button, style switcher) over a diffed, incrementally-reconciled citation list. Subscribes
 * to a citation store and re-renders on every state change.
 *
 * Public API:
 *   createLibraryView(options) -> { el, destroy() }
 *
 * Design principles:
 *   - Composes already-built, already-tested components; never re-implements their logic.
 *   - The search input is wired with the native `input` event (text field — not a button).
 *     All other interactive elements use attachAccessibleHandler (mousedown-first, race-safe).
 *   - Style feedback loop prevention: the store subscriber calls switcher.setStyle() which is
 *     programmatic and does NOT fire onChange; onChange -> store.setStyle() -> emit -> setStyle()
 *     is therefore a one-shot path, not a cycle.
 *   - The search input value is only overwritten from snapshot.filter when it differs AND the
 *     input is not the active element, so a typing user is never interrupted.
 *   - All user-derived strings reach the DOM through child component textContent paths — this
 *     shell never uses innerHTML with data.
 *   - aria-busy on el reflects snapshot.loading without touching any other DOM content.
 *   - No dead code; no TODOs. ES modules.
 */

import { attachAccessibleHandler } from '../../../utils/event-handlers.js';
import { injectCitationStyles } from './citation-styles.js';
import { createCitationList } from './citation-list.js';
import { createStyleSwitcher } from './style-switcher.js';

// ── Public factory ────────────────────────────────────────────────────────────

/**
 * Create the library view shell.
 *
 * @param {Object} [options]
 * @param {Object} options.store             - citation store instance (already init'd by caller)
 * @param {Function} [options.onEditCitation]   - called with citation when Edit is activated
 * @param {Function} [options.onNewCitation]    - called when "New citation" is activated
 * @param {Function} [options.onInsertCitation] - called with citation when Insert is activated
 * @param {Object} [options.sentinel]           - AI Claim Sentinel orchestrator (createCitationSentinel()).
 *                                                Injected ONLY when AI is enabled; when absent, cards
 *                                                render no sentinel badge (no-stub guarantee, AI off).
 * @param {Object} [options.analyser]            - AI source analyser { analyse(citation) }. Injected
 *                                                ONLY when AI is available; when absent, cards render
 *                                                no "Analyse with AI" affordance.
 * @returns {{ el: HTMLDivElement, destroy: Function }}
 */
export function createLibraryView(options = {}) {
  const { store, onEditCitation, onNewCitation, onInsertCitation, sentinel, analyser } = options;

  // ── Inject shared stylesheet (idempotent) ─────────────────────────────────

  injectCitationStyles();

  // ── Build the shell element ───────────────────────────────────────────────

  const el = document.createElement('div');
  el.className = 'assist-cite-root assist-cite-library';

  // ── Build the toolbar ─────────────────────────────────────────────────────

  const toolbar = document.createElement('div');
  toolbar.className = 'assist-cite-toolbar';

  // Search input — text field: use the native 'input' event, not attachAccessibleHandler.
  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'assist-cite-toolbar__search';
  searchInput.setAttribute('aria-label', 'Search your citations');
  searchInput.placeholder = 'Search citations…';

  // Track focus state explicitly to guard mid-typing input from being overwritten.
  let searchFocused = false;
  const searchFocusHandler = () => {
    searchFocused = true;
  };
  const searchBlurHandler = () => {
    searchFocused = false;
  };
  searchInput.addEventListener('focus', searchFocusHandler);
  searchInput.addEventListener('blur', searchBlurHandler);

  const searchInputHandler = e => {
    store.setFilter(e.target.value);
  };
  searchInput.addEventListener('input', searchInputHandler);

  // "New citation" button — button: use attachAccessibleHandler.
  const newBtn = document.createElement('button');
  newBtn.type = 'button';
  newBtn.className = 'assist-cite-btn assist-cite-btn--primary';
  newBtn.textContent = 'New citation';

  const newBtnCleanup = attachAccessibleHandler(newBtn, 'New citation', () => {
    if (typeof onNewCitation === 'function') {
      onNewCitation();
    }
  });

  // Style switcher — mount its el into the toolbar.
  const initialStyle = store.getState().style;
  const switcher = createStyleSwitcher({
    style: initialStyle,
    citation: null,
    onChange: id => store.setStyle(id),
  });

  toolbar.appendChild(searchInput);
  toolbar.appendChild(newBtn);
  toolbar.appendChild(switcher.el);

  el.appendChild(toolbar);

  // ── Build the citation list ───────────────────────────────────────────────

  const list = createCitationList({
    style: initialStyle,
    // Threaded to every card so the Claim Sentinel badge appears and verifies. When `sentinel`
    // is undefined (AI off), the card creates no badge — the deterministic UI is unaffected.
    sentinel,
    // Likewise threaded to every card so the "Analyse with AI" affordance appears. Undefined when
    // AI is unavailable, so the card creates no analyse button.
    analyser,
    onInsert: typeof onInsertCitation === 'function' ? onInsertCitation : undefined,
    onEdit: typeof onEditCitation === 'function' ? onEditCitation : undefined,
    onRemove: c => store.remove(c.id),
    emptyMessage: 'No saved citations yet. Capture a source to get started.',
  });

  el.appendChild(list.el);

  // ── Render function (called by the subscription and once at construction) ─

  /**
   * Sync the view to a state snapshot emitted by the store.
   * @param {Object} snapshot - from store.getState()
   */
  function render(snapshot) {
    // Reflect loading state without touching other DOM content.
    if (snapshot.loading) {
      el.setAttribute('aria-busy', 'true');
    } else {
      el.removeAttribute('aria-busy');
    }

    const visible = store.getVisibleCitations();

    // Update the diffed list and forward the current style so card references reformat.
    list.setCitations(visible, { style: snapshot.style });

    // Keep the radiogroup in sync when style changed outside this view (programmatic,
    // does NOT fire onChange — no feedback loop).
    switcher.setStyle(snapshot.style);

    // Give the switcher a representative citation for the live preview.
    switcher.setCitation(visible[0] || null);

    // Only overwrite the search input when it is NOT focused and the value has actually drifted.
    // This prevents clobbering mid-typing user input when the store emits for unrelated reasons.
    // Uses an explicit focus flag (set by focus/blur listeners) rather than document.activeElement
    // to ensure reliability in both browsers and jsdom.
    if (!searchFocused && searchInput.value !== snapshot.filter) {
      searchInput.value = snapshot.filter;
    }
  }

  // ── Initial render (before the first emit) ───────────────────────────────

  render(store.getState());

  // ── Subscribe for subsequent changes ──────────────────────────────────────

  const unsubscribe = store.subscribe(render);

  // ── destroy ───────────────────────────────────────────────────────────────

  /**
   * Unsubscribe from the store and tear down all child components.
   * The el is left in place for the caller to remove.
   */
  function destroy() {
    unsubscribe();
    searchInput.removeEventListener('input', searchInputHandler);
    searchInput.removeEventListener('focus', searchFocusHandler);
    searchInput.removeEventListener('blur', searchBlurHandler);
    newBtnCleanup();
    list.destroy();
    switcher.destroy();
  }

  // ── Public interface ──────────────────────────────────────────────────────

  return { el, destroy };
}
