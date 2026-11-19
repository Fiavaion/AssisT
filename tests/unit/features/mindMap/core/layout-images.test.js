/**
 * A node with a picture needs room for it, and the layout is where that room is made, so the
 * canvas and the SVG export only have to draw into the rectangle they are given.
 */

import {
  DISPLAY_MAX_HEIGHT,
  DISPLAY_MAX_WIDTH,
} from '../../../../../src/features/mindMap/core/image.js';
import { layoutMap } from '../../../../../src/features/mindMap/core/layout.js';
import { setImage } from '../../../../../src/features/mindMap/core/map-ops.js';
import { randomMap, sampleMap } from './fixtures.js';
import { picture } from './image-fixtures.js';

const boxOf = (layout, id) => layout.nodes.find(node => node.id === id);

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('layout with pictures', () => {
  it('gives a pictured node a rectangle for its picture, at the capped display size', () => {
    const map = setImage(sampleMap(), { id: 'n2', image: picture({ width: 1600, height: 800 }) });
    const box = boxOf(layoutMap(map), 'n2');
    expect(box.image.w).toBe(DISPLAY_MAX_WIDTH);
    expect(box.image.h).toBe(110);
  });

  it('keeps the picture inside its box, centred across it, with the text band below as tall as a box without one', () => {
    const plain = boxOf(layoutMap(sampleMap()), 'n2');
    const map = setImage(sampleMap(), { id: 'n2', image: picture({ width: 120, height: 90 }) });
    const box = boxOf(layoutMap(map), 'n2');
    expect(box.image.x).toBeGreaterThanOrEqual(box.x);
    expect(box.image.x + box.image.w).toBeLessThanOrEqual(box.x + box.w);
    expect(box.image.y).toBeGreaterThan(box.y);
    expect(box.image.x - box.x).toBeCloseTo(box.x + box.w - (box.image.x + box.image.w), 5);
    expect(box.y + box.h - (box.image.y + box.image.h)).toBe(plain.h);
  });

  it('widens a short label to the picture, and a long label keeps its own width', () => {
    const map = setImage(sampleMap(), { id: 'n2', image: picture({ width: 200, height: 100 }) });
    expect(boxOf(layoutMap(map), 'n2').w).toBe(200 + 24);
    const narrow = setImage(sampleMap(), { id: 'n2', image: picture({ width: 20, height: 20 }) });
    expect(boxOf(layoutMap(narrow), 'n2').w).toBe(boxOf(layoutMap(sampleMap()), 'n2').w);
  });

  it('never makes a box taller than the capped picture and its text', () => {
    const map = setImage(sampleMap(), { id: 'n2', image: picture({ width: 400, height: 2000 }) });
    const box = boxOf(layoutMap(map), 'n2');
    expect(box.image.h).toBe(DISPLAY_MAX_HEIGHT);
    expect(box.h).toBeLessThanOrEqual(DISPLAY_MAX_HEIGHT + 8 + 36);
  });

  it('leaves a node without a picture its own size, with no image key', () => {
    const before = layoutMap(sampleMap());
    expect(before.nodes.every(node => !('image' in node))).toBe(true);
    const after = layoutMap(setImage(sampleMap(), { id: 'n6', image: picture() }));
    const [was, is] = [boxOf(before, 'n3'), boxOf(after, 'n3')];
    expect([is.w, is.h, 'image' in is]).toEqual([was.w, was.h, false]);
  });

  it('pictures on the root and in tree mode get room too', () => {
    const map = setImage(sampleMap(), { id: 'n1', image: picture({ width: 100, height: 60 }) });
    for (const mode of ['map', 'tree']) {
      const box = boxOf(layoutMap(map, { mode }), 'n1');
      expect(box.image).toEqual(expect.objectContaining({ w: 100, h: 60 }));
    }
  });

  it.each([1, 2, 3, 4, 5])(
    'no two boxes overlap with pictures scattered through a random map (seed %i)',
    seed => {
      let map = randomMap(seed, { nodes: 30 });
      Object.keys(map.nodes).forEach((id, at) => {
        if (at % 3 === 0) {
          map = setImage(map, {
            id,
            image: picture({ id: `p${at}`, width: 100 + at * 20, height: 60 + at * 15 }),
          });
        }
      });
      for (const mode of ['map', 'tree']) {
        const { nodes } = layoutMap(map, { mode });
        for (let i = 0; i < nodes.length; i += 1) {
          for (let j = i + 1; j < nodes.length; j += 1) {
            expect(overlaps(nodes[i], nodes[j])).toBe(false);
          }
        }
      }
    }
  );
});
