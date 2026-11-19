/**
 * The words the editor uses about a picture on a node (ADR 0015).
 *
 * Every refusal a picture can meet arrives as a `MindMapError` with a code. A code is for the
 * program; what a student reads is one short sentence that does not blame them and says what to do
 * next. The table below is the only place the editor words a picture's problems, so the panel, a
 * paste and a drop all say the same thing.
 *
 * @module pages/mind-map/picture-sentences
 */

import { pictureLine } from '../../features/mindMap/core/image.js';

/** Said for an error this table has no words for: never its message, which was not written for a student. */
const COULD_NOT_ADD = 'That picture could not be added. Try another one.';

/** @type {ReadonlyMap<string, string>} */
const ERROR_SENTENCES = new Map([
  ['IMAGE_INVALID', COULD_NOT_ADD],
  [
    'IMAGE_NOT_EMBEDDED',
    'That picture came as a web link, not a file. Save it to your computer first, then add it.',
  ],
  [
    'IMAGE_UNSUPPORTED_TYPE',
    'That kind of file cannot go on a node. Use a PNG, JPEG or WebP picture.',
  ],
  ['IMAGE_DAMAGED', 'That picture could not be opened. It may be damaged, so try another copy.'],
  ['IMAGE_TOO_LARGE', 'That picture is too big even after shrinking. Try a smaller one.'],
  ['IMAGE_DIMENSIONS', 'That picture is too big even after shrinking. Try a smaller one.'],
  ['MAP_IMAGES_FULL', 'This map has no room for more pictures. Remove one first.'],
  ['NO_IMAGE', 'This node has no picture to describe yet.'],
  ['UNKNOWN_NODE', 'That node is no longer on the map, so nothing was changed.'],
  ['NO_CANVAS', 'This browser could not prepare the picture. Try again in a moment.'],
]);

/**
 * @param {unknown} error - usually a `MindMapError`.
 * @returns {string} one sentence for the student; never an error code or a raw message.
 */
export function pictureErrorSentence(error) {
  const code = error && typeof error === 'object' ? error.code : undefined;
  return (typeof code === 'string' && ERROR_SENTENCES.get(code)) || COULD_NOT_ADD;
}

/**
 * How a picture is said aloud and named on screen.
 *
 * `pictureLine` is what the text exports write, where "Picture (no description)" reads well. Said
 * by a voice, the brackets are either silent or spoken as words, so an undescribed picture is said
 * with a comma instead.
 *
 * @param {{alt: string}} image
 * @returns {string}
 */
export function pictureSentence(image) {
  return String(image.alt).trim() === '' ? 'Picture, no description' : pictureLine(image);
}

/**
 * A node's label with its picture after it, for anything that names a node aloud.
 *
 * @param {string} label - the node as the caller already names it.
 * @param {Object|null} node
 * @returns {string}
 */
export function withPicture(label, node) {
  return node && node.image ? `${label}. ${pictureSentence(node.image)}` : label;
}

const ASK_FOR_DESCRIPTION = 'Add a short description, or press Escape to skip.';

/**
 * @param {string} name - the node, as `nameOf` gives it.
 * @param {boolean} replaced - true when the node already had a picture.
 * @returns {string}
 */
export function pictureAddedSentence(name, replaced) {
  return replaced
    ? `Picture changed on '${name}'. ${ASK_FOR_DESCRIPTION}`
    : `Picture added to '${name}'. ${ASK_FOR_DESCRIPTION}`;
}

/** @param {string} name @returns {string} */
export function pictureRemovedSentence(name) {
  return `Picture removed from '${name}'.`;
}

/**
 * What a Markdown, OPML or FreeMind export did with the map's pictures: each one is written as its
 * description (`pictureLine`), and the picture itself stays behind.
 *
 * @param {number} count - `countImages(map)`.
 * @param {string} where - "Markdown", "OPML file", "FreeMind file", "copied Markdown".
 * @returns {string} '' when the map has no pictures, so there is nothing to say.
 */
export function picturesLeftOutOfExportSentence(count, where) {
  if (count <= 0) {
    return '';
  }
  const what =
    count === 1
      ? 'The picture was left out of the '
      : `The ${count} pictures were left out of the `;
  const kept = count === 1 ? 'its description was kept' : 'their descriptions were kept';
  return `${what}${where} and ${kept}. JSON keeps pictures.`;
}

/**
 * What an import did with pictures it could not bring in, and why, in one sentence.
 *
 * An AssisT JSON file leaves a picture out only when it fails the check or the map is full; every
 * other format's pictures are counted and never read (ADR 0015).
 *
 * @param {number} count
 * @param {string} format - the import-flow format name: 'json', 'freemind', 'xmind', ...
 * @returns {string} '' when nothing was left out.
 */
export function picturesLeftOutOfImportSentence(count, format) {
  if (count <= 0) {
    return '';
  }
  const one = count === 1;
  const head = one ? '1 picture was left out' : `${count} pictures were left out`;
  if (format === 'json') {
    return `${head} because ${one ? 'it was' : 'they were'} damaged or too big for this map.`;
  }
  return `${head} because AssisT does not bring in pictures from other mind map apps.`;
}
