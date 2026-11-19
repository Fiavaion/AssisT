/**
 * A picture on a node: what one is, what it may cost, and the one check every way in goes through.
 *
 * A node may carry one picture beside its text (ADR 0015): a diagram from a lecture slide, a photo
 * of a sketch, a screenshot. The editor decodes the file a student picks and re-encodes it through
 * a canvas before it reaches the model, which strips camera metadata such as location, makes an
 * animation still, and means that what arrives is always a PNG, JPEG or WebP raster. SVG, and
 * anything else that can carry script, never enters a map.
 *
 * This module holds that line for everything that did not come through the re-encode: a JSON file
 * from disk, a map hand-edited, a value that is simply wrong. A picture is accepted only as
 *
 *   { id, src: 'data:image/png|jpeg|webp;base64,...', width, height, alt }
 *
 * where the base64 is whole, the bytes it decodes to really are the type the URL names, the pixel
 * size the file's own header gives is the size claimed, and the picture is still: a file can carry
 * an animated PNG or WebP that the re-encode would never write, and a picture that moves or
 * flashes on a study map is refused. Nothing is ever fetched: a picture
 * that is a link to somewhere (`https:`, `file:`, `blob:`, a relative path) is refused, so a map
 * cannot be made to call out of the device by opening it.
 *
 * Reading the header is the point of checking the size. A PNG of one colour compresses to almost
 * nothing, so a few kilobytes can claim to be 100 x 100 and decode to 10,000 x 10,000 — four
 * hundred megabytes of pixels in the tab that draws it. The size cap bounds the bytes; the header
 * bounds the pixels.
 *
 * Plain JavaScript like everything under `core/`: no DOM, no `atob`, no `chrome.*`.
 */

import {
  IMAGE_DATA_URL,
  MAX_ALT_LENGTH,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_SIDE,
  MindMapError,
  imageBytes,
  isImageSide,
  isSafeId,
} from './map-model.js';

// The part of the contract every save checks lives beside the other field rules in map-model.js;
// it is handed on from here so that code outside `core/` has one module to ask about pictures.
export {
  MAX_ALT_LENGTH,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_SIDE,
  MAX_MAP_IMAGE_BYTES,
  imageBytes,
  isImageShape,
  mapImageBytes,
} from './map-model.js';

/** The largest a picture is drawn on a node. A picture is shown at its own size when smaller. */
export const DISPLAY_MAX_WIDTH = 220;
export const DISPLAY_MAX_HEIGHT = 160;

/** Strict base64: whole groups of four, padding only at the end, nothing else. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

const isAlt = value => typeof value === 'string' && value.length <= MAX_ALT_LENGTH;

const refuse = (code, message) => new MindMapError(code, message);

/** The base64 alphabet as values, for a decoder that needs no browser. */
const DECODE = new Map(
  [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].map((letter, at) => [
    letter.charCodeAt(0),
    at,
  ])
);

/** @param {string} data - base64 already known to be well formed. @returns {Uint8Array} */
function decodeBase64(data) {
  const unpadded = data.replace(/=+$/, '');
  const bytes = new Uint8Array(Math.floor((unpadded.length * 3) / 4));
  let out = 0;
  for (let at = 0; at < unpadded.length; at += 4) {
    const a = DECODE.get(unpadded.charCodeAt(at));
    const b = DECODE.get(unpadded.charCodeAt(at + 1));
    const c = at + 2 < unpadded.length ? DECODE.get(unpadded.charCodeAt(at + 2)) : 0;
    const d = at + 3 < unpadded.length ? DECODE.get(unpadded.charCodeAt(at + 3)) : 0;
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    for (const shift of [16, 8, 0]) {
      if (out < bytes.length) {
        bytes[out] = (triple >> shift) & 255;
        out += 1;
      }
    }
  }
  return bytes;
}

const startsWith = (bytes, signature, at = 0) =>
  bytes.length >= at + signature.length &&
  signature.every((byte, offset) => bytes[at + offset] === byte);

const ascii = text => [...text].map(character => character.charCodeAt(0));

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const be32 = (bytes, at) =>
  ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;

/** A PNG's size is in its first chunk, which the format requires to be IHDR. */
function pngSize(bytes) {
  if (
    !startsWith(bytes, PNG_SIGNATURE) ||
    !startsWith(bytes, ascii('IHDR'), 12) ||
    bytes.length < 24
  ) {
    return null;
  }
  return { width: be32(bytes, 16), height: be32(bytes, 20) };
}

