/**
 * Re-encode a picture a student chose before it goes anywhere near the map (ADR 0015).
 *
 * The file is decoded by the browser and drawn through a canvas, and only what the canvas writes
 * is kept. That one step is the security and privacy of the feature: a phone photo's location and
 * camera data are not pixels, so they do not survive it; an animation comes out still; and a file
 * built to attack a decoder is reduced to the pixels the browser already decoded safely. The
 * original bytes are never stored, never read as text and never sent anywhere.
 *
 * What comes out:
 *
 * - at most MAX_ENCODED_SIDE pixels on its longest side, its shape kept;
 * - a PNG when the picture has transparency and the PNG fits under the cap, because a lossy format
 *   would put a fringe round a cut-out diagram;
 * - otherwise WebP (which keeps transparency too), or JPEG on a white ground in a browser whose
 *   canvas cannot write WebP, at the highest quality in QUALITY_STEPS that fits;
 * - and when no quality fits, the picture is made smaller by SHRINK and tried again, down to
 *   MIN_SIDE, below which it is refused.
 *
 * Only PNG, JPEG and WebP files are taken in. SVG is a document that can carry script and links,
 * and GIF is an animation format; both are refused before anything decodes them.
 *
 * @module pages/mind-map/picture-encode
 */

import { MAX_IMAGE_BYTES, headerSize, imageBytes } from '../../features/mindMap/core/image.js';
import { MindMapError } from '../../features/mindMap/core/map-model.js';

/** The file types a student may add. The same list is the file picker's `accept`. */
export const PICTURE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);

/**
 * The longest side a picture is stored at: sharp on a 220-pixel node at any zoom the canvas
 * offers, readable when a slide is opened full size, and well inside the core's 2,048 limit.
 */
export const MAX_ENCODED_SIDE = 1600;

/** Below this a picture is no longer worth having, and the loop stops. */
const MIN_SIDE = 160;

/** Each round that does not fit is drawn this much smaller. */
const SHRINK = 0.75;

/** Lossy qualities, best first. Below 0.5 a screenshot of text stops being readable. */
const QUALITY_STEPS = Object.freeze([0.92, 0.85, 0.75, 0.65, 0.5]);

/**
 * A file larger than this is refused before it is decoded. A 48-megapixel phone photo is about
 * 15 MB; a file several times that is more likely to hurt the tab than to be a picture of a slide.
 */
const MAX_SOURCE_BYTES = 40 * 1024 * 1024;

/**
 * A file whose header claims more pixels than this is refused before it is decoded. A flat colour
 * compresses to almost nothing, so a file of a few kilobytes can claim a size that takes gigabytes
 * to decode. This is above a 64-megapixel phone photo at full size.
 */
const MAX_SOURCE_PIXELS = 80_000_000;

/** Enough of a file to hold a PNG or WebP header, and a JPEG's unless its preamble is very long. */
const HEADER_BYTES = 65536;

const browserHeader = async (file, length) =>
  new Uint8Array(await file.slice(0, length).arrayBuffer());

const refuse = code => new MindMapError(code, `Picture refused: ${code}`);

const fits = src => imageBytes(src) <= MAX_IMAGE_BYTES;

/** The browser's own decoder, turning the picture the way the camera said it was held. */
const browserDecode = file => window.createImageBitmap(file, { imageOrientation: 'from-image' });

const browserCanvas = () => document.createElement('canvas');

/**
 * Draw the picture at a size and give back the canvas and its context.
 *
 * @param {Object} deps
 * @param {Object} bitmap
 * @param {number} width
 * @param {number} height
 * @param {boolean} whiteGround - paint the canvas white first, for a format with no transparency.
 */
function draw({ makeCanvas }, bitmap, width, height, whiteGround) {
  const canvas = makeCanvas();
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    throw refuse('NO_CANVAS');
  }
  if (whiteGround) {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  return { canvas, context };
}

/** True when any pixel the canvas holds is less than fully opaque. */
function hasTransparency(context, width, height) {
  const { data } = context.getImageData(0, 0, width, height);
  for (let at = 3; at < data.length; at += 4) {
    if (data[at] < 255) {
      return true;
    }
  }
  return false;
}

/**
 * The best lossy encoding of a canvas that fits, or null.
 *
 * @param {Object} canvas
 * @param {string} type
 * @returns {string|null|undefined} undefined when the canvas cannot write this type at all (it
 *   answers with a PNG instead, which is how a canvas says so).
 */
function lossy(canvas, type) {
  for (const quality of QUALITY_STEPS) {
    const src = canvas.toDataURL(type, quality);
    if (!src.startsWith(`data:${type};base64,`)) {
      return undefined;
    }
    if (fits(src)) {
      return src;
    }
  }
  return null;
}

