/**
 * `fromXMind` reads a file a student did not write and AssisT cannot vouch for, so alongside the
 * two hand-written fixtures this suite drives the reader with the shapes a damaged, hostile or
 * merely very large archive produces.
 */

import { DecompressionStream as NodeDecompressionStream } from 'node:stream/web';
import {
  MAX_DEPTH,
  MAX_NODES,
  MARKER_SYMBOLS,
  fromXMind,
} from '../../../../../../src/features/mindMap/core/serialisers/xmind.js';
import {
  MindMapError,
  validateMap,
} from '../../../../../../src/features/mindMap/core/map-model.js';
import { walk } from '../../../../../../src/features/mindMap/core/map-ops.js';
import { readZip } from '../../../../../../src/utils/zip-reader.js';
import { buildZip } from '../../../../utils/zip-fixtures.js';
import { idSource } from '../fixtures.js';
import { CURRENT_CONTENT_JSON, LEGACY_CONTENT_XML } from './xmind-fixtures.js';

const read = (parts, options = {}) => fromXMind(parts, { ids: idSource('x'), ...options });

/** The outline as rows, so the two formats can be compared against one expectation. */
function outline(map) {
  const rows = [];
  walk(map, (node, depth) => {
    rows.push({
      depth,
      text: node.text,
      notes: node.notes,
      url: node.source ? node.source.url : null,
      symbol: node.symbol,
      done: node.done,
      collapsed: node.collapsed,
    });
  });
  return rows;
}

const row = (depth, text, extra = {}) => ({
  depth,
  text,
  notes: '',
  url: null,
  symbol: null,
  done: false,
  collapsed: false,
  ...extra,
});

const EXPECTED_OUTLINE = [
  row(0, 'Climate policy essay'),
  row(1, 'Introduction', {
    notes: 'Open with the 2026 target.',
    symbol: MARKER_SYMBOLS['priority-1'],
  }),
  row(2, 'Hook', { url: 'https://example.org/hook' }),
  row(2, 'Thesis'),
  row(1, 'Evidence', { collapsed: true, done: true, symbol: '⭐' }),
  row(2, 'IPCC AR7'),
  row(2, '<script>alert(1)</script> Email the tutor', { url: 'mailto:tutor@example.ac.uk' }),
  row(1, 'Floating topics'),
  row(2, 'Ask the tutor about word count'),
];

const codeOf = run => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(MindMapError);
    expect(error.message).toMatch(/^[A-Z].*\.$/s);
    return error.code;
  }
  return null;
};

const textOf = (map, text) => Object.values(map.nodes).find(node => node.text === text);

describe('fromXMind — current content.json', () => {
  it('reads titles, order, notes, links, markers, folded branches and floating topics', () => {
    const { map } = read({ contentJson: CURRENT_CONTENT_JSON });
    expect(outline(map)).toEqual(EXPECTED_OUTLINE);
  });

  it('returns a map the model accepts', () => {
    const { map } = read({ contentJson: CURRENT_CONTENT_JSON });
    expect(validateMap(map)).toEqual([]);
  });

  it('reports how many sheets the file holds and which one was imported', () => {
    const result = read({ contentJson: CURRENT_CONTENT_JSON });
    expect(result.sheetCount).toBe(2);
    expect(result.sheetTitle).toBe('Essay plan');
    expect(result.map.title).toBe('Essay plan');
    expect(textOf(result.map, 'Reading')).toBeUndefined();
  });

  it('drops a link in a scheme the browser must not follow', () => {
    const { map } = read({ contentJson: CURRENT_CONTENT_JSON });
    expect(textOf(map, 'Thesis').source).toBeNull();
    expect(textOf(map, 'Hook').source).toEqual({
      url: 'https://example.org/hook',
      quote: '',
      title: '',
    });
  });

  it.each([
    ['javascript:alert(1)', null],
    [' JavaScript:alert(1)', null],
    ['file:///C:/notes.txt', null],
    ['xmind:#12345', null],
    ['data:text/html,<script>', null],
    ['HTTPS://Example.org/a', 'HTTPS://Example.org/a'],
    ['http://example.org/a', 'http://example.org/a'],
    ['mailto:a@b.c', 'mailto:a@b.c'],
  ])('keeps %s as %s', (href, expected) => {
    const json = JSON.stringify([
      { id: 's', title: 'S', rootTopic: { id: 'r', title: 'Root', href } },
    ]);
    const { map } = read({ contentJson: json });
    expect(map.nodes[map.rootId].source && map.nodes[map.rootId].source.url).toBe(expected);
  });

  it('snaps a topic fill to the nearest branch colour and inherits when there is none', () => {
    const { map } = read({ contentJson: CURRENT_CONTENT_JSON });
    expect(map.nodes[map.rootId].colour).toBe(0);
    expect(textOf(map, 'IPCC AR7').colour).toBe(3);
    expect(textOf(map, 'Hook').colour).toBeNull();
  });

  it('turns a relationship into a cross-link and drops one whose end is missing', () => {
    const { map } = read({ contentJson: CURRENT_CONTENT_JSON });
    expect(map.links).toHaveLength(1);
    expect(map.links[0].from).toBe(textOf(map, 'Thesis').id);
    expect(map.links[0].to).toBe(textOf(map, 'IPCC AR7').id);
    expect(map.links[0].label).toBe('supported by');
  });

  it('maps only the markers it has a symbol for, and the first of several', () => {
    const marked = markers => {
      const json = JSON.stringify([
        {
          id: 's',
          title: 'S',
          rootTopic: {
            id: 'r',
            title: 'Root',
            markerRefs: markers.map(markerId => ({ markerId })),
          },
        },
      ]);
      return read({ contentJson: json }).map;
    };
    expect(marked(['flag-red']).nodes.x2.symbol).toBe(MARKER_SYMBOLS['flag-red']);
    expect(marked(['people-orange']).nodes.x2.symbol).toBeNull();
    expect(marked(['people-orange', 'star-green']).nodes.x2.symbol).toBe('⭐');
    expect(marked(['task-done']).nodes.x2.done).toBe(true);
    expect(marked(['task-oct']).nodes.x2.done).toBe(false);
  });

  it('reads the markers key XMind 2021 writes as well as markerRefs', () => {
    const json = JSON.stringify([
      {
        id: 's',
        title: 'S',
        rootTopic: { id: 'r', title: 'Root', markers: [{ markerId: 'task-done' }] },
      },
    ]);
    expect(read({ contentJson: json }).map.nodes.x2.done).toBe(true);
  });

  it('names an untitled sheet and an untitled topic without leaving undefined in the map', () => {
    const json = JSON.stringify([{ id: 's', rootTopic: { id: 'r', children: {} } }]);
    const result = read({ contentJson: json, contentXml: '' }, { title: 'Imported map' });
    expect(result.sheetTitle).toBe('Imported map');
    expect(result.map.title).toBe('Imported map');
    expect(result.map.nodes[result.map.rootId].text).toBe('');
  });

  it('adds no Floating topics node when the sheet has none', () => {
    const json = JSON.stringify([
      { id: 's', title: 'S', rootTopic: { id: 'r', title: 'Root', children: { detached: [] } } },
    ]);
    const { map } = read({ contentJson: json });
    expect(outline(map).map(entry => entry.text)).toEqual(['Root']);
  });
});

