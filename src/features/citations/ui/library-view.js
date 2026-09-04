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
import { showInfoTray } from '../../../utils/action-tray.js';
import { TRASH_RETENTION_DAYS } from '../../../config/citation-messages.js';

// ── Public factory ────────────────────────────────────────────────────────────

/**
 * Create the library view shell.
 *
 * @param {Object} [options]
 * @param {Object} options.store             - citation store instance (already init'd by caller)
 * @param {Function} [options.onEditCitation]   - called with citation when Edit is activated
 * @param {Function} [options.onNewCitation]    - called when "New citation" is activated
 * @param {Function} [options.onInsertCitation] - called with citation when Insert is activated
 * @param {Function} [options.onAssignProject] - called with (citation, projectId) when a card's
 *                                                collection picker is used; when absent, cards draw
 *                                                no picker
 * @param {Object} [options.sentinel]           - AI Claim Sentinel orchestrator (createCitationSentinel()).
 *                                                Injected ONLY when AI is enabled; when absent, cards
 *                                                render no sentinel badge (no-stub guarantee, AI off).
 * @param {Object} [options.analyser]            - AI source analyser { analyse(citation) }. Injected
 *                                                ONLY when AI is available; when absent, cards render
 *                                                no "Analyse with AI" affordance.
 * @returns {{ el: HTMLDivElement, destroy: Function }}
 */
