/**
 * OSCOLA (Oxford Standard for Citation of Legal Authorities, 4th ed.) footnote-style formatter.
 *
 * Receives an already-normalised citation (authors:string[], canonical type, extra.* journal
 * fields, siteName = container). Each exported function takes `(citation, options)`; when
 * `options.html` is true, italicised parts are wrapped in <em> (for the in-popup preview),
 * otherwise plain text (for clipboard / .txt export). Mirrors the harvard/apa7/mla9/chicago17
 * module contract exactly — no new architecture.
 *
 * OSCOLA is a FOOTNOTE style: the visible in-text mark is a superscript reference number, and
 * the full citation lives in the footnote, not inline in the sentence.
 *
 * DOCUMENTED DEVIATIONS (the author-date engine can't express true footnotes):
 *  - Marker form: `formatInText(citation, { number })` returns the footnote marker for
 *    `options.number` as Unicode SUPERSCRIPT digits (e.g. "¹", "¹⁰") rather than an artificial
 *    bracket/parenthesis form. A real OSCOLA marker carries no punctuation at all — it's a bare
 *    raised numeral — so Unicode superscript characters are the CLOSEST well-formed plain-text
 *    output this engine can produce (works in copy/paste, unlike an actual <sup> DOM run), per
 *    the task's "implement the closest well-formed text output" instruction. No number → ''
 *    (no punctuation exists to fall back on; never throws).
 *  - `formatReference` returns the FOOTNOTE text (first-citation full form), since the module
 *    contract has no separate "bibliography" vs "footnote" entry point and OSCOLA's footnote
 *    form is what a caller actually inserts. There is no `options.number` prefix here (unlike
 *    Vancouver) — OSCOLA footnotes are numbered by the document's footnote mechanism, not by
 *    text prefixed onto the citation itself.
 *  - Case-law detection: the shared citation type registry (`citation-types.js`) has no
 *    canonical "case" type — adding one is out of this file's scope (it would touch the shared
 *    registry, not just add a style module). `normalizeCitation` already preserves any
 *    non-canonical raw type on `extra.subtype` (e.g. a caller setting `type: 'case'` ends up
 *    canonical `website` + `extra.subtype: 'case'`), so this module keys off
 *    `extra.subtype === 'case'` to route to the case-law renderer. Legal-specific fields
 *    (neutral citation, law-report citation, court) are read defensively off `extra.*` and are
 *    entirely optional — a bare case name + year is a well-formed, if minimal, OSCOLA citation.
 *  - Pinpoints: `options.locator` is appended before the final full stop — a bare number becomes
 *    a paragraph pinpoint in square brackets ("[45]", OSCOLA's paragraph-pinpoint convention);
 *    anything else (e.g. "p 45") passes through verbatim.
 *  - Author name order: OSCOLA gives initials before the surname with no punctuation
 *    ("HLA Hart", not "Hart, H.L.A."); 4+ authors collapse to "first author and others" per
 *    OSCOLA rule 3.1.1. A single-token author (organisation) is kept verbatim.
 */

import {
  italic,
  dateParts,
  parseAuthor,
  safe,
  isHttpUrl,
  formatLocator,
  getYear,
} from './shared.js';

/**
 * Build bare initials with no periods and no spaces: "HLA" from "Herbert Lionel Adolphus".
 * @param {string} given
 * @returns {string}
 */
function oscolaInitials(given) {
  return safe(given)
    .split(/[\s.]+/)
    .filter(Boolean)
    .map(p => p.charAt(0).toUpperCase())
    .join('');
}

/**
 * "HLA Hart" — initials before surname, no punctuation (single token kept verbatim).
 * @param {string} raw
 * @returns {string}
 */
function authorName(raw) {
  const { family, given } = parseAuthor(raw);
  if (!family) {
    return '';
  }
  const ini = oscolaInitials(given);
  return ini ? `${ini} ${family}` : family;
}

/**
 * OSCOLA author block: 1 → "AB Smith"; 2-3 → "AB Smith, CD Jones and EF Lee"; 4+ → "AB Smith
 * and others" (rule 3.1.1). No authors → '' (many OSCOLA sources — statutes, reports,
 * unattributed web pages — legitimately have none).
 * @param {string[]} authors
 * @returns {string}
 */
