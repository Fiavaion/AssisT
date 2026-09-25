/**
 * Shared primitives for all citation styles.
 *
 * Style modules (harvard, apa7, mla9, chicago17) receive an ALREADY-NORMALISED citation
 * (see normalizeCitation in ../citation-types.js): `authors` is always a string[], `type`
 * is canonical, journal fields live on `extra.*`, `siteName` holds the container title.
 *
 * These helpers only provide cross-style building blocks (year, dates, name parsing,
 * italic markers). Author-list grammar differs per style and lives in each style module.
 */

import { extractYear } from '../citation-model.js';
import { isNameSuffix } from '../author-names.js';

/**
 * Resolve the citation's PUBLICATION year, or the style's marker for an undated source.
 *
 * The access date is deliberately NOT a fallback: the day a student happened to open a page is
 * not the year it was published, and every style has its own way of saying "undated" — Harvard
 * (Cite Them Right) "no date", APA 7 / MLA 9 / Chicago 17 "n.d.". The access date still appears
 * in the "Available at … (Accessed …)" clause where a style asks for it.
 *
 * @param {Object} citation - normalised citation
 * @param {string} [undated='n.d.'] - the calling style's undated marker
 * @returns {string}
 */
export function getYear(citation, undated = 'n.d.') {
  return extractYear(citation.publicationDate) || undated;
}

/**
 * Classify a recorded degree ("PhD thesis", "MA dissertation") so each style can print its own
 * descriptor — APA "Doctoral dissertation", MLA "PhD dissertation", Chicago "PhD diss.".
 * Returns '' when the degree is unrecorded or unrecognised, so the caller can fall back to the
 * student's own wording rather than invent a degree they did not claim.
 * @param {string} thesisType
 * @returns {'doctoral'|'masters'|''}
 */
export function degreeKind(thesisType) {
  const t = safe(thesisType).toLowerCase();
  if (/\b(phd|ph\.?d\.?|doctor(al|ate)?|dphil)\b/.test(t)) {
    return 'doctoral';
  }
  if (/\b(ma|m\.a\.?|msc|m\.sc\.?|mphil|mfa|masters?)\b/.test(t)) {
    return 'masters';
  }
  return '';
}

/**
 * Private markers for an italic run. A style module marks italics with these instead of writing
 * <em> itself, so the registry can escape the WHOLE formatted string — every author, title and URL
 * the record carries — and only then turn the markers into real tags. A record can be scraped off a
 * page, so no sink in any style module is trusted with raw metadata: a title carrying markup comes
 * out as the text it claimed to be, and there is nothing to keep in sync per style.
 *
 * Control characters, so they cannot collide with anything a student would type; the registry
 * strips them from the record before formatting, so only `italic` can introduce one.
 */
const ITALIC_OPEN = String.fromCharCode(1);
const ITALIC_CLOSE = String.fromCharCode(2);

/**
 * Mark text as italic for HTML output; plain text passes through unchanged.
 * @param {string} text
 * @param {boolean} html
 * @returns {string}
 */
export function italic(text, html) {
  const value = safe(text);
  if (!value) {
    return '';
  }
  return html ? `${ITALIC_OPEN}${value}${ITALIC_CLOSE}` : value;
}

/**
 * Escape a plain string for use as HTML text. No formatter output ever lands in an attribute, so
 * the three structural characters are the whole job.
 * @param {*} text
 * @returns {string}
 */