/**
 * An animated PNG says so in an `acTL` chunk, which the format puts before the first image data.
 * The chunks are walked by their lengths up to that data, and no further.
 */
function pngMoves(bytes) {
  let at = PNG_SIGNATURE.length;
  while (at + 12 <= bytes.length) {
    if (startsWith(bytes, ascii('acTL'), at + 4)) {
      return true;
    }
    if (startsWith(bytes, ascii('IDAT'), at + 4)) {
      return false;
    }
    at += 12 + be32(bytes, at);
  }
  return false;
}

/**
 * A JPEG's size is in its start-of-frame segment, which can come after any number of others
 * (JFIF, EXIF, colour profiles), so the segments are walked by their lengths until one is found.
 * Every SOF marker counts — baseline, progressive, lossless, arithmetic — and the four markers
 * that share its range without being one (DHT, JPG, DAC) are stepped over.
 */
function jpegSize(bytes) {
  if (!startsWith(bytes, [0xff, 0xd8])) {
    return null;
  }
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) {
      return null;
    }
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at += 1; // Fill bytes before a marker are allowed.
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2; // Markers with no length of their own.
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) {
      return null; // The image data or its end came before any frame said how big it is.
    }
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    if (length < 2) {
      return null;
    }
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) {
      if (at + 9 > bytes.length) {
        return null;
      }
      return {
        height: (bytes[at + 5] << 8) | bytes[at + 6],
        width: (bytes[at + 7] << 8) | bytes[at + 8],
      };
    }
    at += 2 + length;
  }
  return null;
}

