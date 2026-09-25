/**
 * Chicago Manual of Style, 17th edition — Author–Date formatter.
 *
 * Receives an already-normalised citation (authors:string[], canonical type, extra.* journal
 * fields, siteName = container). Each exported function takes `(citation, { html })`; when
 * `html` is true, italicised parts are wrapped in <em> (for the in-popup preview), otherwise
 * plain text (for clipboard / .txt export).
 *
 * Key Chicago 17 author–date rules applied here:
 *   - Reference list: full given name; first author inverted ("Family, Given"), subsequent natural.
 *   - Up to 10 authors listed in full; "and" before last; first inverted rest natural.
 *   - Year follows author block: "Author. Year. …"
 *   - In-text: (Family Year) — NO comma between name and year.
 *   - 2 authors: "(Smith and Doe 2023)"; 3+: "(Smith et al. 2023)"; none: "(Anon. n.d.)"
 */

import {
  degreeKind,
  getYear,
  italic,
  dateParts,
  parseAuthor,
  withSuffix,
  safe,
  isHttpUrl,
  formatLocator,
  doiUrl,
} from './shared.js';

// ─── Author formatting ────────────────────────────────────────────────────────

/**
 * Full name, first author inverted: "Smith, John Michael"
 * Single-token author (organisation) returned verbatim.
 */
function firstAuthorName(raw) {
  const { family, given, suffix } = parseAuthor(raw);
  if (!family) {
    return '';
  }
  return withSuffix(given ? `${family}, ${given}` : family, suffix);
}

/**
 * Full name in natural order for subsequent authors: "Jane Doe"
 * Single-token author returned verbatim.
 */
function naturalName(raw) {
  const { family, given, suffix } = parseAuthor(raw);
  if (!family) {
    return '';
  }
  return withSuffix(given ? `${given} ${family}` : family, suffix, { natural: true });
}

/**
 * Reference-list author block (Chicago 17 §15.10):
 *   1  → "Family, Given."
 *   2  → "Family, Given, and Given Family."
 *   3+ → "Family, Given, Given Family, and Given Family." (up to 10 total; all named)
 */
function formatAuthors(authors) {
  const list = authors || [];
  if (list.length === 0) {
    return 'Anon.';
  }
  if (list.length === 1) {
    const name = firstAuthorName(list[0]);
    return name ? `${name}.` : 'Anon.';
  }

  const first = firstAuthorName(list[0]);
  const rest = list
    .slice(1)
    .map(a => naturalName(a))
    .filter(Boolean);
  const last = rest.pop();
  const middle = rest.join(', ');

  if (middle) {
    return `${first}, ${middle}, and ${last}.`;
  }
  return `${first}, and ${last}.`;
}

// ─── Date helpers ─────────────────────────────────────────────────────────────

/** "March 4, 2021" or '' when unparseable. */
function fullDate(dateString) {
  const p = dateParts(dateString);
  return p ? `${p.monthLong} ${p.day}, ${p.year}` : '';
}

/** "Accessed Month Day, Year." or '' when no access date. */
function accessedClause(citation) {
  const d = fullDate(citation.accessDate);
  return d ? `Accessed ${d}. ` : '';
}

// ─── Type-specific formatters ─────────────────────────────────────────────────

function website(c, html) {
  const authors = formatAuthors(c.authors);
  const year = getYear(c);
  const title = `"${safe(c.title)}."`;
  const site = safe(c.siteName);
  const accessed = accessedClause(c);
  const url = safe(c.url);

  let ref = `${authors} ${year}. ${title}`;
  if (site) {
    ref += ` ${italic(site, html)}.`;
  }
  if (accessed) {
    ref += ` ${accessed}`;
  }
  if (isHttpUrl(url)) {
    ref += `${url}.`;
  }
  return ref.trimEnd().replace(/\.$/, '') + '.';
}

