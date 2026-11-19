/**
 * A picture on a node is untrusted until it has been checked, whether it came from the editor's
 * re-encode or out of a file. These pin down what `checkImage` lets in — a PNG, JPEG or WebP
 * `data:` URL whose bytes really are that type and that size — and the coded refusal for
 * everything else, so the editor can word each one for a student.
 */

import {
  DISPLAY_MAX_HEIGHT,
  DISPLAY_MAX_WIDTH,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_SIDE,
  MAX_MAP_IMAGE_BYTES,
  checkImage,
  countImages,
  displaySize,
  imageBytes,
  isImageShape,
  mapImageBytes,
  pictureLine,
} from '../../../../../src/features/mindMap/core/image.js';
import { MindMapError } from '../../../../../src/features/mindMap/core/map-model.js';
import { dataUrl, jpegBytes, picture, pngBytes, rawDataUrl } from './image-fixtures.js';
import { buildMap } from './fixtures.js';

const refusal = image => {
  try {
    checkImage(image);
  } catch (error) {
    expect(error).toBeInstanceOf(MindMapError);
    return error.code;
  }
  return 'accepted';
};

const SVG_TEXT = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
const svgBytes = [...SVG_TEXT].map(character => character.charCodeAt(0));

describe('checkImage accepts a re-encoded raster', () => {
  it.each([
    ['png', {}],
    ['jpeg', {}],
    ['webp', { kind: 'VP8 ' }],
    ['webp', { kind: 'VP8L' }],
    ['webp', { kind: 'VP8X' }],
  ])('a %s whose header agrees with its size %j', (type, options) => {
    const src = dataUrl(type, 640, 480, options);
    const checked = checkImage({ id: 'p1', src, width: 640, height: 480, alt: 'Cell diagram' });
    expect(checked).toEqual({ id: 'p1', src, width: 640, height: 480, alt: 'Cell diagram' });
  });

  it('keeps an empty description, which is a description the student has not written yet', () => {
    expect(checkImage(picture({ alt: '' })).alt).toBe('');
  });

  it('returns only the five fields, so nothing else a file carried rides along', () => {
    const checked = checkImage({ ...picture(), onload: 'alert(1)', exif: { gps: [53, -6] } });
    expect(Object.keys(checked).sort()).toEqual(['alt', 'height', 'id', 'src', 'width']);
  });
});

describe('checkImage refuses a moving picture, which a file can carry and the editor never writes', () => {
  it('refuses an animated PNG', () => {
    const src = dataUrl('png', 64, 64, { animated: true });
    expect(refusal({ id: 'p1', src, width: 64, height: 64, alt: '' })).toBe(
      'IMAGE_UNSUPPORTED_TYPE'
    );
  });

  it('refuses an animated WebP', () => {
    const src = dataUrl('webp', 64, 64, { kind: 'VP8X', flags: 0x02 });
    expect(refusal({ id: 'p1', src, width: 64, height: 64, alt: '' })).toBe(
      'IMAGE_UNSUPPORTED_TYPE'
    );
  });

  it('still takes an extended WebP that is only transparent', () => {
    const src = dataUrl('webp', 64, 64, { kind: 'VP8X', flags: 0x10 });
    expect(refusal({ id: 'p1', src, width: 64, height: 64, alt: '' })).toBe('accepted');
  });
});