describe('fromXMind — legacy content.xml', () => {
  it('reads the same map out of the legacy layout', () => {
    const { map } = read({ contentXml: LEGACY_CONTENT_XML });
    expect(outline(map)).toEqual(EXPECTED_OUTLINE);
    expect(validateMap(map)).toEqual([]);
  });

  it('reports the sheet count and the first sheet title, not a topic title', () => {
    const result = read({ contentXml: LEGACY_CONTENT_XML });
    expect(result.sheetCount).toBe(2);
    expect(result.sheetTitle).toBe('Essay plan');
  });

  it('carries the relationship across', () => {
    const { map } = read({ contentXml: LEGACY_CONTENT_XML });
    expect(map.links).toHaveLength(1);
    expect(map.links[0].label).toBe('supported by');
  });

  it('leaves markup in a title as text rather than as a tag', () => {
    const { map } = read({ contentXml: LEGACY_CONTENT_XML });
    expect(textOf(map, '<script>alert(1)</script> Email the tutor')).toBeDefined();
  });

  it('takes the text of a title and ignores any element inside it', () => {
    const xml = `<xmap-content><sheet><topic><title>Bold <b>claim</b> here</title></topic></sheet></xmap-content>`;
    const { map } = read({ contentXml: xml });
    expect(map.nodes[map.rootId].text).toBe('Bold claim here');
  });

  it('expands no entity it was not born knowing', () => {
    const xml = `<?xml version="1.0"?>
      <!DOCTYPE xmap-content [
        <!ENTITY lol "lol">
        <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
      ]>
      <xmap-content><sheet><topic><title>&lol2;</title></topic></sheet></xmap-content>`;
    const { map } = read({ contentXml: xml });
    expect(map.nodes[map.rootId].text).toBe('&lol2;');
  });

  it('decodes the five XML entities and numeric escapes', () => {
    const xml = `<xmap-content><sheet><topic><title>Fish &amp; chips &#8212; &quot;best&quot;</title></topic></sheet></xmap-content>`;
    const { map } = read({ contentXml: xml });
    expect(map.nodes[map.rootId].text).toBe('Fish & chips — "best"');
  });
});

describe('fromXMind — choosing a source', () => {
  it('prefers content.json when both are present', () => {
    const json = JSON.stringify([
      { id: 's', title: 'From JSON', rootTopic: { id: 'r', title: 'JSON root' } },
    ]);
    const result = read({ contentJson: json, contentXml: LEGACY_CONTENT_XML });
    expect(result.map.nodes[result.map.rootId].text).toBe('JSON root');
  });

  it('falls back to content.xml when content.json will not parse', () => {
    const result = read({ contentJson: '[{"id": ', contentXml: LEGACY_CONTENT_XML });
    expect(result.sheetTitle).toBe('Essay plan');
  });

  it('falls back to content.xml when content.json holds no sheets', () => {
    const result = read({ contentJson: '[]', contentXml: LEGACY_CONTENT_XML });
    expect(result.sheetTitle).toBe('Essay plan');
  });
});

