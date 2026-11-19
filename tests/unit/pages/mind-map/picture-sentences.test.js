/**
 * The words the editor uses about pictures.
 *
 * Every refusal a picture can meet has a code in core (ADR 0015); a student is shown none of them.
 * Each code becomes one short sentence that says what to do next, and nothing on screen ever reads
 * "IMAGE_TOO_LARGE".
 */

import { MindMapError } from '../../../../src/features/mindMap/core/map-model.js';
import {
  pictureAddedSentence,
  pictureErrorSentence,
  pictureRemovedSentence,
  pictureSentence,
  picturesLeftOutOfExportSentence,
  picturesLeftOutOfImportSentence,
  withPicture,
} from '../../../../src/pages/mind-map/picture-sentences.js';

const CODES = [
  'IMAGE_INVALID',
  'IMAGE_NOT_EMBEDDED',
  'IMAGE_UNSUPPORTED_TYPE',
  'IMAGE_DAMAGED',
  'IMAGE_TOO_LARGE',
  'IMAGE_DIMENSIONS',
  'MAP_IMAGES_FULL',
  'NO_IMAGE',
  'UNKNOWN_NODE',
];

describe('picture sentences', () => {
  it('names a described picture by its description, and an undescribed one plainly', () => {
    expect(pictureSentence({ alt: '  A cell   diagram ' })).toBe('Picture: A cell diagram');
    expect(pictureSentence({ alt: '' })).toBe('Picture, no description');
  });

  it('puts the picture after the label it belongs to', () => {
    expect(withPicture('Argument', { text: 'Argument' })).toBe('Argument');
    expect(withPicture('Argument', { image: { alt: 'A graph' } })).toBe(
      'Argument. Picture: A graph'
    );
  });

  it.each(CODES)('words %s as a sentence with no code in it', code => {
    const sentence = pictureErrorSentence(new MindMapError(code, 'internal wording'));
    expect(sentence).not.toMatch(/[A-Z]{2,}_[A-Z]/);
    expect(sentence).not.toContain('internal wording');
    expect(sentence).toMatch(/\.$/);
  });

  it('says what to do next for the two refusals a student meets most', () => {
    expect(pictureErrorSentence(new MindMapError('IMAGE_TOO_LARGE', 'x'))).toBe(
      'That picture is too big even after shrinking. Try a smaller one.'
    );
    expect(pictureErrorSentence(new MindMapError('MAP_IMAGES_FULL', 'x'))).toBe(
      'This map has no room for more pictures. Remove one first.'
    );
    expect(pictureErrorSentence(new MindMapError('IMAGE_UNSUPPORTED_TYPE', 'x'))).toBe(
      'That kind of file cannot go on a node. Use a PNG, JPEG or WebP picture.'
    );
    expect(pictureErrorSentence(new MindMapError('IMAGE_NOT_EMBEDDED', 'x'))).toBe(
      'That picture came as a web link, not a file. Save it to your computer first, then add it.'
    );
  });

  it('never shows a stack trace or the raw message of an error it does not know', () => {
    expect(pictureErrorSentence(new TypeError('canvas is undefined'))).toBe(
      'That picture could not be added. Try another one.'
    );
  });

  it('says what an add, a change and a removal did, naming the node', () => {
    expect(pictureAddedSentence('Argument', false)).toBe(
      "Picture added to 'Argument'. Add a short description, or press Escape to skip."
    );
    expect(pictureAddedSentence('Argument', true)).toBe(
      "Picture changed on 'Argument'. Add a short description, or press Escape to skip."
    );
    expect(pictureRemovedSentence('Argument')).toBe("Picture removed from 'Argument'.");
  });

  it('says how many pictures an export left behind, and that their descriptions went with it', () => {
    expect(picturesLeftOutOfExportSentence(0, 'Markdown')).toBe('');
    expect(picturesLeftOutOfExportSentence(1, 'Markdown')).toBe(
      'The picture was left out of the Markdown and its description was kept. JSON keeps pictures.'
    );
    expect(picturesLeftOutOfExportSentence(3, 'FreeMind file')).toBe(
      'The 3 pictures were left out of the FreeMind file and their descriptions were kept. JSON keeps pictures.'
    );
  });

  it('says how many pictures an import dropped, and why, by format', () => {
    expect(picturesLeftOutOfImportSentence(0, 'json')).toBe('');
    expect(picturesLeftOutOfImportSentence(1, 'json')).toBe(
      '1 picture was left out because it was damaged or too big for this map.'
    );
    expect(picturesLeftOutOfImportSentence(2, 'json')).toBe(
      '2 pictures were left out because they were damaged or too big for this map.'
    );
    expect(picturesLeftOutOfImportSentence(4, 'xmind')).toBe(
      '4 pictures were left out because AssisT does not bring in pictures from other mind map apps.'
    );
  });
});