describe('checkImage refuses, with a code, everything that is not one', () => {
  it.each([
    ['an SVG data URL', { src: rawDataUrl('image/svg+xml', svgBytes) }, 'IMAGE_UNSUPPORTED_TYPE'],
    [
      'a GIF data URL',
      { src: rawDataUrl('image/gif', pngBytes(10, 10)) },
      'IMAGE_UNSUPPORTED_TYPE',
    ],
    ['an HTML data URL', { src: rawDataUrl('text/html', svgBytes) }, 'IMAGE_UNSUPPORTED_TYPE'],
    ['a data URL that is not base64', { src: 'data:image/png,%89PNG' }, 'IMAGE_UNSUPPORTED_TYPE'],
    [
      'a data URL with extra parameters',
      { src: dataUrl('png', 320, 200).replace(';base64', ';charset=utf-8;base64') },
      'IMAGE_UNSUPPORTED_TYPE',
    ],
    ['a javascript: URL', { src: 'javascript:alert(1)' }, 'IMAGE_NOT_EMBEDDED'],
    ['a remote URL', { src: 'https://example.org/diagram.png' }, 'IMAGE_NOT_EMBEDDED'],
    ['a plain http URL', { src: 'http://example.org/diagram.png' }, 'IMAGE_NOT_EMBEDDED'],
    ['a file path', { src: 'file:///C:/Users/student/diagram.png' }, 'IMAGE_NOT_EMBEDDED'],
    ['a relative path', { src: 'images/diagram.png' }, 'IMAGE_NOT_EMBEDDED'],
    ['a blob URL', { src: 'blob:chrome-extension://abc/123' }, 'IMAGE_NOT_EMBEDDED'],
    ['a src that is not a string', { src: 42 }, 'IMAGE_NOT_EMBEDDED'],
  ])('%s', (_name, override, code) => {
    expect(refusal({ ...picture(), ...override })).toBe(code);
  });

  it('a type that is not what it says: SVG bytes under a PNG media type', () => {
    expect(refusal({ ...picture(), src: rawDataUrl('image/png', svgBytes) })).toBe('IMAGE_DAMAGED');
  });

  it('a type that is not what it says: a JPEG under a PNG media type', () => {
    expect(refusal({ ...picture(), src: rawDataUrl('image/png', jpegBytes(320, 200)) })).toBe(
      'IMAGE_DAMAGED'
    );
  });

  it('a file name that claims to be a picture under another media type', () => {
    expect(
      refusal({
        ...picture(),
        src: rawDataUrl('application/octet-stream;name=diagram.png', pngBytes(320, 200)),
      })
    ).toBe('IMAGE_UNSUPPORTED_TYPE');
  });

  it('truncated base64', () => {
    const src = picture().src;
    expect(refusal({ ...picture(), src: src.slice(0, src.length - 3) })).toBe('IMAGE_DAMAGED');
  });

  it('base64 with characters base64 does not have', () => {
    expect(refusal({ ...picture(), src: `${picture().src.slice(0, -4)}<sc>` })).toBe(
      'IMAGE_DAMAGED'
    );
  });

  it('a header cut off before it says how big the picture is', () => {
    expect(
      refusal({ ...picture(), src: rawDataUrl('image/png', pngBytes(320, 200).slice(0, 18)) })
    ).toBe('IMAGE_DAMAGED');
    expect(
      refusal({ ...picture(), src: rawDataUrl('image/jpeg', [0xff, 0xd8, 0xff, 0xe0, 0, 16]) })
    ).toBe('IMAGE_DAMAGED');
  });

  it('a 10,000 x 10,000 claim', () => {
    const big = {
      id: 'p',
      src: dataUrl('png', 10000, 10000),
      width: 10000,
      height: 10000,
      alt: '',
    };
    expect(refusal(big)).toBe('IMAGE_DIMENSIONS');
  });

  it('a modest claim over a picture whose header says 10,000 x 10,000', () => {
    expect(
      refusal({ ...picture(), src: dataUrl('png', 10000, 10000), width: 320, height: 200 })
    ).toBe('IMAGE_DIMENSIONS');
  });

  it('a size that is not a whole number of pixels, or none at all', () => {
    for (const [width, height] of [
      [0, 200],
      [320, -1],
      [320.5, 200],
      ['320', 200],
      [Number.NaN, 200],
    ]) {
      expect(refusal({ ...picture(), width, height })).toBe('IMAGE_DIMENSIONS');
    }
  });

  it(`a side longer than ${MAX_IMAGE_SIDE} pixels, even when the header agrees`, () => {
    const side = MAX_IMAGE_SIDE + 1;
    expect(
      refusal({ id: 'p', src: dataUrl('png', side, 10), width: side, height: 10, alt: '' })
    ).toBe('IMAGE_DIMENSIONS');
  });

  it('an image over the per-image cap', () => {
    const over = picture({ extra: MAX_IMAGE_BYTES });
    expect(imageBytes(over.src)).toBeGreaterThan(MAX_IMAGE_BYTES);
    expect(refusal(over)).toBe('IMAGE_TOO_LARGE');
  });

  it('an image just under the per-image cap is accepted', () => {
    const under = picture({ extra: MAX_IMAGE_BYTES - 100 });
    expect(imageBytes(under.src)).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
    expect(refusal(under)).toBe('accepted');
  });

  it.each([
    ['not an object', null],
    ['an array', []],
    ['a string', 'data:image/png;base64,AAAA'],
    ['an unsafe id', { ...picture(), id: '__proto__' }],
    ['a missing id', { ...picture(), id: undefined }],
    ['a description that is not text', { ...picture(), alt: 12 }],
    ['a description longer than a caption', { ...picture(), alt: 'x'.repeat(1001) }],
  ])('a picture that is %s', (_name, image) => {
    expect(refusal(image)).toBe('IMAGE_INVALID');
  });
});

