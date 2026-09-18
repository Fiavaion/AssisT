/**
 * FreeMind `.mm`: the one interchange format that reaches the tools students actually use.
 *
 * A student arrives with a map made in Coggle, MindMeister, XMind or Freeplane and leaves for a
 * tutor or a group project using something else. `.mm` is plain XML, openly specified, and read by
 * all of those, so one reader and one writer reaches six tools (ADR 0003). Unlike Markdown and
 * OPML it carries colour, symbols, the done tick, collapsed state and cross-links.
 *
 * Export writes FreeMind 1.0.1, the oldest reader still in the field. Import accepts FreeMind and
 * Freeplane and ignores everything it does not know, because a file that is 90% readable should
 * open rather than fail.
 *
 * **Why the XML is parsed by hand.** `core/` has no DOM (ADR 0001) and the purity suite asserts it,
 * so `DOMParser` is not available here — the same reason `opml.js` scans its own tags. The scanner
 * below is stricter than that one because a `.mm` file is a real XML document from another program:
 * it rejects a mismatched or unclosed tag rather than half-reading a truncated download. It knows
 * elements, attributes, text, CDATA, the five predefined entities and numeric character references;
 * it skips comments and processing instructions; and it refuses outright a DOCTYPE carrying an
 * internal subset, which is where an entity expansion bomb would live. Nothing is ever fetched, no
 * external DTD is loaded, and text becomes a string in the model — never markup.
 *
 * Every import is hostile input: node count and depth are capped, the scanner and the tree builder
 * both loop rather than recurse so a deeply nested file cannot overflow the stack, only http, https
 * and mailto links survive, and the finished map goes through the same `validateMap` as our own JSON.
 */

import { MindMapError, createMap, createNode, validateMap } from '../map-model.js';
import { walk } from '../map-ops.js';
import { BRANCH_COLOURS } from '../palette.js';

/**
 * How many nodes an import will read. A student's map is a few dozen nodes; the largest real one
 * this project has seen is under 400. Five thousand is far past any of them and far short of the
 * hundred thousand a generated or malicious file uses to make the editor hang.
 */
const MAX_NODES = 5000;

/** How deep an import will read. Beyond about twenty levels an outline stops being readable. */
const MAX_DEPTH = 100;

/**
 * A colour this close to grey carries no branch meaning — black body text, a grey default border —
 * so it is left to inherit rather than snapped to whichever palette entry happens to be nearest.
 */
const NEUTRAL_CHROMA = 40;

/** FreeMind's built-in icon for a completed task; ours is the `done` tick rather than a symbol. */
const DONE_ICON = 'button_ok';

/**
 * Symbols with a FreeMind equivalent, in both directions. The left column is the quick-pick set the
 * inspector offers; the right is FreeMind's built-in icon name. A symbol with no honest equivalent
 * is dropped on export and an icon outside this table is ignored on import, which is what keeps the
 * pairing reversible: no symbol ever turns into a different symbol on the way back.
 */
const SYMBOL_ICONS = Object.freeze([
  ['⭐', 'bookmark'],
  ['❗', 'yes'],
  ['❓', 'help'],
  ['💡', 'idea'],
  ['⚠️', 'messagebox_warning'],
  ['🔑', 'password'],
  ['✍️', 'pencil'],
  ['🔗', 'attach'],
]);

const ICON_FOR_SYMBOL = new Map(SYMBOL_ICONS);
const SYMBOL_FOR_ICON = new Map(SYMBOL_ICONS.map(([symbol, icon]) => [icon, symbol]));

/** Only these schemes leave a file with a node. A `.mm` may name any URL, including javascript:. */
const SAFE_SCHEME = /^(?:https?|mailto):/i;

/** XHTML elements that end a line of a note. Anything else is inline and keeps the line going. */
const BLOCK_ELEMENTS = new Set([
  'p',
  'div',
  'li',
  'tr',
  'blockquote',
  'pre',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);

/** Elements whose content is code, not prose, and so never becomes note text. */
const INERT_ELEMENTS = new Set(['script', 'style']);

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  // Not one of XML's five, but Freeplane's richcontent is XHTML and writes it anyway.
  nbsp: String.fromCharCode(0xa0),
};