function formatAuthors(authors) {
  const list = (authors || []).map(authorName).filter(Boolean);
  if (list.length === 0) {
    return '';
  }
  if (list.length === 1) {
    return list[0];
  }
  if (list.length <= 3) {
    return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  }
  return `${list[0]} and others`;
}

/** "5 January 2020" or '' when unparseable. */
function longDate(dateString) {
  const p = dateParts(dateString);
  return p ? `${p.day} ${p.monthLong} ${p.year}` : '';
}

const SUPERSCRIPT_DIGITS = Object.freeze({
  0: '⁰',
  1: '¹',
  2: '²',
  3: '³',
  4: '⁴',
  5: '⁵',
  6: '⁶',
  7: '⁷',
  8: '⁸',
  9: '⁹',
});

/** Render a positive integer as Unicode superscript digits: 10 -> "¹⁰". */
function toSuperscript(n) {
  return String(n)
    .split('')
    .map(d => SUPERSCRIPT_DIGITS[d] ?? d)
    .join('');
}

/**
 * Coerce a marker/pinpoint number to a positive integer, or null when not well-formed.
 * @param {*} n
 * @returns {number|null}
 */
function normaliseNumber(n) {
  if (Number.isInteger(n) && n > 0) {
    return n;
  }
  if (typeof n === 'string' && /^\d+$/.test(n.trim()) && parseInt(n.trim(), 10) > 0) {
    return parseInt(n.trim(), 10);
  }
  return null;
}

/**
 * True when this citation should render as a legal case rather than by its canonical type.
 * See file header for why `extra.subtype` is the detection point.
 * @param {Object} citation
 * @returns {boolean}
 */
function isCase(citation) {
  const subtype = safe(citation && citation.extra && citation.extra.subtype).toLowerCase();
  return subtype === 'case' || subtype === 'law-report' || subtype === 'court-case';
}

/**
 * Append a pinpoint locator before the final full stop. A bare number becomes an OSCOLA
 * paragraph pinpoint "[45]"; anything else passes through after a space, verbatim.
 * @param {string} body
 * @param {string} locator - already run through formatLocator (never a raw unsanitised value)
 * @returns {string}
 */
function appendPinpoint(body, locator) {
  const t = safe(body).trim();
  if (!t || !locator) {
    return t;
  }
  const pin = /^\d+$/.test(locator) ? ` [${locator}]` : ` ${locator}`;
  return /\.$/.test(t) ? `${t.slice(0, -1)}${pin}.` : `${t}${pin}.`;
}

/**
 * OSCOLA footnote marker for `options.number` — see file header for the superscript-digit
 * deviation from a true typographic superscript run.
 * @param {Object} citation - unused for the marker itself (footnote style); accepted for
 *   contract parity with the other three style modules.
 * @param {{number?: number|string}} [options] - number = this footnote's position in the document
 * @returns {string}
 */
export function formatInText(citation, options = {}) {
  const number = normaliseNumber(options.number);
  return number !== null ? toSuperscript(number) : '';
}

/**
 * Per-type renderer map. Canonical types not listed (website/pdf/other) fall back to `website`.
 * Legal cases are routed separately via `isCase()`, ahead of this map.
 */
const RENDERERS = { book, journal, newspaper, video, social_media: social };

/**
 * Full OSCOLA footnote/bibliography entry. `options.locator` (page/paragraph of the pinpoint
 * being cited) is appended before the closing full stop.
 * @param {Object} citation - normalised citation
 * @param {{html?: boolean, locator?: string}} [options]
 * @returns {string}
 */
export function formatReference(citation, options = {}) {
  const html = options.html === true;
  const body = isCase(citation)
    ? caseReport(citation, html)
    : (RENDERERS[citation.type] || website)(citation, html);
  const locator = formatLocator(options.locator);
  return locator ? appendPinpoint(body, locator) : body;
}

function caseReport(c, html) {
  const name = italic(safe(c.title).trim() || 'Unreported', html);
  const ex = c.extra || {};
  const year = getYear(c);
  const neutral = safe(ex.neutralCitation).trim();
  const reportCitation = safe(ex.reportCitation || ex.citation).trim();
  const court = safe(ex.court).trim();

  let ref = name;
  if (neutral) {
    ref += ` ${neutral}`;
  } else {
    ref += ` [${year}]`;
    if (reportCitation) {
      ref += ` ${reportCitation}`;
    }
  }
  if (court) {
    ref += ` (${court})`;
  }
  return `${ref}.`;
}

