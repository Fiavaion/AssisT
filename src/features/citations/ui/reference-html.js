/**
 * The one way a formatted reference reaches the screen.
 *
 * A reference is the only citation string that is NOT plain text: the styles italicise a book
 * title, a journal name, a volume number, and a student needs to see what their reference list is
 * going to look like before they paste it. The card showed those italics; the wizard's CHECK step
 * and the style switcher showed the same reference as flat text, so the preview the student
 * reviewed was not the reference they got.
 *
 * So all three come through here. `formatReference(…, { html: true })` escapes the record's own
 * metadata and emits only <em> (see citation-styles/index.js), and this module allows only <em>/<i>
 * with no attributes at all — two independent reasons a scraped title cannot become markup.
 *
 * Public API:
 *   renderReference(target, citation, style) -> paints one reference into `target`
 *   sanitizeReferenceHtml(html)              -> for a caller that already has reference HTML in
 *                                               hand (the style switcher diffs it before painting)
 */

import { formatReference } from '../citation-styles/index.js';
import { sanitizeHTML } from '../../../utils/sanitize.js';

/** Italics and nothing else — no attributes, so there is no sink for an event handler or a URL. */
const REFERENCE_HTML = Object.freeze({ ALLOWED_TAGS: ['em', 'i'], ALLOWED_ATTR: [] });

/**
 * Sanitise a reference that is already in HTML form (a diffed fragment, say).
 * @param {string} html
 * @returns {string}
 */
export function sanitizeReferenceHtml(html) {
  return sanitizeHTML(html, REFERENCE_HTML);
}

/**
 * Paint a citation's reference — italics and all — into an element.
 * @param {HTMLElement} target - the element that holds the reference
 * @param {Object} citation
 * @param {string} style - citation style id
 */
export function renderReference(target, citation, style) {
  target.innerHTML = sanitizeReferenceHtml(formatReference(citation, style, { html: true }));
}

export default { sanitizeReferenceHtml, renderReference };