/** 5000 as a student reads it, without reaching for a locale. */
const grouped = value => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const badFreeMind = detail => new MindMapError('BAD_FREEMIND', detail);

/**
 * Escape for an XML attribute or text node. Newlines become numeric escapes because an XML parser
 * is required to fold a literal newline in an attribute into a space, which would quietly destroy
 * a multi-line label.
 */
function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\r/g, '&#13;')
    .replace(/\n/g, '&#10;');
}

/**
 * Resolve the five predefined entities and numeric character references. An entity this build does
 * not define is left as it was written: a file that says `&sigma;` should show those letters rather
 * than lose them, and with no DTD loaded there is nothing else it could honestly mean.
 */
function decodeXml(value) {
  if (!value.includes('&')) {
    return value;
  }
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body) => {
    if (body[0] !== '#') {
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body)
        ? NAMED_ENTITIES[body]
        : whole;
    }
    const hex = body[1] === 'x' || body[1] === 'X';
    const code = parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
    const usable =
      Number.isInteger(code) &&
      code >= 0 &&
      code <= 0x10ffff &&
      !(code >= 0xd800 && code <= 0xdfff);
    return usable ? String.fromCodePoint(code) : whole;
  });
}

const isSpace = code => code === 32 || code === 9 || code === 10 || code === 13;

/**
 * Step past a `<!…>` declaration, refusing a DOCTYPE that carries an internal subset.
 *
 * The subset is where `<!ENTITY lol9 …>` lives, so refusing it at the bracket — before a single
 * expansion — is what makes a billion-laughs file fail in microseconds rather than filling memory.
 * Quotes are tracked so a `>` inside a SYSTEM identifier cannot end the declaration early.
 *
 * @returns {number} the index just past the declaration.
 */
function skipDeclaration(xml, start) {
  let cursor = start + 2;
  let quote = 0;
  while (cursor < xml.length) {
    const character = xml[cursor];
    if (quote) {
      if (character === quote) {
        quote = 0;
      }
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === '[') {
      throw new MindMapError(
        'UNSAFE_XML',
        'This file declares its own XML entities, which can expand without limit, so it has not been read.'
      );
    } else if (character === '>') {
      return cursor + 1;
    }
    cursor += 1;
  }
  throw badFreeMind('A declaration near the top of this file is never closed.');
}

/**
 * Walk an XML document once, announcing elements and text as they arrive.
 *
 * Push rather than pull, and a loop rather than recursion, so the caller can stop on the five
 * thousandth node of a hundred thousand node file and so nesting cannot overflow the stack.
 *
 * @param {string} xml
 * @param {{open: (name: string, attributes: Object) => void, close: (name: string) => void,
 *   text: (value: string) => void}} handlers - element names and attribute names arrive lower-cased.
 * @throws {MindMapError} BAD_FREEMIND for anything malformed, UNSAFE_XML for a DOCTYPE subset.
 */
function scanXml(xml, handlers) {
  const stack = [];
  const length = xml.length;
  let index = 0;

  while (index < length) {
    const next = xml.indexOf('<', index);
    if (next === -1) {
      handlers.text(decodeXml(xml.slice(index)));
      break;
    }
    if (next > index) {
      handlers.text(decodeXml(xml.slice(index, next)));
    }

    if (xml.startsWith('<!--', next)) {
      const end = xml.indexOf('-->', next + 4);
      if (end === -1) {
        throw badFreeMind('A comment in this file is never closed.');
      }
      index = end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', next)) {
      const end = xml.indexOf(']]>', next + 9);
      if (end === -1) {
        throw badFreeMind('A CDATA section in this file is never closed.');
      }
      handlers.text(xml.slice(next + 9, end));
      index = end + 3;
      continue;
    }
    if (xml.startsWith('<?', next)) {
      const end = xml.indexOf('?>', next + 2);
      if (end === -1) {
        throw badFreeMind('A processing instruction in this file is never closed.');
      }
      index = end + 2;
      continue;
    }
    if (xml.startsWith('<!', next)) {
      index = skipDeclaration(xml, next);
      continue;
    }

    const tag = readTag(xml, next);
    index = tag.end;
    if (tag.closing) {
      const opened = stack.pop();
      if (opened !== tag.name) {
        throw badFreeMind(
          `The tag </${tag.name}> closes ${opened ? `<${opened}>` : 'nothing'}, so this file is not valid XML.`
        );
      }
      handlers.close(tag.name);
      continue;
    }
    handlers.open(tag.name, tag.attributes);
    if (tag.selfClosing) {
      handlers.close(tag.name);
    } else {
      stack.push(tag.name);
    }
  }

  if (stack.length > 0) {
    throw badFreeMind(
      `The tag <${stack[stack.length - 1]}> is never closed, so this file is cut short.`
    );
  }
}

