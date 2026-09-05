/**
 * @jest-environment jsdom
 *
 * The mind map page itself: the wiring nobody else owns.
 *
 * The panes have their own specs, so they are stubbed here. What is graded is the page's own
 * contract with them — the keyboard map, the find box, the live region, the options each pane is
 * handed, and the teardown that has to reach every one of them.
 *
 * The real `mindmap.html` body is used rather than a hand-written skeleton: an element renamed in
 * the markup and not in the wiring is exactly the defect this file should fail on.
 */

import fs from 'node:fs';
import path from 'node:path';

import { makeMap } from './pane-fixtures.js';

const PAGE = path.join(__dirname, '../../../../src/pages/mind-map');

/**
 * The handles and options every stubbed mount hands back, so a test can reach into the page's
 * collaborators. Plain methods, not `jest.fn`s: `resetMocks` would wipe a factory's implementation
 * before the test that needs it ever runs.
 */
const mockRegistry = {
  mounts: {},
  handles: {},
  maps: {},
  mapListeners: [],
  /** Which of the screen-taking panes is up; the page reads these to hold Alt+R back. */
  open: { ai: false, study: false, shortcuts: false },
  reset() {
    this.mounts = {};
    this.handles = {};
    this.maps = {};
    this.mapListeners = [];
    this.open = { ai: false, study: false, shortcuts: false };
  },
  mount(name, host, options, extra) {
    this.mounts[name] = { host, options };
    const handle = { destroy: jest.fn(), ...(extra || {}) };
    this.handles[name] = handle;
    return handle;
  },
  options(name) {
    return this.mounts[name].options;
  },
};

jest.mock('../../../../src/popup/theme.js', () => ({
  loadAndApplyTheme: async () => ({ theme: 'dark' }),
}));

jest.mock('../../../../src/utils/setting-writes.js', () => ({
  applySettingWrites: async () => {},
}));

jest.mock('../../../../src/features/flashcards/flashcards-store.js', () => ({
  saveCard: async () => ({ saved: true }),
}));

jest.mock('../../../../src/features/mindMap/mindmap-db.js', () => ({
  getMap: async id => mockRegistry.maps[id] || null,
  saveMap: async map => ({ ...map, updatedAt: 1700000000000 }),
  listMaps: async () => [],
  deleteMap: async () => {},
  onMapsChanged: listener => {
    mockRegistry.mapListeners.push(listener);
    return () => {};
  },
}));

jest.mock('../../../../src/pages/mind-map/autosave.js', () => ({
  createAutosave: options =>
    mockRegistry.mount('autosave', null, options, {
      markDirty: jest.fn(),
      saveNow: jest.fn(),
      isDirty: () => false,
    }),
}));

jest.mock('../../../../src/pages/mind-map/outline-pane.js', () => ({
  mountOutlinePane: (host, options) => mockRegistry.mount('outline', host, options),
}));

jest.mock('../../../../src/pages/mind-map/canvas-pane.js', () => ({
  mountCanvasPane: (host, options) =>
    mockRegistry.mount('canvas', host, options, {
      fitToView: jest.fn(),
      zoomTo: jest.fn(),
      getSvgElement: () => null,
    }),
}));

jest.mock('../../../../src/pages/mind-map/inspector.js', () => ({
  mountInspector: (host, options) => mockRegistry.mount('inspector', host, options),
}));

jest.mock('../../../../src/pages/mind-map/export-menu.js', () => ({
  mountExportMenu: (host, options) => mockRegistry.mount('export', host, options),
  parseImport: () => ({}),
}));

jest.mock('../../../../src/pages/mind-map/ai-panel.js', () => ({
  mountAiPanel: (host, options) =>
    mockRegistry.mount('ai', host, options, { isOpen: () => mockRegistry.open.ai }),
}));

jest.mock('../../../../src/pages/mind-map/read-aloud.js', () => ({
  mountReadAloud: (host, options) => mockRegistry.mount('read', host, options),
}));

