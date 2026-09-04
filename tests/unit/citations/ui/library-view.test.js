/**
 * @jest-environment jsdom
 *
 * Unit tests for ui/library-view.js — createLibraryView().
 *
 * Uses a FAKE store that implements the full store contract:
 *   - subscribe(fn) stores the fn and returns an unsubscribe; tracks whether it was called.
 *   - getState() returns controllable data.
 *   - getVisibleCitations() returns a controllable array.
 *   - setFilter / setStyle update internal state and invoke the stored subscriber so we can
 *     assert re-render behaviour.
 *   - remove is a jest.fn() returning a resolved Promise.
 */

import { createLibraryView } from '../../../../src/features/citations/ui/library-view.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

function makeCitation(id, title = `Citation ${id}`) {
  return {
    id,
    type: 'journal',
    title,
    authors: ['Smith, Jane'],
    publicationDate: '2022',
    url: `https://example.com/${id}`,
    accessDate: '2024-01-01',
    siteName: 'Example',
    publisher: 'Publisher Co',
    journal: 'Test Journal',
    // DOI-bearing so the sentinel badge (DOI-gated) mounts for these fixtures.
    doi: `10.1000/${id}`,
  };
}

const CITE_A = makeCitation('a', 'Alpha Source');
const CITE_B = makeCitation('b', 'Beta Source');
const CITE_C = makeCitation('c', 'Gamma Source');

// ── Fake store factory ────────────────────────────────────────────────────────

/**
 * Build a fake citation store implementing the contract expected by createLibraryView.
 *
 * @param {Object} [initial]
 * @param {Array}  [initial.citations=[]]
 * @param {Array}  [initial.visibleCitations=[]] - what getVisibleCitations() returns
 * @param {string} [initial.style='harvard']
 * @param {string} [initial.filter='']
 * @param {boolean} [initial.loading=false]
 */
function makeFakeStore({
  citations = [],
  visibleCitations = citations,
  style = 'harvard',
  filter = '',
  loading = false,
} = {}) {
  let _subscriber = null;
  let _state = { citations, projects: [], filter, activeProjectId: null, style, loading };
  let _visible = visibleCitations;

  function _emit() {
    if (_subscriber) {
      _subscriber(store.getState());
    }
  }

  const store = {
    subscribe: jest.fn(fn => {
      _subscriber = fn;
      return () => {
        _subscriber = null;
      };
    }),
    getState: jest.fn(() => ({ ..._state })),
    getVisibleCitations: jest.fn(() => [..._visible]),
    setFilter: jest.fn(query => {
      _state.filter = String(query || '');
      _emit();
    }),
    setStyle: jest.fn(id => {
      _state.style = id;
      _emit();
    }),
    remove: jest.fn(() => Promise.resolve()),

    // Test-only helpers — not part of the real store contract.
    _setVisibleCitations(list) {
      _visible = list;
    },
    _setState(partial) {
      _state = { ..._state, ...partial };
    },
    _emit,
  };

  return store;
}

// ── Helper: fire a mousedown event ────────────────────────────────────────────

