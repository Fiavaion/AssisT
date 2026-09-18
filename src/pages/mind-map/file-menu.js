/**
 * The File menu: everything a map does with files, under one button.
 *
 * Start a map, open another, save, save a copy, bring an outline in, send one out. The four map
 * commands are callbacks the page supplies — this module owns no database and no dialog — while
 * import and export are done here, beside the serialisers they mirror.
 *
 * ADR 0001 puts the export half plainly: export is the outline. Markdown, OPML, FreeMind and JSON
 * are the round trips (JSON is the lossless one); SVG and PNG are snapshots. All of them are built
 * by the serialisers in `core/`, so a picture on disk and a picture on screen come from the same
 * layout.
 *
 * ADR 0003 adds the other half of that: a student arrives with maps from Coggle, MindMeister, XMind
 * or Freeplane and leaves for a tutor who uses one of them. `.mm` is the interchange format both
 * ways, `.xmind` comes in only, and a plain indented outline is read because it is what a student
 * pastes. The reading is `core/`'s and the zip is `utils/zip-reader.js`'s; what lives here is the
 * choosing, the announcing and the refusing.
 *
 * The picture is exported on a white ground whatever the editor's theme is: it is going into a
 * document, an assignment or a printer, not back into the editor.
 *
 * @module pages/mind-map/file-menu
 */

import { layoutMap } from '../../features/mindMap/core/layout.js';
import { MindMapError } from '../../features/mindMap/core/map-model.js';
import { nodeCount } from '../../features/mindMap/core/map-ops.js';
import { fromFreeMind, toFreeMind } from '../../features/mindMap/core/serialisers/freemind.js';
import { fromJSON, toJSON } from '../../features/mindMap/core/serialisers/json.js';
import { fromMarkdown, toMarkdown } from '../../features/mindMap/core/serialisers/markdown.js';
import { fromOPML, toOPML } from '../../features/mindMap/core/serialisers/opml.js';
import { fromOutlineText } from '../../features/mindMap/core/serialisers/outline-text.js';
import { fromXMind } from '../../features/mindMap/core/serialisers/xmind.js';
import { toSVG } from '../../features/mindMap/core/serialisers/svg.js';
import { attachAccessibleHandler } from '../../utils/event-handlers.js';
import { ZipError, readZip } from '../../utils/zip-reader.js';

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
function slugify(title) {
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

/** Every extension the import accepts, for the file input and for the library's copy of it. */
export const IMPORT_ACCEPT = '.mm,.xmind,.md,.markdown,.opml,.xml,.json,.txt';

/** Said when a second file is picked while one is still being read, from the menu or the input. */
const STILL_OPENING =
  'AssisT is still opening a file, so wait for that to finish before picking another.';

/** A map is text, and 5,000 nodes of it is small. Anything this big is not a map a student made. */
const MAX_IMPORT_MB = 25;
const MAX_IMPORT_BYTES = MAX_IMPORT_MB * 1024 * 1024;

/**
 * What a file's name says it holds. A `Map`, because the key comes off a file the student picked:
 * an object literal would answer a file called `notes.constructor` with a function.
 *
 * @type {ReadonlyMap<string, string>}
 */
const EXTENSION_FORMATS = new Map([
  ['json', 'json'],
  ['md', 'markdown'],
  ['markdown', 'markdown'],
  ['opml', 'opml'],
  ['xml', 'opml'],
  ['mm', 'freemind'],
  ['xmind', 'xmind'],
  ['txt', 'outline'],
]);

/** The words the announcement uses for each format. @type {ReadonlyMap<string, string>} */
const FORMAT_NAMES = new Map([
  ['json', 'an AssisT file'],
  ['markdown', 'Markdown'],
  ['opml', 'OPML'],
  ['freemind', 'FreeMind'],
  ['xmind', 'XMind'],
  ['outline', 'a text outline'],
]);

/** @param {string} filename @returns {string|null} the format the name claims, if it claims one. */
function extensionFormat(filename) {
  const match = /\.([^.]+)$/.exec(String(filename).toLowerCase());
  return (match && EXTENSION_FORMATS.get(match[1])) || null;
}

/**
 * What the first bytes of a file say it is, which is worth more than what it is called.
 *
 * @param {string} text
 * @returns {string|null} null when the text identifies nothing, so the name decides.
 */
function sniffFormat(text) {
  const start = String(text).trimStart();
  // Every zip starts with the local header signature, and those two letters survive a UTF-8 decode.
  if (start.startsWith('PK')) {
    return 'xmind';
  }
  const head = start.slice(0, 2048);
  if (/<map[\s>]/i.test(head)) {
    return 'freemind';
  }
  if (/<opml[\s>]/i.test(head)) {
    return 'opml';
  }
  if (start.startsWith('{')) {
    return 'json';
  }
  if (/^ {0,3}#{1,6}\s|^\s*[-*+]\s|^\s*\d+[.)]\s/m.test(start)) {
    return 'markdown';
  }
  return null;
}

/**
 * Choose the format: the extension first, the bytes when the extension is missing or wrong.
 *
 * They disagree only when the name is wrong — a Coggle outline saved as `.md`, a `.mm` renamed
 * `.xml`, an OPML file emailed as `.txt` — and then the bytes are right. A plain text outline is
 * the fallback because it reads anything: worst case a student gets one node per line.
 *
 * @param {string} filename
 * @param {string} text
 * @returns {string}
 */
function formatOf(filename, text) {
  const byContent = sniffFormat(text);
  const byName = extensionFormat(filename);
  if (byContent && byContent !== byName) {
    return byContent;
  }
  return byName || 'outline';
}

/**
 * @param {string} format
 * @param {string} text
 * @param {Object} options - `{title, ids}`, as every importer in `core/` takes them.
 * @returns {Object} a valid map.
 * @throws {MindMapError}
 */
function parseText(format, text, options) {
  switch (format) {
    case 'json':
      return fromJSON(text);
    case 'opml':
      return fromOPML(text, options);
    case 'freemind':
      return fromFreeMind(text, options);
    case 'markdown':
      return fromMarkdown(text, options);
    default:
      return fromOutlineText(text, options);
  }
}

/**
 * @param {File} file
 * @param {'text'|'bytes'} as
 * @returns {Promise<string|ArrayBuffer>}
 */
const readFile = (file, as) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(as === 'bytes' ? reader.result : String(reader.result));
    reader.onerror = () => reject(reader.error || new Error('The file could not be read.'));
    if (as === 'bytes') {
      reader.readAsArrayBuffer(file);
    } else {
      reader.readAsText(file);
    }
  });

