/**
 * Citation style registry.
 *
 * Single entry point for multi-style formatting. Normalises the citation once (so every style
 * module can assume a clean shape), then delegates to the requested style.
 *
 * Public API:
 *   formatReference(citation, style, options)   -> reference-list entry
 *   formatInText(citation, style, options)      -> in-text citation
 *   formatBibliography(citations, style, options) -> alphabetised, joined references
 *   STYLES / DEFAULT_STYLE                       -> for the style-picker UI
 *
 * `options.html === true` wraps italic parts in <em> and escapes everything else, so the output is
 * safe to set as HTML whatever the record carries; default plain text.
 */

import { normalizeCitation } from '../citation-types.js';
import { sortKey, toReferenceHtml, stripItalicMarkers } from './shared.js';
import * as harvard from './harvard.js';
import * as apa7 from './apa7.js';
import * as mla9 from './mla9.js';
import * as chicago17 from './chicago17.js';

const FORMATTERS = { harvard, apa7, mla9, chicago17 };

/** Ordered list for the style-picker dropdown. */
export const STYLES = Object.freeze([
  { id: 'harvard', label: 'Harvard (Cite Them Right)' },
  { id: 'apa7', label: 'APA 7th edition' },
  { id: 'mla9', label: 'MLA 9th edition' },
  { id: 'chicago17', label: 'Chicago 17th (author–date)' },
]);

export const DEFAULT_STYLE = 'harvard';

function pick(style) {
  return FORMATTERS[style] || FORMATTERS[DEFAULT_STYLE];
}

/**
 * Render one reference through a style module, and — in HTML mode — do the escaping here rather
 * than trust every sink in four style modules with metadata that may have been scraped off a page.
 * The style marks its italics; the record's own markers are stripped first so only the style can
 * open one; the finished string is escaped and the markers become <em> last.
 * @param {Object} formatter - a style module
 * @param {Object} citation - normalised citation
 * @param {{html?: boolean}} options
 * @returns {string}
 */
function renderReference(formatter, citation, options) {
  if (options.html !== true) {
    return formatter.formatReference(citation, options);
  }
  return toReferenceHtml(formatter.formatReference(stripItalicMarkers(citation), options));
}

/**
 * @param {Object} citation
 * @param {string} [style]
 * @param {{html?: boolean}} [options]
 * @returns {string}
 */
export function formatReference(citation, style = DEFAULT_STYLE, options = {}) {
  return renderReference(pick(style), normalizeCitation(citation), options);
}

/**
 * In-text citation for the given style.
 *
 * `options.locator` (optional string) pinpoints the quoted passage — a page ("24"),
 * range ("24-26"), or a pre-labelled locator passed through verbatim ("para. 2",
 * "chap. 3", "03:12"). Rendering follows each style's rules: APA 7 / Harvard add
 * "p."/"pp." to bare page numbers ("(Smith, 2023, p. 24)"); Chicago 17 appends bare
 * numbers after a comma ("(Smith 2023, 24)"); MLA 9 appends with no year and no "p."
 * ("(Smith 24)"). Absent/empty locator leaves output exactly as before.
 *
 * @param {Object} citation
 * @param {string} [style]
 * @param {{html?: boolean, locator?: string}} [options]
 * @returns {string}
 */
export function formatInText(citation, style = DEFAULT_STYLE, options = {}) {
  return pick(style).formatInText(normalizeCitation(citation), options);
}

/**
 * Alphabetised reference list (by first-author family, then year).
 * @param {Array<Object>} citations
 * @param {string} [style]
 * @param {{html?: boolean}} [options]
 * @returns {string}
 */
export function formatBibliography(citations, style = DEFAULT_STYLE, options = {}) {
  const f = pick(style);
  const normalised = (citations || []).map(normalizeCitation);
  const sorted = [...normalised].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  return sorted.map(c => renderReference(f, c, options)).join('\n\n');
}

export default { STYLES, DEFAULT_STYLE, formatReference, formatInText, formatBibliography };
