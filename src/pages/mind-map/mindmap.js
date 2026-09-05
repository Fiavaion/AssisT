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

import { attachAccessibleHandler } from '../../utils/event-handlers.js';
import { applySettingWrites } from '../../utils/setting-writes.js';
import { loadAndApplyTheme } from '../../popup/theme.js';
import { saveCard } from '../../features/flashcards/flashcards-store.js';

import { createHistory } from '../../features/mindMap/core/history.js';
import { pathTo, setTitle, walk } from '../../features/mindMap/core/map-ops.js';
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
import { mountAiPanel } from './ai-panel.js';
import { mountReadAloud } from './read-aloud.js';
import { mountStudyMode } from './study-mode.js';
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

/** The library list, mounted instead of the editor when no map is named; null in the editor. */
let library = null;

let toastTimer = null;

/** Set once `teardownEditor` has run, so a second `pagehide` cannot destroy a pane twice. */
let tornDown = false;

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

/**
 * Show a message that has to be noticed — a save that did not happen, a file that did not arrive.
 *
 * The toast is hidden until there is something to say, and text written into a hidden `role="status"`
 * is text a screen reader never hears. So every toast is said in the live region as well: the
 * sighted student sees it, everyone else is told it, and neither depends on the other.
 *
 * A failure says so in words. `data-kind` is there for the stylesheet, but a red border is a
 * distinction only a sighted student who can tell red from grey receives (SC 1.4.1), so the prefix
 * carries it too — in the toast and in the live region alike.
 *
 * @param {string} text
 * @param {'info'|'error'} [kind]
 */