/**
 * Unpack an `.xmind` archive and read its first sheet.
 *
 * Only the two content entries are ever unpacked. An XMind file carries the images and attachments
 * of every sheet, none of which is imported (ADR 0003), and unpacking them would spend a student's
 * time and memory on bytes that go straight in the bin.
 *
 * @param {File} file
 * @param {string} title
 * @param {Function} [decompressionStream]
 * @returns {Promise<{format: string, map: Object, sheetCount: number, sheetTitle: string}>}
 * @throws {ZipError|MindMapError}
 */
async function readXMind(file, title, decompressionStream) {
  const archive = await readZip(await readFile(file, 'bytes'), {
    include: name => name === 'content.json' || name === 'content.xml',
    decompressionStream,
  });
  const { map, sheetCount, sheetTitle } = fromXMind(
    { contentJson: archive.text('content.json'), contentXml: archive.text('content.xml') },
    { title, ids: freshId }
  );
  return { format: 'xmind', map, sheetCount, sheetTitle };
}

/**
 * Read a file a student picked into a map.
 *
 * The one front door for both the File menu and the library, so the two cannot drift on what a file
 * is. Nothing here writes anything: the caller decides what to do with the map that comes out.
 *
 * @param {File} file
 * @param {Object} [options]
 * @param {Function} [options.decompressionStream] - the inflater, defaulting to the platform's.
 *   Threaded through for the suite, which runs in jsdom where there is no `DecompressionStream`.
 * @returns {Promise<{format: string, map: Object, sheetCount: number, sheetTitle: string}>} the
 *   map, the format it was read as, and — for XMind, whose files hold several sheets and give up
 *   only the first — how many there were and which one came in. One sheet for every other format.
 * @throws {MindMapError} FILE_TOO_LARGE before the file is read, or whatever the chosen importer
 *   refuses the contents with; {@link ZipError} from an archive that cannot be trusted.
 */
export async function readImport(file, { decompressionStream } = {}) {
  const name = String(file.name || '');
  const title = name.replace(/\.[^.]+$/, '').trim() || 'Imported map';

  if (typeof file.size === 'number' && file.size > MAX_IMPORT_BYTES) {
    throw new MindMapError(
      'FILE_TOO_LARGE',
      `${name || 'That file'} is larger than ${MAX_IMPORT_MB} MB, so AssisT did not open it.`
    );
  }

  // A zip is bytes and everything else is text, so the archive has to be spotted before the read:
  // by name first, and then by the two letters every zip opens with, which a UTF-8 decode keeps.
  if (extensionFormat(name) === 'xmind') {
    return readXMind(file, title, decompressionStream);
  }
  const text = await readFile(file, 'text');
  if (sniffFormat(text) === 'xmind') {
    return readXMind(file, title, decompressionStream);
  }

  const format = formatOf(name, text);
  return {
    format,
    map: parseText(format, text, { title, ids: freshId }),
    sheetCount: 1,
    sheetTitle: '',
  };
}

/**
 * What an import did, in the words a student would use: the map's name, where it came from, and how
 * much of it there is. An XMind file holding several sheets says which one arrived, because the
 * others are not in the map and nothing else on screen would say so.
 *
 * @param {{format: string, map: Object, sheetCount: number, sheetTitle: string}} outcome
 * @returns {string}
 */
function openedSentence({ format, map, sheetCount, sheetTitle }) {
  const count = nodeCount(map);
  const opened = `Opened '${map.title}' from ${FORMAT_NAMES.get(format)}: ${count} node${
    count === 1 ? '' : 's'
  }.`;
  return sheetCount > 1
    ? `${opened} Opened the first of ${sheetCount} sheets, '${sheetTitle}'.`
    : opened;
}

