/**
 * XMind, read only (ADR 0003).
 *
 * A student who has been mapping in XMind arrives with a folder of `.xmind` files, and asking them
 * to open each one and re-export it is asking them not to bother. XMind reads FreeMind, so AssisT
 * writes `.mm` and never writes `.xmind`; this module is the other direction.
 *
 * An `.xmind` file is a zip. Unpacking it is `src/utils/zip-reader.js`'s job, so that this module
 * stays inside the `core/` contract — pure, no DOM, no `chrome.*` — and can be tested with two
 * strings. Current files hold `content.json`; files written before XMind 2021 hold `content.xml`,
 * and both layouts are read here because a student's folder holds both.
 *
 * What travels, and what does not:
 *
 * | XMind | AssisT |
 * | --- | --- |
 * | first sheet's `rootTopic` | the map; other sheets are counted and named, not imported |
 * | `title` | `text`, whitespace collapsed to one line |
 * | `children.attached` | children, in order |
 * | `children.detached` (floating topics) | children of one "Floating topics" node under the root |
 * | `notes.plain.content` | `notes` |
 * | `href` | `source.url`, but only `http`, `https` and `mailto` |
 * | `markerRefs` | `done` for `task-done`, otherwise a symbol from MARKER_SYMBOLS |
 * | `branch: "folded"` | `collapsed` |
 * | `relationships` | cross-links, when both ends are in the imported sheet |
 * | `style.properties["svg:fill"]` | the nearest branch colour, or inherited |
 * | positions, layout, images, attachments, summaries, boundaries | dropped (ADR 0001) |
 *
 * The file is treated as hostile throughout: no recursion anywhere, so depth cannot exhaust the
 * stack; node count and depth capped; markup in a title kept as text and never as markup; only
 * the five XML entities and numeric escapes decoded, so a declared entity bomb expands to nothing;
 * and the finished map put through the same `validateMap` as our own JSON before it is handed back.
 */

import { MindMapError, createMap, createNode, validateMap } from '../map-model.js';
import { addChild, addLink } from '../map-ops.js';
import { BRANCH_COLOURS } from '../palette.js';

/** More topics than a map a person made by hand, and more than the canvas can lay out usefully. */
export const MAX_NODES = 5000;

/** Deeper than any outline a student writes; a file past this is generated, not authored. */
export const MAX_DEPTH = 100;

/**
 * Each level of topic nesting costs four XML elements — `topic > children > topics > topic` — so
 * the document cap is the topic cap times four, with room for the sheet and content wrappers.
 */
const MAX_XML_DEPTH = MAX_DEPTH * 4 + 8;

/** A topic in the legacy layout is a handful of elements; this is the topic cap in those terms. */
const MAX_XML_ELEMENTS = MAX_NODES * 8;

/** The schemes a link may use. An `xmind:` or `file:` link means nothing outside XMind. */
const SAFE_SCHEMES = /^(?:https?|mailto):/i;

/** XMind ships these markers in eight colours; the colour carries nothing AssisT can keep. */
const family = (prefix, symbol) =>
  Object.fromEntries(
    ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'dark-blue', 'gray'].map(colour => [
      `${prefix}-${colour}`,
      symbol,
    ])
  );

/**
 * XMind markers to AssisT symbols, for the markers where AssisT has something that means the same
 * thing. `task-done` is not here: it sets the node's done tick rather than a symbol. Anything
 * absent — the progress fractions, the smileys, the month and people markers — is dropped rather
 * than approximated, because a symbol that means something else is worse than no symbol.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const MARKER_SYMBOLS = Object.freeze({
  'priority-1': '❗',
  'priority-2': '⚠️',
  'priority-3': '📌',
  'symbol-exclam': '❗',
  'symbol-question': '❓',
  'symbol-right': '✅',
  'symbol-info': '📖',
  ...family('star', '⭐'),
  ...family('flag', '🎯'),
});

/** The marker that ticks a node off rather than decorating it. */
const DONE_MARKER = 'task-done';

/** The one node floating topics hang from, so they are in the map without pretending to be in it. */
const FLOATING_TITLE = 'Floating topics';

const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A topic title is one line in the outline, so a title spread over several becomes one. */
const oneLine = value =>
  String(value === undefined || value === null ? '' : value)
    .replace(/\s+/g, ' ')
    .trim();

const safeHref = value => {
  const href = typeof value === 'string' ? value.trim() : '';
  return SAFE_SCHEMES.test(href) ? href : null;
};

