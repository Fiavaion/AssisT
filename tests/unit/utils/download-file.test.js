/**
 * @jest-environment jsdom
 *
 * The one way AssisT hands a file to the student: a Blob, an object URL and an `<a download>` that
 * is clicked. It needs no manifest permission, which is the point (FERPA least privilege): the
 * `downloads` permission is not requested, so `chrome.downloads` does not exist in the extension.
 * Both callers are in a document: the annotation sidebar in the content script, the citation
 * library in a page.
 */

import { downloadFile } from '../../../src/utils/download-file.js';

describe('downloadFile', () => {
  let clicked;
  let clickSpy;

  beforeEach(() => {
    jest.useFakeTimers();
    clicked = [];
    global.URL.createObjectURL = jest.fn(() => 'blob:assist-test');
    global.URL.revokeObjectURL = jest.fn();
    clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() {
      clicked.push({
        href: this.getAttribute('href'),
        download: this.download,
        inDocument: document.body.contains(this),
      });
    });
  });

  afterEach(() => {
    clickSpy.mockRestore();
    jest.useRealTimers();
    document.body.innerHTML = '';
  });

  test('clicks an anchor that carries the filename and the object URL', () => {
    downloadFile('hello', 'notes.txt', 'text/plain');

    expect(clicked).toEqual([{ href: 'blob:assist-test', download: 'notes.txt', inDocument: true }]);
  });

  test('builds the Blob from the content and the MIME type', () => {
    downloadFile('{"a":1}', 'a.json', 'application/json');

    const blob = global.URL.createObjectURL.mock.calls[0][0];
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('application/json');
    expect(blob.size).toBe(7);
  });

  test('hands a ready-made Blob to the browser as it is', () => {
    const picture = new Blob(['png-bytes'], { type: 'image/png' });

    downloadFile(picture, 'map.png');

    expect(global.URL.createObjectURL.mock.calls[0][0]).toBe(picture);
  });

  test('leaves nothing behind in the page', () => {
    downloadFile('x', 'x.txt', 'text/plain');

    expect(document.querySelector('a[download]')).toBeNull();
  });

  test('releases the object URL after the download has been handed over, not before', () => {
    downloadFile('x', 'x.txt', 'text/plain');
    expect(global.URL.revokeObjectURL).not.toHaveBeenCalled();

    jest.runAllTimers();

    expect(global.URL.revokeObjectURL).toHaveBeenCalledWith('blob:assist-test');
  });

  test('says so, plainly, when there is no document to build the link in', () => {
    global.URL.createObjectURL = undefined;

    expect(() => downloadFile('x', 'x.txt', 'text/plain')).toThrow(/document context/);
  });
});