function book(c, html) {
  const authors = formatAuthors(c.authors);
  const title = italic(safe(c.title).trim() || 'Untitled', html);
  const ex = c.extra || {};
  const edition = ex.edition ? `${safe(ex.edition)} edn` : '';
  const publisher = safe(c.publisher);
  const year = getYear(c);

  let paren;
  if (edition && publisher) {
    paren = `${edition}, ${publisher} ${year}`;
  } else if (edition) {
    paren = `${edition}, ${year}`;
  } else if (publisher) {
    paren = `${publisher} ${year}`;
  } else {
    paren = year;
  }

  const lead = authors ? `${authors}, ${title}` : title;
  return `${lead} (${paren}).`;
}

// OSCOLA journal-article titles are quoted, not italicised — `html` is intentionally unused,
// kept only for a uniform `render(c, html)` call signature across RENDERERS.
function journal(c, _html) {
  const authors = formatAuthors(c.authors);
  const title = `'${safe(c.title).trim()}'`;
  const year = getYear(c);
  const ex = c.extra || {};
  const volume = safe(ex.volume);
  const journalName = safe(c.siteName) || 'Journal name unknown';
  const pages = safe(ex.pages);
  const firstPage = pages ? pages.split(/[-–—]/)[0].trim() : '';

  let ref = authors ? `${authors}, ${title} (${year})` : `${title} (${year})`;
  if (volume) {
    ref += ` ${volume}`;
  }
  ref += ` ${journalName}`;
  if (firstPage) {
    ref += ` ${firstPage}`;
  }
  return `${ref}.`;
}

// Website titles are quoted, not italicised — `html` is intentionally unused, kept only for a
// uniform `render(c, html)` call signature across RENDERERS.
function website(c, _html) {
  const authors = formatAuthors(c.authors);
  const title = `'${safe(c.title).trim()}'`;
  const site = safe(c.siteName);
  const pubDate = longDate(c.publicationDate);
  const inner = [site, pubDate].filter(Boolean).join(', ');
  const accessed = longDate(c.accessDate);

  let ref = authors ? `${authors}, ${title}` : title;
  if (inner) {
    ref += ` (${inner})`;
  }
  if (isHttpUrl(c.url)) {
    ref += ` <${safe(c.url)}>`;
  }
  if (accessed) {
    ref += ` accessed ${accessed}`;
  }
  return `${ref}.`;
}

function newspaper(c, html) {
  const authors = formatAuthors(c.authors);
  const title = `'${safe(c.title).trim()}'`;
  const paper = safe(c.siteName) || 'Newspaper name unknown';
  const pubDate = longDate(c.publicationDate);

  let ref = authors
    ? `${authors}, ${title} ${italic(paper, html)}`
    : `${title} ${italic(paper, html)}`;
  if (pubDate) {
    ref += `, ${pubDate}`;
  }
  if (isHttpUrl(c.url)) {
    ref += ` <${safe(c.url)}>`;
  }
  return `${ref}.`;
}

function video(c, html) {
  const authors = formatAuthors(c.authors);
  const title = italic(safe(c.title).trim() || 'Untitled', html);
  const year = getYear(c);

  let ref = authors ? `${authors}, ${title} (${year})` : `${title} (${year})`;
  if (isHttpUrl(c.url)) {
    ref += ` <${safe(c.url)}>`;
  }
  return `${ref}.`;
}

// Social-media snippets are quoted, not italicised — `html` is intentionally unused, kept only
// for a uniform `render(c, html)` call signature across RENDERERS.
function social(c, _html) {
  const authors = formatAuthors(c.authors);
  const text = safe(c.title);
  const snippet = text.length > 40 ? `${text.substring(0, 40)}…` : text;
  const title = `'${snippet}'`;
  const platform = safe(c.siteName) || 'Social media';
  const pubDate = longDate(c.publicationDate);
  const inner = pubDate ? `${platform}, ${pubDate}` : platform;

  let ref = authors ? `${authors}, ${title} (${inner})` : `${title} (${inner})`;
  if (isHttpUrl(c.url)) {
    ref += ` <${safe(c.url)}>`;
  }
  return `${ref}.`;
}

export default { formatInText, formatReference };