const sourceOf = href => (href ? { url: href, quote: '', title: '' } : null);

/** The first marker with a symbol wins; a node carries one symbol, not a row of them. */
function readMarkers(ids) {
  let symbol = null;
  let done = false;
  for (const markerId of ids) {
    if (markerId === DONE_MARKER) {
      done = true;
    } else if (symbol === null && MARKER_SYMBOLS[markerId] !== undefined) {
      symbol = MARKER_SYMBOLS[markerId];
    }
  }
  return { symbol, done };
}

/** `#rgb` or `#rrggbb` to three channels, or null for anything else. */
function parseHex(value) {
  const hex = typeof value === 'string' ? value.trim() : '';
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(hex);
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (short) {
    return short.slice(1, 4).map(digit => parseInt(digit + digit, 16));
  }
  if (long) {
    return long.slice(1, 4).map(pair => parseInt(pair, 16));
  }
  return null;
}

/**
 * The branch colour closest to a foreign fill, so an imported map keeps the student's grouping
 * while every node still meets the contrast the palette was searched for. Null means inherit,
 * which is what an unstyled topic should do.
 *
 * @param {string} fill
 * @returns {number|null} an index into BRANCH_COLOURS.
 */
function nearestColour(fill) {
  const wanted = parseHex(fill);
  if (!wanted) {
    return null;
  }
  let best = null;
  let bestDistance = Infinity;
  BRANCH_COLOURS.forEach((colour, index) => {
    const channels = parseHex(colour.fill);
    const distance = channels.reduce(
      (total, channel, at) => total + (channel - wanted[at]) ** 2,
      0
    );
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  });
  return best;
}

// ---------------------------------------------------------------------------------------------
// The current layout: content.json
// ---------------------------------------------------------------------------------------------

/** One topic's fields, in the shape the builder consumes, from the current JSON layout. */
function jsonTopic(raw) {
  const topic = isObject(raw) ? raw : {};
  const children = isObject(topic.children) ? topic.children : {};
  const refs = Array.isArray(topic.markerRefs)
    ? topic.markerRefs
    : Array.isArray(topic.markers)
      ? topic.markers
      : [];
  const notes =
    isObject(topic.notes) && isObject(topic.notes.plain) ? topic.notes.plain.content : '';
  const style =
    isObject(topic.style) && isObject(topic.style.properties) ? topic.style.properties : {};

  return {
    id: typeof topic.id === 'string' ? topic.id : null,
    text: oneLine(topic.title),
    notes: typeof notes === 'string' ? notes.trim() : '',
    href: safeHref(topic.href),
    // A ref is `{markerId}` in every version seen, but older exporters wrote the bare id.
    markers: refs.map(ref =>
      typeof ref === 'string' ? ref : isObject(ref) ? String(ref.markerId || '') : ''
    ),
    collapsed: topic.branch === 'folded',
    colour: nearestColour(style['svg:fill']),
    attached: Array.isArray(children.attached) ? children.attached : [],
    detached: Array.isArray(children.detached) ? children.detached : [],
  };
}

/** The sheets of a content.json, or null when the text is not a usable one. */
function readJsonSheets(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { error: `The XMind content.json is not valid JSON: ${error.message}.` };
  }
  const sheets = (Array.isArray(parsed) ? parsed : [parsed]).filter(isObject);
  if (sheets.length === 0) {
    return { error: 'The XMind content.json holds no sheets, so there is nothing to import.' };
  }
  const first = sheets[0];
  if (!isObject(first.rootTopic)) {
    return {
      error:
        'The first sheet in this XMind file has no central topic, so there is nothing to import.',
    };
  }
  return {
    sheetCount: sheets.length,
    sheetTitle: oneLine(first.title),
    root: first.rootTopic,
    readTopic: jsonTopic,
    relationships: (Array.isArray(first.relationships) ? first.relationships : [])
      .filter(isObject)
      .map(link => ({
        from: typeof link.end1Id === 'string' ? link.end1Id : '',
        to: typeof link.end2Id === 'string' ? link.end2Id : '',
        label: oneLine(link.title),
      })),
  };
}

// ---------------------------------------------------------------------------------------------
// The legacy layout: content.xml
// ---------------------------------------------------------------------------------------------

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/**
 * Decode the five entities XML defines and numeric character references, and nothing else. An
 * entity the document declared itself is left as written, which is what makes a billion-laughs
 * file merely odd rather than fatal.
 */