jest.mock('../../../../src/pages/mind-map/study-mode.js', () => ({
  mountStudyMode: (host, options) =>
    mockRegistry.mount('study', host, options, {
      startWithQuestions: jest.fn(),
      isOpen: () => mockRegistry.open.study,
    }),
}));

jest.mock('../../../../src/pages/mind-map/library-view.js', () => ({
  mountLibraryView: (host, options) =>
    mockRegistry.mount('library', host, options, { refresh: jest.fn() }),
}));

jest.mock('../../../../src/pages/mind-map/shortcuts-dialog.js', () => ({
  mountShortcutsDialog: (host, options) =>
    mockRegistry.mount('shortcuts', host, options, {
      open: jest.fn(),
      close: jest.fn(),
      isOpen: () => mockRegistry.open.shortcuts,
    }),
}));

const html = fs.readFileSync(path.join(PAGE, 'mindmap.html'), 'utf8');
const BODY = html
  .slice(html.indexOf('<body>') + '<body>'.length, html.indexOf('</body>'))
  .replace(/<script[\s\S]*?<\/script>/g, '');

const el = id => document.getElementById(id);

/** Everything written into the live region, in order; '' clears are dropped. */
let spoken = [];

/** Watch the live region by its own setter, so two announcements in one tick still count as two. */
function watchLiveRegion() {
  const live = el('assist-mm-live');
  const descriptor = Object.getOwnPropertyDescriptor(window.Node.prototype, 'textContent');
  Object.defineProperty(live, 'textContent', {
    configurable: true,
    get() {
      return descriptor.get.call(this);
    },
    set(value) {
      if (value !== '') {
        spoken.push(value);
      }
      descriptor.set.call(this, value);
    },
  });
}

/**
 * Every listener the page put on `document` or `window`, so the next test starts on a clean page.
 *
 * A browser gets a new document per load; jsdom does not, and a stale listener from the previous
 * test still holds references to the previous test's elements — which is exactly how a passing
 * suite hides a broken keyboard map.
 */
let pageListeners = [];

function recordListeners() {
  for (const target of [document, window]) {
    const original = target.addEventListener.bind(target);
    target.addEventListener = (type, listener, options) => {
      pageListeners.push({ target, type, listener, options });
      original(type, listener, options);
    };
  }
}

function releaseListeners() {
  for (const { target, type, listener, options } of pageListeners) {
    target.removeEventListener(type, listener, options);
  }
  pageListeners = [];
  delete document.addEventListener;
  delete window.addEventListener;
}

/**
 * Load the page at a URL, with the map (if any) already in the store.
 *
 * @param {{search?: string, map?: Object}} [options]
 * @returns {Promise<void>}
 */
async function loadPage({ search = '', map = null } = {}) {
  if (map) {
    mockRegistry.maps[map.id] = map;
  }
  window.history.replaceState({}, '', `/mindmap.html${search}`);
  document.body.innerHTML = BODY;
  watchLiveRegion();
  recordListeners();
  jest.resetModules();
  await import('../../../../src/pages/mind-map/mindmap.js');
  // `start()` is async: the theme, the map and the settings are all awaited before the panes mount.
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

/** Type into the find box the way a student does: one input event per keystroke. */
function typeInto(input, text) {
  input.focus();
  for (const character of text) {
    input.value += character;
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  }
}

const key = (target, init) =>
  target.dispatchEvent(
    new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  );

/** The event object itself, for the tests that care whether the page claimed the keystroke. */
function pressAndRead(target, init) {
  const event = new window.KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

/** Activate a control the way a keyboard student does. */
function activate(element) {
  element.focus();
  key(element, { key: 'Enter' });
}

beforeEach(() => {
  jest.useFakeTimers();
  spoken = [];
  mockRegistry.reset();
  window.matchMedia =
    window.matchMedia ||
    (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  if (!window.crypto) {
    window.crypto = {};
  }
  if (!window.crypto.randomUUID) {
    window.crypto.randomUUID = () => `id-${Math.random().toString(36).slice(2)}`;
  }
});

afterEach(() => {
  releaseListeners();
  jest.useRealTimers();
  document.body.innerHTML = '';
});

const editorHistory = () => mockRegistry.options('outline').history;

describe('the toolbar', () => {
  it('runs every button from the keyboard, not only from a pointer', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });
    const history = editorHistory();
    history.apply('setText', { id: 'arg', text: 'Argument, reworded' });

    activate(el('assist-mm-undo'));

    expect(history.current().nodes.arg.text).toBe('Argument');
    expect(spoken).toContain('Undone');

    activate(el('assist-mm-redo'));
    expect(history.current().nodes.arg.text).toBe('Argument, reworded');
  });

  it('fits the map to the view from the keyboard', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });

    activate(el('assist-mm-fit'));

    expect(mockRegistry.handles.canvas.fitToView).toHaveBeenCalled();
  });

  it('opens Help and dismisses the banner from the keyboard', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });

    activate(el('assist-mm-help'));
    expect(mockRegistry.handles.shortcuts.open).toHaveBeenCalled();

    el('assist-mm-banner').hidden = false;
    activate(el('assist-mm-banner-dismiss'));
    expect(el('assist-mm-banner').hidden).toBe(true);
  });
});

