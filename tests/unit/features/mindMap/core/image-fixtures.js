/**
 * Picture fixtures for the mind map suites.
 *
 * The core reads only a picture's header — the signature that names its type and the fields that
 * give its size — so these build exactly that: a real PNG signature and IHDR chunk, a real JPEG
 * start-of-image and SOF0 segment, the real RIFF/WEBP chunk layouts, followed by filler. Built by
 * hand rather than read from disk so that every size a test needs is one argument away.
 *
 * `btoa` rather than Buffer, because the database suite runs in jsdom.
 */

/** In slices, because a spread of a megabyte of arguments is past what a call can take. */
const toBase64 = bytes => {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 8192) {
    binary += String.fromCharCode(...bytes.slice(at, at + 8192));
  }
  return btoa(binary);
};

const be32 = value => [
  (value >>> 24) & 255,
  (value >>> 16) & 255,
  (value >>> 8) & 255,
  value & 255,
];
const be16 = value => [(value >>> 8) & 255, value & 255];
const le16 = value => [value & 255, (value >>> 8) & 255];
const le24 = value => [value & 255, (value >>> 8) & 255, (value >>> 16) & 255];
const le32 = value => [...le16(value & 0xffff), ...le16(value >>> 16)];
const ascii = text => [...text].map(character => character.charCodeAt(0));

/** Bytes that vary with a seed, so two fixtures of one size are still two different pictures. */
const filler = (length, seed = 1) =>
  Array.from({ length }, (_value, at) => (at * 31 + seed * 7) & 255);

/**
 * @returns {number[]} a PNG signature and IHDR for this size, then `extra` bytes. `animated` puts
 *   the `acTL` chunk of an animated PNG after the header, where the format requires it.
 */
export function pngBytes(width, height, { extra = 32, seed = 1, animated = false } = {}) {
  const acTL = animated ? [...be32(8), ...ascii('acTL'), ...be32(2), ...be32(0), ...be32(0)] : [];
  return [
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...be32(13),
    ...ascii('IHDR'),
    ...be32(width),
    ...be32(height),
    8,
    6,
    0,
    0,
    0,
    ...be32(0),
    ...acTL,
    ...filler(extra, seed),
  ];
}

/** @returns {number[]} a JPEG with an APP0 segment before its SOF0, as real files have. */
export function jpegBytes(width, height, { extra = 32, seed = 1 } = {}) {
  const app0 = [0xff, 0xe0, ...be16(16), ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const sof0 = [
    0xff,
    0xc0,
    ...be16(17),
    8,
    ...be16(height),
    ...be16(width),
    3,
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
  ];
  return [0xff, 0xd8, ...app0, ...sof0, ...filler(extra, seed), 0xff, 0xd9];
}

/**
 * @returns {number[]} a WebP in the lossy (`VP8 `), lossless (`VP8L`) or extended (`VP8X`) layout.
 *   `flags` is the extended layout's feature byte: 0x10 for transparency, 0x02 for animation.
 */
export function webpBytes(width, height, { kind = 'VP8 ', extra = 32, seed = 1, flags = 0 } = {}) {
  let chunk;
  if (kind === 'VP8 ') {
    chunk = [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(width), ...le16(height)];
  } else if (kind === 'VP8L') {
    const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
    chunk = [0x2f, ...le32(bits)];
  } else {
    chunk = [flags, 0, 0, 0, ...le24(width - 1), ...le24(height - 1)];
  }
  const body = [...ascii(kind), ...le32(chunk.length), ...chunk, ...filler(extra, seed)];
  return [...ascii('RIFF'), ...le32(body.length + 4), ...ascii('WEBP'), ...body];
}

const MIME = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
const BUILD = { png: pngBytes, jpeg: jpegBytes, webp: webpBytes };

/** @returns {string} a `data:` URL holding a picture of this type and size. */
export function dataUrl(type, width, height, options) {
  return `data:${MIME[type]};base64,${toBase64(BUILD[type](width, height, options))}`;
}

/** @returns {string} a `data:` URL whose base64 is any bytes at all under any media type. */
export function rawDataUrl(mime, bytes) {
  return `data:${mime};base64,${toBase64(bytes)}`;
}

/** A picture as the editor hands one to the core: re-encoded, sized, described. */
export function picture({
  id = 'img-1',
  type = 'png',
  width = 320,
  height = 200,
  alt = 'A diagram',
  extra,
  seed,
} = {}) {
  return { id, src: dataUrl(type, width, height, { extra, seed }), width, height, alt };
}
