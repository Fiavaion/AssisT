/**
 * A picture on a node: added, replaced, described and removed through ops like every other edit,
 * so undo, redo and the two panes need nothing new to carry one.
 */

import { createHistory } from '../../../../../src/features/mindMap/core/history.js';
import {
  MAX_IMAGE_BYTES,
  MAX_MAP_IMAGE_BYTES,
} from '../../../../../src/features/mindMap/core/image.js';
import { createNode, validateMap } from '../../../../../src/features/mindMap/core/map-model.js';
import {
  addChild,
  moveNode,
  removeNode,
  setImage,
  setImageAlt,
  setText,
} from '../../../../../src/features/mindMap/core/map-ops.js';
import { buildMap, sampleMap } from './fixtures.js';
import { picture, rawDataUrl } from './image-fixtures.js';

const codeOf = run => {
  try {
    run();
  } catch (error) {
    return error.code;
  }
  return 'no error';
};

describe('setImage', () => {
  it('adds a picture to a node and keeps its text', () => {
    const map = setImage(sampleMap(), { id: 'n2', image: picture() });
    expect(map.nodes.n2.image).toEqual(picture());
    expect(map.nodes.n2.text).toBe('Alpha');
    expect(validateMap(map)).toEqual([]);
  });

  it('leaves the map it was given alone and shares the nodes it did not touch', () => {
    const before = sampleMap();
    const after = setImage(before, { id: 'n2', image: picture() });
    expect(before.nodes.n2.image).toBeUndefined();
    expect(after.nodes.n3).toBe(before.nodes.n3);
  });

  it('replaces a picture', () => {
    const once = setImage(sampleMap(), { id: 'n2', image: picture({ id: 'first' }) });
    const twice = setImage(once, { id: 'n2', image: picture({ id: 'second', type: 'jpeg' }) });
    expect(twice.nodes.n2.image.id).toBe('second');
    expect(twice.nodes.n2.image.src.startsWith('data:image/jpeg;base64,')).toBe(true);
  });

  it('removes a picture with null, leaving no image key behind', () => {
    const withPicture = setImage(sampleMap(), { id: 'n2', image: picture() });
    const without = setImage(withPicture, { id: 'n2', image: null });
    expect('image' in without.nodes.n2).toBe(false);
    expect(without.nodes.n2).toEqual(sampleMap().nodes.n2);
  });

  it('returns the same map when nothing changes, so no undo step is spent', () => {
    const map = sampleMap();
    expect(setImage(map, { id: 'n2', image: null })).toBe(map);
    const withPicture = setImage(map, { id: 'n2', image: picture() });
    expect(setImage(withPicture, { id: 'n2', image: picture() })).toBe(withPicture);
  });

  it('checks the picture, refusing an SVG data URL with a code', () => {
    const svg = rawDataUrl('image/svg+xml', [60, 115, 118, 103, 47, 62]);
    expect(
      codeOf(() => setImage(sampleMap(), { id: 'n2', image: { ...picture(), src: svg } }))
    ).toBe('IMAGE_UNSUPPORTED_TYPE');
  });

  it('refuses a node that does not exist', () => {
    expect(codeOf(() => setImage(sampleMap(), { id: 'nope', image: picture() }))).toBe(
      'UNKNOWN_NODE'
    );
  });

  it(`refuses a picture that would take the map past ${MAX_MAP_IMAGE_BYTES} bytes of pictures`, () => {
    const map = buildMap({
      text: 'Root',
      children: Array.from({ length: 10 }, (_v, at) => ({ text: `B${at}` })),
    });
    let full = map;
    let added = 0;
    const big = at => picture({ id: `big-${at}`, extra: MAX_IMAGE_BYTES - 200, seed: at });
    for (let at = 0; at < 10; at += 1) {
      const code = codeOf(() => {
        full = setImage(full, { id: `n${at + 2}`, image: big(at) });
      });
      if (code !== 'no error') {
        expect(code).toBe('MAP_IMAGES_FULL');
        break;
      }
      added += 1;
    }
    expect(added).toBe(8);
  });

  it('counts the picture being replaced as gone when it checks the cap', () => {
    const map = buildMap({
      text: 'Root',
      children: Array.from({ length: 8 }, (_v, at) => ({ text: `B${at}` })),
    });
    let full = map;
    for (let at = 0; at < 8; at += 1) {
      full = setImage(full, {
        id: `n${at + 2}`,
        image: picture({ id: `big-${at}`, extra: MAX_IMAGE_BYTES - 200, seed: at }),
      });
    }
    const swapped = setImage(full, {
      id: 'n2',
      image: picture({ id: 'other', extra: MAX_IMAGE_BYTES - 300 }),
    });
    expect(swapped.nodes.n2.image.id).toBe('other');
  });
});