describe('the keyboard map', () => {
  it('opens Help from a focused outline row, which is where the student already is', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });
    const row = document.createElement('div');
    row.setAttribute('role', 'treeitem');
    row.tabIndex = 0;
    el('assist-mm-outline-host').appendChild(row);
    row.focus();

    const event = pressAndRead(row, { key: '?' });

    expect(mockRegistry.handles.shortcuts.open).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('leaves ? alone while the student is typing', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });
    const find = el('assist-mm-find');
    find.focus();

    pressAndRead(find, { key: '?' });

    expect(mockRegistry.handles.shortcuts.open).not.toHaveBeenCalled();
  });

  it('takes Ctrl+F to the find box from anywhere that is not a text field', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });
    const row = document.createElement('div');
    row.setAttribute('role', 'treeitem');
    row.tabIndex = 0;
    el('assist-mm-outline-host').appendChild(row);
    row.focus();

    const event = pressAndRead(row, { key: 'f', ctrlKey: true });

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el('assist-mm-find'));
  });

  it('leaves Ctrl+F to the browser in every text field on the page', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });
    const inspectorNote = document.createElement('textarea');
    el('assist-mm-inspector-host').appendChild(inspectorNote);
    const canvasEditor = document.createElement('input');
    canvasEditor.type = 'text';
    el('assist-mm-canvas-host').appendChild(canvasEditor);

    for (const field of [
      el('assist-mm-title-input'),
      el('assist-mm-find'),
      inspectorNote,
      canvasEditor,
    ]) {
      field.focus();
      expect(pressAndRead(field, { key: 'f', ctrlKey: true }).defaultPrevented).toBe(false);
    }
  });

  it('leaves Ctrl+Z and Ctrl+Y to the text field the student is typing in', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });
    const history = editorHistory();
    history.apply('setText', { id: 'arg', text: 'Argument, reworded' });
    const inspectorNote = document.createElement('textarea');
    el('assist-mm-inspector-host').appendChild(inspectorNote);

    for (const field of [el('assist-mm-title-input'), el('assist-mm-find'), inspectorNote]) {
      field.focus();
      expect(pressAndRead(field, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(false);
      expect(pressAndRead(field, { key: 'y', ctrlKey: true }).defaultPrevented).toBe(false);
    }

    // The map's own undo never ran, so the reworded text is still there.
    expect(history.current().nodes.arg.text).toBe('Argument, reworded');
  });

  it('still undoes the map when the student is not in a text field', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });
    const history = editorHistory();
    history.apply('setText', { id: 'arg', text: 'Argument, reworded' });

    key(document.body, { key: 'z', ctrlKey: true });

    expect(history.current().nodes.arg.text).toBe('Argument');
  });
});

