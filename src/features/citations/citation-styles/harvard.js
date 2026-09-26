/**
 * Harvard — Cite Them Right (13th edition) formatter.
 *
 * Receives an already-normalised citation (authors:string[], canonical type, extra.* journal
 * fields, siteName = container). Each exported function takes `(citation, { html })`; when
 * `html` is true, italicised parts are wrapped in <em> (for the in-popup preview), otherwise
 * plain text (for clipboard / .txt export).
 */

import {
  getYear,
  italic,
  dateParts,
  parseAuthor,
  initials,
  withSuffix,
  safe,
  isHttpUrl,
  formatLocator,
  bareDoi,
} from './shared.js';

/** Cite Them Right spells an undated source out in full: "(no date)", never "n.d.". */
const UNDATED = 'no date';

/** @param {Object} citation @returns {string} publication year, or "no date" */
function pubYear(citation) {
  return getYear(citation, UNDATED);
}

/**
 * Family + closed-up initials, Harvard style: "Smith, J.M." (single token kept verbatim,
 * a generational suffix trailing the initials: "King, M.L., Jr.").
 */
function authorName(raw) {
  const { family, given, suffix } = parseAuthor(raw);
  if (!family) {
    return '';
  }
  return withSuffix(given ? `${family}, ${initials(given)}` : family, suffix);
}