describe('setImageAlt', () => {
  it('describes a picture', () => {
    const map = setImage(sampleMap(), { id: 'n2', image: picture({ alt: '' }) });
    const described = setImageAlt(map, { id: 'n2', alt: 'Food web for a pond' });
    expect(described.nodes.n2.image.alt).toBe('Food web for a pond');
    expect(described.nodes.n2.image.src).toBe(map.nodes.n2.image.src);
  });

  it('returns the same map for the same words', () => {
    const map = setImage(sampleMap(), { id: 'n2', image: picture({ alt: 'Same' }) });
    expect(setImageAlt(map, { id: 'n2', alt: 'Same' })).toBe(map);
  });

  it('refuses a node with no picture, and a description that is not text', () => {
    expect(codeOf(() => setImageAlt(sampleMap(), { id: 'n2', alt: 'x' }))).toBe('NO_IMAGE');
    const map = setImage(sampleMap(), { id: 'n2', image: picture() });
    expect(codeOf(() => setImageAlt(map, { id: 'n2', alt: 7 }))).toBe('IMAGE_INVALID');
    expect(codeOf(() => setImageAlt(map, { id: 'n2', alt: 'x'.repeat(1001) }))).toBe(
      'IMAGE_INVALID'
    );
  });
});

describe('a picture travels with its node', () => {
  it('through addChild, a move and a text edit', () => {
    let map = addChild(sampleMap(), {
      parentId: 'n1',
      node: createNode({ id: 'pic', text: 'Slide', image: picture() }),
    });
    expect(map.nodes.pic.image).toEqual(picture());
    map = moveNode(map, { id: 'pic', newParentId: 'n2' });
    map = setText(map, { id: 'pic', text: 'Slide 4' });
    expect(map.nodes.pic.image).toEqual(picture());
  });

  it('createNode adds no image key to a node without one', () => {
    expect('image' in createNode({ id: 'plain' })).toBe(false);
    expect('image' in createNode({ id: 'plain', image: null })).toBe(false);
  });

  it('and goes when its node is removed', () => {
    const map = setImage(sampleMap(), { id: 'n3', image: picture() });
    expect(Object.values(removeNode(map, { id: 'n2' }).nodes).some(node => node.image)).toBe(false);
  });
});

describe('validateMap and pictures', () => {
  const withImage = (map, id, image) => ({
    ...map,
    nodes: { ...map.nodes, [id]: { ...map.nodes[id], image } },
  });
  const codes = map => validateMap(map).map(problem => problem.code);

  it('accepts a node with no image key, which is every map made before pictures', () => {
    expect(codes(sampleMap())).toEqual([]);
  });

  it.each([
    ['null', null],
    ['a remote picture', { ...picture(), src: 'https://example.org/a.png' }],
    ['an SVG picture', { ...picture(), src: rawDataUrl('image/svg+xml', [60, 62]) }],
    ['a picture with no data', { id: 'x', width: 10, height: 10, alt: '' }],
    ['a picture with no size', { ...picture(), width: undefined }],
  ])('reports %s as a bad field', (_name, image) => {
    expect(codes(withImage(sampleMap(), 'n2', image))).toEqual(['BAD_FIELD']);
  });

  it('reports one picture id naming two different pictures', () => {
    let map = withImage(sampleMap(), 'n2', picture({ id: 'same' }));
    map = withImage(map, 'n3', picture({ id: 'same', type: 'jpeg' }));
    expect(codes(map)).toEqual(['IMAGE_ID_CLASH']);
  });

  it('reports a map holding more picture data than the per-map cap', () => {
    let map = buildMap({
      text: 'Root',
      children: Array.from({ length: 9 }, (_v, at) => ({ text: `B${at}` })),
    });
    for (let at = 0; at < 9; at += 1) {
      map = withImage(
        map,
        `n${at + 2}`,
        picture({ id: `big-${at}`, extra: MAX_IMAGE_BYTES - 200, seed: at })
      );
    }
    expect(codes(map)).toEqual(['IMAGES_TOO_LARGE']);
  });
});

describe('undo and redo', () => {
  it('bring a removed picture back and take it away again', () => {
    const history = createHistory(sampleMap());
    history.apply('setImage', { id: 'n2', image: picture() });
    history.apply('setImage', { id: 'n2', image: null });
    expect(history.current().nodes.n2.image).toBeUndefined();
    expect(history.undo().nodes.n2.image).toEqual(picture());
    expect(history.undo().nodes.n2.image).toBeUndefined();
    expect(history.redo().nodes.n2.image).toEqual(picture());
  });

  it('bring back the picture a replaced one stood in for', () => {
    const history = createHistory(sampleMap());
    history.apply('setImage', { id: 'n2', image: picture({ id: 'a' }) });
    history.apply('setImage', { id: 'n2', image: picture({ id: 'b', type: 'webp' }) });
    expect(history.undo().nodes.n2.image.id).toBe('a');
  });

  it('bring back a picture that went with a removed branch', () => {
    const history = createHistory(setImage(sampleMap(), { id: 'n3', image: picture() }));
    history.apply('removeNode', { id: 'n2' });
    expect(history.undo().nodes.n3.image).toEqual(picture());
  });

  it('take a run of typing in a description back in one step, like typing in a label', () => {
    let clock = 0;
    const history = createHistory(
      setImage(sampleMap(), { id: 'n2', image: picture({ alt: '' }) }),
      {
        now: () => clock,
      }
    );
    for (const alt of ['P', 'Po', 'Pon', 'Pond']) {
      clock += 100;
      history.apply('setImageAlt', { id: 'n2', alt });
    }
    expect(history.current().nodes.n2.image.alt).toBe('Pond');
    expect(history.undo().nodes.n2.image.alt).toBe('');
  });
});
