/**
 * MLA 9th Edition formatter.
 *
 * Receives an already-normalised citation (authors:string[], canonical type, extra.* journal
 * fields, siteName = container). Each exported function takes `(citation, { html })`; when
 * `html` is true, italicised parts are wrapped in <em> (for the in-popup preview), otherwise
 * plain text (for clipboard / .txt export).
 *
 * Key MLA 9 conventions:
 *  - Author order: "Family, Given." for first; "Given Family" (natural order) for second.
 *  - Three or more authors: first author + "et al."
 *  - No year in the author slot; publication date appears later in the entry.
 *  - Titles of short works (articles, posts) in quotation marks; containers (journals,
 *    sites, platforms) in italics.
 *  - Abbreviated months follow MLA style (Jan., Feb., Mar., Apr., May, June, July,
 *    Aug., Sept., Oct., Nov., Dec.).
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

// MLA abbreviated months
// Index 0 = January … 11 = December
const MLA_MONTHS = [
  'Jan.',
  'Feb.',
  'Mar.',
  'Apr.',
  'May',
  'June',
  'July',
  'Aug.',
  'Sept.',
  'Oct.',
  'Nov.',
  'Dec.',
];

/**
 * Format a date as "Day Mon. Year" (MLA style), e.g. "4 Mar. 2021".
 * Returns '' when dateString is unparseable.
 * @param {string} dateString
 * @returns {string}
 */
function mlaDate(dateString) {
  const p = dateParts(dateString);
  if (!p) {
    return '';
  }
  const mon =
    MLA_MONTHS[p.day !== undefined ? new Date(dateString).getMonth() : -1] ||
    MLA_MONTHS[new Date(dateString).getMonth()];
  return `${p.day} ${mon} ${p.year}`;
}

/**
 * First author in inverted form: "Family, Given" (full given name, not initials).
 * A single-token name (organisation) is returned verbatim.
 * @param {string} raw
 * @returns {string}
 */
function firstAuthor(raw) {
  const { family, given, suffix } = parseAuthor(raw);
  if (!family) {
    return '';
  }
  return withSuffix(given ? `${family}, ${given}` : family, suffix);
}

/**
 * Second (and subsequent in 2-author case) author in natural order: "Given Family".
 * A single-token name is returned verbatim.
 * @param {string} raw
 * @returns {string}
 */
function naturalAuthor(raw) {
  const { family, given, suffix } = parseAuthor(raw);
  if (!family) {
    return '';
  }
  return withSuffix(given ? `${given} ${family}` : family, suffix, { natural: true });
}

/**
 * Build MLA reference-list author block.
 *   1 author : "Family, Given."
 *   2 authors: "Family, Given, and Given Family."
 *   3+       : "Family, Given, et al."
 * @param {string[]} authors
 * @returns {string}
 */
function formatAuthors(authors) {
  const list = (authors || []).filter(a => safe(a).trim());
  if (list.length === 0) {
    // The same marker this style's in-text citation uses, so a reader can match one to the other
    // (and so the essay checker, which reads the author field, can too).
    return 'Anon.';
  }
  const first = firstAuthor(list[0]);
  if (list.length === 1) {
    return endEntry(first);
  }
  if (list.length === 2) {
    return endEntry(`${first}, and ${naturalAuthor(list[1])}`);
  }
  return `${first}, et al.`;
}

/**
 * Close an entry with a period unless it already ends in one — "n.d." is a full stop of its
 * own, and MLA never prints "n.d..".
 * @param {string} text
 * @returns {string}
 */
function endEntry(text) {
  return text.endsWith('.') ? text : `${text}.`;
}

/**
 * "Accessed Day Mon. Year." clause, or '' when no accessDate.
 * @param {Object} citation
 * @returns {string}
 */
function accessedClause(citation) {
  const d = mlaDate(citation.accessDate);
  return d ? ` Accessed ${d}.` : '';
}