describe('the find box', () => {
  it('counts matches while the student types and never touches the map', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });
    const history = editorHistory();
    const before = history.current();

    typeInto(el('assist-mm-find'), 'evi');
    jest.advanceTimersByTime(300);

    expect(history.current()).toBe(before);
    expect(history.canUndo()).toBe(false);
    expect(spoken).toEqual(['1 match for "evi". Press Enter to go to it.']);
  });

  it('says so when nothing matches, once', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });

    typeInto(el('assist-mm-find'), 'zzz');
    jest.advanceTimersByTime(300);

    expect(spoken).toEqual(['No node matches "zzz"']);
  });

  it('moves to the next match on Enter, in outline order, and round the loop', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });
    const find = el('assist-mm-find');
    const selection = mockRegistry.options('outline').selection;

    typeInto(find, 'ce');
    jest.advanceTimersByTime(300);
    spoken = [];

    // 'Evidence' and 'Sources' both contain 'ce', in that outline order.
    key(find, { key: 'Enter' });
    const first = selection.get();
    find.focus();
    key(find, { key: 'Enter' });
    const second = selection.get();
    find.focus();
    key(find, { key: 'Enter', shiftKey: true });

    expect([first, second]).toEqual(['ev', 'src']);
    expect(selection.get()).toBe('ev');
    expect(spoken).toEqual([
      'Match 1 of 2: Evidence',
      'Match 2 of 2: Sources',
      'Match 1 of 2: Evidence',
    ]);
  });

  it('puts the keyboard on the row it took the student to', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });
    const row = document.createElement('div');
    row.setAttribute('role', 'treeitem');
    row.dataset.id = 'ev';
    row.tabIndex = -1;
    el('assist-mm-outline-host').appendChild(row);

    typeInto(el('assist-mm-find'), 'evidence');
    jest.advanceTimersByTime(300);
    key(el('assist-mm-find'), { key: 'Enter' });

    expect(document.activeElement).toBe(row);
  });

  it('opens every collapsed branch over a match, as one undo step', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });
    const history = editorHistory();
    // Two branches between the root and the match, both shut.
    history.apply('toggleCollapsed', { id: 'arg' });
    history.apply('toggleCollapsed', { id: makeMap().rootId });
    const steps = () => {
      let count = 0;
      while (history.canUndo()) {
        history.undo();
        count += 1;
      }
      return count;
    };

    typeInto(el('assist-mm-find'), 'evidence');
    jest.advanceTimersByTime(300);
    key(el('assist-mm-find'), { key: 'Enter' });

    expect(history.current().nodes.arg.collapsed).toBe(false);
    expect(history.current().nodes[makeMap().rootId].collapsed).toBe(false);
    // The two collapses the test made, plus ONE entry for the whole reveal.
    expect(steps()).toBe(3);
  });
});

describe('the toast', () => {
  const failSave = () =>
    mockRegistry.options('autosave').onStateChange({
      status: 'error',
      at: null,
      message: 'the database is full',
    });

  it('is mirrored into the live region, so a failed save reaches a screen reader', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });

    failSave();

    expect(el('assist-mm-toast').hidden).toBe(false);
    expect(el('assist-mm-toast').textContent).toContain('the database is full');
    expect(spoken).toContain('Problem: this map could not be saved — the database is full');
  });

  // A red border is a distinction only a student who can see it and tell it from grey receives
  // (SC 1.4.1). The words have to carry it, in the toast and in the live region alike.
  it('says in words that something went wrong, rather than only turning red', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });

    failSave();

    expect(el('assist-mm-toast').textContent).toMatch(/^Problem: /);
    expect(el('assist-mm-toast').dataset.kind).toBe('error');
  });

  it('leaves a message that is not a failure unprefixed and unmarked', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });

    mockRegistry.options('export').notify('Copied as Markdown.');

    expect(el('assist-mm-toast').textContent).toBe('Copied as Markdown.');
    expect(el('assist-mm-toast').dataset.kind).toBe('info');
  });
});