/**
 * Read one tag, starting at its `<`.
 *
 * @returns {{name: string, attributes: Object, closing: boolean, selfClosing: boolean, end: number}}
 */
function readTag(xml, start) {
  const length = xml.length;
  let cursor = start + 1;
  const closing = xml[cursor] === '/';
  if (closing) {
    cursor += 1;
  }

  const nameStart = cursor;
  while (cursor < length) {
    const code = xml.charCodeAt(cursor);
    if (isSpace(code) || code === 47 || code === 62) {
      break;
    }
    cursor += 1;
  }
  const name = xml.slice(nameStart, cursor).toLowerCase();
  if (name === '') {
    throw badFreeMind('A tag in this file has no name, so it is not valid XML.');
  }

  const attributes = {};
  let selfClosing = false;
  for (;;) {
    while (cursor < length && isSpace(xml.charCodeAt(cursor))) {
      cursor += 1;
    }
    if (cursor >= length) {
      throw badFreeMind(`The tag <${name}> is never closed, so this file is cut short.`);
    }
    if (xml[cursor] === '>') {
      cursor += 1;
      break;
    }
    if (xml[cursor] === '/') {
      if (xml[cursor + 1] !== '>') {
        throw badFreeMind(`The tag <${name}> has a stray slash, so this file is not valid XML.`);
      }
      selfClosing = true;
      cursor += 2;
      break;
    }

    const attributeStart = cursor;
    while (cursor < length) {
      const code = xml.charCodeAt(cursor);
      if (isSpace(code) || code === 61 || code === 47 || code === 62) {
        break;
      }
      cursor += 1;
    }
    const attribute = xml.slice(attributeStart, cursor).toLowerCase();
    if (attribute === '') {
      throw badFreeMind(`The tag <${name}> holds something that is not an attribute.`);
    }
    while (cursor < length && isSpace(xml.charCodeAt(cursor))) {
      cursor += 1;
    }
    if (xml[cursor] !== '=') {
      throw badFreeMind(`The ${attribute} attribute of <${name}> has no value.`);
    }
    cursor += 1;
    while (cursor < length && isSpace(xml.charCodeAt(cursor))) {
      cursor += 1;
    }
    const quote = xml[cursor];
    if (quote !== '"' && quote !== "'") {
      throw badFreeMind(`The ${attribute} attribute of <${name}> is not quoted.`);
    }
    const valueEnd = xml.indexOf(quote, cursor + 1);
    if (valueEnd === -1) {
      throw badFreeMind(`The ${attribute} attribute of <${name}> is never closed.`);
    }
    // XML folds a literal tab or newline inside an attribute to a space; a character reference for
    // one does not fold, which is how a multi-line label survives the trip.
    attributes[attribute] = decodeXml(xml.slice(cursor + 1, valueEnd).replace(/[\t\r\n]/g, ' '));
    cursor = valueEnd + 1;
  }

  return { name, attributes, closing, selfClosing, end: cursor };
}

/** `#rgb`, `#rrggbb` or `#rrggbbaa` as three channels; null for anything else. */
function parseHex(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const digits = value.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]+$/.test(digits)) {
    return null;
  }
  if (digits.length === 3) {
    return [0, 1, 2].map(at => parseInt(digits[at] + digits[at], 16));
  }
  if (digits.length === 6 || digits.length === 8) {
    return [0, 2, 4].map(at => parseInt(digits.slice(at, at + 2), 16));
  }
  return null;
}

/**
 * The palette index a foreign colour becomes.
 *
 * @param {string} value - a colour as another tool wrote it.
 * @returns {number|null} an index into BRANCH_COLOURS, or null to inherit from the branch.
 */