/**
 * MLA in-text citation: (Family) / (Family and Family) / (Family et al.).
 * Appends page numbers when extra.pages is present. When `options.locator` is given,
 * the quote-specific locator takes precedence over extra.pages and renders MLA-style:
 * bare number(s), no "p.", no year — e.g. (Smith 24).
 * @param {Object} citation - normalised citation
 * @param {{locator?: string}} [options] - locator = page/paragraph/timestamp of the quote
 * @returns {string}
 */
export function formatInText(citation, options = {}) {
  const authors = citation.authors || [];
  const fam = i => parseAuthor(authors[i]).family || safe(authors[i]);
  const locator = formatLocator(options.locator);
  const pages = locator || safe(citation.extra && citation.extra.pages);
  const suffix = pages ? ` ${pages}` : '';

  if (authors.length === 0) {
    return `(Anon.${suffix})`;
  }
  if (authors.length === 1) {
    return `(${fam(0)}${suffix})`;
  }
  if (authors.length === 2) {
    return `(${fam(0)} and ${fam(1)}${suffix})`;
  }
  return `(${fam(0)} et al.${suffix})`;
}

function website(c, html) {
  const authors = formatAuthors(c.authors);
  const title = `"${safe(c.title)}."`;
  const site = safe(c.siteName);
  const siteSegment = site ? ` ${italic(site, html)},` : '';
  const pubDate = mlaDate(c.publicationDate);
  const dateSegment = pubDate ? ` ${pubDate},` : '';
  const url = isHttpUrl(c.url) ? ` ${safe(c.url)}.` : '';
  const accessed = accessedClause(c);
  return `${authors} ${title}${siteSegment}${dateSegment}${url}${accessed}`;
}

/**
 * Book (MLA 9 §5.30): Author. Title. Edition, Publisher, Year.
 * The edition is part of the entry — dropping it cited the wrong text, since a 2nd edition is
 * paginated differently from the 1st.
 */
function book(c, html) {
  const ex = c.extra || {};
  const parts = [];
  if (ex.edition) {
    parts.push(`${safe(ex.edition)} ed.`);
  }
  if (safe(c.publisher)) {
    parts.push(safe(c.publisher));
  }
  parts.push(getYear(c));
  return endEntry(`${formatAuthors(c.authors)} ${italic(c.title, html)}. ${parts.join(', ')}`);
}

/**
 * Editors of a containing book, in MLA's natural order:
 * "Ann Smith" / "Ann Smith and Bob Jones" / "Ann Smith et al." (three or more).
 * Empty when no editors are recorded, so the caller drops the "edited by" clause.
 * @param {string[]} editors
 * @returns {string}
 */
function editorNames(editors) {
  const list = (editors || []).map(naturalAuthor).filter(Boolean);
  if (list.length === 0) {
    return '';
  }
  if (list.length === 1) {
    return list[0];
  }
  if (list.length === 2) {
    return `${list[0]} and ${list[1]}`;
  }
  // No comma: these names are in natural order, so nothing is inverted for "et al." to close.
  return `${list[0]} et al.`;
}

/**
 * Chapter in an edited book (MLA 9 container model — the book is container 1):
 * Author. "Chapter Title." Book Title, edited by Editor Name, 2nd ed., Publisher, Year,
 * pp. x-y.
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
  if (safe(c.publisher)) {
    parts.push(safe(c.publisher));
  }
  parts.push(getYear(c));
  if (ex.pages) {
    parts.push(`pp. ${safe(ex.pages)}`);
  }
  return endEntry(
    `${formatAuthors(c.authors)} "${safe(c.title)}." ${bookTitle}, ${parts.join(', ')}`
  );
}

/**
 * Thesis or dissertation (MLA 9 §5.104):
 * Author. Title. Year. Institution, PhD dissertation. URL
 */
