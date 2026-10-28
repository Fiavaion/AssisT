/**
 * Hands the student a file, with no manifest permission.
 *
 * A Blob, an object URL and a clicked `<a download>`: the browser saves it exactly as it would a
 * link the student had pressed. The extension downloads API is deliberately not used, because it
 * needs the `downloads` permission and AssisT asks for nothing it can do without (FERPA least
 * privilege).
 *
 * Needs a document, so it runs in the content script (the annotation sidebar), a popup or an
 * extension page, never in the service worker.
 *
 * @module utils/download-file
 */

/**
 * How long the object URL stays valid after the click, in milliseconds. The browser resolves the
 * URL when it starts the download, which is after `click()` returns, so revoking it on the same turn
 * can lose the file.
 */
const REVOKE_AFTER_MS = 1000;

/**
 * Save a file through the browser's own download.
 *
 * @param {string|Blob} content - File text, or a Blob that is already made (a canvas picture); a
 *   Blob is used as it is and keeps its own type.
 * @param {string} filename - Name the file is saved under.
 * @param {string} [mimeType] - MIME type of text content; unused for a Blob.
 * @throws {Error} When there is no document or no object-URL factory, as in a service worker.
 */
export function downloadFile(content, filename, mimeType) {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    throw new Error(
      'downloadFile requires a document context (content script, popup or page), not a service worker'
    );
  }

  const url = URL.createObjectURL(
    content instanceof Blob ? content : new Blob([content], { type: mimeType })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
  }
}
