/**
 * One-sentence highlight capture.
 *
 * The frictionless-capture primitive: the user highlights a sentence on any page, and we build a
 * draft citation that pairs the page's auto-extracted metadata (title/authors/date/site/DOI, via
 * the existing metadata-extractor) with the highlighted text as the quote. Zero typing.
 *
 * `buildHighlightDraft` is pure given an injected doc/window (easily tested); `captureSelection`
 * builds and pushes to the draft buffer.
 */

import { extractMetadata, mergeMetadata } from '../metadata-extractor.js';
import { normalizeCitation } from '../citation-types.js';
import { pushDraft } from './draft-buffer.js';

/**
 * The current selection text, trimmed ('' when nothing is selected).
 * @param {Window} win
 * @returns {string}
 */
export function getSelectionText(win = typeof window !== 'undefined' ? window : undefined) {
  const sel = win && typeof win.getSelection === 'function' ? win.getSelection() : null;
  return sel ? String(sel.toString() || '').trim() : '';
}

/**
 * Build a highlight draft from the page metadata + current selection. Never throws — if metadata
 * extraction fails it degrades to the page title + an Anon author so a save is still possible.
 * @param {{doc?: Document, win?: Window}} [opts]
 * @returns {Object} draft (source: 'highlight')
 */
export function buildHighlightDraft(opts = {}) {
  const doc = opts.doc || (typeof document !== 'undefined' ? document : undefined);
  const win = opts.win || (typeof window !== 'undefined' ? window : undefined);
  const url = (win && win.location && win.location.href) || '';
  const quotedText = getSelectionText(win);

  let citation;
  try {
    citation = mergeMetadata(extractMetadata(doc), url);
  } catch (error) {
    console.error('[highlight-capture] metadata extraction failed:', error);
    citation = { url, title: (doc && doc.title) || '', authors: ['Anon.'] };
  }

  // Carry the whole record, not a hand-picked few fields: a journal article states its type,
  // volume, issue, pages and ISSN, and copying only title/authors/date threw all of that away.
  const metadata = normalizeCitation(citation);

  return {
    ...metadata,
    source: 'highlight',
    url,
    title: metadata.title || (doc && doc.title) || '',
    quotedText,
  };
}

/**
 * Capture the current selection as a draft and push it to the buffer.
 * @param {{doc?: Document, win?: Window}} [opts]
 * @returns {Promise<Object>} the stored draft entry
 */
export async function captureSelection(opts = {}) {
  return pushDraft(buildHighlightDraft(opts));
}

export default { getSelectionText, buildHighlightDraft, captureSelection };