function snapColour(value) {
  const rgb = parseHex(value);
  if (!rgb) {
    return null;
  }
  if (Math.max(...rgb) - Math.min(...rgb) < NEUTRAL_CHROMA) {
    return null;
  }
  let nearest = null;
  let best = Infinity;
  for (let index = 0; index < BRANCH_COLOURS.length; index += 1) {
    const target = parseHex(BRANCH_COLOURS[index].fill);
    const distance =
      (rgb[0] - target[0]) ** 2 + (rgb[1] - target[1]) ** 2 + (rgb[2] - target[2]) ** 2;
    if (distance < best) {
      best = distance;
      nearest = index;
    }
  }
  return nearest;
}

/**
 * A link a student can safely follow, or null.
 *
 * Control characters are stripped before the scheme is tested, because `java&#9;script:` is the
 * oldest way of smuggling one past a check that only looks at the start of the string.
 */
function safeLink(url) {
  if (typeof url !== 'string') {
    return null;
  }
  const cleaned = url.replace(/[\x00- ]+/g, '').trim();
  return SAFE_SCHEME.test(cleaned) ? cleaned : null;
}

/** The note as it is written to a file: the node's own notes, then what `.mm` has nowhere else. */
function noteLines(node) {
  const lines = node.notes ? node.notes.split('\n') : [];
  const source = node.source || {};
  if (source.quote) {
    lines.push(`“${source.quote}”`);
  }
  if (source.title) {
    lines.push(`Source: ${source.title}`);
  }
  return lines;
}

/**
 * Write a map as a FreeMind 1.0.1 document.
 *
 * Node ids are renumbered `ID_0`, `ID_1`, … in outline order rather than carried across: FreeMind
 * treats an ID as an XML name, our ids are whatever the store generated, and nothing outside the
 * file refers to them.
 *
 * @param {Object} map
 * @returns {string} a `.mm` document ending in a newline.
 */
export function toFreeMind(map) {
  const fileIds = new Map();
  let serial = 0;
  walk(map, node => {
    fileIds.set(node.id, `ID_${serial}`);
    serial += 1;
  });

  const arrowsFrom = new Map();
  for (const link of map.links) {
    if (!fileIds.has(link.from) || !fileIds.has(link.to)) {
      continue;
    }
    const existing = arrowsFrom.get(link.from) || [];
    existing.push(fileIds.get(link.to));
    arrowsFrom.set(link.from, existing);
  }

  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<map version="1.0.1">'];
  const open = [];
  const closeTo = depth => {
    while (open.length > depth) {
      lines.push(`${'  '.repeat(open.pop() + 1)}</node>`);
    }
  };

  walk(map, (node, depth, parent) => {
    closeTo(depth);
    const pad = '  '.repeat(depth + 1);
    const attributes = [`ID="${fileIds.get(node.id)}"`, `TEXT="${escapeXml(node.text)}"`];

    // FreeMind hangs the first level of a map either side of the centre; anything deeper follows
    // its parent, so POSITION belongs on the root's children and nowhere else.
    if (parent && parent.id === map.rootId) {
      attributes.push(
        `POSITION="${parent.children.indexOf(node.id) % 2 === 0 ? 'right' : 'left'}"`
      );
    }
    if (node.collapsed) {
      attributes.push('FOLDED="true"');
    }
    const colour = BRANCH_COLOURS[node.colour];
    if (colour) {
      attributes.push(`BACKGROUND_COLOR="${colour.fill}"`, `COLOR="${colour.ink}"`);
    }
    const link = safeLink(node.source && node.source.url);
    if (link) {
      attributes.push(`LINK="${escapeXml(link)}"`);
    }

    const inner = [];
    const note = noteLines(node);
    if (note.length > 0) {
      inner.push(
        `${pad}  <richcontent TYPE="NOTE">`,
        `${pad}    <html>`,
        `${pad}      <head/>`,
        `${pad}      <body>`,
        ...note.map(line => `${pad}        <p>${escapeXml(line)}</p>`),
        `${pad}      </body>`,
        `${pad}    </html>`,
        `${pad}  </richcontent>`
      );
    }
    if (node.done) {
      inner.push(`${pad}  <icon BUILTIN="${DONE_ICON}"/>`);
    }
    const icon = ICON_FOR_SYMBOL.get(node.symbol);
    if (icon) {
      inner.push(`${pad}  <icon BUILTIN="${icon}"/>`);
    }
    for (const destination of arrowsFrom.get(node.id) || []) {
      inner.push(
        `${pad}  <arrowlink DESTINATION="${destination}" STARTARROW="None" ENDARROW="Default"/>`
      );
    }

    if (node.children.length > 0) {
      lines.push(`${pad}<node ${attributes.join(' ')}>`, ...inner);
      open.push(depth);
    } else if (inner.length > 0) {
      lines.push(`${pad}<node ${attributes.join(' ')}>`, ...inner, `${pad}</node>`);
    } else {
      lines.push(`${pad}<node ${attributes.join(' ')}/>`);
    }
  });

  closeTo(0);
  lines.push('</map>');
  return `${lines.join('\n')}\n`;
}