/** Reference-list author list: "A, B. and C, D." / "A, B., C, D. and E, F." */
function formatAuthors(authors) {
  const list = (authors || []).map(authorName).filter(Boolean);
  if (list.length === 0) {
    return 'Anon.';
  }
  if (list.length === 1) {
    return list[0];
  }
  if (list.length === 2) {
    return `${list[0]} and ${list[1]}`;
  }
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/** "24 November 2025" or '' when unparseable. */
function longDate(dateString) {
  const p = dateParts(dateString);
  return p ? `${p.day} ${p.monthLong} ${p.year}` : '';
}

/** "24 November" (newspapers) or '' when unparseable. */
function dayMonth(dateString) {
  const p = dateParts(dateString);
  return p ? `${p.day} ${p.monthLong}` : '';
}

/** " (Accessed: 24 November 2025)." or "" when no access date. */
function accessedClause(citation) {
  const accessed = longDate(citation.accessDate);
  return accessed ? ` (Accessed: ${accessed})` : '';
}

/**
 * " Available at: https://… (Accessed: …)." — the clause Cite Them Right closes an online source
 * with, and NOTHING when there is no link to give. A source saved without a URL used to print
 * "Available at:  (Accessed: 3 May 2026)." — an empty promise that the marker could follow a link
 * the student never had. Same isHttpUrl test the other three styles already apply.
 * @param {Object} citation
 * @returns {string}
 */
function availableClause(citation) {
  if (!isHttpUrl(citation.url)) {
    return '';
  }
  return ` Available at: ${safe(citation.url)}${accessedClause(citation)}.`;
}

function socialPlatform(url) {
  const u = safe(url).toLowerCase();
  if (u.includes('twitter.com') || u.includes('x.com')) {
    return 'Twitter/X';
  }
  if (u.includes('facebook.com')) {
    return 'Facebook';
  }
  if (u.includes('instagram.com')) {
    return 'Instagram';
  }
  if (u.includes('linkedin.com')) {
    return 'LinkedIn';
  }
  if (u.includes('tiktok.com')) {
    return 'TikTok';
  }
  return 'Social media';
}

/**
 * In-text citation: (Smith, 2023) / (Smith and Doe, 2023) / (Smith, Doe and Lee, 2023) /
 * (Smith et al., 2023) from four authors / (Anon., no date)
 * With a locator: (Smith, 2023, p. 24) — "p." single page, "pp." range (Cite Them Right).
 * @param {Object} citation
 * @param {{locator?: string}} [options] - locator = page/paragraph/timestamp of the quote
 * @returns {string}
 */
export function formatInText(citation, options = {}) {
  const year = pubYear(citation);
  const authors = citation.authors || [];
  const fam = i => parseAuthor(authors[i]).family || safe(authors[i]);
  const locator = formatLocator(options.locator, { pageLabels: true });
  const suffix = locator ? `, ${locator}` : '';

  if (authors.length === 0) {
    return `(Anon., ${year}${suffix})`;
  }
  if (authors.length === 1) {
    return `(${fam(0)}, ${year}${suffix})`;
  }
  if (authors.length === 2) {
    return `(${fam(0)} and ${fam(1)}, ${year}${suffix})`;
  }
  // Cite Them Right names up to three authors in the text, and shortens to et al. from four.
  if (authors.length === 3) {
    return `(${fam(0)}, ${fam(1)} and ${fam(2)}, ${year}${suffix})`;
  }
  return `(${fam(0)} et al., ${year}${suffix})`;
}

/**
 * Per-type renderer map. Canonical types not listed (website/pdf/other) fall back to `website`,
 * so adding a citation type needs an entry here only when it formats differently.
 */
const RENDERERS = { book, chapter, journal, newspaper, thesis, video, social_media: social };

/**
 * Full reference-list entry.
 * @param {Object} citation - normalised citation
 * @param {{html?: boolean}} [options]
 * @returns {string}
 */
export function formatReference(citation, options = {}) {
  const html = options.html === true;
  const render = RENDERERS[citation.type] || website;
  return render(citation, html);
}

function website(c, html) {
  const authors = formatAuthors(c.authors);
  const year = pubYear(c);
  const title = italic(c.title, html);
  return `${authors} (${year}) ${title}.${availableClause(c)}`;
}

function book(c, html) {
  const authors = formatAuthors(c.authors);
  const year = pubYear(c);
  let ref = `${authors} (${year}) ${italic(c.title, html)}.`;
  if (c.extra && c.extra.edition) {
    ref += ` ${c.extra.edition} edn.`;
  }
  const place = c.extra && c.extra.place ? `${c.extra.place}: ` : '';
  const publisher = safe(c.publisher) || 'Publisher unknown';
  ref += ` ${place}${publisher}.`;
  return ref;
}

/**
 * Editors of a containing book: "Smith, A. (ed.)" / "Smith, A. and Jones, B. (eds.)".
 * Empty when no editors are recorded, so the caller drops the whole clause.
 * @param {string[]} editors
 * @returns {string}
 */
function editorClause(editors) {
  const list = (editors || []).map(authorName).filter(Boolean);
  if (list.length === 0) {
    return '';
  }
  let joined;
  if (list.length === 1) {
    joined = list[0];
  } else if (list.length === 2) {
    joined = `${list[0]} and ${list[1]}`;
  } else {
    joined = `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  }
  return `${joined} (${list.length === 1 ? 'ed.' : 'eds.'})`;
}

/**
 * Chapter in an edited book:
 * Author, A. (Year) 'Chapter title', in Editor, E. (ed.) Book title. Edition. Place: Publisher,
 * pp. x-y.
 */
function chapter(c, html) {
  const ex = c.extra || {};
  const editors = editorClause(ex.editors);
  const bookTitle = safe(c.siteName) || 'Book title unknown';

  let ref = `${formatAuthors(c.authors)} (${pubYear(c)}) '${safe(c.title)}', in `;
  if (editors) {
    ref += `${editors} `;
  }
  ref += `${italic(bookTitle, html)}.`;
  if (ex.edition) {
    ref += ` ${safe(ex.edition)} edn.`;
  }
  const place = ex.place ? `${safe(ex.place)}: ` : '';
  ref += ` ${place}${safe(c.publisher) || 'Publisher unknown'}`;
  if (ex.pages) {
    ref += `, pp. ${safe(ex.pages)}`;
  }
  return `${ref}.`;
}

/**
 * Thesis or dissertation: Author, A. (Year) Title. PhD thesis. Institution.
 * The degree is printed as the student recorded it ("PhD thesis", "MA dissertation"), which is
 * what Cite Them Right asks for; an unrecorded degree degrades to the neutral "Thesis".
 * A thesis read online closes with the same "Available at: … (Accessed: …)" clause as any other
 * online source, so the marker can follow the link.
 */
function thesis(c, html) {
  const ex = c.extra || {};
  let ref = `${formatAuthors(c.authors)} (${pubYear(c)}) ${italic(c.title, html)}.`;
  ref += ` ${safe(ex.thesisType) || 'Thesis'}.`;
  const institution = safe(ex.institution) || safe(c.publisher);
  if (institution) {
    ref += ` ${institution}.`;
  }
  const available = availableClause(c);
  const doi = bareDoi(c.doi);
  if (available) {
    ref += available;
  } else if (doi) {
    ref += ` doi: ${doi}.`;
  }
  return ref;
}

function journal(c, html) {
  const authors = formatAuthors(c.authors);
  const year = pubYear(c);
  const journalName = safe(c.siteName) || 'Journal name unknown';
  const volume = safe(c.extra && c.extra.volume);
  const issue = safe(c.extra && c.extra.issue);
  const pages = safe(c.extra && c.extra.pages);

  let ref = `${authors} (${year}) '${safe(c.title)}', ${italic(journalName, html)}`;
  if (volume) {
    ref += `, ${volume}`;
    if (issue) {
      ref += `(${issue})`;
    }
  }
  if (pages) {
    ref += `, pp. ${pages}`;
  }
  ref += '.';
  const doi = bareDoi(c.doi);
  if (doi) {
    ref += ` doi: ${doi}.`;
  }
  return ref;
}

function newspaper(c, html) {
  const authors = formatAuthors(c.authors);
  const year = pubYear(c);
  const paper = safe(c.siteName) || 'Newspaper name unknown';
  const date = dayMonth(c.publicationDate);
  const pages = formatLocator(c.extra && c.extra.pages, { pageLabels: true });
  let ref = `${authors} (${year}) '${safe(c.title)}', ${italic(paper, html)}`;
  if (date) {
    ref += `, ${date}`;
  }
  if (pages) {
    ref += `, ${pages}`;
  }
  ref += `.${availableClause(c)}`;
  return ref;
}

function video(c, html) {
  const authors = formatAuthors(c.authors);
  const year = pubYear(c);
  return `${authors} (${year}) ${italic(c.title, html)} [Video].${availableClause(c)}`;
}

function social(c, html) {
  const authors = formatAuthors(c.authors);
  const year = pubYear(c);
  const text = safe(c.title);
  const snippet = text.length > 40 ? `${text.substring(0, 40)}…` : text;
  const platform = socialPlatform(c.url);
  return `${authors} (${year}) ${italic(snippet, html)} [${platform}].${availableClause(c)}`;
}

export default { formatInText, formatReference };