function unescapeXml(value) {
  return String(value).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X'
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body)
      ? NAMED_ENTITIES[body]
      : whole;
  });
}

/**
 * Parse XML into elements of `{name, attributes, parts}`, where `parts` holds this element's text
 * and child elements in document order.
 *
 * `core/` has no DOMParser (ADR 0001), so this is the smallest tokenizer that reads the legacy
 * layout: it tracks quotes so a `>` inside an attribute cannot end a tag early, skips comments,
 * declarations and processing instructions — a DOCTYPE's internal subset with them — and tolerates
 * a close tag that does not match. Nesting and element count are capped as it goes, so a generated
 * file is refused rather than parsed.
 *
 * @param {string} xml
 * @returns {Object} a synthetic document element holding the top-level elements.
 */
function parseXml(xml) {
  const document = { name: '#document', attributes: {}, parts: [] };
  const stack = [document];
  let elements = 0;
  let index = 0;

  const addText = text => {
    if (text !== '') {
      stack[stack.length - 1].parts.push(unescapeXml(text));
    }
  };

  while (index < xml.length) {
    const start = xml.indexOf('<', index);
    if (start === -1) {
      addText(xml.slice(index));
      break;
    }
    addText(xml.slice(index, start));

    if (xml.startsWith('<!--', start)) {
      const close = xml.indexOf('-->', start);
      index = close === -1 ? xml.length : close + 3;
      continue;
    }
    if (xml.startsWith('<?', start) || xml.startsWith('<!', start)) {
      const close = xml.indexOf('>', start);
      index = close === -1 ? xml.length : close + 1;
      continue;
    }

    let cursor = start + 1;
    let quote = null;
    while (cursor < xml.length) {
      const character = xml[cursor];
      if (quote) {
        if (character === quote) {
          quote = null;
        }
      } else if (character === '"' || character === "'") {
        quote = character;
      } else if (character === '>') {
        break;
      }
      cursor += 1;
    }

    const body = xml.slice(start + 1, cursor);
    index = cursor + 1;

    const closing = body.startsWith('/');
    const empty = body.endsWith('/');
    const inner = body.replace(/^\//, '').replace(/\/$/, '');
    const name = (/^([^\s/>]+)/.exec(inner) || ['', ''])[1].toLowerCase();
    if (name === '') {
      continue;
    }

    if (closing) {
      const at = stack.map(element => element.name).lastIndexOf(name);
      if (at > 0) {
        stack.length = at;
      }
      continue;
    }

    elements += 1;
    if (elements > MAX_XML_ELEMENTS) {
      throw new MindMapError(
        'TOO_MANY_NODES',
        `This XMind file holds more than ${MAX_NODES.toLocaleString('en')} topics, which is more than a mind map can hold.`
      );
    }

    const attributes = {};
    for (const match of inner.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      attributes[match[1].toLowerCase()] = unescapeXml(
        match[2] === undefined ? match[3] : match[2]
      );
    }

    const element = { name, attributes, parts: [] };
    stack[stack.length - 1].parts.push(element);
    if (!empty) {
      stack.push(element);
      if (stack.length > MAX_XML_DEPTH) {
        throw new MindMapError(
          'TOO_DEEP',
          `This XMind file nests topics more than ${MAX_DEPTH} deep, which is more than a mind map can hold.`
        );
      }
    }
  }

  return document;
}

const elementsOf = element => element.parts.filter(part => typeof part !== 'string');
const childrenNamed = (element, name) => elementsOf(element).filter(child => child.name === name);
const childNamed = (element, name) => childrenNamed(element, name)[0] || null;

/** Every descendant's text in document order, which is what a title or a note really is. */
function textOf(element) {
  if (!element) {
    return '';
  }
  let text = '';
  const stack = [element];
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current === 'string') {
      text += current;
      continue;
    }
    for (let at = current.parts.length - 1; at >= 0; at -= 1) {
      stack.push(current.parts[at]);
    }
  }
  return text;
}

/** Every element with this name, anywhere below the given one, in document order. */
function descendantsNamed(element, name) {
  const found = [];
  const stack = [element];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current.name === name) {
      found.push(current);
    }
    const children = elementsOf(current);
    for (let at = children.length - 1; at >= 0; at -= 1) {
      stack.push(children[at]);
    }
  }
  return found;
}

