/**
 * OPML: the outline interchange format every outliner reads, so a map can leave for MindNode,
 * OmniOutliner or Workflowy and come back.
 *
 * Standard `<outline text="" _note="">`; a node's captured source rides in `_source`, and the page
 * the map started from in `<head><sourceUrl>`. Underscore-prefixed attributes are OPML's own
 * convention for extensions, so a reader that does not know them ignores them.
 *
 * The parser is hand-written rather than DOMParser-based: core has no DOM (ADR 0001), and the files
 * students arrive with are frequently not well-formed enough for a strict parser anyway. It is
 * tolerant of single quotes, comments, missing declarations, stray whitespace and `>` inside an
 * attribute value, and it decodes both named and numeric entity escapes.
 */

import { MindMapError, createMap, createNode } from '../map-model.js';
import { addChild, walk } from '../map-ops.js';

/**
 * Escape for an XML attribute or text node. Newlines become numeric escapes because an XML parser
 * is required to fold a literal newline in an attribute into a space, which would quietly destroy
 * a multi-line note.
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

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function unescapeXml(value) {
  return String(value).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X'
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return Object.prototype.hasOwnProperty.call(NAMED, body) ? NAMED[body] : whole;
  });
}

/**
 * Write a map as OPML 2.0.
 *
 * @param {Object} map
 * @returns {string} an OPML document ending in a newline.
 */
export function toOPML(map) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${escapeXml(map.title)}</title>`,
  ];
  if (map.source && map.source.url) {
    lines.push(`    <sourceUrl>${escapeXml(map.source.url)}</sourceUrl>`);
  }
  lines.push('  </head>', '  <body>');

  const open = [];
  walk(map, (node, depth) => {
    // Close every outline deeper than or level with this one before opening it.
    while (open.length > depth) {
      const closing = open.pop();
      lines.push(`${'  '.repeat(closing + 2)}</outline>`);
    }
    const pad = '  '.repeat(depth + 2);
    const attributes = [`text="${escapeXml(node.text)}"`];
    if (node.notes) {
      attributes.push(`_note="${escapeXml(node.notes)}"`);
    }
    if (node.source && node.source.url) {
      attributes.push(`_source="${escapeXml(node.source.url)}"`);
    }
    if (node.children.length === 0) {
      lines.push(`${pad}<outline ${attributes.join(' ')}/>`);
    } else {
      lines.push(`${pad}<outline ${attributes.join(' ')}>`);
      open.push(depth);
    }
  });
  while (open.length > 0) {
    const closing = open.pop();
    lines.push(`${'  '.repeat(closing + 2)}</outline>`);
  }

  lines.push('  </body>', '</opml>');
  return `${lines.join('\n')}\n`;
}

/**
 * Split a document into tags, tracking quotes so a `>` inside an attribute value cannot end a tag
 * early, and skipping comments, declarations and processing instructions.
 *
 * @returns {Array<{name: string, kind: 'open'|'close'|'self', attributes: Object, text: string}>}
 */
function readTags(xml) {
  const tags = [];
  let index = 0;

  while (index < xml.length) {
    const start = xml.indexOf('<', index);
    if (start === -1) {
      break;
    }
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
    const textStart = cursor + 1;
    const nextTag = xml.indexOf('<', textStart);
    const following = xml.slice(textStart, nextTag === -1 ? xml.length : nextTag);
    index = textStart;

    const isClose = body.startsWith('/');
    const isSelf = body.endsWith('/');
    const inner = body.replace(/^\//, '').replace(/\/$/, '');
    const name = (inner.match(/^([^\s/>]+)/) || ['', ''])[1].toLowerCase();
    if (name === '') {
      continue;
    }

    const attributes = {};
    for (const match of inner.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
      attributes[match[1].toLowerCase()] = unescapeXml(
        match[3] === undefined ? match[4] : match[3]
      );
    }

    tags.push({
      name,
      kind: isClose ? 'close' : isSelf ? 'self' : 'open',
      attributes,
      text: unescapeXml(following.trim()),
    });
  }

  return tags;
}

/** Nested rows, in outline order, from the tag stream. */
function readRows(tags) {
  const rows = [];
  const depths = [];
  let inBody = false;
  let title = null;
  let sourceUrl = null;
  let sawOpml = false;

  for (const tag of tags) {
    if (tag.name === 'opml') {
      sawOpml = true;
      continue;
    }
    if (tag.name === 'title' && tag.kind === 'open' && title === null) {
      title = tag.text;
      continue;
    }
    if (tag.name === 'sourceurl' && tag.kind === 'open' && sourceUrl === null) {
      sourceUrl = tag.text;
      continue;
    }
    if (tag.name === 'body') {
      inBody = tag.kind === 'open';
      continue;
    }
    if (tag.name !== 'outline' || !inBody) {
      continue;
    }

    if (tag.kind === 'close') {
      depths.pop();
      continue;
    }
    rows.push({
      depth: depths.length,
      text: tag.attributes.text || '',
      notes: tag.attributes._note || '',
      url: tag.attributes._source || null,
    });
    if (tag.kind === 'open') {
      depths.push(rows.length - 1);
    }
  }

  return { sawOpml, title, sourceUrl, rows };
}

/**
 * Read an OPML document into a map.
 *
 * @param {string} xmlText
 * @param {Object} [options]
 * @param {string} [options.title='Imported map'] - used when the file has no head title.
 * @param {string} [options.id] - map id; taken from `ids()` when absent.
 * @param {() => string} [options.ids] - fresh id source; core never calls crypto.
 * @returns {Object} a valid map.
 * @throws {MindMapError} BAD_OPML when the text holds no opml element.
 */
export function fromOPML(xmlText, options = {}) {
  const { title: fallbackTitle = 'Imported map', id, ids = defaultIds() } = options;
  const { sawOpml, title, sourceUrl, rows } = readRows(readTags(String(xmlText)));

  if (!sawOpml) {
    throw new MindMapError('BAD_OPML', 'This file has no <opml> element, so it is not an outline.');
  }

  const mapTitle = title || fallbackTitle;
  const mapId = id || ids();
  const topLevel = rows.filter(row => row.depth === 0);
  const single = topLevel.length === 1 && rows.length > 0;

  let map = createMap({
    id: mapId,
    title: mapTitle,
    rootId: ids(),
    rootText: single ? rows[0].text : mapTitle,
    source: sourceUrl ? { url: sourceUrl, title: mapTitle } : null,
  });

  if (single) {
    const root = map.nodes[map.rootId];
    map = {
      ...map,
      nodes: {
        ...map.nodes,
        [map.rootId]: {
          ...root,
          notes: rows[0].notes,
          source: rows[0].url ? { url: rows[0].url, quote: '', title: '' } : null,
        },
      },
    };
  }

  const parents = [map.rootId];
  for (const row of rows.slice(single ? 1 : 0)) {
    const depth = single ? row.depth : row.depth + 1;
    const parentId = parents[depth - 1] || map.rootId;
    const nodeId = ids();
    map = addChild(map, {
      parentId,
      node: createNode({
        id: nodeId,
        text: row.text,
        notes: row.notes,
        source: row.url ? { url: row.url, quote: '', title: '' } : null,
      }),
    });
    parents[depth] = nodeId;
    parents.length = depth + 1;
  }

  return map;
}

/** Ids for a caller that did not bring its own: unique within this map, and nothing more. */
function defaultIds() {
  let seen = 0;
  return () => `imported-${++seen}`;
}