function showToast(text, kind = 'info') {
  const message = kind === 'error' ? `Problem: ${text}` : text;
  toast.dataset.kind = kind;
  toast.textContent = message;
  toast.hidden = false;
  announce(message);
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

  library = mountLibraryView(libraryHost, {
    listMaps,
    deleteMap,
    renameMap,
    createFromTemplate,
    importMap,
    onOpen: openMap,
    announce,
    // A capture from a page, or an edit in another tab, writes to the database this list came from.
    subscribeMapsChanged: onMapsChanged,
  });

  setStatus('');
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
 * @param {Object|null} context.mapSource - the page the map was built from, for AI generation.
 * @param {Object} context.settings - the stored `assist_settings`, read once when the map opened.
 * @returns {Object} every mounted pane by name. The page keeps all of them: the canvas because it
 *   fits the view and hands the export menu its picture, and the rest because a page that mounts
 *   nine things and remembers one cannot take any of them down again.
 */
function mountEditorModules({
  history,
  selection,
  getLayoutMode,
  reducedMotion,
  mapSource,
  settings,
}) {
  const outline = mountOutlinePane(el('assist-mm-outline-host'), {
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

  const inspector = mountInspector(el('assist-mm-inspector-host'), {
    history,
    selection,
    announce,
  });

  const exportMenu = mountExportMenu(el('assist-mm-export-host'), {
    history,
    getSvgElement: () => canvas.getSvgElement(),
    announce,
    // An export that failed is a file that never arrived; saying it in the live region alone would
    // leave everyone else looking at an unchanged screen.
    notify: showToast,
    onImport: async map => openMap(await storeImported(map)),
  });

  // The three additive tools. Every one of them is optional: the map is built, edited, saved and
  // exported without any of them, and the AI panel says so in words when no provider is set up.
  const extras = el('assist-mm-tools-extra');

  // Study mode is mounted last so the toolbar reads AI, Read aloud, Study, but the AI panel needs
  // to hand it the questions it produces. The panel cannot be pressed before this function
  // returns, so the reference is always filled in by the time the closure runs.
  const tools = {};

  const ai = mountAiPanel(extras, {
    history,
    selection,
    announce,
    mapSource,
    newId,
    onQuestions: list => tools.study.startWithQuestions(list),
  });

  const readAloud = mountReadAloud(extras, {
    history,
    selection,
    announce,
    getSettings: () => settings,
    // Alt+R is a page-wide key. The AI panel, study mode and the shortcuts dialog all take over
    // the screen and the focus, and speech starting underneath one of them is a voice the student
    // cannot find the stop button for — least of all under a modal dialog, which holds the focus
    // inside itself until it is closed.
    isBlocked: () => ai.isOpen() || tools.study.isOpen() || shortcuts.isOpen(),
  });

  tools.study = mountStudyMode(extras, {
    history,
    selection,
    announce,
    saveFlashcard: saveCard,
  });

  return { outline, canvas, inspector, exportMenu, ai, readAloud, study: tools.study };
}

/**
 * The student's stored settings. Read once when a map opens: the layout, and the TTS voice the
 * read-aloud tool speaks in, both come out of the same object.
 *
 * @returns {Promise<Object>} `assist_settings`, or an empty object when it cannot be read.
 */
async function readSettings() {
  try {
    const stored = await chrome.storage.local.get('assist_settings');
    return stored?.assist_settings || {};
  } catch {
    return {};
  }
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
  const settings = await readSettings();
  let layoutMode = settings.mindMap?.layout === 'tree' ? 'tree' : 'map';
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
        showToast(`this map could not be saved — ${state.message}`, 'error');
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
    panes: null,
    lastSavedAt: map.updatedAt,
  };

  editor.panes = mountEditorModules({
    history,
    selection,
    getLayoutMode: () => layoutMode,
    reducedMotion,
    mapSource: map.source,
    settings,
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
    editor.panes.canvas.fitToView();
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

/** Quiet time before the find box counts what the student has typed so far. */
const FIND_DEBOUNCE_MS = 300;

/** Which of the current matches the find box is sitting on; -1 before the first jump. */
let findAt = -1;

let findTimer = null;

/**
 * The nodes whose text contains the find term, in outline order.
 *
 * Outline order rather than `Object.values` order: "next match" has to mean the next one down the
 * outline the student is looking at, not the next one the map happens to hold in its node table.
 *
 * @returns {Array<Object>} the matching nodes; empty when the box is empty.
 */
function findMatches() {
  const needle = findInput.value.trim().toLowerCase();
  if (needle === '') {
    return [];
  }
  const matches = [];
  walk(editor.history.current(), node => {
    if (node.text.toLowerCase().includes(needle)) {
      matches.push(node);
    }
  });
  return matches;
}

/**
 * Say how many nodes the term matches, and nothing else.
 *
 * Typing must never change the map. The box used to jump — and jumping opened collapsed branches —
 * so a student searching for "evidence" rewrote their own outline five keystrokes deep and then had
 * five undo steps to climb back out of. Counting is the whole of what a keystroke does now; moving
 * is Enter, which the student asked for.
 */
function countMatches() {
  const term = findInput.value.trim();
  findAt = -1;
  if (term === '') {
    return;
  }
  const total = findMatches().length;
  if (total === 0) {
    announce(`No node matches "${term}"`);
    return;
  }
  announce(
    `${total} match${total === 1 ? '' : 'es'} for "${term}". Press Enter to go to ${
      total === 1 ? 'it' : 'the first'
    }.`
  );
}

/**
 * Go to the next match, or the previous one.
 *
 * A match inside a collapsed branch is no use hidden, so the ancestors are opened on the way — as
 * ONE history entry, because opening four branches to show one node is one thing the student did
 * and has to cost them one Ctrl+Z.
 *
 * @param {number} step - +1 for the next match, -1 for the previous one.
 */
function gotoMatch(step) {
  const { history, selection } = editor;
  const matches = findMatches();
  if (matches.length === 0) {
    countMatches();
    return;
  }
  findAt = (((findAt + step) % matches.length) + matches.length) % matches.length;
  const match = matches[findAt];

  // The match itself is left as the student had it: it is the ancestors that were hiding it.
  const reveal = pathTo(history.current(), match.id)
    .slice(0, -1)
    .filter(id => history.current().nodes[id].collapsed)
    .map(id => ({ op: 'toggleCollapsed', args: { id } }));
  if (reveal.length > 0) {
    history.applyBatch(reveal, { name: 'reveal' });
  }

  selection.set(match.id, { source: 'program' });
  announce(`Match ${findAt + 1} of ${matches.length}: ${match.text}`);
  focusOutlineRow(match.id);
}

/**
 * Put the keyboard on a node's outline row.
 *
 * The outline only moves focus for a selection when it already had focus, which is right — a
 * read-aloud walking the tree must not drag the caret out of whatever the student is typing. Find
 * is the case where moving is the point: the student asked to be taken to the match. Pressing
 * Ctrl+F again comes back to the box, where Enter carries on to the match after this one.
 *
 * @param {string} id
 */
function focusOutlineRow(id) {
  for (const row of el('assist-mm-outline-host').querySelectorAll('[role="treeitem"]')) {
    if (row.dataset.id === id) {
      row.focus();
      return;
    }
  }
}

// ── Page-wide wiring ────────────────────────────────────────────────────────

/** True when the keystroke belongs to whatever the student is typing into. */
function isTyping(target) {
  return Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"]'));
}

/**
 * A box with text in it, where the browser's own editing keys have to win.
 *
 * Undo is a command history over the map and Ctrl+F is the map's search, so the page claims both
 * everywhere — which is right on the outline rows and the canvas picture, and wrong in every text
 * box on the page. Ctrl+Z in the title box took a step off the map instead of putting back the word
 * the student had just deleted; Ctrl+F in the inspector's notes threw them out of a paragraph they
 * were part way through writing.
 *
 * The two inline editors (an outline row, a node on the canvas) are not listed because they never
 * reach here: both stop the keystroke at their own input, so text they hold behaves like text.
 *
 * A `select` is deliberately not a text box — there is nothing in it to undo or search.
 */
function isTextField(target) {
  return Boolean(target?.closest?.('input, textarea, [contenteditable="true"]'));
}

function wirePage() {
  attachAccessibleHandler(el('assist-mm-help'), 'Shortcuts', () => shortcuts.open(), {
    enableVisualFeedback: false,
  });
  attachAccessibleHandler(
    el('assist-mm-banner-dismiss'),
    'Dismiss banner',
    () => {
      banner.hidden = true;
    },
    { enableVisualFeedback: false }
  );

  document.addEventListener('keydown', event => {
    const control = event.ctrlKey || event.metaKey;
    const editingKey = control && ['z', 'y', 'f'].includes(event.key.toLowerCase());
    if (editingKey && isTextField(event.target)) {
      // Let the browser undo the typing, or search the text. Nothing is prevented, so the box
      // behaves as any other box on any other page.
      return;
    }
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
    if (control && event.key.toLowerCase() === 'f') {
      // One search key, two searches: the map's find box in the editor, the title filter in the
      // library. Bound once here so neither view can claim the key out from under the other.
      event.preventDefault();
      if (editor) {
        findInput.focus();
        findInput.select();
        return;
      }
      libraryHost.querySelector('.assist-mm-library__search')?.focus();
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
  attachAccessibleHandler(el('assist-mm-undo'), 'Undo', () => {
    editor.history.undo();
    announce('Undone');
  });
  attachAccessibleHandler(el('assist-mm-redo'), 'Redo', () => {
    editor.history.redo();
    announce('Redone');
  });
  attachAccessibleHandler(el('assist-mm-new-child'), 'New child', () => addNode(true));
  attachAccessibleHandler(el('assist-mm-new-sibling'), 'New sibling', () => addNode(false));
  attachAccessibleHandler(el('assist-mm-delete'), 'Delete node', deleteSelected);
  attachAccessibleHandler(el('assist-mm-fit'), 'Fit to view', () => {
    editor.panes.canvas.fitToView();
    announce('The whole map is in view.');
  });
  attachAccessibleHandler(reloadButton, 'Reload map', () => location.reload());

  findInput.addEventListener('input', () => {
    clearTimeout(findTimer);
    findTimer = setTimeout(countMatches, FIND_DEBOUNCE_MS);
  });
  findInput.addEventListener('keydown', event => {
    if (event.key !== 'Enter') {
      return;
    }
    event.preventDefault();
    // The count may still be pending behind the debounce; going somewhere makes it moot.
    clearTimeout(findTimer);
    gotoMatch(event.shiftKey ? -1 : 1);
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

/**
 * Take the page down: every pane, the autosave and the shortcuts dialog.
 *
 * Each `mount*` hands back a `destroy()` that unsubscribes from the history and the selection,
 * releases its event handlers and takes its DOM away. The page used to keep only the canvas handle
 * and drop the rest, which left the read-aloud engine talking, the AI panel's reply still able to
 * write into a map nobody is looking at, and a document-level Alt+R listener per mount.
 *
 * Safe to call twice: `pagehide` fires for a close, for a navigation away and for the page going
 * INTO the back/forward cache, and the last of those can be followed by another. Coming back out
 * of that cache is `pageshow` with `event.persisted`, which is handled separately — a torn-down
 * editor must never be shown.
 */
function teardownEditor() {
  if (tornDown) {
    return;
  }
  tornDown = true;
  const panes = editor ? Object.values(editor.panes || {}) : [];
  for (const handle of [...panes, editor?.autosave, library, shortcuts]) {
    handle?.destroy();
  }
  clearTimeout(findTimer);
  clearTimeout(toastTimer);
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

  // The library and the editor are two loads of this page, never two states of one: opening a map
  // navigates. So one teardown on the way out covers both, and `pagehide` is the event that fires
  // for a close, a navigation and a tab discarded under memory pressure alike.
  window.addEventListener('pagehide', teardownEditor);

  // Going back to a page that was put in the back/forward cache restores it whole — DOM, timers
  // and all — and fires `pageshow` with `persisted` set. But `pagehide` tore this editor down on
  // the way in: the panes are unsubscribed and their handlers released, so what the student would
  // be looking at is a picture of a map that no longer answers anything they do to it. Loading it
  // again is the honest answer, and it costs one read of a local database.
  window.addEventListener('pageshow', event => {
    if (event.persisted && tornDown) {
      location.reload();
    }
  });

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