/**
 * Collect the text of a richcontent body, one line per block element.
 *
 * FreeMind and Freeplane indent their XHTML, so whitespace between two paragraphs would otherwise
 * read as a blank line between them. Flushing only at a block end, and trimming what was collected,
 * keeps the paragraph breaks a student wrote and discards the ones the file's layout invented.
 */
function richContentReader(kind, record, depth) {
  const lines = [];
  let buffer = '';
  let inert = 0;

  const flush = () => {
    lines.push(buffer.trim());
    buffer = '';
  };

  return {
    kind,
    record,
    /** The element depth of the `<richcontent>` itself, so its own close can be told apart. */
    depth,
    open(name) {
      if (inert > 0) {
        inert += 1;
      } else if (INERT_ELEMENTS.has(name)) {
        inert = 1;
      } else if (name === 'br') {
        flush();
      }
    },
    close(name) {
      if (inert > 0) {
        inert -= 1;
      } else if (BLOCK_ELEMENTS.has(name)) {
        flush();
      }
    },
    text(value) {
      if (inert === 0) {
        buffer += value;
      }
    },
    /** @returns {string[]} the collected lines, without the blank ones the layout added. */
    finish() {
      if (buffer.trim() !== '') {
        flush();
      }
      while (lines.length > 0 && lines[0] === '') {
        lines.shift();
      }
      while (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop();
      }
      return lines;
    },
  };
}

/**
 * Read a FreeMind or Freeplane document into a map.
 *
 * @param {string} xmlText
 * @param {Object} [options]
 * @param {string} [options.title='Imported map'] - used when the root node has no text of its own;
 *   the wiring passes the file's name, which is where `.mm` keeps a map's title.
 * @param {string} [options.id] - map id; taken from `ids()` when absent.
 * @param {() => string} [options.ids] - fresh id source; core never calls crypto.
 * @returns {Object} a valid map.
 * @throws {MindMapError} UNSAFE_XML for a DOCTYPE declaring entities, BAD_FREEMIND when the file is
 *   not readable XML or holds no map, TOO_MANY_NODES and TOO_DEEP when it exceeds the import caps,
 *   INVALID_MAP (with a `problems` array) if what it describes is not a tree.
 */