function mousedown(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

// ── Structure ─────────────────────────────────────────────────────────────────

describe('createLibraryView() — structure', () => {
  test('returns el and destroy', () => {
    const store = makeFakeStore();
    const view = createLibraryView({ store });

    expect(view.el).toBeInstanceOf(HTMLElement);
    expect(typeof view.destroy).toBe('function');
  });

  test('el has classes assist-cite-root and assist-cite-library', () => {
    const store = makeFakeStore();
    const { el } = createLibraryView({ store });

    expect(el.classList.contains('assist-cite-root')).toBe(true);
    expect(el.classList.contains('assist-cite-library')).toBe(true);
  });

  test('renders a search input with the correct type and aria-label', () => {
    const store = makeFakeStore();
    const { el } = createLibraryView({ store });

    const input = el.querySelector('input[type="search"]');
    expect(input).not.toBeNull();
    expect(input.getAttribute('aria-label')).toBe('Search your citations');
  });

  test('renders a "New citation" primary button', () => {
    const store = makeFakeStore();
    const { el } = createLibraryView({ store });

    const btn = el.querySelector('button.assist-cite-btn--primary');
    expect(btn).not.toBeNull();
    expect(btn.textContent).toBe('New citation');
  });

  test('renders the style switcher radiogroup', () => {
    const store = makeFakeStore();
    const { el } = createLibraryView({ store });

    const radiogroup = el.querySelector('[role="radiogroup"]');
    expect(radiogroup).not.toBeNull();
  });

  test('renders one card per visible citation on initial mount', () => {
    const store = makeFakeStore({ citations: [CITE_A, CITE_B], visibleCitations: [CITE_A, CITE_B] });
    const { el } = createLibraryView({ store });

    const cards = el.querySelectorAll('.assist-cite-card');
    expect(cards.length).toBe(2);
  });
});

// ── Toolbar interactions ───────────────────────────────────────────────────────

describe('createLibraryView() — toolbar interactions', () => {
  test('typing in the search box calls store.setFilter with the input value', () => {
    const store = makeFakeStore();
    const { el } = createLibraryView({ store });

    const input = el.querySelector('input[type="search"]');
    input.value = 'Smith';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    expect(store.setFilter).toHaveBeenCalledWith('Smith');
  });

  test('activating "New citation" (mousedown) calls onNewCitation', () => {
    const onNewCitation = jest.fn();
    const store = makeFakeStore();
    const { el } = createLibraryView({ store, onNewCitation });

    const btn = el.querySelector('button.assist-cite-btn--primary');
    mousedown(btn);

    expect(onNewCitation).toHaveBeenCalledTimes(1);
  });

  test('"New citation" does not throw when onNewCitation is not provided', () => {
    const store = makeFakeStore();
    const { el } = createLibraryView({ store });

    const btn = el.querySelector('button.assist-cite-btn--primary');
    expect(() => mousedown(btn)).not.toThrow();
  });
});

// ── Card callbacks ────────────────────────────────────────────────────────────

describe('createLibraryView() — card callbacks', () => {
  test('card Insert (mousedown) calls onInsertCitation with the citation', () => {
    const onInsertCitation = jest.fn();
    const store = makeFakeStore({ citations: [CITE_A], visibleCitations: [CITE_A] });
    const { el } = createLibraryView({ store, onInsertCitation });

    const insertBtn = el.querySelector('.assist-cite-card__actions button.assist-cite-btn--primary');
    expect(insertBtn).not.toBeNull();
    mousedown(insertBtn);

    expect(onInsertCitation).toHaveBeenCalledTimes(1);
    // The first argument should be the citation object (title check is enough).
    expect(onInsertCitation.mock.calls[0][0].title).toBe('Alpha Source');
  });

  test('card Remove (mousedown) calls store.remove with the citation id', () => {
    const store = makeFakeStore({ citations: [CITE_B], visibleCitations: [CITE_B] });
    const { el } = createLibraryView({ store });

    // Remove button is the ghost button on the card.
    const removeBtn = el.querySelector('.assist-cite-card__actions .assist-cite-btn--ghost');
    expect(removeBtn).not.toBeNull();
    mousedown(removeBtn);

    expect(store.remove).toHaveBeenCalledWith(CITE_B.id);
  });
});

// ── Subscription / re-render ──────────────────────────────────────────────────

describe('createLibraryView() — subscription / re-render', () => {
  test('store.subscribe is called exactly once during construction', () => {
    const store = makeFakeStore();
    createLibraryView({ store });

    expect(store.subscribe).toHaveBeenCalledTimes(1);
  });

  test('when the store emits a filtered-down list, the rendered card count updates', () => {
    const store = makeFakeStore({ citations: [CITE_A, CITE_B, CITE_C], visibleCitations: [CITE_A, CITE_B, CITE_C] });
    const { el } = createLibraryView({ store });

    expect(el.querySelectorAll('.assist-cite-card').length).toBe(3);

    // Filter to one result.
    store._setVisibleCitations([CITE_A]);
    store._emit();

    expect(el.querySelectorAll('.assist-cite-card').length).toBe(1);
  });

  test('surviving card node identity is preserved across a filter update', () => {
    const store = makeFakeStore({ citations: [CITE_A, CITE_B], visibleCitations: [CITE_A, CITE_B] });
    const { el } = createLibraryView({ store });

    const cards = el.querySelectorAll('.assist-cite-card');
    const nodeA = cards[0];
    const nodeB = cards[1];

    // Filter out B.
    store._setVisibleCitations([CITE_A]);
    store._emit();

    const remainingCards = el.querySelectorAll('.assist-cite-card');
    expect(remainingCards.length).toBe(1);
    // A's node must be the EXACT same object — no rebuild.
    expect(remainingCards[0]).toBe(nodeA);
    // B's node must no longer be in the DOM.
    expect(el.contains(nodeB)).toBe(false);
  });

  test('a snapshot with loading=true sets aria-busy on el', () => {
    const store = makeFakeStore({ loading: false });
    const { el } = createLibraryView({ store });

    expect(el.getAttribute('aria-busy')).toBeNull();

    store._setState({ loading: true });
    store._emit();

    expect(el.getAttribute('aria-busy')).toBe('true');
  });

  test('a snapshot with loading=false removes aria-busy from el', () => {
    const store = makeFakeStore({ loading: true });
    const { el } = createLibraryView({ store });

    expect(el.getAttribute('aria-busy')).toBe('true');

    store._setState({ loading: false });
    store._emit();

    expect(el.getAttribute('aria-busy')).toBeNull();
  });

  test('changing snapshot.style updates the radiogroup selection without triggering a store.setStyle call', () => {
    const store = makeFakeStore({ style: 'harvard' });
    const { el } = createLibraryView({ store });

    // The initial render calls setStyle 0 times (it was called in construction via switcher.setStyle
    // only; onChange is NOT fired by setStyle).
    store.setStyle.mockClear();

    // Emit a snapshot with a new style (simulates another context changing style).
    store._setState({ style: 'apa7' });
    store._emit();

    // The radiogroup should reflect apa7.
    const apa7btn = el.querySelector('[data-style="apa7"]');
    expect(apa7btn).not.toBeNull();
    expect(apa7btn.getAttribute('aria-checked')).toBe('true');

    // store.setStyle must NOT have been called by the view itself (no feedback loop).
    expect(store.setStyle).not.toHaveBeenCalled();
  });

  test('search input value is not overwritten while the input is focused', () => {
    const store = makeFakeStore({ filter: '' });
    const { el } = createLibraryView({ store });

    const input = el.querySelector('input[type="search"]');

    // Trigger the focus listener explicitly (mirrors what the browser fires on input.focus()).
    input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
    input.value = 'partial query';

    // Store emits with a different filter (e.g. from another event).
    store._setState({ filter: 'something else' });
    store._emit();

    // The typing user's value must be preserved because the input is focused.
    expect(input.value).toBe('partial query');
  });

  test('search input value IS updated when input is not focused and filter changed', () => {
    const store = makeFakeStore({ filter: '' });
    const { el } = createLibraryView({ store });

    const input = el.querySelector('input[type="search"]');
    // Ensure input is not focused.
    if (document.activeElement === input) {
      input.blur();
    }
    expect(document.activeElement).not.toBe(input);

    store._setState({ filter: 'remote query' });
    store._emit();

    expect(input.value).toBe('remote query');
  });
});

// ── Sentinel wiring (M7.5) ──────────────────────────────────────────────────────

describe('createLibraryView() — AI Claim Sentinel wiring', () => {
  /** A fake sentinel orchestrator matching the createCitationSentinel() contract. */
  function fakeSentinel() {
    return {
      verify: jest.fn(() => Promise.resolve({ status: 'verified', details: {} })),
      getStatus: jest.fn(() => null),
      invalidate: jest.fn(),
    };
  }

  test('forwards options.sentinel to each card: verify is called once per visible citation', () => {
    const sentinel = fakeSentinel();
    const store = makeFakeStore({ citations: [CITE_A, CITE_B], visibleCitations: [CITE_A, CITE_B] });

    createLibraryView({ store, sentinel });

    expect(sentinel.verify).toHaveBeenCalledTimes(2);
  });

  test('renders a claim-sentinel badge on each card when a sentinel is provided', () => {
    const sentinel = fakeSentinel();
    const store = makeFakeStore({ citations: [CITE_A], visibleCitations: [CITE_A] });

    const { el } = createLibraryView({ store, sentinel });

    expect(el.querySelector('.assist-cite-sentinel')).not.toBeNull();
  });

  test('renders NO claim-sentinel badge when no sentinel is provided (AI off, no-stub guarantee)', () => {
    const store = makeFakeStore({ citations: [CITE_A], visibleCitations: [CITE_A] });

    const { el } = createLibraryView({ store });

    expect(el.querySelector('.assist-cite-sentinel')).toBeNull();
  });

  test('forwards options.analyser to cards: an "Analyse with AI" button appears on each card', () => {
    const analyser = { analyse: jest.fn(() => Promise.resolve({ available: true })) };
    const store = makeFakeStore({ citations: [CITE_A, CITE_B], visibleCitations: [CITE_A, CITE_B] });

    const { el } = createLibraryView({ store, analyser });

    const analyseButtons = [...el.querySelectorAll('.assist-cite-card button')].filter(b =>
      /Analyse/.test(b.textContent)
    );
    expect(analyseButtons).toHaveLength(2);
  });

  test('renders NO "Analyse with AI" button when no analyser is provided (AI off)', () => {
    const store = makeFakeStore({ citations: [CITE_A], visibleCitations: [CITE_A] });

    const { el } = createLibraryView({ store });

    const analyseButtons = [...el.querySelectorAll('.assist-cite-card button')].filter(b =>
      /Analyse/.test(b.textContent)
    );
    expect(analyseButtons).toHaveLength(0);
  });

  test('verifies a citation that first appears via a later store emit', () => {
    const sentinel = fakeSentinel();
    const store = makeFakeStore({ citations: [], visibleCitations: [] });

    createLibraryView({ store, sentinel });
    expect(sentinel.verify).not.toHaveBeenCalled();

    // A citation arrives after construction (e.g. a content-script save propagating in).
    store._setVisibleCitations([CITE_A]);
    store._emit();

    expect(sentinel.verify).toHaveBeenCalledTimes(1);
  });
});

// ── destroy() ─────────────────────────────────────────────────────────────────

describe('createLibraryView() — destroy()', () => {
  test('destroy() unsubscribes: a later emit does not change the DOM', () => {
    // Use a store that starts with one citation, then would expand to two after an emit.
    const store = makeFakeStore({ citations: [CITE_A], visibleCitations: [CITE_A] });
    const { destroy } = createLibraryView({ store });

    // After destroy(), the list component's destroy() also removes its own card nodes — that is
    // correct teardown. The invariant we are testing is that the SUBSCRIBER was removed so that
    // a later store emit (which would normally change the rendered content) has no effect.
    // We verify this by tracking whether store.getVisibleCitations is called after destroy().
    store.getVisibleCitations.mockClear();

    destroy();

    // Emit — if the subscriber was removed, getVisibleCitations must NOT be called.
    store._setVisibleCitations([CITE_A, CITE_B]);
    store._emit();

    expect(store.getVisibleCitations).not.toHaveBeenCalled();
  });

  test('destroy() does not throw when called on a freshly constructed view', () => {
    const store = makeFakeStore();
    const { destroy } = createLibraryView({ store });
    expect(() => destroy()).not.toThrow();
  });

  test('destroy() removes the search input listener: further input events do not call setFilter', () => {
    const store = makeFakeStore();
    const { el, destroy } = createLibraryView({ store });

    destroy();
    store.setFilter.mockClear();

    const input = el.querySelector('input[type="search"]');
    input.value = 'after destroy';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    expect(store.setFilter).not.toHaveBeenCalled();
  });
});

// ── The trash view ────────────────────────────────────────────────────────────

describe('createLibraryView() — the trash', () => {
  const TRASHED_A = { ...makeCitation('t1', 'Removed Alpha'), deletedAt: '2026-09-01T10:00:00Z' };
  const TRASHED_B = { ...makeCitation('t2', 'Removed Beta'), deletedAt: '2026-09-02T10:00:00Z' };

  /** A fake store that can switch between the library and the trash. */
  function makeTrashStore({ trashed = [TRASHED_A, TRASHED_B], view = 'trash' } = {}) {
    let _subscriber = null;
    const _state = {
      citations: [],
      projects: [],
      filter: '',
      activeProjectId: null,
      style: 'harvard',
      loading: false,
      trashed,
      view,
    };
    return {
      subscribe: jest.fn(fn => {
        _subscriber = fn;
        return () => {
          _subscriber = null;
        };
      }),
      getState: jest.fn(() => ({ ..._state })),
      getVisibleCitations: jest.fn(() => []),
      setFilter: jest.fn(),
      setStyle: jest.fn(),
      remove: jest.fn(() => Promise.resolve()),
      restore: jest.fn(() => Promise.resolve()),
      purge: jest.fn(() => Promise.resolve()),
      emptyTrash: jest.fn(() => Promise.resolve(2)),
      setView: jest.fn(next => {
        _state.view = next;
        if (_subscriber) {
          _subscriber({ ..._state });
        }
      }),
    };
  }

  function cardTitles(el) {
    return [...el.querySelectorAll('.assist-cite-card__title')].map(n => n.textContent);
  }

  function buttonNamed(el, label) {
    return [...el.querySelectorAll('button')].find(b => b.textContent === label);
  }

  test('lists the trashed citations instead of the library', () => {
    const { el } = createLibraryView({ store: makeTrashStore() });

    expect(cardTitles(el)).toEqual(['Removed Alpha', 'Removed Beta']);
  });

  test('hides the library toolbar and says how long the trash keeps things', () => {
    const { el } = createLibraryView({ store: makeTrashStore() });

    expect(el.querySelector('.assist-cite-toolbar').hidden).toBe(true);
    const note = el.querySelector('.assist-cite-trash__note');
    expect(note.textContent).toContain('30 days');
  });

  test('the library view shows the toolbar and no trash panel', () => {
    const { el } = createLibraryView({ store: makeTrashStore({ view: 'library' }) });

    expect(el.querySelector('.assist-cite-toolbar').hidden).toBe(false);
    expect(el.querySelector('.assist-cite-trash').hidden).toBe(true);
  });

  test('a trashed card offers Restore and Delete permanently, and nothing else', () => {
    const { el } = createLibraryView({
      store: makeTrashStore(),
      onEditCitation: jest.fn(),
      onInsertCitation: jest.fn(),
      onCopyInText: jest.fn(),
    });

    const card = el.querySelector('.assist-cite-card');
    const labels = [...card.querySelectorAll('.assist-cite-card__actions button')].map(
      b => b.textContent
    );
    expect(labels).toEqual(['Restore', 'Delete permanently']);
  });

  test('Restore asks the store to restore that citation', () => {
    const store = makeTrashStore();
    const { el } = createLibraryView({ store });

    mousedown(buttonNamed(el, 'Restore'));

    expect(store.restore).toHaveBeenCalledWith('t1');
  });

  test('Delete permanently confirms first, then purges', () => {
    const store = makeTrashStore();
    const { el } = createLibraryView({ store });
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);

    mousedown(buttonNamed(el, 'Delete permanently'));

    expect(confirmSpy).toHaveBeenCalled();
    expect(store.purge).toHaveBeenCalledWith('t1');
    confirmSpy.mockRestore();
  });

  test('Empty trash is the one action that asks before it destroys anything', () => {
    const store = makeTrashStore();
    const { el } = createLibraryView({ store });
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false);

    mousedown(el.querySelector('.assist-cite-trash__empty'));

    expect(confirmSpy).toHaveBeenCalled();
    expect(store.emptyTrash).not.toHaveBeenCalled();

    confirmSpy.mockReturnValue(true);
    mousedown(el.querySelector('.assist-cite-trash__empty'));
    expect(store.emptyTrash).toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  test('offers a way back to the library', () => {
    const store = makeTrashStore();
    const { el } = createLibraryView({ store });

    mousedown(el.querySelector('.assist-cite-trash__back'));

    expect(store.setView).toHaveBeenCalledWith('library');
  });

  test('an empty trash says so rather than looking broken', () => {
    const { el } = createLibraryView({ store: makeTrashStore({ trashed: [] }) });

    const empty = el.querySelector('.assist-cite-empty');
    expect(empty.hidden).toBe(false);
    expect(empty.textContent).toContain('Recently removed');
  });
});