function journal(c, html) {
  const authors = formatAuthors(c.authors);
  const year = getYear(c);
  const journalName = safe(c.siteName) || 'Journal name unknown';
  const volume = safe(c.extra && c.extra.volume);
  const issue = safe(c.extra && c.extra.issue);
  const pages = safe(c.extra && c.extra.pages);
  const doi = doiUrl(c.doi);

  let ref = `${authors} ${year}. "${safe(c.title)}." ${italic(journalName, html)}`;
  if (volume) {
    ref += ` ${volume}`;
    if (issue) {
      ref += ` (${issue})`;
    }
  }
  if (pages) {
    ref += `: ${pages}`;
  }
  ref += '.';
  if (doi) {
    ref += ` ${doi}`;
  }
  return ref.trimEnd().replace(/\.$/, '') + '.';
}

/**
 * Book (CMOS 17 §15.36, author-date): Author. Year. Title. 2nd ed. Place: Publisher.
 * The edition belongs to the entry — a 2nd edition is a different text from the 1st, so leaving
 * it out sent the reader to pages that do not hold the quoted passage.
 */
function book(c, html) {
  const ex = c.extra || {};
  const edition = ex.edition ? ` ${safe(ex.edition)} ed.` : '';
  const place = ex.place ? `${safe(ex.place)}: ` : '';
  const publisher = safe(c.publisher) || 'Publisher unknown';
  return `${formatAuthors(c.authors)} ${getYear(c)}. ${italic(c.title, html)}.${edition} ${place}${publisher}.`;
}

/**
 * Editors of a containing book (CMOS 17 §15.36), natural order:
 * "Ann Smith" / "Ann Smith and Bob Jones" / "Ann Smith, Bob Jones, and Chris Lee".
 * Empty when no editors are recorded, so the caller drops the "edited by" clause.
 * @param {string[]} editors
 * @returns {string}
 */
function editorNames(editors) {
  const list = (editors || []).map(naturalName).filter(Boolean);
  if (list.length === 0) {
    return '';
  }
  if (list.length === 1) {
    return list[0];
  }
  if (list.length === 2) {
    return `${list[0]} and ${list[1]}`;
  }
  return `${list.slice(0, -1).join(', ')}, and ${list[list.length - 1]}`;
}

/**
 * Chapter in an edited book (CMOS 17 §15.42, author-date):
 * Author. Year. "Chapter Title." In Book Title, edited by Editor Name, 2nd ed., x-y.
 * Place: Publisher.
 */
function chapter(c, html) {
  const ex = c.extra || {};
  const bookTitle = italic(safe(c.siteName) || 'Book title unknown', html);
  const editors = editorNames(ex.editors);

  const parts = [];
  if (editors) {
    parts.push(`edited by ${editors}`);
  }
  if (ex.edition) {
    parts.push(`${safe(ex.edition)} ed.`);
  }
  if (ex.pages) {
    parts.push(safe(ex.pages));
  }

  let ref = `${formatAuthors(c.authors)} ${getYear(c)}. "${safe(c.title)}." In ${bookTitle}`;
  if (parts.length) {
    ref += `, ${parts.join(', ')}`;
  }
  const place = ex.place ? `${safe(ex.place)}: ` : '';
  return `${ref}. ${place}${safe(c.publisher) || 'Publisher unknown'}.`;
}

/**
 * Thesis or dissertation (CMOS 17 §15.47, author-date):
 * Author. Year. "Title." PhD diss., Institution. URL.
 */
function thesis(c) {
  const ex = c.extra || {};
  const kind = degreeKind(ex.thesisType);
  let descriptor;
  if (kind === 'doctoral') {
    descriptor = 'PhD diss.';
  } else if (kind === 'masters') {
    descriptor = "Master's thesis";
  } else {
    descriptor = safe(ex.thesisType) || 'Thesis';
  }
  const institution = safe(ex.institution) || safe(c.publisher);
  const tail = institution ? `${descriptor}, ${institution}` : descriptor;
  // A thesis title takes quotation marks, not italics (CMOS 17 §14.215), so this renderer
  // needs no `html` flag.
  const ref = `${formatAuthors(c.authors)} ${getYear(c)}. "${safe(c.title)}." ${tail}.`;
  // A thesis read online closes on its location, as every other online source here does.
  const doi = doiUrl(c.doi);
  if (doi) {
    return `${ref} ${doi}.`;
  }
  return isHttpUrl(c.url) ? `${ref} ${safe(c.url)}.` : ref;
}

