/**
 * The File menu: everything a map does with files, under one button.
 *
 * Start a map, open another, save, save a copy, bring an outline in, send one out. The four map
 * commands are callbacks the page supplies — this module owns no database and no dialog — while
 * import and export are done here, beside the serialisers they mirror.
 *
 * ADR 0001 puts the export half plainly: export is the outline. Markdown, OPML and JSON are the
 * round trips (JSON is the lossless one); SVG and PNG are snapshots. All five are built by the
 * serialisers in `core/`, so a picture on disk and a picture on screen come from the same layout.
 *
 * The picture is exported on a white ground whatever the editor's theme is: it is going into a
 * document, an assignment or a printer, not back into the editor.
 *
 * @module pages/mind-map/file-menu
 */

import { layoutMap } from '../../features/mindMap/core/layout.js';
import { fromJSON, toJSON } from '../../features/mindMap/core/serialisers/json.js';
import { fromMarkdown, toMarkdown } from '../../features/mindMap/core/serialisers/markdown.js';
import { fromOPML, toOPML } from '../../features/mindMap/core/serialisers/opml.js';
import { toSVG } from '../../features/mindMap/core/serialisers/svg.js';
import { attachAccessibleHandler } from '../../utils/event-handlers.js';

import './file-menu.css';

/** Matches the padding core/serialisers/svg.js puts around the bounds. */
const SVG_PADDING = 24;

/** Twice the CSS size so the picture stays crisp when zoomed or printed; capped so a 3x screen
 *  does not ask for a canvas four times larger than it needs. */
const pngScale = () => Math.min(2 * (window.devicePixelRatio || 1), 4);

/** File names are the map's title; 60 characters is long enough to recognise and short enough to
 *  survive every file system this could land on. */
const MAX_NAME = 60;

/** Ids must be unique per document; a page could hold more than one menu. */
let menuSerial = 0;

/** Fallback ids for an imported outline. The core never calls crypto, so the caller supplies them. */
let importSerial = 0;
const freshId = () =>
  window.crypto && typeof window.crypto.randomUUID === 'function'
    ? window.crypto.randomUUID()
    : `mm-import-${Date.now().toString(36)}-${(importSerial += 1)}`;

/**
 * A file name from a map title: lower case, words joined by hyphens, nothing a file system minds.
 *
 * @param {string} title
 * @returns {string} never empty.
 */
export function slugify(title) {
  const slug = String(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_NAME)
    .replace(/-+$/, '');
  return slug || 'mind-map';
}

/** Hand the browser a file. The anchor is removed straight away; the URL is released with it. */
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

const loadImage = source =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The picture could not be drawn.'));
    image.src = source;
  });

/**
 * Read a file into a map, sniffing the format by extension and then by content.
 *
 * Exported so the sniffing rules can be graded directly: the file a student picks may have come
 * from any outliner, and the extension is a hint rather than a promise.
 *
 * @param {string} filename
 * @param {string} text
 * @returns {Object} a valid map.
 * @throws {MindMapError} from whichever parser was chosen.
 */
export function parseImport(filename, text) {
  const name = String(filename || '');
  const lower = name.toLowerCase();
  const title = name.replace(/\.[^.]+$/, '').trim() || 'Imported map';
  const options = { title, ids: freshId };

  if (lower.endsWith('.json')) {
    return fromJSON(text);
  }
  if (lower.endsWith('.opml')) {
    return fromOPML(text, options);
  }
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
    return fromMarkdown(text, options);
  }

  const start = String(text).trimStart();
  if (start.startsWith('{')) {
    return fromJSON(text);
  }
  if (/<opml[\s>]/i.test(start)) {
    return fromOPML(text, options);
  }
  return fromMarkdown(text, options);
}

const readFile = file =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error('The file could not be read.'));
    reader.readAsText(file);
  });

/**
 * Mount the File menu.
 *
 * @param {HTMLElement} host - emptied on mount.
 * @param {Object} options
 * @param {Object} options.history - a `createHistory` instance; the map is read from `current()`.
 * @param {() => SVGSVGElement} [options.getSvgElement] - the live canvas, read for the layout mode
 *   so the exported picture matches the one the student is looking at.
 * @param {(text: string) => void} [options.announce]
 * @param {(text: string, kind: string) => void} [options.notify] - the page's toast. A failure
 *   here is a file that did not arrive or did not leave, and a live region is only heard by a
 *   screen reader: everything that goes wrong is said AND shown.
 * @param {(map: Object) => void} [options.onImport] - handed the parsed map; the page decides
 *   whether that replaces the open map or starts a new one.
 * @param {() => void} [options.onNew] - start a map. The page owns the dialog and the database;
 * @param {() => void} [options.onOpen] - open another map;
 * @param {() => void} [options.onSave] - write this one now;
 * @param {() => void} [options.onSaveAs] - write a copy of it under a new name.
 * @returns {{destroy: () => void}}
 */