describe('isImageShape, the cheap check every save runs', () => {
  it('passes a checked picture and fails one with no data', () => {
    expect(isImageShape(checkImage(picture()))).toBe(true);
    const { src: _src, ...withoutData } = picture();
    expect(isImageShape(withoutData)).toBe(false);
    expect(isImageShape({ ...picture(), src: 'https://example.org/a.png' })).toBe(false);
    expect(isImageShape({ ...picture(), src: rawDataUrl('image/svg+xml', svgBytes) })).toBe(false);
    expect(isImageShape({ ...picture(), width: MAX_IMAGE_SIDE + 1 })).toBe(false);
  });
});

describe('sizes', () => {
  it('imageBytes is the decoded length, padding included', () => {
    expect(imageBytes('data:image/png;base64,AAAA')).toBe(3);
    expect(imageBytes('data:image/png;base64,AAA=')).toBe(2);
    expect(imageBytes('data:image/png;base64,AA==')).toBe(1);
  });

  it('mapImageBytes and countImages add up every picture in the map', () => {
    const map = buildMap({ text: 'Root', children: [{ text: 'A' }, { text: 'B' }] });
    const a = picture({ id: 'a' });
    const b = picture({ id: 'b', type: 'jpeg' });
    const withPictures = {
      ...map,
      nodes: { ...map.nodes, n2: { ...map.nodes.n2, image: a }, n3: { ...map.nodes.n3, image: b } },
    };
    expect(countImages(map)).toBe(0);
    expect(mapImageBytes(map)).toBe(0);
    expect(countImages(withPictures)).toBe(2);
    expect(mapImageBytes(withPictures)).toBe(imageBytes(a.src) + imageBytes(b.src));
  });

  it('states the caps the editor words its messages from', () => {
    expect(MAX_IMAGE_BYTES).toBe(1024 * 1024);
    expect(MAX_MAP_IMAGE_BYTES).toBe(8 * 1024 * 1024);
    expect(MAX_IMAGE_SIDE).toBe(2048);
  });
});

describe('displaySize', () => {
  it('shows a small picture at its own size', () => {
    expect(displaySize({ width: 120, height: 80 })).toEqual({ w: 120, h: 80 });
  });

  it('scales a wide picture down to the width it may take, keeping its shape', () => {
    expect(displaySize({ width: 1600, height: 800 })).toEqual({ w: DISPLAY_MAX_WIDTH, h: 110 });
  });

  it('scales a tall picture down to the height it may take, keeping its shape', () => {
    expect(displaySize({ width: 800, height: 1600 })).toEqual({ w: 80, h: DISPLAY_MAX_HEIGHT });
  });

  it('never shows a sliver narrower than one pixel', () => {
    expect(displaySize({ width: 2048, height: 1 })).toEqual({ w: DISPLAY_MAX_WIDTH, h: 1 });
  });
});

describe('pictureLine, what a picture becomes where a picture cannot go', () => {
  it('reads its description', () => {
    expect(pictureLine({ alt: 'Diagram of a plant cell' })).toBe(
      'Picture: Diagram of a plant cell'
    );
  });

  it('says there is a picture even when nobody has described it', () => {
    expect(pictureLine({ alt: '' })).toBe('Picture (no description)');
    expect(pictureLine({ alt: '   ' })).toBe('Picture (no description)');
  });

  it('keeps a description on one line', () => {
    expect(pictureLine({ alt: 'Cell\nwall' })).toBe('Picture: Cell wall');
  });

  it('never carries the picture data', () => {
    expect(pictureLine(picture())).not.toContain('data:');
  });
});