describe('what the panes are handed', () => {
  it('gives the export menu the page toast, so a failed export is seen as well as said', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });

    mockRegistry.options('export').notify('the picture could not be made.', 'error');

    expect(el('assist-mm-toast').textContent).toBe('Problem: the picture could not be made.');
    expect(el('assist-mm-toast').dataset.kind).toBe('error');
  });

  // Alt+R is page-wide. A modal dialog holds focus inside itself, so a voice started underneath
  // the shortcuts list is a voice whose Stop button the student cannot reach.
  it('holds read-aloud back while the shortcuts dialog has the screen', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });
    const { isBlocked } = mockRegistry.options('read');

    expect(isBlocked()).toBe(false);

    mockRegistry.open.shortcuts = true;
    expect(isBlocked()).toBe(true);

    mockRegistry.open.shortcuts = false;
    mockRegistry.open.ai = true;
    expect(isBlocked()).toBe(true);

    mockRegistry.open.ai = false;
    mockRegistry.open.study = true;
    expect(isBlocked()).toBe(true);
  });

  it('gives the library the map change feed, so another tab shows up without a reload', async () => {
    await loadPage();

    expect(typeof mockRegistry.options('library').subscribeMapsChanged).toBe('function');
    mockRegistry.options('library').subscribeMapsChanged(() => {});
    expect(mockRegistry.mapListeners).toHaveLength(1);
  });

  it('tells read aloud when a panel is open, so Alt+R cannot start speech underneath it', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });

    expect(typeof mockRegistry.options('read').isBlocked).toBe('function');
    expect(mockRegistry.options('read').isBlocked()).toBe(false);
  });
});

describe('teardown', () => {
  it('destroys every pane exactly once when the page goes away', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });

    window.dispatchEvent(new window.Event('pagehide'));

    for (const name of [
      'outline',
      'canvas',
      'inspector',
      'export',
      'ai',
      'read',
      'study',
      'autosave',
      'shortcuts',
    ]) {
      expect(mockRegistry.handles[name].destroy).toHaveBeenCalledTimes(1);
    }
  });

  it('survives a second pagehide without destroying anything twice', async () => {
    await loadPage({ search: '?map=m1', map: makeMap() });

    window.dispatchEvent(new window.Event('pagehide'));
    window.dispatchEvent(new window.Event('pagehide'));

    expect(mockRegistry.handles.canvas.destroy).toHaveBeenCalledTimes(1);
  });

  it('destroys the library view too', async () => {
    await loadPage();

    window.dispatchEvent(new window.Event('pagehide'));

    expect(mockRegistry.handles.library.destroy).toHaveBeenCalledTimes(1);
    expect(mockRegistry.handles.shortcuts.destroy).toHaveBeenCalledTimes(1);
  });

  // `pagehide` fires on the way INTO the back/forward cache; coming back out is `pageshow` with
  // `persisted`. The restored DOM looks like a working editor and is not one — every pane was
  // unsubscribed on the way in — so the page loads again rather than showing a corpse.
  describe('coming back from the back/forward cache', () => {
    let reload;
    let realLocation;

    beforeEach(() => {
      reload = jest.fn();
      realLocation = window.location;
      delete window.location;
      window.location = { search: '', reload, assign: jest.fn(), href: '/mindmap.html' };
    });

    afterEach(() => {
      delete window.location;
      window.location = realLocation;
    });

    const pageshow = persisted =>
      window.dispatchEvent(new window.PageTransitionEvent('pageshow', { persisted }));

    it('loads the page again when the editor was torn down', async () => {
      await loadPage({ search: '?map=m1', map: makeMap() });
      window.dispatchEvent(new window.Event('pagehide'));

      pageshow(true);

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('leaves a live page alone on the ordinary first pageshow', async () => {
      await loadPage({ search: '?map=m1', map: makeMap() });

      pageshow(false);

      expect(reload).not.toHaveBeenCalled();
    });

    it('leaves a restored page alone when nothing was torn down', async () => {
      await loadPage({ search: '?map=m1', map: makeMap() });

      pageshow(true);

      expect(reload).not.toHaveBeenCalled();
    });
  });
});
