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
 * Resolve the citation's PUBLICATION year, or the style's marker for an undated source, with the
 * year letter the registry assigned when the same author has two works that year in the list
 * being output ("2020a"; undated: "n.d.-a" in APA, "no date a" in Harvard, "n.d.a" in Chicago).
 *
 * The access date is deliberately NOT a fallback: the day a student happened to open a page is
 * not the year it was published, and every style has its own way of saying "undated" — Harvard
 * (Cite Them Right) "no date", APA 7 and Chicago 17 "n.d.". The access date still appears in the
 * "Available at … (Accessed …)" clause where a style asks for it.
 *
 * @param {Object} citation - normalised citation, possibly carrying the registry's `listMarks`
 * @param {string} [undated='n.d.'] - the calling style's undated marker
 * @param {string} [undatedJoin='-'] - what joins the undated marker to a year letter
 * @returns {string}
 */
export function getYear(citation, undated = 'n.d.', undatedJoin = '-') {
  const letter = yearLetter(citation);
  const year = extractYear(citation.publicationDate);
  if (year) {
    return `${year}${letter}`;
  }
  return letter ? `${undated}${undatedJoin}${letter}` : undated;
}

/**
 * The year letter the registry assigned this citation within the list being output, or ''.
 * Only the registry sets `listMarks` (it overwrites whatever a record carries), so a citation
 * formatted on its own never grows a letter.
 * @param {Object} citation
 * @returns {string}
 */
export function yearLetter(citation) {
  const marks = citation && citation.listMarks;
  return marks && typeof marks.letter === 'string' ? marks.letter : '';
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

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * Break a stored date into display parts, keeping only the precision it was recorded with.
 *
 * Records hold "2020", "2020-03" or "2020-03-04" (and a student may type "March 2020" or
 * "4 March 2020"). Handing those to `new Date` turned a bare year into 1 January and a month into
 * its first day — a day the student never claimed — and read an ISO date as UTC midnight, which is
 * the previous day west of Greenwich. So the parts are read straight from the text: `month` and
 * `day` are 0 when the date does not state them, and each style prints only what is there.
 *
 * @param {string} dateString
 * @returns {{year:number, month:number, day:number, monthLong:string}|null} month 1-12 or 0,
 *   day 1-31 or 0, monthLong '' when the month is unknown; null when there is no year
 */
export function dateParts(dateString) {
  const raw = safe(dateString).trim();
  let year = 0;
  let month = 0;
  let day = 0;

  const numeric = raw.match(/^(\d{4})(?:[-/](\d{1,2})(?:[-/](\d{1,2}))?)?(?!\d)/);
  // "2020 Sep 16" leads with its year but names the month in words.
  if (numeric && (numeric[2] || !/[A-Za-z]{3,}/.test(raw))) {
    year = Number(numeric[1]);
    month = Number(numeric[2] || 0);
    day = Number(numeric[3] || 0);
  } else {
    const yearMatch = raw.match(/\b(\d{4})\b/);
    if (!yearMatch) {
      return null;
    }
    year = Number(yearMatch[1]);
    const named = raw.match(/[A-Za-z]{3,}/);
    const index = named
      ? MONTH_NAMES.findIndex(
          m => m.slice(0, 3).toLowerCase() === named[0].slice(0, 3).toLowerCase()
        )
      : -1;
    if (index >= 0) {
      month = index + 1;
      const dayMatch = raw.replace(yearMatch[0], '').match(/\b(\d{1,2})\b/);
      day = dayMatch ? Number(dayMatch[1]) : 0;
    }
  }

  if (month < 1 || month > 12) {
    month = 0;
  }
  if (!month || day < 1 || day > 31) {
    day = 0;
  }
  return { year, month, day, monthLong: month ? MONTH_NAMES[month - 1] : '' };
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
 * A DOI wherever it sits in the stored value: "10.x/…" after a "doi:", "DOI " or a doi.org link
 * (www., dx. or none). The registrant is not held to four digits, because short test prefixes
 * ("10.1/x") are stored in the wild too; a trailing full stop or comma is sentence punctuation.
 */
const DOI_IN_TEXT = /10\.\d+(?:\.\d+)*\/\S+/;

/**
 * The bare DOI ("10.1037/abc") however it was stored: bare, a "doi:" / "DOI " form or any doi.org
 * URL. Returns '' when the value holds no DOI, so the caller drops the clause entirely rather than
 * print a doi.org link to something that is not one.
 * @param {string} doi
 * @returns {string}
 */
export function bareDoi(doi) {
  const found = safe(doi).match(DOI_IN_TEXT);
  return found ? found[0].replace(/[.,;]+$/, '') : '';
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

/**
 * The link a reader follows to a source: its DOI as https://doi.org/…, which every style prefers
 * when there is one, else its http(s) URL, else ''.
 * @param {Object} citation - normalised citation
 * @returns {string}
 */
export function linkFor(citation) {
  return doiUrl(citation.doi) || (isHttpUrl(citation.url) ? safe(citation.url) : '');
}

/** Little words a shortened title never ends on. */
const TRAILING_LITTLE_WORD = /\s+(?:a|an|the|of|and|or|in|on|for|to|at|by|with|from)$/i;

/** An initial article, which every style ignores when it alphabetises a title. */
export const LEADING_ARTICLE = /^(?:a|an|the)\s+/i;

/**
 * The short form of a title for an in-text citation: the main title (before any subtitle), cut to
 * four words, never ending on a little word. "Reading support in the modern classroom: a review"
 * → "Reading support". Nothing is recapitalised; the student's own capitals are kept.
 * @param {string} title
 * @param {{dropArticle?: boolean}} [opts] - MLA begins a short title with the word the title is
 *   alphabetised by, so it drops an initial A/An/The (and capitalises the word that then leads)
 * @returns {string}
 */
export function shortTitle(title, opts = {}) {
  let main = safe(title)
    .trim()
    .split(/:\s|\s[—–-]\s/)[0]
    .trim();
  if (opts.dropArticle === true && LEADING_ARTICLE.test(main) && main.split(/\s+/).length > 1) {
    main = main.replace(LEADING_ARTICLE, '');
    main = main.charAt(0).toUpperCase() + main.slice(1);
  }
  let short = main.split(/\s+/).slice(0, 4).join(' ');
  while (TRAILING_LITTLE_WORD.test(short)) {
    short = short.replace(TRAILING_LITTLE_WORD, '');
  }
  return short.replace(/[\s,.;:]+$/, '');
}
