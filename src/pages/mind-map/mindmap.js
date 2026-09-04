/**
 * The mind map page: the library when no map is named in the URL, the editor when one is.
 *
 * This file is wiring only. The model, the operations, the history and the layout are plain
 * JavaScript under `src/features/mindMap/core/` (ADR 0001), the store is `mindmap-db.js`, and each
 * pane is its own module mounted over one shared history and one shared selection — so undo,
 * autosave and the keyboard map are written once and both views inherit them.
 *
 * Adding a pane is one import and one line in `mountEditorModules`.
 */

import { attachInteractiveHandler } from '../../utils/event-handlers.js';
import { applySettingWrites } from '../../utils/setting-writes.js';
import { loadAndApplyTheme } from '../../popup/theme.js';

import { createHistory } from '../../features/mindMap/core/history.js';
import { pathTo, setTitle } from '../../features/mindMap/core/map-ops.js';
import { templateById } from '../../features/mindMap/core/templates.js';
import {
  deleteMap,
  getMap,
  listMaps,
  onMapsChanged,
  saveMap,
} from '../../features/mindMap/mindmap-db.js';

import { createAutosave } from './autosave.js';
import { createSelection } from './selection.js';
import { mountLibraryView } from './library-view.js';
import { mountOutlinePane } from './outline-pane.js';
import { mountShortcutsDialog } from './shortcuts-dialog.js';
import { mountCanvasPane } from './canvas-pane.js';
import { mountInspector } from './inspector.js';
import { mountExportMenu, parseImport } from './export-menu.js';

/** Quiet time after the last change before the map is written. */
const AUTOSAVE_MS = 600;

/** How long a failure stays on screen. */
const TOAST_MS = 8000;

/** Outline pane width, as a percentage of the editor, and the range the separator allows. */
const WIDTH_MIN = 20;
const WIDTH_MAX = 70;
const WIDTH_STEP = 2;

const el = id => document.getElementById(id);
const newId = () => crypto.randomUUID();

const live = el('assist-mm-live');
const status = el('assist-mm-status');
const toast = el('assist-mm-toast');
const reloadButton = el('assist-mm-reload');
const libraryHost = el('assist-mm-library-host');
const editorHost = el('assist-mm-editor');
const titleInput = el('assist-mm-title-input');
const titleStatic = el('assist-mm-title-static');
const banner = el('assist-mm-banner');
const findInput = el('assist-mm-find');
const separator = el('assist-mm-separator');
const layoutGrid = el('assist-mm-layout-grid');
const layoutSelect = el('assist-mm-layout');

const shortcuts = mountShortcutsDialog(el('assist-mm-dialog-host'));

/** Everything the editor holds while a map is open; null in the library. */
let editor = null;

let toastTimer = null;

/**
 * Say something in the page's live region. Re-setting the same text would say nothing, so the
 * region is cleared first — a student who deletes two nodes in a row needs to hear both.
 * @param {string} text
 */
function announce(text) {
  live.textContent = '';
  live.textContent = text;
}

/**
 * @param {string} text
 * @param {{warn?: boolean}} [options]
 */
function setStatus(text, { warn = false } = {}) {
  status.textContent = text;
  status.classList.toggle('assist-mm-status--warn', warn);
}

/** @param {string} text */
function showToast(text) {
  toast.textContent = text;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, TOAST_MS);
}

/** @param {string} id - the map to open, by reloading the page at its URL. */
function openMap(id) {
  location.assign(`?map=${encodeURIComponent(id)}`);
}

// ── The library ─────────────────────────────────────────────────────────────

/**
 * @param {string} templateId
 * @param {string} title
 * @returns {Promise<string>} the new map's id
 */
async function createFromTemplate(templateId, title) {
  const template = templateById(templateId);
  if (!template) {
    throw new Error('That template is no longer available.');
  }
  const stored = await saveMap(template.build(title, newId));
  return stored.id;
}

/**
 * @param {string} id
 * @param {string} title
 * @returns {Promise<void>}
 */
async function renameMap(id, title) {
  const map = await getMap(id);
  if (!map) {
    throw new Error('That map is no longer here.');
  }
  await saveMap(setTitle(map, { title }));
}

/**
 * Store a map that came from a file, never over one already here.
 *
 * A JSON export carries the id of the map it came from, so importing one without this would
 * silently overwrite that map. A file always arrives as a new map.
 *
 * @param {Object} map
 * @returns {Promise<string>} the stored map's id
 */
