import { fromMarkdown, toMarkdown } from '../../../../../../src/features/mindMap/core/serialisers/markdown.js';
import { validateMap } from '../../../../../../src/features/mindMap/core/map-model.js';
import { walk } from '../../../../../../src/features/mindMap/core/map-ops.js';
import { buildMap, idSource, randomMap, sampleMap } from '../fixtures.js';

/** The shape a lossless markdown round-trip must preserve: text, notes, structure, source URL. */
function outline(map) {
  const rows = [];
  walk(map, (node, depth) => {
    rows.push({
      depth,
      text: node.text,
      notes: node.notes,
      url: node.source ? node.source.url : null
    });
  });
  return { title: map.title, source: map.source ? map.source.url : null, rows };
}

const roundTrip = map => fromMarkdown(toMarkdown(map), { ids: idSource('r') });

describe('toMarkdown', () => {
  it('writes the title as a heading and the tree as nested bullets', () => {
    expect(toMarkdown(sampleMap())).toBe(
      [
        '# Map',
        '',
        '- Root',
        '  - Alpha',
        '    - Alpha one',
        '    - Alpha two',
        '  - Beta',
        '    - Beta one',
        ''
      ].join('\n')
    );
  });

  it('writes notes as quoted lines under their bullet, one per line', () => {
    const map = buildMap({ text: 'Root', children: [{ text: 'Child', notes: 'first\nsecond' }] });
    expect(toMarkdown(map)).toContain('  - Child\n    > first\n    > second\n');
  });

  it('writes a node source as a trailing src link', () => {
    const map = buildMap({
      text: 'Root',
      children: [{ text: 'Quoted', source: { url: 'https://example.org/a', quote: 'q', title: 't' } }]
    });
    expect(toMarkdown(map)).toContain('- Quoted [src](https://example.org/a)');
  });

  it('folds a node whose text spans lines onto one bullet', () => {
    // A bullet is a line. Text carrying a newline would otherwise write a second, unindented line
    // that reads back as prose between the bullets, losing the node's words.
    const map = buildMap({ text: 'Root', children: [{ text: 'First line\n\n  second line' }] });

    expect(toMarkdown(map)).toContain('  - First line second line\n');
  });

  it('writes the map source under the heading', () => {
    const map = { ...sampleMap(), source: { url: 'https://example.org/page', title: 'Page' } };
    expect(toMarkdown(map).split('\n')[1]).toBe('[src](https://example.org/page)');
  });
});

describe('fromMarkdown', () => {
  it('reads a heading and bullets back into a map', () => {
    const map = fromMarkdown('# Essay\n\n- Root\n  - One\n  - Two\n', { ids: idSource() });
    expect(map.title).toBe('Essay');
    expect(map.nodes[map.rootId].text).toBe('Root');
    expect(map.nodes[map.rootId].children).toHaveLength(2);
    expect(validateMap(map)).toEqual([]);
  });

  it('accepts tabs, four spaces, asterisks and Windows line endings', () => {
    const tabs = fromMarkdown('# T\r\n\r\n* Root\r\n\t* One\r\n\t\t* Deep\r\n', { ids: idSource() });
    const spaces = fromMarkdown('# T\n\n- Root\n    - One\n        - Deep\n', { ids: idSource() });
    expect(outline(tabs).rows).toEqual(outline(spaces).rows);
    expect(outline(tabs).rows.map(row => row.depth)).toEqual([0, 1, 2]);
  });

  it('accepts an inconsistent indent step', () => {
    const map = fromMarkdown('# T\n\n- Root\n   - One\n      - Deep\n   - Two\n', { ids: idSource() });
    expect(outline(map).rows.map(row => [row.depth, row.text])).toEqual([
      [0, 'Root'],
      [1, 'One'],
      [2, 'Deep'],
      [1, 'Two']
    ]);
  });

  it('makes a root from the title when the file has several top-level bullets', () => {
    const map = fromMarkdown('# Revision\n\n- One\n- Two\n', { ids: idSource() });
    expect(map.nodes[map.rootId].text).toBe('Revision');
    expect(map.nodes[map.rootId].children).toHaveLength(2);
    expect(validateMap(map)).toEqual([]);
  });

  it('makes a one-node map from an empty document', () => {
    const map = fromMarkdown('', { title: 'Nothing', ids: idSource() });
    expect(map.title).toBe('Nothing');
    expect(Object.keys(map.nodes)).toHaveLength(1);
    expect(validateMap(map)).toEqual([]);
  });

  it('falls back to the supplied title when the file has no heading', () => {
    const map = fromMarkdown('- Root\n  - One\n', { title: 'Given', ids: idSource() });
    expect(map.title).toBe('Given');
    expect(map.nodes[map.rootId].text).toBe('Root');
  });

  it('ignores blank lines and text that is not a bullet', () => {
    const map = fromMarkdown('# T\n\nsome prose\n\n- Root\n\n  - One\n\nmore prose\n', { ids: idSource() });
    expect(outline(map).rows.map(row => row.text)).toEqual(['Root', 'One']);
  });

  it('takes its ids and its map id from the supplied source', () => {
    const map = fromMarkdown('# T\n\n- Root\n  - One\n', { ids: idSource('k') });
    expect(map.id.startsWith('k')).toBe(true);
    expect(Object.keys(map.nodes).every(id => id.startsWith('k'))).toBe(true);
  });

  it('keeps an explicit id over the generated one', () => {
    expect(fromMarkdown('- Root\n', { id: 'fixed', ids: idSource() }).id).toBe('fixed');
  });
});

describe('markdown round trip', () => {
  it('preserves text, notes, structure and source urls', () => {
    const map = {
      ...buildMap({
        text: 'Root',
        children: [
          { text: 'Alpha', notes: 'why it matters\nand a second line', children: [{ text: 'Deep' }] },
          { text: 'Beta', source: { url: 'https://example.org/b', quote: '', title: '' } }
        ]
      }),
      source: { url: 'https://example.org/start', title: 'Start' }
    };
    expect(outline(roundTrip(map))).toEqual(outline(map));
  });

  it('preserves generated maps', () => {
    for (const seed of [11, 12, 13, 14]) {
      const map = randomMap(seed, { nodes: 18 });
      expect(outline(roundTrip(map))).toEqual(outline(map));
    }
  });

  it('keeps the words of a node whose text spans lines', () => {
    const map = buildMap({ text: 'Root', children: [{ text: 'First line\nsecond line' }] });

    expect(outline(roundTrip(map)).rows[1].text).toBe('First line second line');
  });

  it('survives a second pass unchanged', () => {
    const map = randomMap(21, { nodes: 12 });
    const once = toMarkdown(roundTrip(map));
    expect(toMarkdown(roundTrip(fromMarkdown(once, { ids: idSource('s') })))).toBe(once);
  });
});