export function createLibraryView(options = {}) {
  const {
    store,
    onEditCitation,
    onNewCitation,
    onInsertCitation,
    onCopyInText,
    onCopyQuote,
    onAssignProject,
    sentinel,
    analyser,
  } = options;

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

  // Sort control — view-local (presentation order, not stored state).
  let sortMode = 'newest';
  const sortLabel = document.createElement('label');
  sortLabel.className = 'assist-cite-toolbar__sort';
  const sortText = document.createElement('span');
  sortText.textContent = 'Sort ';
  const sortSelect = document.createElement('select');
  sortSelect.className = 'assist-cite-btn';
  sortSelect.setAttribute('aria-label', 'Sort citations by');
  for (const [value, label] of [
    ['newest', 'Newest first'],
    ['title', 'Title A–Z'],
    ['author', 'Author A–Z'],
    ['year', 'Year (newest)'],
  ]) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    sortSelect.appendChild(opt);
  }
  const sortHandler = () => {
    sortMode = sortSelect.value;
    render(store.getState());
  };
  sortSelect.addEventListener('change', sortHandler);
  sortLabel.appendChild(sortText);
  sortLabel.appendChild(sortSelect);

  toolbar.appendChild(searchInput);
  toolbar.appendChild(newBtn);
  toolbar.appendChild(sortLabel);
  toolbar.appendChild(switcher.el);

  el.appendChild(toolbar);

  // ── The trash panel ───────────────────────────────────────────────────────
  // Shown instead of the toolbar when the student is looking at what they have removed. It says
  // out loud how long the trash keeps things, because that promise is the whole reason Remove is
  // safe to press.

  const trashPanel = document.createElement('div');
  trashPanel.className = 'assist-cite-trash';
  trashPanel.hidden = true;

  const trashHeading = document.createElement('h2');
  trashHeading.className = 'assist-cite-trash__heading';
  trashHeading.textContent = 'Recently removed';
  trashPanel.appendChild(trashHeading);

  const trashNote = document.createElement('p');
  trashNote.className = 'assist-cite-trash__note';
  trashNote.textContent =
    `Citations you remove wait here for ${TRASH_RETENTION_DAYS} days, then they are deleted ` +
    'permanently. Restore anything you still need.';
  trashPanel.appendChild(trashNote);

  const trashActions = document.createElement('div');
  trashActions.className = 'assist-cite-trash__actions';

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'assist-cite-btn assist-cite-btn--primary assist-cite-trash__back';
  backBtn.textContent = 'Back to your library';
  const backBtnCleanup = attachAccessibleHandler(backBtn, 'Back to your library', () =>
    store.setView('library')
  );
  trashActions.appendChild(backBtn);

  const emptyTrashBtn = document.createElement('button');
  emptyTrashBtn.type = 'button';
  emptyTrashBtn.className = 'assist-cite-btn assist-cite-btn--ghost assist-cite-trash__empty';
  emptyTrashBtn.textContent = 'Empty trash';
  const emptyTrashCleanup = attachAccessibleHandler(emptyTrashBtn, 'Empty trash', () =>
    emptyTrashWithConfirm()
  );
  trashActions.appendChild(emptyTrashBtn);

  trashPanel.appendChild(trashActions);
  el.appendChild(trashPanel);

  /** Order the visible citations for display. 'newest' preserves store order (createdAt desc). */
  function sortCitations(citations) {
    const arr = [...citations];
    const familyOf = c => {
      const first = (c.authors && c.authors[0]) || '';
      // Sort by the trailing word when names are "Given Family"; good enough for display order.
      return String(first).trim().split(/\s+/).pop().toLowerCase();
    };
    const yearOf = c => {
      const m = String(c.publicationDate || '').match(/\d{4}/);
      return m ? Number(m[0]) : -Infinity;
    };
    if (sortMode === 'title') {
      arr.sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
    } else if (sortMode === 'author') {
      arr.sort((a, b) => familyOf(a).localeCompare(familyOf(b)));
    } else if (sortMode === 'year') {
      arr.sort((a, b) => yearOf(b) - yearOf(a));
    }
    return arr;
  }

  // ── Build the citation list ───────────────────────────────────────────────

  const list = createCitationList({
    style: initialStyle,
    projects: store.getState().projects,
    emptyMessage: 'No saved citations yet. Capture a source to get started.',
  });

  /**
   * The card callbacks for the library. Every key is spelled out here and in the trash bundle
   * below, including the ones that should be off: the list MERGES the options each render passes
   * it, so a key left out would keep whatever the other view set — which is how a citation in the
   * trash would end up with a working Edit button.
   */
  const libraryCardOptions = {
    // Threaded to every card so the Claim Sentinel badge appears and verifies. When `sentinel`
    // is undefined (AI off), the card creates no badge — the deterministic UI is unaffected.
    sentinel,
    // Likewise threaded to every card so the "Analyse with AI" affordance appears. Undefined when
    // AI is unavailable, so the card creates no analyse button.
    analyser,
    onInsert: typeof onInsertCitation === 'function' ? onInsertCitation : undefined,
    onCopyInText: typeof onCopyInText === 'function' ? onCopyInText : undefined,
    onCopyQuote: typeof onCopyQuote === 'function' ? onCopyQuote : undefined,
    onEdit: typeof onEditCitation === 'function' ? onEditCitation : undefined,
    onAssignProject: typeof onAssignProject === 'function' ? onAssignProject : undefined,
    onRemove: c => removeWithUndo(c),
    onRestore: undefined,
    onPurge: undefined,
  };

  /**
   * The card callbacks for the trash. A removed citation offers exactly two things — back into the
   * library, or gone for good. Everything else is off: it must not be editable (a student would be
   * editing something they cannot see) and it must not be copyable (a citation in the trash has no
   * business landing in an essay), and with no analyser or sentinel it costs nothing to display.
   */
  const trashCardOptions = {
    sentinel: undefined,
    analyser: undefined,
    onInsert: undefined,
    onCopyInText: undefined,
    onCopyQuote: undefined,
    onEdit: undefined,
    onAssignProject: undefined,
    onRemove: undefined,
    onRestore: c => restoreFromTrash(c),
    onPurge: c => purgeWithConfirm(c),
  };

  /**
   * Move focus off a card that is about to be destroyed, onto its neighbour — otherwise it lands
   * on <body> and a keyboard user loses their place in the list.
   * @param {HTMLElement} fallback - where to go when there is no neighbour
   */
  function relocateFocusFromCard(fallback) {
    const activeCard =
      document.activeElement && document.activeElement.closest
        ? document.activeElement.closest('.assist-cite-card')
        : null;
    if (!activeCard) {
      return;
    }
    const next =
      (activeCard.nextElementSibling && activeCard.nextElementSibling.querySelector('button')) ||
      (activeCard.previousElementSibling &&
        activeCard.previousElementSibling.querySelector('button')) ||
      fallback;
    if (next && typeof next.focus === 'function') {
      next.focus();
    }
  }

  /** A title short enough for a tray message. */
  function shortTitleOf(citation) {
    const title = String((citation && citation.title) || 'citation');
    return title.length > 40 ? `${title.slice(0, 40)}…` : title;
  }

  /**
   * Remove a citation the undo-first way (SC 3.3.4 — safety net is undo, not a confirm nag):
   * focus is relocated BEFORE the card is destroyed (never dropped on <body>), the removal is
   * announced via the tray's live region, and one click/keypress brings the citation back.
   *
   * The tray is the FAST path, not the safety net. `store.remove` is a soft delete: the citation
   * is in the trash whether or not this tray survives, and the trash view can restore it for the
   * next 30 days. That matters because the tray is a singleton — removing a second citation
   * replaces this one and discards its pending Undo — and before the trash existed that silently
   * made the first removal permanent.
   * @param {Object} citation
   */
  async function removeWithUndo(citation) {
    const snapshot = { ...citation };
    await store.remove(citation.id);
    relocateFocusFromCard(searchInput);
    showInfoTray({
      message: `Removed “${shortTitleOf(snapshot)}”`,
      actionLabel: 'Undo',
      onAction: () => store.restore(snapshot.id),
      duration: 8000,
    });
  }

  /**
   * Put a removed citation back into the library, and say so — the card vanishing from the trash
   * is not, on its own, feedback a screen-reader user receives.
   * @param {Object} citation
   */
  async function restoreFromTrash(citation) {
    const snapshot = { ...citation };
    await store.restore(citation.id);
    relocateFocusFromCard(backBtn);
    showInfoTray({
      message: `Restored “${shortTitleOf(snapshot)}” to your library`,
      duration: 3000,
    });
  }

  /**
   * Destroy one removed citation. This is irreversible, so it asks first — the trash is the safety
   * net for Remove, and nothing sits behind this.
   * @param {Object} citation
   */
  async function purgeWithConfirm(citation) {
    const confirmed = window.confirm(
      `Delete “${shortTitleOf(citation)}” permanently? This cannot be undone.`
    );
    if (!confirmed) {
      return;
    }
    await store.purge(citation.id);
    relocateFocusFromCard(backBtn);
    showInfoTray({ message: `Deleted “${shortTitleOf(citation)}” permanently`, duration: 3000 });
  }

  /** Destroy everything in the trash, after asking. */
  async function emptyTrashWithConfirm() {
    const count = (store.getState().trashed || []).length;
    if (count === 0) {
      return;
    }
    const confirmed = window.confirm(
      `Delete ${count} removed citation${count === 1 ? '' : 's'} permanently? This cannot be undone.`
    );
    if (!confirmed) {
      return;
    }
    const purged = await store.emptyTrash();
    backBtn.focus();
    showInfoTray({
      message: `Deleted ${purged} citation${purged === 1 ? '' : 's'} permanently`,
      duration: 3000,
    });
  }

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

    // The trash replaces the toolbar with its own panel: searching, sorting and styling belong to
    // the library, and a removed citation is not being cited.
    const inTrash = snapshot.view === 'trash';
    toolbar.hidden = inTrash;
    trashPanel.hidden = !inTrash;

    if (inTrash) {
      const trashed = snapshot.trashed || [];
      emptyTrashBtn.disabled = trashed.length === 0;
      list.setCitations(trashed, {
        ...trashCardOptions,
        style: snapshot.style,
        projects: [],
        emptyMessage:
          'Nothing in Recently removed. Citations you remove from your library wait here ' +
          `for ${TRASH_RETENTION_DAYS} days.`,
      });
      return;
    }

    const visible = sortCitations(store.getVisibleCitations());

    // Update the diffed list and forward the current style so card references reformat. The empty
    // message is search-aware: "no matches" while filtering must never read as "library is empty".
    list.setCitations(visible, {
      ...libraryCardOptions,
      style: snapshot.style,
      // Cards need the current collections so a newly created one is immediately pickable.
      projects: snapshot.projects,
      emptyMessage: snapshot.filter
        ? `No matches for “${snapshot.filter}”. Clear the search to see all your citations.`
        : 'No saved citations yet. Capture a source to get started.',
    });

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
    sortSelect.removeEventListener('change', sortHandler);
    newBtnCleanup();
    backBtnCleanup();
    emptyTrashCleanup();
    list.destroy();
    switcher.destroy();
  }

  // ── Public interface ──────────────────────────────────────────────────────

  return { el, destroy };
}