/** A WebP's size is in its first chunk, laid out three ways: lossy, lossless and extended. */
function webpSize(bytes) {
  if (!startsWith(bytes, ascii('RIFF')) || !startsWith(bytes, ascii('WEBP'), 8)) {
    return null;
  }
  const le16 = at => bytes[at] | (bytes[at + 1] << 8);
  const le24 = at => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);
  if (
    startsWith(bytes, ascii('VP8 '), 12) &&
    bytes.length >= 30 &&
    startsWith(bytes, [0x9d, 0x01, 0x2a], 23)
  ) {
    return { width: le16(26) & 0x3fff, height: le16(28) & 0x3fff };
  }
  if (startsWith(bytes, ascii('VP8L'), 12) && bytes.length >= 25 && bytes[20] === 0x2f) {
    const bits = (bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (startsWith(bytes, ascii('VP8X'), 12) && bytes.length >= 30) {
    return { width: le24(24) + 1, height: le24(27) + 1 };
  }
  return null;
}

/** An animated WebP is always in the extended layout, with the animation bit set in its flags. */
const webpMoves = bytes => startsWith(bytes, ascii('VP8X'), 12) && (bytes[20] & 0x02) !== 0;

const SIZE_READERS = new Map([
  ['png', pngSize],
  ['jpeg', jpegSize],
  ['webp', webpSize],
]);

/** The types that can hold an animation. A JPEG cannot. */
const MOTION_READERS = new Map([
  ['png', pngMoves],
  ['webp', webpMoves],
]);

/**
 * The pixel size a picture file's own header gives, read from its first bytes without decoding it.
 *
 * @param {string} mime - `image/png`, `image/jpeg` or `image/webp`.
 * @param {Uint8Array} bytes - the start of the file; a JPEG's size can sit past a long preamble.
 * @returns {{width: number, height: number}|null} null when these bytes do not say.
 */
export function headerSize(mime, bytes) {
  const read = SIZE_READERS.get(String(mime).replace(/^image\//, ''));
  return read ? read(bytes) : null;
}

/**
 * Check a picture and return the five fields a node keeps, and nothing else it was given.
 *
 * Run on every way a picture comes in: the editor's `setImage`, and every importer. Each refusal
 * carries a code the editor can word for a student:
 *
 * - `IMAGE_INVALID` — not a picture object, an id a node could not file it under, or a description
 *   that is not text or is longer than MAX_ALT_LENGTH.
 * - `IMAGE_NOT_EMBEDDED` — the picture is a link (web address, file path, blob) rather than data.
 * - `IMAGE_UNSUPPORTED_TYPE` — data, but not a base64 PNG, JPEG or WebP: SVG, GIF, HTML, anything;
 *   or a PNG or WebP that is an animation.
 * - `IMAGE_DAMAGED` — the base64 is cut short or malformed, or its bytes are not the type named.
 * - `IMAGE_TOO_LARGE` — over MAX_IMAGE_BYTES once decoded.
 * - `IMAGE_DIMENSIONS` — the size is not whole pixels, a side is over MAX_IMAGE_SIDE, or the file's
 *   own header gives a different size from the one claimed.
 *
 * @param {*} image
 * @returns {{id: string, src: string, width: number, height: number, alt: string}}
 * @throws {MindMapError} with one of the codes above.
 */
export function checkImage(image) {
  if (!isObject(image) || !isSafeId(image.id) || !isAlt(image.alt)) {
    throw refuse(
      'IMAGE_INVALID',
      'A picture needs an id and a description of at most 1,000 characters, which may be empty.'
    );
  }
  const { id, src, width, height, alt } = image;
  if (typeof src !== 'string' || !src.startsWith('data:')) {
    throw refuse(
      'IMAGE_NOT_EMBEDDED',
      'A picture has to be held in the map itself; a link to a picture somewhere else is not opened.'
    );
  }
  const type = IMAGE_DATA_URL.exec(src);
  if (!type) {
    throw refuse('IMAGE_UNSUPPORTED_TYPE', 'A picture has to be a PNG, JPEG or WebP image.');
  }
  const data = src.slice(type[0].length);
  if (data === '' || !BASE64.test(data)) {
    throw refuse('IMAGE_DAMAGED', 'This picture is damaged or cut short, so it cannot be shown.');
  }
  if (imageBytes(src) > MAX_IMAGE_BYTES) {
    throw refuse(
      'IMAGE_TOO_LARGE',
      'This picture is larger than 1 MB, which is more than one node can hold.'
    );
  }
  if (!isImageSide(width) || !isImageSide(height)) {
    throw refuse(
      'IMAGE_DIMENSIONS',
      `A picture has to be between 1 and ${MAX_IMAGE_SIDE} pixels on each side.`
    );
  }
  const bytes = decodeBase64(data);
  const size = SIZE_READERS.get(type[1])(bytes);
  if (!size) {
    throw refuse(
      'IMAGE_DAMAGED',
      'This picture is not the kind of image it says it is, so it cannot be shown.'
    );
  }
  if (size.width !== width || size.height !== height) {
    throw refuse(
      'IMAGE_DIMENSIONS',
      'This picture is not the size it says it is, so it cannot be shown.'
    );
  }
  if (MOTION_READERS.get(type[1])?.(bytes)) {
    throw refuse(
      'IMAGE_UNSUPPORTED_TYPE',
      'A picture on a node has to be still, not an animation.'
    );
  }
  return { id, src, width, height, alt };
}

/**
 * How many pictures a map holds. Markdown, OPML and `.mm` leave out exactly this many, each one
 * written as its `pictureLine`, so it is the number the editor tells a student after such an
 * export.
 *
 * @param {Object} map
 * @returns {number} how many nodes carry a picture.
 */
export function countImages(map) {
  return Object.values(map.nodes).filter(node => isObject(node) && isObject(node.image)).length;
}

/**
 * The size a picture is drawn at on a node: its own size, or scaled down to fit inside
 * DISPLAY_MAX_WIDTH by DISPLAY_MAX_HEIGHT with its shape kept. Never scaled up.
 *
 * @param {{width: number, height: number}} image
 * @returns {{w: number, h: number}} whole pixels, at least one each way.
 */
export function displaySize({ width, height }) {
  const scale = Math.min(1, DISPLAY_MAX_WIDTH / width, DISPLAY_MAX_HEIGHT / height);
  return {
    w: Math.max(1, Math.round(width * scale)),
    h: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * What a picture becomes where a picture cannot go: a line of the node's notes in Markdown, OPML
 * and `.mm`. It says there was a picture even when nobody described it, so a reader of the outline
 * knows something is missing rather than seeing nothing.
 *
 * @param {{alt: string}} image
 * @returns {string} one line, with no picture data in it.
 */
export function pictureLine({ alt }) {
  const words = String(alt).replace(/\s+/g, ' ').trim();
  return words === '' ? 'Picture (no description)' : `Picture: ${words}`;
}