export function fromFreeMind(xmlText, options = {}) {
  const { title: fallbackTitle = 'Imported map', id, ids = defaultIds() } = options;

  const records = [];
  const byFileId = new Map();
  const roots = [];
  const stack = [];
  let sawMap = false;
  let depth = 0;
  let rich = null;

  const current = () => stack[stack.length - 1];

  const openNode = attributes => {
    if (stack.length >= MAX_DEPTH) {
      throw new MindMapError(
        'TOO_DEEP',
        `This file nests nodes more than ${MAX_DEPTH} levels deep, which is deeper than a mind map can be read, so it has not been opened.`
      );
    }
    if (records.length >= MAX_NODES) {
      throw new MindMapError(
        'TOO_MANY_NODES',
        `This file holds more than ${grouped(MAX_NODES)} nodes, which is more than a mind map can show, so it has not been opened.`
      );
    }
    const parent = current() || null;
    const record = {
      id: ids(),
      parent,
      children: [],
      text: typeof attributes.text === 'string' ? attributes.text : '',
      notes: '',
      collapsed: attributes.folded === 'true',
      // Freeplane fills a node with BACKGROUND_COLOR and inks its text with COLOR; Coggle and
      // FreeMind 0.9 use COLOR alone for the branch. Take the fill first, and the ink only as the
      // fallback, so a file that carries both does not come back the colour of its own lettering.
      colour: snapColour(attributes.background_color || attributes.color),
      symbol: null,
      done: false,
      url: safeLink(attributes.link),
      destinations: [],
    };
    records.push(record);
    if (parent) {
      parent.children.push(record);
    } else {
      roots.push(record);
    }
    if (typeof attributes.id === 'string' && !byFileId.has(attributes.id)) {
      byFileId.set(attributes.id, record);
    }
    stack.push(record);
  };

  scanXml(String(xmlText), {
    open(name, attributes) {
      depth += 1;
      if (rich) {
        rich.open(name);
        return;
      }
      if (name === 'map') {
        sawMap = true;
      } else if (name === 'node') {
        openNode(attributes);
      } else if (name === 'richcontent' && current()) {
        rich = richContentReader(String(attributes.type || '').toUpperCase(), current(), depth);
      } else if (name === 'icon' && current()) {
        const builtin = attributes.builtin;
        if (builtin === DONE_ICON) {
          current().done = true;
        } else if (SYMBOL_FOR_ICON.has(builtin) && current().symbol === null) {
          current().symbol = SYMBOL_FOR_ICON.get(builtin);
        }
      } else if (name === 'arrowlink' && current() && attributes.destination) {
        current().destinations.push(attributes.destination);
      }
    },
    close(name) {
      if (rich) {
        if (depth === rich.depth) {
          const lines = rich.finish();
          if (rich.kind === 'NOTE') {
            rich.record.notes = lines.join('\n');
          } else if (rich.kind === 'NODE') {
            rich.record.text = lines.join(' ').replace(/\s+/g, ' ').trim();
          }
          rich = null;
        } else {
          rich.close(name);
        }
      } else if (name === 'node') {
        stack.pop();
      }
      depth -= 1;
    },
    text(value) {
      if (rich) {
        rich.text(value);
      }
    },
  });

  if (!sawMap) {
    throw badFreeMind('This file has no <map> element, so it is not a FreeMind mind map.');
  }
  if (roots.length === 0) {
    throw badFreeMind('This file holds no node, so there is no map in it to open.');
  }

  // FreeMind allows one node under <map>; a file with more has been hand-edited or concatenated,
  // and hanging the extras under the first loses nothing.
  const root = roots[0];
  for (const extra of roots.slice(1)) {
    extra.parent = root;
    root.children.push(extra);
  }

  const base = createMap({
    id: id || ids(),
    title: root.text.trim() || fallbackTitle,
    rootId: root.id,
    rootText: root.text,
  });

  const nodes = {};
  for (const record of records) {
    nodes[record.id] = createNode({
      id: record.id,
      text: record.text,
      notes: record.notes,
      children: record.children.map(child => child.id),
      parentId: record.parent ? record.parent.id : null,
      collapsed: record.collapsed,
      // The centre always draws with a branch colour, so a file that names none still gets one.
      colour:
        record === root && record.colour === null ? base.nodes[root.id].colour : record.colour,
      symbol: record.symbol,
      source: record.url ? { url: record.url, quote: '', title: '' } : null,
      done: record.done,
    });
  }

  const links = [];
  const seen = new Set();
  for (const record of records) {
    for (const destination of record.destinations) {
      const target = byFileId.get(destination);
      if (!target || target === record) {
        continue;
      }
      const linkId = `${record.id}->${target.id}`;
      if (seen.has(linkId)) {
        continue;
      }
      seen.add(linkId);
      links.push({ id: linkId, from: record.id, to: target.id, label: '' });
    }
  }

  const map = { ...base, nodes, links };
  const problems = validateMap(map);
  if (problems.length > 0) {
    const error = new MindMapError(
      'INVALID_MAP',
      `This mind map file is damaged: ${problems.map(problem => problem.message).join(' ')}`
    );
    error.problems = problems;
    throw error;
  }

  return map;
}

/** Ids for a caller that did not bring its own: unique within this map, and nothing more. */
function defaultIds() {
  let seen = 0;
  return () => `imported-${++seen}`;
}