async function storeImported(map) {
  const fresh = (await getMap(map.id)) ? { ...map, id: newId() } : map;
  const stored = await saveMap(fresh);
  return stored.id;
}

/**
 * Read an outline file into a map and store it. The format sniffing lives in the export menu,
 * beside the writers it mirrors, so the library and the menu cannot drift on what a file is.
 *
 * @param {File} file
 * @returns {Promise<string>} the imported map's id
 */
async function importMap(file) {
  return storeImported(parseImport(file.name, await file.text()));
}

function openLibrary() {
  document.title = 'AssisT — Your mind maps';
  titleStatic.textContent = 'Your mind maps';
  titleStatic.hidden = false;
  titleInput.hidden = true;
  libraryHost.hidden = false;
  editorHost.hidden = true;

  mountLibraryView(libraryHost, {
    listMaps,
    deleteMap,
    renameMap,
    createFromTemplate,
    importMap,
    onOpen: openMap,
    announce,
  });

  setStatus('');
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      libraryHost.querySelector('.assist-mm-library__search')?.focus();
    }
  });
}

// ── The editor ──────────────────────────────────────────────────────────────

/**
 * Mount every pane over one history and one selection.
 *
 * This is the seam: a new pane is one import at the top of this file and one entry here.
 *
 * @param {Object} context
 * @param {Object} context.history
 * @param {Object} context.selection
 * @param {() => 'map'|'tree'} context.getLayoutMode
 * @param {boolean} context.reducedMotion
 * @returns {Object} the canvas pane, the one handle the page itself needs (fit to view, and the
 *   SVG the export menu turns into a picture).
 */
function mountEditorModules({ history, selection, getLayoutMode, reducedMotion }) {
  mountOutlinePane(el('assist-mm-outline-host'), {
    history,
    selection,
    announce,
    newId,
  });

  const canvas = mountCanvasPane(el('assist-mm-canvas-host'), {
    history,
    selection,
    announce,
    getLayoutMode,
    reducedMotion,
  });

  mountInspector(el('assist-mm-inspector-host'), {
    history,
    selection,
    announce,
  });

  mountExportMenu(el('assist-mm-export-host'), {
    history,
    getSvgElement: () => canvas.getSvgElement(),
    announce,
    onImport: async map => openMap(await storeImported(map)),
  });

  return canvas;
}

/** @returns {'map'|'tree'} the layout the student last chose */
async function readLayoutMode() {
  const stored = await chrome.storage.local.get('assist_settings');
  return stored?.assist_settings?.mindMap?.layout === 'tree' ? 'tree' : 'map';
}

/**
 * Open a map in the editor.
 * @param {string} mapId
 * @param {{fromPage: boolean}} options
 * @returns {Promise<void>}
 */