/** One topic's fields from the legacy layout. */
function xmlTopic(element) {
  const children = childNamed(element, 'children');
  const lists = children ? childrenNamed(children, 'topics') : [];
  const topicsOfType = type =>
    lists
      .filter(list => (list.attributes.type || 'attached') === type)
      .flatMap(list => childrenNamed(list, 'topic'));
  const markerRefs = childNamed(element, 'marker-refs');
  const notes = childNamed(element, 'notes');

  return {
    id: element.attributes.id || null,
    text: oneLine(textOf(childNamed(element, 'title'))),
    notes: notes ? textOf(childNamed(notes, 'plain')).trim() : '',
    href: safeHref(element.attributes['xlink:href'] || element.attributes.href),
    markers: markerRefs
      ? childrenNamed(markerRefs, 'marker-ref').map(ref => ref.attributes['marker-id'] || '')
      : [],
    collapsed: element.attributes.branch === 'folded',
    colour: null, // Legacy files keep style in a separate styles.xml, which carries no palette.
    attached: topicsOfType('attached'),
    detached: topicsOfType('detached'),
  };
}

/** The sheets of a content.xml, or an error when there is nothing to read. */
function readXmlSheets(text) {
  const document = parseXml(String(text));
  const sheets = descendantsNamed(document, 'sheet');
  const first = sheets[0] || document;
  const root = childNamed(first, 'topic') || descendantsNamed(document, 'topic')[0] || null;

  if (!root) {
    throw new MindMapError(
      'BAD_XMIND',
      "This XMind file's content.xml holds no topics, so there is nothing to import."
    );
  }

  const relationships = first === document ? null : childNamed(first, 'relationships');
  return {
    sheetCount: Math.max(sheets.length, 1),
    sheetTitle: sheets.length > 0 ? oneLine(textOf(childNamed(first, 'title'))) : '',
    root,
    readTopic: xmlTopic,
    relationships: (relationships ? childrenNamed(relationships, 'relationship') : []).map(
      link => ({
        from: link.attributes.end1 || '',
        to: link.attributes.end2 || '',
        label: oneLine(textOf(childNamed(link, 'title'))),
      })
    ),
  };
}

// ---------------------------------------------------------------------------------------------
// Building the map
// ---------------------------------------------------------------------------------------------

/**
 * Walk one sheet into a map. The walk is an explicit stack rather than recursion, so a file nested
 * a thousand deep is refused by the depth cap instead of ending the page with a stack overflow.
 */
function buildSheet(sheet, { title, id, ids }) {
  const { root, readTopic } = sheet;
  const rootTopic = readTopic(root);
  const mapTitle = sheet.sheetTitle || rootTopic.text || title;
  const mapId = id || ids();
  const rootId = ids();

  let map = createMap({ id: mapId, title: mapTitle, rootId, rootText: rootTopic.text });
  map = {
    ...map,
    nodes: {
      ...map.nodes,
      [rootId]: {
        ...map.nodes[rootId],
        notes: rootTopic.notes,
        source: sourceOf(rootTopic.href),
        collapsed: false, // A collapsed root would open the map with nothing to see.
        colour: rootTopic.colour === null ? 0 : rootTopic.colour,
        ...readMarkers(rootTopic.markers),
      },
    },
  };

  const byXmindId = new Map();
  if (rootTopic.id) {
    byXmindId.set(rootTopic.id, rootId);
  }

  let count = 1;
  const floating = [...rootTopic.detached];
  const stack = [...rootTopic.attached].reverse().map(raw => ({ raw, parentId: rootId, depth: 1 }));

  const drain = () => {
    while (stack.length > 0) {
      const { raw, parentId, depth } = stack.pop();
      if (depth >= MAX_DEPTH) {
        throw new MindMapError(
          'TOO_DEEP',
          `This XMind file nests topics more than ${MAX_DEPTH} deep, which is more than a mind map can hold.`
        );
      }
      count += 1;
      if (count > MAX_NODES) {
        throw new MindMapError(
          'TOO_MANY_NODES',
          `This XMind file holds more than ${MAX_NODES.toLocaleString('en')} topics, which is more than a mind map can hold.`
        );
      }

      const topic = readTopic(raw);
      const nodeId = ids();
      const { symbol, done } = readMarkers(topic.markers);
      map = addChild(map, {
        parentId,
        node: createNode({
          id: nodeId,
          text: topic.text,
          notes: topic.notes,
          collapsed: topic.collapsed,
          colour: topic.colour,
          symbol,
          done,
          source: sourceOf(topic.href),
        }),
      });
      if (topic.id && !byXmindId.has(topic.id)) {
        byXmindId.set(topic.id, nodeId);
      }
      floating.push(...topic.detached);
      for (let at = topic.attached.length - 1; at >= 0; at -= 1) {
        stack.push({ raw: topic.attached[at], parentId: nodeId, depth: depth + 1 });
      }
    }
  };

  drain();

  // Floating topics are not attached to anything in XMind, so they get one home of their own
  // rather than being scattered through the outline or dropped.
  if (floating.length > 0) {
    const bucketId = ids();
    count += 1;
    map = addChild(map, {
      parentId: rootId,
      node: createNode({ id: bucketId, text: FLOATING_TITLE }),
    });
    stack.push(
      ...floating
        .slice()
        .reverse()
        .map(raw => ({ raw, parentId: bucketId, depth: 2 }))
    );
    floating.length = 0;
    drain();
  }

  for (const link of sheet.relationships) {
    const from = byXmindId.get(link.from);
    const to = byXmindId.get(link.to);
    if (
      from &&
      to &&
      from !== to &&
      !map.links.some(existing => existing.id === `${from}->${to}`)
    ) {
      map = addLink(map, { from, to, label: link.label });
    }
  }

  return map;
}