function thesis(c, html) {
  const ex = c.extra || {};
  const kind = degreeKind(ex.thesisType);
  let descriptor;
  if (kind === 'doctoral') {
    descriptor = 'PhD dissertation';
  } else if (kind === 'masters') {
    descriptor = 'MA thesis';
  } else {
    descriptor = safe(ex.thesisType) || 'Thesis';
  }
  const institution = safe(ex.institution) || safe(c.publisher);
  const tail = institution ? `${institution}, ${descriptor}` : descriptor;
  const year = endEntry(getYear(c));
  const ref = `${formatAuthors(c.authors)} ${italic(c.title, html)}. ${year} ${tail}.`;
  // A thesis read online carries its location, exactly as an online journal article does.
  const doi = doiUrl(c.doi);
  if (doi) {
    return `${ref} ${doi}.`;
  }
  return isHttpUrl(c.url) ? `${ref} ${safe(c.url)}.` : ref;
}

function journal(c, html) {
  const authors = formatAuthors(c.authors);
  const title = `"${safe(c.title)}."`;
  const journal = italic(safe(c.siteName) || 'Journal name unknown', html);
  const ex = c.extra || {};
  const volume = safe(ex.volume);
  const issue = safe(ex.issue);
  const pages = safe(ex.pages);
  const year = getYear(c);

  let ref = `${authors} ${title} ${journal}`;
  if (volume) {
    ref += `, vol. ${volume}`;
  }
  if (issue) {
    ref += `, no. ${issue}`;
  }
  ref += `, ${year}`;
  if (pages) {
    ref += `, pp. ${pages}`;
  }
  ref = endEntry(ref);
  const doi = doiUrl(c.doi);
  if (doi) {
    // MLA 9 §5.93: a DOI is given as a link the reader can follow, not as a bare identifier.
    ref += ` ${doi}.`;
  } else if (isHttpUrl(c.url)) {
    ref += ` ${safe(c.url)}.`;
  }
  return ref;
}

function newspaper(c, html) {
  const authors = formatAuthors(c.authors);
  const title = `"${safe(c.title)}."`;
  const paper = italic(safe(c.siteName) || 'Newspaper name unknown', html);
  // Date, then page, then URL — MLA's container order, each part present only if recorded, so a
  // print-only article never trails a separator with nothing behind it.
  const pages = formatLocator(c.extra && c.extra.pages, { pageLabels: true });
  const parts = [mlaDate(c.publicationDate), pages];
  if (isHttpUrl(c.url)) {
    parts.push(safe(c.url));
  }
  const tail = parts.filter(Boolean).join(', ');
  return endEntry(`${authors} ${title} ${paper}${tail ? `, ${tail}` : ''}`);
}

function video(c, html) {
  const authors = formatAuthors(c.authors);
  const title = `"${safe(c.title)}."`;
  const site = safe(c.siteName);
  const siteSegment = site ? ` ${italic(site, html)},` : '';
  const pubDate = mlaDate(c.publicationDate);
  const dateSegment = pubDate ? ` ${pubDate},` : '';
  const url = isHttpUrl(c.url) ? ` ${safe(c.url)}.` : '';
  return `${authors} ${title}${siteSegment}${dateSegment}${url}`;
}

function social(c, html) {
  const authors = formatAuthors(c.authors);
  const text = safe(c.title);
  const snippet = text.length > 40 ? `${text.substring(0, 40)}…` : text;
  const title = `"${snippet}."`;
  const platform = safe(c.siteName);
  const platformSegment = platform ? ` ${italic(platform, html)},` : '';
  const pubDate = mlaDate(c.publicationDate);
  const dateSegment = pubDate ? ` ${pubDate},` : '';
  const url = isHttpUrl(c.url) ? ` ${safe(c.url)}.` : '';
  return `${authors} ${title}${platformSegment}${dateSegment}${url}`;
}

/**
 * Per-type renderer map. Canonical types not listed (website/pdf/other) fall back to `website`,
 * so adding a citation type needs an entry here only when it formats differently.
 */
const RENDERERS = { book, chapter, journal, newspaper, thesis, video, social_media: social };

/**
 * Full MLA 9 reference-list entry.
 * @param {Object} citation - normalised citation
 * @param {{html?: boolean}} [options]
 * @returns {string}
 */
export function formatReference(citation, options = {}) {
  const html = options.html === true;
  const render = RENDERERS[citation.type] || website;
  return render(citation, html);
}

export default { formatInText, formatReference };