async function openEditor(mapId, { fromPage }) {
  const map = await getMap(mapId);
  if (!map) {
    libraryHost.hidden = true;
    editorHost.hidden = true;
    titleStatic.textContent = 'That map is not here';
    setStatus(
      'The map in this address has been deleted. Open the library to see the maps you have.',
      {
        warn: true,
      }
    );
    announce('That map could not be found.');
    return;
  }

  document.title = `AssisT — ${map.title}`;
  libraryHost.hidden = true;
  editorHost.hidden = false;
  titleStatic.hidden = true;
  titleInput.hidden = false;
  titleInput.value = map.title;

  const history = createHistory(map, { now: () => Date.now() });
  const selection = createSelection(map.rootId);
  let layoutMode = await readLayoutMode();
  layoutSelect.value = layoutMode;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const autosave = createAutosave({
    delay: AUTOSAVE_MS,
    save: async () => {
      const stored = await saveMap(history.current());
      editor.lastSavedAt = stored.updatedAt;
      return stored;
    },
    onStateChange: state => {
      if (state.status === 'saving') {
        setStatus('Saving…');
        return;
      }
      if (state.status === 'saved') {
        setStatus(
          `Saved ${new Date(state.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        );
        reloadButton.hidden = true;
        return;
      }
      if (state.status === 'error') {
        setStatus(`Not saved: ${state.message}`, { warn: true });
        showToast(`This map could not be saved: ${state.message}`);
        return;
      }
      setStatus('Unsaved changes');
    },
  });

  editor = {
    mapId,
    history,
    selection,
    autosave,
    canvas: null,
    lastSavedAt: map.updatedAt,
  };

  editor.canvas = mountEditorModules({
    history,
    selection,
    getLayoutMode: () => layoutMode,
    reducedMotion,
  });

  history.subscribe(() => {
    autosave.markDirty();
    refreshToolbar();
    if (titleInput.value !== history.current().title) {
      titleInput.value = history.current().title;
    }
  });
  selection.subscribe(refreshToolbar);
  refreshToolbar();

  if (fromPage && map.source) {
    banner.hidden = false;
    el('assist-mm-banner-text').textContent =
      `Built from ${map.source.title || map.source.url}. Headings became branches.`;
    // Drop the flag so a reload does not show the banner a second time.
    window.history.replaceState({}, '', `?map=${encodeURIComponent(mapId)}`);
  }

  setStatus(
    `Saved ${new Date(map.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
  );

  /** Layout is a preference, so it is stored the moment it changes. */
  layoutSelect.addEventListener('change', async () => {
    layoutMode = layoutSelect.value === 'tree' ? 'tree' : 'map';
    await applySettingWrites([{ path: 'mindMap.layout', value: layoutMode }]);
    editor.canvas.fitToView();
    announce(
      layoutMode === 'tree' ? 'Layout: tree, left to right' : 'Layout: map, branches both ways'
    );
  });

  titleInput.addEventListener('change', () => {
    const title = titleInput.value.trim();
    if (!title) {
      titleInput.value = history.current().title;
      return;
    }
    history.apply('setTitle', { title });
    document.title = `AssisT — ${title}`;
  });
  titleInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      titleInput.blur();
    }
  });
}

/** Enable only what the map and the selection actually allow. */
function refreshToolbar() {
  const { history, selection } = editor;
  const map = history.current();
  const selected = selection.get();
  el('assist-mm-undo').disabled = !history.canUndo();
  el('assist-mm-redo').disabled = !history.canRedo();
  el('assist-mm-delete').disabled = !selected || selected === map.rootId;
  el('assist-mm-new-child').disabled = !selected;
  el('assist-mm-new-sibling').disabled = !selected || selected === map.rootId;
}

/** Add a node beside or inside the selected one, and put the student in it. */
function addNode(asChild) {
  const { history, selection } = editor;
  const map = history.current();
  const selected = selection.get();
  const id = newId();
  if (asChild || selected === map.rootId) {
    history.apply('addChild', { parentId: selected, node: { id, text: 'New node' } });
  } else {
    history.apply('addSibling', { siblingId: selected, node: { id, text: 'New node' } });
  }
  selection.set(id, { source: 'program' });
  announce('New node added. Press F2 in the outline to name it.');
}

function deleteSelected() {
  const { history, selection } = editor;
  const map = history.current();
  const selected = selection.get();
  const node = map.nodes[selected];
  if (!node || selected === map.rootId) {
    return;
  }
  selection.set(node.parentId, { source: 'program' });
  history.apply('removeNode', { id: selected });
  announce(`Deleted '${node.text}'. Press Ctrl+Z to undo`);
}

/** Which of the current matches the find box is sitting on. */
let findAt = 0;

/**
 * Jump to the nodes matching the find box.
 * @param {boolean} advance - true moves on to the next match
 */
function runFind(advance) {
  const { history, selection } = editor;
  const needle = findInput.value.trim().toLowerCase();
  if (!needle) {
    return;
  }
  const map = history.current();
  const matches = Object.values(map.nodes).filter(node => node.text.toLowerCase().includes(needle));
  if (matches.length === 0) {
    announce(`No node matches "${findInput.value.trim()}"`);
    return;
  }
  findAt = advance ? (findAt + 1) % matches.length : 0;
  const match = matches[findAt];

  // A match inside a collapsed branch is no use hidden, so the branch is opened on the way.
  for (const ancestorId of pathTo(map, match.id)) {
    if (history.current().nodes[ancestorId].collapsed) {
      history.apply('toggleCollapsed', { id: ancestorId });
    }
  }
  selection.set(match.id, { source: 'program' });
  announce(`Match ${findAt + 1} of ${matches.length}: ${match.text}`);
}

// ── Page-wide wiring ────────────────────────────────────────────────────────

/** True when the keystroke belongs to whatever the student is typing into. */
function isTyping(target) {
  return Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"]'));
}

function wirePage() {
  attachInteractiveHandler(el('assist-mm-help'), 'Shortcuts', () => shortcuts.open(), {
    enableVisualFeedback: false,
  });
  attachInteractiveHandler(
    el('assist-mm-banner-dismiss'),
    'Dismiss banner',
    () => {
      banner.hidden = true;
    },
    { enableVisualFeedback: false }
  );

  document.addEventListener('keydown', event => {
    const control = event.ctrlKey || event.metaKey;
    if (control && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (editor) {
        if (event.shiftKey) {
          editor.history.redo();
          announce('Redone');
        } else {
          editor.history.undo();
          announce('Undone');
        }
      }
      return;
    }
    if (control && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      if (editor) {
        editor.history.redo();
        announce('Redone');
      }
      return;
    }
    if (control && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (editor) {
        editor.autosave.saveNow();
      }
      return;
    }
    if (event.key === '?' && !isTyping(event.target)) {
      event.preventDefault();
      shortcuts.open();
    }
  });
}

/** The editor's own keys, bound once a map is open. */
function wireEditor() {
  attachInteractiveHandler(el('assist-mm-undo'), 'Undo', () => {
    editor.history.undo();
    announce('Undone');
  });
  attachInteractiveHandler(el('assist-mm-redo'), 'Redo', () => {
    editor.history.redo();
    announce('Redone');
  });
  attachInteractiveHandler(el('assist-mm-new-child'), 'New child', () => addNode(true));
  attachInteractiveHandler(el('assist-mm-new-sibling'), 'New sibling', () => addNode(false));
  attachInteractiveHandler(el('assist-mm-delete'), 'Delete node', deleteSelected);
  attachInteractiveHandler(el('assist-mm-fit'), 'Fit to view', () => {
    editor.canvas.fitToView();
    announce('The whole map is in view.');
  });
  attachInteractiveHandler(reloadButton, 'Reload map', () => location.reload());

  findInput.addEventListener('input', () => runFind(false));
  findInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      runFind(true);
    }
  });

  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      findInput.focus();
      findInput.select();
    }
  });

  window.addEventListener('beforeunload', event => {
    if (editor?.autosave.isDirty()) {
      editor.autosave.saveNow();
      event.preventDefault();
      event.returnValue = '';
    }
  });

  onMapsChanged(change => {
    if (!editor || change.mapId !== editor.mapId || change.updatedAt <= editor.lastSavedAt) {
      return;
    }
    if (editor.autosave.isDirty()) {
      setStatus('Another tab changed this map. Your changes here are not saved yet.', {
        warn: true,
      });
      reloadButton.hidden = false;
      announce('Another tab changed this map.');
      return;
    }
    announce('This map was changed in another tab. Loading the newer version.');
    location.reload();
  });

  wireSeparator();
}