describe('fromXMind — refusals', () => {
  it('refuses a file with neither part', () => {
    expect(codeOf(() => read({}))).toBe('BAD_XMIND');
  });

  it('refuses content.json that will not parse when there is no fallback', () => {
    expect(codeOf(() => read({ contentJson: '[{"id": ' }))).toBe('BAD_JSON');
  });

  it('refuses content.json that is not an array of sheets', () => {
    expect(codeOf(() => read({ contentJson: '{"sheet": 1}' }))).toBe('BAD_XMIND');
    expect(codeOf(() => read({ contentJson: '[]' }))).toBe('BAD_XMIND');
  });

  it('refuses a first sheet with no central topic', () => {
    expect(codeOf(() => read({ contentJson: '[{"id":"s","title":"S"}]' }))).toBe('BAD_XMIND');
  });

  it('refuses content.xml with no topic', () => {
    expect(codeOf(() => read({ contentXml: '<xmap-content></xmap-content>' }))).toBe('BAD_XMIND');
  });

  it('refuses more topics than a map can open, with a sentence naming the cap', () => {
    const branch = index => ({
      id: `b${index}`,
      title: `Branch ${index}`,
      children: {
        attached: Array.from({ length: 60 }, (_unused, leaf) => ({
          id: `t${index}-${leaf}`,
          title: `Topic ${index}.${leaf}`,
        })),
      },
    });
    const attached = Array.from({ length: 100 }, (_unused, index) => branch(index));
    const json = JSON.stringify([
      { id: 's', title: 'S', rootTopic: { id: 'r', title: 'Root', children: { attached } } },
    ]);
    let error = null;
    try {
      read({ contentJson: json });
    } catch (thrown) {
      error = thrown;
    }
    expect(error.code).toBe('TOO_MANY_NODES');
    expect(error.message).toContain('5,000');
  });

  it('refuses topics nested deeper than the cap without running out of stack', () => {
    let deepest = { id: 'deep', title: 'deep' };
    for (let level = 0; level < MAX_DEPTH + 50; level += 1) {
      deepest = { id: `n${level}`, title: `n${level}`, children: { attached: [deepest] } };
    }
    const json = JSON.stringify([{ id: 's', title: 'S', rootTopic: deepest }]);
    expect(codeOf(() => read({ contentJson: json }))).toBe('TOO_DEEP');
  });

  it('refuses XML nested past any sane depth without running out of stack', () => {
    const xml = `<xmap-content><sheet>${'<topic><children><topics>'.repeat(600)}<topic><title>deep</title></topic>`;
    expect(codeOf(() => read({ contentXml: xml }))).toBe('TOO_DEEP');
  });

  it('accepts a map that sits exactly on the depth cap', () => {
    let deepest = { id: 'deep', title: 'deep' };
    for (let level = 0; level < MAX_DEPTH - 1; level += 1) {
      deepest = { id: `n${level}`, title: `n${level}`, children: { attached: [deepest] } };
    }
    const json = JSON.stringify([{ id: 's', title: 'S', rootTopic: deepest }]);
    const { map } = read({ contentJson: json });
    expect(validateMap(map)).toEqual([]);
  });
});

describe('fromXMind — from a real archive', () => {
  it('reads a whole .xmind through the zip reader without touching its attachments', async () => {
    const file = buildZip([
      { name: 'content.json', data: CURRENT_CONTENT_JSON, method: 8 },
      { name: 'content.xml', data: LEGACY_CONTENT_XML, method: 8 },
      { name: 'metadata.json', data: '{"creator":{"name":"XMind"}}', method: 8 },
      { name: 'attachments/lecture.bin', data: 'a'.repeat(400000), method: 8 },
    ]);

    const wanted = new Set(['content.json', 'content.xml']);
    const archive = await readZip(file, {
      decompressionStream: NodeDecompressionStream,
      include: name => wanted.has(name),
      // Low enough that the attachment would be refused if it were ever unpacked.
      maxTotalBytes: 64 * 1024,
    });

    const result = fromXMind(
      { contentJson: archive.text('content.json'), contentXml: archive.text('content.xml') },
      { ids: idSource('x') }
    );

    expect(archive.names).toContain('attachments/lecture.bin');
    expect(archive.has('attachments/lecture.bin')).toBe(false);
    expect(result.sheetCount).toBe(2);
    expect(result.sheetTitle).toBe('Essay plan');
    expect(outline(result.map)).toEqual(EXPECTED_OUTLINE);
  });
});

describe('fromXMind — the caps and the marker table', () => {
  it('names the caps the plan promised', () => {
    expect(MAX_NODES).toBe(5000);
    expect(MAX_DEPTH).toBe(100);
  });

  it('maps every marker it claims to, and nothing to an empty symbol', () => {
    for (const [markerId, symbol] of Object.entries(MARKER_SYMBOLS)) {
      expect(typeof markerId).toBe('string');
      expect(symbol.length).toBeGreaterThan(0);
    }
  });
});