export function escapeHtml(text) {
  return safe(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Turn a marked-up reference into HTML: escape everything, then promote the italic markers to <em>.
 * In that order — after escaping there is no way for metadata to become markup.
 * @param {string} marked - a style module's output with `html: true`
 * @returns {string}
 */
export function toReferenceHtml(marked) {
  return escapeHtml(marked).split(ITALIC_OPEN).join('<em>').split(ITALIC_CLOSE).join('</em>');
}

/**
 * Remove the italic markers from every string in a record, so a value that happens to carry one
 * cannot open an <em> of its own. Shape-preserving and pure; returns a copy.
 * @param {*} value - a citation, or any part of one
 * @returns {*}
 */
export function stripItalicMarkers(value) {
  if (typeof value === 'string') {
    return value.split(ITALIC_OPEN).join('').split(ITALIC_CLOSE).join('');
  }
  if (Array.isArray(value)) {
    return value.map(stripItalicMarkers);
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) {
      out[key] = stripItalicMarkers(value[key]);
    }
    return out;
  }
  return value;
}

/**
 * Break an ISO/parseable date string into display parts. Returns null when unparseable.
 * @param {string} dateString
 * @returns {{day:number, monthLong:string, monthShort:string, year:number}|null}
 */
export function dateParts(dateString) {
  if (!dateString) {
    return null;
  }
  const d = new Date(dateString);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  return {
    day: d.getDate(),
    monthLong: d.toLocaleString('en-GB', { month: 'long' }),
    monthShort: d.toLocaleString('en-US', { month: 'short' }),
    year: d.getFullYear(),
  };
}

/**
 * Parse an author token into family + given parts, with any generational suffix ("Jr.", "III")
 * held separately: it is neither name, and read as a family name it yields "Jr., M." — an author
 * no reader could look up. Handles "Family, Given, Jr." and "Given Family Jr.".
 * A single token (e.g. an organisation) is treated as the family name with empty given.
 * @param {string} raw
 * @returns {{family:string, given:string, suffix:string}}
 */
export function parseAuthor(raw) {
  const name = safe(raw).trim();
  if (!name) {
    return { family: '', given: '', suffix: '' };
  }
  if (name.includes(',')) {
    const parts = name.split(',').map(p => p.trim());
    const suffix = parts.length > 1 && isNameSuffix(parts[parts.length - 1]) ? parts.pop() : '';
    const [family, ...rest] = parts;
    return { family, given: rest.join(', '), suffix };
  }
  const words = name.split(/\s+/);
  const suffix = words.length > 1 && isNameSuffix(words[words.length - 1]) ? words.pop() : '';
  if (words.length === 1) {
    return { family: words[0], given: '', suffix };
  }
  const family = words.pop();
  return { family, given: words.join(' '), suffix };
}

/**
 * Attach a generational suffix to a rendered name. An inverted name takes a comma before it
 * ("King, M.L., Jr."); a natural-order name takes a space ("Sammy Davis Jr").
 * @param {string} name - the rendered name, suffix not yet attached
 * @param {string} suffix
 * @param {{natural?: boolean}} [opts]
 * @returns {string}
 */
export function withSuffix(name, suffix, opts = {}) {
  const s = safe(suffix).trim();
  if (!name || !s) {
    return name;
  }
  return opts.natural === true ? `${name} ${s}` : `${name}, ${s}`;
}

/**
 * Build initials from a given-name string. "John Michael" -> "J.M." (or "J. M." when spaced).
 * @param {string} given
 * @param {{spaced?: boolean}} [opts]
 * @returns {string}
 */
export function initials(given, opts = {}) {
  const spaced = opts.spaced === true;
  const parts = safe(given)
    .split(/[\s.]+/)
    .filter(Boolean);
  const ini = parts.map(p => `${p.charAt(0).toUpperCase()}.`);
  return ini.join(spaced ? ' ' : '');
}

/**
 * Coerce a value to a safe string ('' for null/undefined).
 * @param {*} text
 * @returns {string}
 */
export function safe(text) {
  if (text === null || text === undefined) {
    return '';
  }
  return String(text);
}

/**
 * True when the value is an http(s) URL.
 * @param {string} url
 * @returns {boolean}
 */
export function isHttpUrl(url) {
  return /^https?:\/\//i.test(safe(url));
}

/**
 * Normalise an in-text locator (page number, range, paragraph, chapter, timestamp).
 *
 * Rules:
 *   - trims; empty/absent input → ''
 *   - a bare number ("24") or numeric range ("24-26", "24–26") is a page locator:
 *     with `pageLabels: true` it gains "p. " / "pp. " (dash kept as the user typed it);
 *     otherwise it stays bare (Chicago/MLA convention)
 *   - anything already carrying a label ("p. 24", "para. 2", "chap. 3", "03:12")
 *     passes through verbatim
 *   - never throws
 *
 * @param {*} locator - raw user-supplied locator
 * @param {{pageLabels?: boolean}} [opts]
 * @returns {string}
 */
export function formatLocator(locator, opts = {}) {
  const value = safe(locator).trim();
  if (!value) {
    return '';
  }
  if (opts.pageLabels === true) {
    if (/^\d+$/.test(value)) {
      return `p. ${value}`;
    }
    if (/^\d+\s*[-–—]\s*\d+$/.test(value)) {
      return `pp. ${value}`;
    }
  }
  return value;
}

/**
 * The bare DOI ("10.1037/abc") however it was stored: bare, a "doi:" form or a doi.org URL.
 * Returns '' when there is no DOI, so the caller drops the clause entirely.
 * @param {string} doi
 * @returns {string}
 */
export function bareDoi(doi) {
  return safe(doi)
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '');
}

/**
 * A DOI as the resolvable link MLA 9 (§5.93), APA 7 and Chicago 17 all ask for. Accepts a bare
 * DOI, a "doi:" form or one already written as a doi.org URL, and never doubles the prefix.
 * Returns '' when there is no DOI, so the caller drops the clause entirely.
 * @param {string} doi
 * @returns {string}
 */
export function doiUrl(doi) {
  const bare = bareDoi(doi);
  return bare ? `https://doi.org/${bare}` : '';
}

/** Sorts after any four-digit year, whichever undated marker the style prints. */
const UNDATED_SORT_TOKEN = '9999';

/**
 * Sort key for alphabetical bibliographies: first author family (or 'anon') + year.
 * Undated entries take a year token that sorts after any real year, so "Smith (no date)"
 * follows "Smith (2019)" instead of landing among the 1900s.
 * @param {Object} citation - normalised citation
 * @returns {string}
 */
export function sortKey(citation) {
  const first = (citation.authors && citation.authors[0]) || '';
  const family = parseAuthor(first).family.toLowerCase() || 'anon';
  return `${family} ${extractYear(citation.publicationDate) || UNDATED_SORT_TOKEN}`;
}