/** The keyboard-operable pane divider. */
function wireSeparator() {
  let width = Number(separator.getAttribute('aria-valuenow'));

  const setWidth = next => {
    width = Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, Math.round(next)));
    layoutGrid.style.setProperty('--mm-outline-width', `${width}%`);
    separator.setAttribute('aria-valuenow', String(width));
    separator.setAttribute('aria-valuetext', `${width} percent`);
  };

  separator.addEventListener('keydown', event => {
    const keys = {
      ArrowLeft: () => setWidth(width - WIDTH_STEP),
      ArrowRight: () => setWidth(width + WIDTH_STEP),
      Home: () => setWidth(WIDTH_MIN),
      End: () => setWidth(WIDTH_MAX),
    };
    if (keys[event.key]) {
      event.preventDefault();
      keys[event.key]();
    }
  });

  separator.addEventListener('pointerdown', event => {
    separator.setPointerCapture(event.pointerId);
    const drag = move => {
      const box = layoutGrid.getBoundingClientRect();
      setWidth(((move.clientX - box.left) / box.width) * 100);
    };
    const stop = () => {
      separator.removeEventListener('pointermove', drag);
      separator.removeEventListener('pointerup', stop);
    };
    separator.addEventListener('pointermove', drag);
    separator.addEventListener('pointerup', stop);
  });
}

async function start() {
  const theme = await loadAndApplyTheme();
  document.documentElement.dataset.assistMmTheme = theme.theme;

  wirePage();

  const params = new URLSearchParams(location.search);
  const mapId = params.get('map');
  if (!mapId) {
    openLibrary();
    return;
  }
  await openEditor(mapId, { fromPage: params.get('from') === 'page' });
  // Wired only once a map is actually open, so a toolbar button cannot reach a half-built editor.
  if (editor) {
    wireEditor();
  }
}

start();