export function mountFileMenu(host, options = {}) {
  const {
    history,
    getSvgElement,
    announce = () => {},
    notify = () => {},
    onImport = () => {},
    onNew = () => {},
    onOpen = () => {},
    onSave = () => {},
    onSaveAs = () => {},
  } = options;

  /** Say it to a screen reader and show it to everyone else. */
  const reportFailure = text => {
    announce(text);
    notify(text, 'error');
  };

  menuSerial += 1;
  const menuId = `mm-file-menu-${menuSerial}`;
  const cleanups = [];

  const root = document.createElement('div');
  root.className = 'mm-file';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'mm-file__button';
  button.textContent = 'File';
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', menuId);
  button.dataset.testid = 'file-button';

  const menu = document.createElement('div');
  menu.className = 'mm-file__menu';
  menu.id = menuId;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'File');
  menu.hidden = true;

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.className = 'mm-file__file';
  fileInput.accept = '.md,.markdown,.opml,.json';
  fileInput.setAttribute('aria-label', 'Import a mind map file');
  fileInput.dataset.testid = 'file-import';

  root.append(button, menu, fileInput);
  host.replaceChildren(root);

  const map = () => history.current();
  const nameFor = extension => `${slugify(map().title)}.${extension}`;

  /** The canvas records the layout it drew, so the picture on disk matches the one on screen. */
  const layoutOfView = () => {
    const svg = typeof getSvgElement === 'function' ? getSvgElement() : null;
    const mode = svg && svg.dataset.layoutMode === 'tree' ? 'tree' : 'map';
    return layoutMap(map(), { mode });
  };

  function saveText(text, extension, type) {
    const filename = nameFor(extension);
    downloadBlob(new Blob([text], { type: `${type};charset=utf-8` }), filename);
    announce(`Downloaded ${filename}`);
  }

  async function savePng() {
    const layout = layoutOfView();
    const width = layout.bounds.maxX - layout.bounds.minX + SVG_PADDING * 2;
    const height = layout.bounds.maxY - layout.bounds.minY + SVG_PADDING * 2;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) {
      reportFailure('This browser could not draw the picture, so try the SVG export instead.');
      return;
    }

    const scale = pngScale();
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);

    const url = URL.createObjectURL(
      new Blob([toSVG(map(), layout)], { type: 'image/svg+xml;charset=utf-8' })
    );
    try {
      const image = await loadImage(url);
      // A PNG has no transparency story worth telling here: a map dropped into a document on a
      // white page should not come with a checkerboard behind it.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      const filename = nameFor('png');
      downloadBlob(blob, filename);
      announce(`Downloaded ${filename}`);
    } catch (error) {
      reportFailure(`The picture could not be saved: ${error.message}`);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function copyMarkdown() {
    const text = toMarkdown(map());
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      reportFailure('This browser did not allow copying; use the Markdown download instead.');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      announce('Copied the map as Markdown');
    } catch (error) {
      reportFailure(`The map could not be copied: ${error.message}`);
    }
  }

  // What the map does, then what leaves it. The four commands go first because they are what a
  // student reaches for daily; the six exports are gathered under a heading because six file
  // formats in a flat list of eleven items is a wall to read past.
  const entries = [
    { label: 'New map…', run: onNew },
    { label: 'Open…', run: onOpen },
    { separator: true },
    { label: 'Save', run: onSave },
    { label: 'Save as…', run: onSaveAs },
    { separator: true },
    { label: 'Import a file…', run: () => fileInput.click() },
    {
      group: 'Export',
      entries: [
        { label: 'Markdown (.md)', run: () => saveText(toMarkdown(map()), 'md', 'text/markdown') },
        { label: 'OPML (.opml)', run: () => saveText(toOPML(map()), 'opml', 'text/x-opml') },
        { label: 'JSON (.json)', run: () => saveText(toJSON(map()), 'json', 'application/json') },
        {
          label: 'SVG (.svg)',
          run: () => saveText(toSVG(map(), layoutOfView()), 'svg', 'image/svg+xml'),
        },
        { label: 'PNG (.png)', run: savePng },
        { label: 'Copy as Markdown', run: copyMarkdown },
      ],
    },
  ];

  /** Every menu item in document order, which is the order the arrow keys walk. */
  const items = [];

  /**
   * @param {HTMLElement} parent - the menu, or a group inside it.
   * @param {Array<Object>} list
   */
  function buildItems(parent, list) {
    for (const entry of list) {
      if (entry.separator) {
        const rule = document.createElement('div');
        rule.className = 'mm-file__separator';
        rule.setAttribute('role', 'separator');
        parent.appendChild(rule);
        continue;
      }
      if (entry.group) {
        const group = document.createElement('div');
        group.className = 'mm-file__group';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', entry.group);
        // The heading is the same word the group is named by, so it is hidden from the
        // accessibility tree rather than read twice — and a menu whose children are not all menu
        // items is a menu a screen reader has to guess its way through.
        const label = document.createElement('span');
        label.className = 'mm-file__group-label';
        label.setAttribute('aria-hidden', 'true');
        label.textContent = entry.group;
        group.appendChild(label);
        parent.appendChild(group);
        buildItems(group, entry.entries);
        continue;
      }
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'mm-file__item';
      item.setAttribute('role', 'menuitem');
      // Roving focus: one stop for the whole menu, moved with the arrow keys. The list is flat
      // even where the markup is not, so an arrow key crosses the group boundary without noticing.
      item.tabIndex = -1;
      item.textContent = entry.label;
      parent.appendChild(item);
      items.push(item);
      cleanups.push(
        attachAccessibleHandler(item, `Mind map file ${entry.label}`, () => {
          // Closed first: every one of these either opens a modal or hands the browser a file, and
          // a menu left standing behind either is one the student comes back to still open.
          close(true);
          entry.run();
        })
      );
    }
  }

  buildItems(menu, entries);

  function open() {
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    items[0].focus();
  }

  /**
   * Hide the menu.
   *
   * `open()` always puts the keyboard on the first item, and a hidden element cannot hold it:
   * Chrome drops it on `<body>`, which is the top of the page with the student's place lost. So
   * any close while the menu holds the keyboard hands it back, whatever the caller asked for —
   * Tab included, which then carries on from the File button to whatever follows it in the header
   * rather than from nowhere at all.
   *
   * @param {boolean} returnFocus - true when the button should take the keyboard even if the menu
   *   never had it: Escape, the toggle, and the item that was just pressed.
   */
  function close(returnFocus) {
    if (menu.hidden) {
      return;
    }
    if (returnFocus || menu.contains(document.activeElement)) {
      button.focus();
    }
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  }

  cleanups.push(
    attachAccessibleHandler(button, 'Mind map file menu', () => {
      if (menu.hidden) {
        open();
      } else {
        close(true);
      }
    })
  );

  const onButtonKeydown = event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open();
      if (event.key === 'ArrowUp') {
        items[items.length - 1].focus();
      }
    }
  };
  button.addEventListener('keydown', onButtonKeydown);
  cleanups.push(() => button.removeEventListener('keydown', onButtonKeydown));

  const onMenuKeydown = event => {
    const at = items.indexOf(document.activeElement);
    const step = to => {
      event.preventDefault();
      items[(to + items.length) % items.length].focus();
    };

    if (event.key === 'ArrowDown') {
      step(at + 1);
    } else if (event.key === 'ArrowUp') {
      step(at - 1);
    } else if (event.key === 'Home') {
      step(0);
    } else if (event.key === 'End') {
      step(items.length - 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.key === 'Tab') {
      // Tab leaves the menu behind rather than being trapped by it; focus goes where it would.
      close(false);
    }
  };
  menu.addEventListener('keydown', onMenuKeydown);
  cleanups.push(() => menu.removeEventListener('keydown', onMenuKeydown));

  // Capture phase, and the containment test is what keeps the menu alive rather than the phase.
  // Every control on this page is wired through the shared event helper, which stops the press
  // dead on its way up — so in the bubble phase this heard nothing from Help, Undo, a dock tab, an
  // outline row or a node on the canvas, and the menu stood open over whatever the student had
  // just pressed. Capture runs before any of them, and a press inside `root` still closes nothing.
  const onDocumentPress = event => {
    if (!root.contains(event.target)) {
      close(false);
    }
  };
  document.addEventListener('mousedown', onDocumentPress, true);
  cleanups.push(() => document.removeEventListener('mousedown', onDocumentPress, true));

  const onFileChosen = async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) {
      return;
    }
    try {
      const imported = parseImport(file.name, await readFile(file));
      announce(`Imported ${imported.title}`);
      onImport(imported);
    } catch (error) {
      reportFailure(error.message);
    } finally {
      // Clearing lets the student pick the same file again after fixing it.
      fileInput.value = '';
    }
  };
  fileInput.addEventListener('change', onFileChosen);
  cleanups.push(() => fileInput.removeEventListener('change', onFileChosen));

  return {
    destroy() {
      for (const cleanup of cleanups) {
        cleanup();
      }
      root.remove();
    },
  };
}