/**
 * Encode one size of the picture, or say it did not fit.
 *
 * @returns {string|null}
 */
function encodeAt(deps, bitmap, width, height, transparentInput) {
  const { canvas, context } = draw(deps, bitmap, width, height, !transparentInput);
  const transparent = transparentInput && hasTransparency(context, width, height);
  if (transparent) {
    const png = canvas.toDataURL('image/png');
    if (fits(png)) {
      return png;
    }
  }
  const webp = lossy(canvas, 'image/webp');
  if (webp !== undefined) {
    return webp;
  }
  // No WebP from this canvas. JPEG has no transparency, so the picture goes on a white ground.
  const flat = transparent ? draw(deps, bitmap, width, height, true).canvas : canvas;
  return lossy(flat, 'image/jpeg') || null;
}

/**
 * Turn a file a student picked, pasted or dropped into a picture the map can hold.
 *
 * @param {File|Blob} file
 * @param {Object} [deps] - the browser boundaries, replaced in the unit suite.
 * @param {(file: Blob, length: number) => Promise<Uint8Array>} [deps.readHeader] - the first
 *   `length` bytes of the file.
 * @param {(file: Blob) => Promise<{width: number, height: number, close?: () => void}>} [deps.decode]
 * @param {() => HTMLCanvasElement} [deps.makeCanvas]
 * @returns {Promise<{src: string, width: number, height: number}>} the re-encoded data URL and its
 *   pixel size; the caller adds an id and a description.
 * @throws {MindMapError} IMAGE_NOT_EMBEDDED for something that is not a file, IMAGE_UNSUPPORTED_TYPE
 *   for anything but PNG, JPEG or WebP, IMAGE_DAMAGED when its size cannot be read from its
 *   header or the browser cannot decode it,
 *   IMAGE_TOO_LARGE when it cannot be brought under the cap, IMAGE_DIMENSIONS when its header
 *   claims more pixels than a tab should decode, NO_CANVAS when there is no 2D canvas.
 */
export async function encodePicture(file, deps = {}) {
  const tools = {
    decode: deps.decode || browserDecode,
    makeCanvas: deps.makeCanvas || browserCanvas,
    readHeader: deps.readHeader || browserHeader,
  };
  if (!(file instanceof Blob)) {
    throw refuse('IMAGE_NOT_EMBEDDED');
  }
  if (!PICTURE_TYPES.includes(file.type)) {
    throw refuse('IMAGE_UNSUPPORTED_TYPE');
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw refuse('IMAGE_TOO_LARGE');
  }

  // The size is read by what the bytes are, its named type first: the browser names a file by its
  // extension, and a WebP saved as .jpg is still a WebP. A JPEG can carry megabytes of metadata
  // before its frame header (a phone's depth map), so the second read is the whole file, which is
  // already capped. A picture whose size still cannot be read is not decoded, because the size
  // check is what stops a few kilobytes from claiming gigabytes.
  const readers = [file.type, ...PICTURE_TYPES.filter(type => type !== file.type)];
  const sizeFrom = length =>
    tools
      .readHeader(file, length)
      .then(bytes => readers.map(type => headerSize(type, bytes)).find(Boolean) || null)
      .catch(() => null);
  const claimed = (await sizeFrom(HEADER_BYTES)) || (await sizeFrom(file.size));
  if (!claimed) {
    throw refuse('IMAGE_DAMAGED');
  }
  if (claimed.width * claimed.height > MAX_SOURCE_PIXELS) {
    throw refuse('IMAGE_DIMENSIONS');
  }

  let bitmap;
  try {
    bitmap = await tools.decode(file);
  } catch {
    throw refuse('IMAGE_DAMAGED');
  }
  if (!bitmap || !(bitmap.width >= 1) || !(bitmap.height >= 1)) {
    throw refuse('IMAGE_DAMAGED');
  }

  try {
    // JPEG cannot hold transparency, so only the other two are looked at for it.
    const mayBeTransparent = file.type !== 'image/jpeg';
    let scale = Math.min(1, MAX_ENCODED_SIDE / Math.max(bitmap.width, bitmap.height));
    for (;;) {
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const src = encodeAt(tools, bitmap, width, height, mayBeTransparent);
      if (src) {
        return { src, width, height };
      }
      if (Math.max(width, height) <= MIN_SIDE) {
        throw refuse('IMAGE_TOO_LARGE');
      }
      scale *= SHRINK;
    }
  } finally {
    bitmap.close?.();
  }
}