/**
 * Read an XMind file's text parts into a map.
 *
 * The caller unpacks the archive — `readZip` from `src/utils/zip-reader.js` — and hands over the
 * two entries that matter, so this module has no zip knowledge and no I/O of any kind. Whichever
 * part is present is used; when both are, the current layout wins, and a `content.json` that will
 * not parse falls back to `content.xml` rather than failing a file that holds both.
 *
 * @param {Object} parts
 * @param {string} [parts.contentJson] - the text of `content.json`.
 * @param {string} [parts.contentXml] - the text of `content.xml`.
 * @param {Object} [options]
 * @param {string} [options.title='Imported map'] - used when neither the sheet nor the central
 *   topic is named.
 * @param {string} [options.id] - map id; taken from `ids()` when absent.
 * @param {() => string} [options.ids] - fresh id source; core never calls crypto.
 * @returns {{map: Object, sheetCount: number, sheetTitle: string}} the map built from the first
 *   sheet, how many sheets the file held, and that sheet's name — so the import can say "imported
 *   the first of 3 sheets" rather than silently dropping the rest.
 * @throws {MindMapError} BAD_XMIND when there is nothing to import, BAD_JSON when the only part is
 *   unparseable JSON, TOO_MANY_NODES or TOO_DEEP when the file is past the caps, INVALID_MAP (with
 *   a `problems` array) if what was read somehow does not make a map.
 */
export function fromXMind(parts = {}, options = {}) {
  const { title = 'Imported map', id, ids = defaultIds() } = options;
  const contentJson = typeof parts.contentJson === 'string' ? parts.contentJson : '';
  const contentXml = typeof parts.contentXml === 'string' ? parts.contentXml : '';

  if (contentJson.trim() === '' && contentXml.trim() === '') {
    throw new MindMapError(
      'BAD_XMIND',
      'This XMind file holds no content.json or content.xml, so there is nothing to import.'
    );
  }

  let sheet = null;
  let jsonError = null;
  if (contentJson.trim() !== '') {
    const read = readJsonSheets(contentJson);
    if (read.error) {
      jsonError = read.error;
    } else {
      sheet = read;
    }
  }
  if (!sheet && contentXml.trim() !== '') {
    sheet = readXmlSheets(contentXml);
  }
  if (!sheet) {
    throw new MindMapError(
      jsonError.startsWith('The XMind content.json is not valid JSON') ? 'BAD_JSON' : 'BAD_XMIND',
      jsonError
    );
  }

  const map = buildSheet(sheet, { title, id, ids });
  const problems = validateMap(map);
  if (problems.length > 0) {
    const error = new MindMapError(
      'INVALID_MAP',
      `This XMind file did not make a usable map: ${problems.map(problem => problem.message).join(' ')}`
    );
    error.problems = problems;
    throw error;
  }

  return { map, sheetCount: sheet.sheetCount, sheetTitle: sheet.sheetTitle || map.title };
}

/** Ids for a caller that did not bring its own: unique within this map, and nothing more. */
function defaultIds() {
  let seen = 0;
  return () => `imported-${++seen}`;
}
