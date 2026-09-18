/**
 * The caps every importer shares, asserted once and run against each of them.
 *
 * An importer hands over two builders for its own format, `flat(count)` and `nested(levels)`, each
 * returning a document holding exactly that many nodes, and the suite checks the behaviour at the
 * edge: exactly on the cap opens, one past it is refused with the shared sentence, and a lower cap
 * taken from the options behaves the same way. The five thousand node case carries a loose time
 * budget, because the defect it guards against was an import that copied the whole map for every
 * node it added, and that is a hundred times slower rather than a little.
 *
 * The same suite holds the other rule every importer shares: whatever the file called its nodes,
 * none of them arrives without a name, because a row with no text has no accessible name.
 */

import {
  MindMapError,
  validateMap,
} from '../../../../../../src/features/mindMap/core/map-model.js';
import { toMarkdown } from '../../../../../../src/features/mindMap/core/serialisers/markdown.js';

export const TOO_MANY_NODES_SENTENCE =
  'This file holds more than 5,000 nodes, which is more than a mind map can show, so it has not been opened.';

export const TOO_DEEP_SENTENCE =
  'This file nests nodes more than 100 levels deep, which is deeper than a mind map can be read, so it has not been opened.';

const refusal = run => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(MindMapError);
    return error;
  }
  return { code: null, message: '' };
};

/**
 * @param {Object} spec
 * @param {(document: *, options?: Object) => Object} spec.read - returns the imported map.
 * @param {(count: number) => *} spec.flat - a document of `count` nodes, all but one under the root.
 * @param {(levels: number) => *} spec.nested - a document of `levels` nodes, each inside the last.
 * @param {() => *} spec.unnamed - a document whose nodes have no names, in every way the format
 *   has of writing one.
 * @param {string} [spec.farTooDeep='TOO_DEEP'] - the refusal for six thousand levels. A format
 *   whose nodes are counted before they are nested meets the node cap first.
 */
export function describeImportCaps({ read, flat, nested, unnamed, farTooDeep = 'TOO_DEEP' }) {
  const blankNodes = map => Object.values(map.nodes).filter(node => node.text.trim() === '');

  describe('names', () => {
    it('never returns a node with a blank name, however the file left it unnamed', () => {
      const map = read(unnamed());
      expect(validateMap(map)).toEqual([]);
      expect(blankNodes(map)).toEqual([]);
      expect(map.title.trim()).not.toBe('');
    });

    it('nor from the largest and the deepest file it will open', () => {
      expect(blankNodes(read(flat(5000)))).toEqual([]);
      expect(blankNodes(read(nested(100)))).toEqual([]);
    });
  });

  describe('import caps', () => {
    it('opens exactly five thousand nodes, inside two seconds, as a map that still exports', () => {
      const document = flat(5000);
      const started = performance.now();
      const map = read(document);
      expect(performance.now() - started).toBeLessThan(2000);
      expect(Object.keys(map.nodes)).toHaveLength(5000);
      expect(validateMap(map)).toEqual([]);
      expect(toMarkdown(map).match(/^\s*- /gm)).toHaveLength(5000);
    });

    it('refuses one node more, with the sentence every importer uses', () => {
      const error = refusal(() => read(flat(5001)));
      expect(error.code).toBe('TOO_MANY_NODES');
      expect(error.message).toBe(TOO_MANY_NODES_SENTENCE);
    });

    it('refuses ten thousand nodes at once, not after reading them', () => {
      const document = flat(10000);
      const started = performance.now();
      expect(refusal(() => read(document)).code).toBe('TOO_MANY_NODES');
      expect(performance.now() - started).toBeLessThan(2000);
    });

    it('opens exactly a hundred levels as a map that still exports', () => {
      const map = read(nested(100));
      expect(Object.keys(map.nodes)).toHaveLength(100);
      expect(validateMap(map)).toEqual([]);
      expect(toMarkdown(map).match(/^\s*- /gm)).toHaveLength(100);
    });

    it('refuses one level more, with the sentence every importer uses', () => {
      const error = refusal(() => read(nested(101)));
      expect(error.code).toBe('TOO_DEEP');
      expect(error.message).toBe(TOO_DEEP_SENTENCE);
    });

    it('refuses six thousand levels without running out of stack', () => {
      expect(refusal(() => read(nested(6000))).code).toBe(farTooDeep);
    });

    it('takes a lower cap from its options, and never a higher one', () => {
      expect(Object.keys(read(flat(3), { maxNodes: 3 }).nodes)).toHaveLength(3);
      expect(refusal(() => read(flat(4), { maxNodes: 3 })).code).toBe('TOO_MANY_NODES');
      expect(Object.keys(read(nested(2), { maxDepth: 2 }).nodes)).toHaveLength(2);
      expect(refusal(() => read(nested(3), { maxDepth: 2 })).code).toBe('TOO_DEEP');
      expect(refusal(() => read(flat(5001), { maxNodes: 1e9 })).code).toBe('TOO_MANY_NODES');
      expect(refusal(() => read(nested(101), { maxDepth: 1e9 })).code).toBe('TOO_DEEP');
    });
  });
}
