/**
 * @jest-environment jsdom
 *
 * Re-encoding a picture before it reaches the map (ADR 0015).
 *
 * jsdom has no image decoder and no canvas, so both are faked at the boundary: `decode` stands for
 * `createImageBitmap` and `makeCanvas` for `document.createElement('canvas')`. The fake canvas
 * writes a real PNG, JPEG or WebP header for the size it was given, so what comes out passes the
 * same `checkImage` the map runs, and its padding grows with the quality asked for so the size
 * loop has something real to walk.
 */

import { MAX_IMAGE_BYTES, checkImage } from '../../../../src/features/mindMap/core/image.js';
import { MindMapError } from '../../../../src/features/mindMap/core/map-model.js';
import { MAX_ENCODED_SIDE, encodePicture } from '../../../../src/pages/mind-map/picture-encode.js';
import {
  dataUrl,
  jpegBytes,
  pngBytes,
  webpBytes,
} from '../../features/mindMap/core/image-fixtures.js';

// jsdom 20's Blob has no arrayBuffer(), which Chrome's has; the encoder reads the header with it.
if (!Blob.prototype.arrayBuffer) {
  Blob.prototype.arrayBuffer = function arrayBuffer() {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

/** A real header for each type the encoder takes, so the size check has something to read. */
const HEADERS = {
  'image/png': () => Uint8Array.from(pngBytes(800, 600)),
  'image/jpeg': () => Uint8Array.from(jpegBytes(800, 600)),
  'image/webp': () => Uint8Array.from(webpBytes(800, 600)),
};

/** A file the student picked: only its header is read here, the decoder is faked. */
const file = (type, bytes = HEADERS[type]?.() ?? 'not really a picture') =>
  new File([bytes], `picture.${type}`, { type });

/**
 * A fake canvas.
 *
 * @param {Object} options
 * @param {(type: string, quality: number|undefined, canvas: Object) => number} options.bytesFor -
 *   how many padding bytes the "encoded" picture carries.
 * @param {boolean} [options.alpha] - whether the drawn pixels hold any transparency.
 * @param {boolean} [options.webp] - false for a browser whose canvas cannot write WebP.
 */
function fakeCanvasFactory({ bytesFor, alpha = false, webp = true }) {
  const made = [];
  const calls = [];
  const makeCanvas = () => {
    const canvas = {
      width: 0,
      height: 0,
      context: {
        fillStyle: '',
        drawImage: jest.fn(),
        fillRect: jest.fn(),
        clearRect: jest.fn(),
        getImageData: jest.fn(() => ({
          data: Uint8ClampedArray.from([0, 0, 0, alpha ? 120 : 255, 0, 0, 0, 255]),
        })),
      },
      getContext: () => canvas.context,
      toDataURL(type = 'image/png', quality) {
        calls.push({ type, quality, width: canvas.width, height: canvas.height });
        const kind =
          type === 'image/webp' && webp ? 'webp' : type === 'image/jpeg' ? 'jpeg' : 'png';
        return dataUrl(kind, canvas.width, canvas.height, {
          extra: bytesFor(kind, quality, canvas),
        });
      },
    };
    made.push(canvas);
    return canvas;
  };
  return { makeCanvas, made, calls };
}

const bitmap = (width, height) => ({ width, height, close: jest.fn() });

describe('encodePicture', () => {
  it('re-encodes through the canvas and hands back what the canvas wrote, at its size', async () => {
    const decoded = bitmap(800, 600);
    const decode = jest.fn().mockResolvedValue(decoded);
    const { makeCanvas, calls } = fakeCanvasFactory({ bytesFor: () => 100 });

    const picked = file('image/jpeg');
    const out = await encodePicture(picked, { decode, makeCanvas });

    expect(decode).toHaveBeenCalledWith(picked);
    expect(out.src.startsWith('data:image/webp;base64,')).toBe(true);
    expect(out).toEqual({ src: out.src, width: 800, height: 600 });
    // What comes out passes the map's own check, so setImage will take it.
    expect(() => checkImage({ id: 'p', alt: '', ...out })).not.toThrow();
    expect(calls[0]).toMatchObject({ type: 'image/webp', width: 800, height: 600 });
    expect(decoded.close).toHaveBeenCalled();
  });

  it('scales the longest side down to 1,600 pixels, keeping the shape', async () => {
    const decode = jest.fn().mockResolvedValue(bitmap(4000, 3000));
    const { makeCanvas } = fakeCanvasFactory({ bytesFor: () => 100 });

    const out = await encodePicture(file('image/jpeg'), { decode, makeCanvas });

    expect(MAX_ENCODED_SIDE).toBe(1600);
    expect(out.width).toBe(1600);
    expect(out.height).toBe(1200);
  });

  it('keeps a transparent picture as PNG when that fits', async () => {
    const decode = jest.fn().mockResolvedValue(bitmap(300, 200));
    const { makeCanvas } = fakeCanvasFactory({ bytesFor: () => 100, alpha: true });

    const out = await encodePicture(file('image/png'), { decode, makeCanvas });

    expect(out.src.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('writes an opaque PNG as WebP rather than as a PNG', async () => {
    const decode = jest.fn().mockResolvedValue(bitmap(300, 200));
    const { makeCanvas, calls } = fakeCanvasFactory({ bytesFor: () => 100, alpha: false });

    const out = await encodePicture(file('image/png'), { decode, makeCanvas });

    expect(out.src.startsWith('data:image/webp;base64,')).toBe(true);
    expect(calls.some(call => call.type === 'image/png')).toBe(false);
  });

  it('lowers the quality step by step until the picture is at most 1 MiB', async () => {
    const decode = jest.fn().mockResolvedValue(bitmap(1000, 1000));
    // Over the cap at every quality above 0.7; fits at 0.7.
    const bytesFor = (_kind, quality) => (quality > 0.7 ? MAX_IMAGE_BYTES : 1000);
    const { makeCanvas, calls } = fakeCanvasFactory({ bytesFor });

    const out = await encodePicture(file('image/jpeg'), { decode, makeCanvas });

    const qualities = calls.map(call => call.quality);
    expect(qualities).toEqual([...qualities].sort((a, b) => b - a));
    expect(qualities[qualities.length - 1]).toBeLessThanOrEqual(0.7);
    expect(out.width).toBe(1000);
  });

  it('scales down and tries again when no quality fits', async () => {
    const decode = jest.fn().mockResolvedValue(bitmap(1600, 800));
    // Fits only once the picture is smaller than 1,000 pixels across.
    const bytesFor = (_kind, _quality, canvas) => (canvas.width >= 1000 ? MAX_IMAGE_BYTES : 1000);
    const { makeCanvas } = fakeCanvasFactory({ bytesFor });

    const out = await encodePicture(file('image/jpeg'), { decode, makeCanvas });

    expect(out.width).toBeLessThan(1000);
    expect(out.width / out.height).toBeCloseTo(2, 1);
  });

  it('falls back to JPEG on a browser that cannot write WebP, on a white ground', async () => {
    const decode = jest.fn().mockResolvedValue(bitmap(300, 200));
    // Transparent, but the PNG is over the cap, so a lossy format is needed — and this canvas
    // answers a WebP request with a PNG, as a canvas that cannot write the type does.
    const { makeCanvas, made } = fakeCanvasFactory({
      bytesFor: kind => (kind === 'png' ? MAX_IMAGE_BYTES : 100),
      alpha: true,
      webp: false,
    });

    const out = await encodePicture(file('image/png'), { decode, makeCanvas });

    expect(out.src.startsWith('data:image/jpeg;base64,')).toBe(true);
    // JPEG has no transparency, so the ground is painted white before the picture is drawn on it.
    const painted = made.some(canvas => canvas.context.fillRect.mock.calls.length > 0);
    expect(painted).toBe(true);
  });

  it('stops and refuses when even the smallest size does not fit', async () => {
    const decode = jest.fn().mockResolvedValue(bitmap(1600, 1600));
    const { makeCanvas, calls } = fakeCanvasFactory({ bytesFor: () => MAX_IMAGE_BYTES });

    await expect(encodePicture(file('image/jpeg'), { decode, makeCanvas })).rejects.toMatchObject({
      code: 'IMAGE_TOO_LARGE',
    });
    // A loop that stops: a bounded number of tries, not one per pixel.
    expect(calls.length).toBeLessThan(80);
  });

  it.each([
    ['an SVG', 'image/svg+xml'],
    ['a GIF', 'image/gif'],
    ['a file with no type', ''],
    ['a PDF', 'application/pdf'],
  ])('refuses %s without decoding it', async (_name, type) => {
    const decode = jest.fn();
    const { makeCanvas } = fakeCanvasFactory({ bytesFor: () => 100 });

    const refusal = encodePicture(file(type), { decode, makeCanvas });

    await expect(refusal).rejects.toBeInstanceOf(MindMapError);
    await expect(refusal).rejects.toMatchObject({ code: 'IMAGE_UNSUPPORTED_TYPE' });
    expect(decode).not.toHaveBeenCalled();
  });

  it('refuses a file whose header claims a vast picture, before anything decodes it', async () => {
    const decode = jest.fn();
    const readHeader = async () => Uint8Array.from(pngBytes(60000, 60000));
    const { makeCanvas } = fakeCanvasFactory({ bytesFor: () => 100 });

    await expect(
      encodePicture(file('image/png'), { decode, makeCanvas, readHeader })
    ).rejects.toMatchObject({ code: 'IMAGE_DIMENSIONS' });
    expect(decode).not.toHaveBeenCalled();
  });

  it('refuses a file whose header cannot be read, before anything decodes it', async () => {
    const decode = jest.fn();
    const readHeader = async () => {
      throw new Error('unreadable');
    };
    const { makeCanvas } = fakeCanvasFactory({ bytesFor: () => 100 });

    await expect(
      encodePicture(file('image/jpeg'), { decode, makeCanvas, readHeader })
    ).rejects.toMatchObject({ code: 'IMAGE_DAMAGED' });
    expect(decode).not.toHaveBeenCalled();
  });

  it('reads further for a JPEG whose size comes late, and still refuses a vast one', async () => {
    // A long run of metadata before the frame header: the first read holds no size.
    const late = length => (length > 65536 ? Uint8Array.from(jpegBytes(60000, 60000)) : new Uint8Array(16));
    const decode = jest.fn();
    const { makeCanvas } = fakeCanvasFactory({ bytesFor: () => 100 });

    await expect(
      encodePicture(file('image/jpeg', new Uint8Array(200000)), {
        decode,
        makeCanvas,
        readHeader: async (_file, length) => late(length),
      })
    ).rejects.toMatchObject({ code: 'IMAGE_DIMENSIONS' });
    expect(decode).not.toHaveBeenCalled();
  });

  it('takes a JPEG whose ordinary size comes late', async () => {
    const decode = jest.fn().mockResolvedValue(bitmap(400, 300));
    const { makeCanvas } = fakeCanvasFactory({ bytesFor: () => 100 });
    const readHeader = async (_file, length) =>
      length > 65536 ? Uint8Array.from(jpegBytes(400, 300)) : new Uint8Array(16);

    const out = await encodePicture(file('image/jpeg', new Uint8Array(200000)), {
      decode,
      makeCanvas,
      readHeader,
    });
    expect(out).toMatchObject({ width: 400, height: 300 });
  });

  it('reads the size by what the file is, not by its name', async () => {
    // A WebP saved with a .jpg name: the browser calls it image/jpeg from the extension.
    const decode = jest.fn().mockResolvedValue(bitmap(800, 600));
    const { makeCanvas } = fakeCanvasFactory({ bytesFor: () => 100 });

    const out = await encodePicture(file('image/jpeg', HEADERS['image/webp']()), {
      decode,
      makeCanvas,
    });
    expect(out).toMatchObject({ width: 800, height: 600 });
  });

  it('reads as far as the whole file for a JPEG with megabytes of metadata first', async () => {
    const lengths = [];
    const decode = jest.fn().mockResolvedValue(bitmap(400, 300));
    const { makeCanvas } = fakeCanvasFactory({ bytesFor: () => 100 });
    const picked = file('image/jpeg', new Uint8Array(3 * 1024 * 1024));
    const readHeader = async (_file, length) => {
      lengths.push(length);
      return length >= picked.size ? Uint8Array.from(jpegBytes(400, 300)) : new Uint8Array(16);
    };

    await encodePicture(picked, { decode, makeCanvas, readHeader });
    expect(lengths[lengths.length - 1]).toBeGreaterThanOrEqual(picked.size);
  });

  it('refuses a file that gives no size even after the longer read', async () => {
    const decode = jest.fn();
    const { makeCanvas } = fakeCanvasFactory({ bytesFor: () => 100 });

    await expect(
      encodePicture(file('image/png', 'no header at all'), { decode, makeCanvas })
    ).rejects.toMatchObject({ code: 'IMAGE_DAMAGED' });
    expect(decode).not.toHaveBeenCalled();
  });

  it('refuses a file the browser cannot decode as damaged', async () => {
    const decode = jest.fn().mockRejectedValue(new DOMException('bad', 'InvalidStateError'));
    const { makeCanvas } = fakeCanvasFactory({ bytesFor: () => 100 });

    await expect(encodePicture(file('image/png'), { decode, makeCanvas })).rejects.toMatchObject({
      code: 'IMAGE_DAMAGED',
    });
  });

  it('refuses something that is not a file at all', async () => {
    await expect(encodePicture('https://example.com/cat.png')).rejects.toMatchObject({
      code: 'IMAGE_NOT_EMBEDDED',
    });
  });

  it('decodes with the orientation the camera recorded', async () => {
    const original = window.createImageBitmap;
    window.createImageBitmap = jest.fn().mockResolvedValue(bitmap(10, 20));
    try {
      const { makeCanvas } = fakeCanvasFactory({ bytesFor: () => 10 });
      const picked = file('image/jpeg');
      await encodePicture(picked, { makeCanvas });
      expect(window.createImageBitmap).toHaveBeenCalledWith(picked, {
        imageOrientation: 'from-image',
      });
    } finally {
      window.createImageBitmap = original;
    }
  });
});