/**
 * The sentence to show for a failed import.
 *
 * Every refusal the serialisers and the zip reader raise is already one sentence written for a
 * student, so it is shown as it is. Anything else — a disk that would not read, a browser without a
 * FileReader — is not, and a stack trace or the word "undefined" in a live region is worse than no
 * detail at all.
 *
 * @param {unknown} error
 * @returns {string}
 */
const refusalSentence = error =>
  error instanceof MindMapError || error instanceof ZipError
    ? error.message
    : 'That file could not be opened.';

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
 * @param {Function} [options.decompressionStream] - the inflater an `.xmind` archive is unpacked
 *   with, defaulting to the platform's `DecompressionStream`; threaded through for the suite.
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
    decompressionStream,
  } = options;

  /** Say it to a screen reader and show it to everyone else. */
  const reportFailure = text => {
    announce(text);
    notify(text, 'error');
  };

  /** Progress, said and shown the same way: a file that takes a second must not look like nothing. */
  const reportProgress = text => {
    announce(text);
    notify(text, 'info');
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
  fileInput.accept = IMPORT_ACCEPT;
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

  /** Set while a file is being read, so a second pick cannot race the first. */
  let importing = false;

  /** The item that opens the picker, so it can say why it cannot act while a file is coming in. */
  let importItem = null;

  const setImporting = busy => {
    importing = busy;
    if (busy) {
      root.setAttribute('aria-busy', 'true');
      importItem.setAttribute('aria-disabled', 'true');
    } else {
      root.removeAttribute('aria-busy');
      importItem.removeAttribute('aria-disabled');
    }
  };

  /**
   * Refuse, and give the keyboard back to the File button.
   *
   * The button is where the import was started from: the menu closes before the picker opens, so by
   * the time anything can be refused the item that was pressed is no longer on screen, and a hidden
   * element cannot hold focus.
   *
   * @param {string} text
   */
  const refuse = text => {
    reportFailure(text);
    if (button.isConnected) {
      button.focus();
    }
  };

  const pickFile = () => {
    if (importing) {
      refuse(STILL_OPENING);
      return;
    }
    fileInput.click();
  };

  // What the map does, then what leaves it. The four commands go first because they are what a
  // student reaches for daily; the seven exports are gathered under a heading because seven file
  // formats in a flat list of twelve items is a wall to read past.
  const entries = [
    { label: 'New map…', run: onNew },
    { label: 'Open…', run: onOpen },
    { separator: true },
    { label: 'Save', run: onSave },
    { label: 'Save as…', run: onSaveAs },
    { separator: true },
    { label: 'Import a file…', key: 'import', run: pickFile },
    {
      group: 'Export',
      entries: [
        { label: 'Markdown (.md)', run: () => saveText(toMarkdown(map()), 'md', 'text/markdown') },
        { label: 'OPML (.opml)', run: () => saveText(toOPML(map()), 'opml', 'text/x-opml') },
        {
          label: 'FreeMind (.mm)',
          // What a map loses on the way out has to be said before it leaves, not discovered in the
          // other tool: the quote and source a student captured while reading are the work.
          description:
            'Opens in XMind, Coggle, MindMeister and Freeplane. Colour, symbols, ticks and' +
            ' cross-links travel; a captured quote and its source become part of the note, and a' +
            ' citation link is left behind.',
          run: () => saveText(toFreeMind(map()), 'mm', 'application/x-freemind'),
        },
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
      if (entry.key === 'import') {
        importItem = item;
      }
      if (entry.description) {
        const hint = document.createElement('span');
        hint.className = 'mm-file__hint';
        hint.id = `${menuId}-hint-${items.length}`;
        // Hidden from the tree and read as the item's description instead: a screen reader walking
        // a menu should meet menu items, not loose runs of text between them, and a node that a
        // `aria-describedby` points straight at is used whether it is hidden or not.
        hint.setAttribute('aria-hidden', 'true');
        hint.textContent = entry.description;
        item.setAttribute('aria-describedby', hint.id);
        parent.appendChild(hint);
      }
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

  /**
   * Read the file the student picked.
   *
   * Reading one is work: a `.mm` file of a few thousand nodes is a few hundred milliseconds of
   * scanning, and an `.xmind` file has an inflate on top of that. So the wait is said as well as
   * shown, a second file picked mid-read is refused rather than raced, and the attempt always ends
   * with exactly one outcome — the map, or the sentence saying why not.
   */
  const onFileChosen = async () => {
    const file = fileInput.files && fileInput.files[0];
    // Clearing lets the student pick the same file again after fixing it.
    fileInput.value = '';
    if (!file) {
      return;
    }
    if (importing) {
      refuse(STILL_OPENING);
      return;
    }

    setImporting(true);
    reportProgress(`Opening ${file.name}…`);
    try {
      const outcome = await readImport(file, { decompressionStream });
      announce(openedSentence(outcome));
      onImport(outcome.map);
    } catch (error) {
      refuse(refusalSentence(error));
    } finally {
      setImporting(false);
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