function newspaper(c, html) {
  const authors = formatAuthors(c.authors);
  const year = getYear(c);
  const paper = safe(c.siteName) || 'Newspaper name unknown';
  const date = fullDate(c.publicationDate);
  const url = safe(c.url);

  let ref = `${authors} ${year}. "${safe(c.title)}." ${italic(paper, html)}`;
  if (date) {
    ref += `, ${date}`;
  }
  // Chicago sets a page number bare, as it does in a chapter entry.
  const pages = safe(c.extra && c.extra.pages);
  if (pages) {
    ref += `, ${pages}`;
  }
  ref += '.';
  if (isHttpUrl(url)) {
    ref += ` ${url}.`;
  }
  return ref;
}

function video(c, html) {
  const authors = formatAuthors(c.authors);
  const year = getYear(c);
  const site = safe(c.siteName);
  const url = safe(c.url);

  let ref = `${authors} ${year}. "${safe(c.title)}."`;
  if (site) {
    ref += ` ${italic(site, html)}.`;
  }
  if (isHttpUrl(url)) {
    ref += ` ${url}.`;
  }
  return ref;
}

function social(c, html) {
  const authors = formatAuthors(c.authors);
  const year = getYear(c);
  const text = safe(c.title);
  const snippet = text.length > 40 ? `${text.substring(0, 40)}…` : text;
  const platform = safe(c.siteName) || 'Social Media';
  const url = safe(c.url);

  let ref = `${authors} ${year}. "${snippet}." ${italic(platform, html)}.`;
  if (isHttpUrl(url)) {
    ref += ` ${url}.`;
  }
  return ref;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Tidy output: collapse accidental double periods (e.g. "n.d.." when a date is missing)
 * and guarantee a separating space before a bare URL that follows a closing quote/period.
 * @param {string} s
 * @returns {string}
 */
function tidy(s) {
  return s
    .replace(/\s+/g, ' ')
    .replace(/\.\.+(?=(\s|$|"|”))/g, '.')
    .replace(/(["."”])(https?:\/\/)/g, '$1 $2')
    .trim();
}

/**
 * Chicago 17 author–date in-text citation.
 * Format: (Family Year) — no comma. With a locator: (Family Year, 24) — page numbers
 * follow a comma with NO "p." (CMOS 17 §15.23); non-numeric locators pass through verbatim.
 * Up to three authors are all named, "(Smith, Doe, and Lee 2023)"; four or more take the first
 * author plus "et al." (CMOS 17 §15.29).
 * @param {Object} citation - normalised citation
 * @param {{locator?: string}} [options] - locator = page/paragraph/timestamp of the quote
 * @returns {string}
 */
export function formatInText(citation, options = {}) {
  const year = getYear(citation);
  const authors = citation.authors || [];
  const fam = i => parseAuthor(authors[i]).family || safe(authors[i]);
  const locator = formatLocator(options.locator);
  const suffix = locator ? `, ${locator}` : '';

  if (authors.length === 0) {
    return `(Anon. ${year}${suffix})`;
  }
  if (authors.length === 1) {
    return `(${fam(0)} ${year}${suffix})`;
  }
  if (authors.length === 2) {
    return `(${fam(0)} and ${fam(1)} ${year}${suffix})`;
  }
  if (authors.length === 3) {
    return `(${fam(0)}, ${fam(1)}, and ${fam(2)} ${year}${suffix})`;
  }
  return `(${fam(0)} et al. ${year}${suffix})`;
}

/**
 * Per-type renderer map. Canonical types not listed (website/pdf/other) fall back to `website`,
 * so adding a citation type needs an entry here only when it formats differently.
 */
const RENDERERS = { book, chapter, journal, newspaper, thesis, video, social_media: social };

/**
 * Chicago 17 author–date full reference-list entry.
 * @param {Object} citation - normalised citation
 * @param {{html?: boolean}} [options]
 * @returns {string}
 */
export function formatReference(citation, options = {}) {
  const html = options.html === true;
  const render = RENDERERS[citation.type] || website;
  return tidy(render(citation, html));
}

export default { formatInText, formatReference };
