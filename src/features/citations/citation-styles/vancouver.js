/**
 * Vancouver (ICMJE / NLM "Citing Medicine") numeric style formatter.
 *
 * Receives an already-normalised citation (authors:string[], canonical type, extra.* journal
 * fields, siteName = container). Each exported function takes `(citation, options)`; when
 * `options.html` is true, italicised parts are wrapped in <em> (for the in-popup preview),
 * otherwise plain text (for clipboard / .txt export). Mirrors the harvard/apa7/mla9/chicago17
 * module contract exactly — no new architecture.
 *
 * Vancouver is a NUMERIC style: the in-text marker is the reference's position in a numbered
 * bibliography (assigned by the caller — this module has no idea what number a citation is,
 * it only renders the number it's given), not author/year data.
 *
 * DOCUMENTED DEVIATIONS (the author-date engine can't express true Vancouver typography):
 *  - Marker form: real Vancouver output is a SUPERSCRIPT number or a bracketed "[1]" inline in
 *    running text. This engine emits plain strings with no run-level formatting, so per the task
 *    brief we render the well-formed parenthetical "(1)" form — NLM's own "Citing Medicine"
 *    examples show both bracket and parenthetical forms as acceptable, so this is a documented
 *    choice, not an error. `formatInText(citation, { number, locator })` needs `options.number`;
 *    without one it degrades to `(?)` rather than throwing or inventing a number.
 *  - Reference-list numbering: `formatReference(citation, { number })` prefixes "N. " when a
 *    number is supplied. Vancouver bibliographies are ordered by CITATION order, not
 *    alphabetically — the shared `formatBibliography` in index.js sorts alphabetically, so a
 *    caller wiring Vancouver into the registry must supply citation-order numbers itself; that
 *    orchestration is out of scope here (this file is not registered anywhere).
 *  - Journal abbreviation: real Vancouver uses NLM's official journal-abbreviation list (e.g.
 *    "N Engl J Med"). This module has no abbreviation database, so `siteName` is passed through
 *    AS-IS — already abbreviated or not — exactly as the task brief instructs.
 *  - Title sentence-casing: implemented as a lightweight heuristic (`sentenceCase`) — capitalise
 *    the first word and the first word after a sentence-ending ".", ":", "!" or "?"; lower-case
 *    everything else; leave existing ALL-CAPS tokens (2+ letters) untouched as likely acronyms
 *    (DNA, WCAG, …). This is not proper-noun-aware sentence casing (no proper-noun dictionary
 *    exists in this codebase) — a documented simplification that never throws.
 *  - Italics: strict NLM/Vancouver print output never italicises anything. This module still
 *    threads `options.html` through to `italic()` for book/website/video/social titles (never
 *    journal-article titles, matching real NLM practice) so the in-popup HTML preview keeps the
 *    same "this is a title" visual cue the other three styles already use. Cosmetic-only
 *    deviation from the print standard.
 */

import {
  getYear,
  italic,
  dateParts,
  parseAuthor,
  safe,
  isHttpUrl,
  formatLocator,
} from './shared.js';

/**
 * Build bare initials with no periods and no spaces, Vancouver style: "AB" from "Alan Brian".
 * @param {string} given
 * @returns {string}
 */
function vancouverInitials(given) {
  return safe(given)
    .split(/[\s.]+/)
    .filter(Boolean)
    .map(p => p.charAt(0).toUpperCase())
    .join('');
}

/**
 * Family name + closed-up initials, Vancouver style: "Smith AB" (single token kept verbatim,
 * e.g. an organisation author).
 * @param {string} raw
 * @returns {string}
 */
function authorName(raw) {
  const { family, given } = parseAuthor(raw);
  if (!family) {
    return '';
  }
  const ini = vancouverInitials(given);
  return ini ? `${family} ${ini}` : family;
}

/**
 * Reference-list author block (ICMJE): comma-separated, no "and" before the last name.
 * Lists up to 6 authors in full; 7+ lists the first 6 followed by "et al."
 * No authors → "[Anonymous]." (NLM convention for author-less works).
 * @param {string[]} authors
 * @returns {string}
 */
function formatAuthors(authors) {
  const list = (authors || []).map(authorName).filter(Boolean);
  if (list.length === 0) {
    return '[Anonymous].';
  }
  if (list.length > 6) {
    return `${list.slice(0, 6).join(', ')}, et al.`;
  }
  return `${list.join(', ')}.`;
}

/**
 * Lightweight sentence-case heuristic: capitalise the first word and the first word after a
 * sentence-ending ".", ":", "!" or "?"; lower-case everything else; leave existing ALL-CAPS
 * tokens (2+ letters) alone as likely acronyms. See file header for the documented limits.
 * @param {string} text
 * @returns {string}
 */
function sentenceCase(text) {
  const value = safe(text).trim();
  if (!value) {
    return '';
  }
  return value.replace(/\S+/g, (word, offset) => {
    const letters = word.replace(/[^A-Za-z]/g, '');
    if (letters.length >= 2 && letters === letters.toUpperCase()) {
      return word;
    }
    const isSentenceStart = offset === 0 || /[.:!?]\s*$/.test(value.slice(0, offset));
    if (isSentenceStart) {
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    }
    return word.toLowerCase();
  });
}

/**
 * Ensure text ends with sentence punctuation, without doubling it up.
 * @param {string} text
 * @returns {string}
 */
function terminate(text) {
  const t = safe(text).trim();
  if (!t) {
    return '';
  }
  return /[.!?…]$/.test(t) ? t : `${t}.`;
}

/** "[cited 2020 Jan 5]" or '' when no access date (NLM's dated-access clause). */
function citedClause(citation) {
  const p = dateParts(citation.accessDate);
  return p ? ` [cited ${p.year} ${p.monthShort} ${p.day}]` : '';
}

/**
 * Coerce a reference/marker number to a positive integer, or null when not well-formed.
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
 * Vancouver in-text marker: "(1)" — see file header for the superscript/bracket deviation.
 * With a locator: "(1, p. 24)".
 * @param {Object} citation - unused for the marker itself (numeric style); accepted for
 *   contract parity with the other three style modules.
 * @param {{number?: number|string, locator?: string}} [options] - number = this reference's
 *   position in the numbered bibliography (assigned by the caller); locator = page/paragraph.
 * @returns {string}
 */
export function formatInText(citation, options = {}) {
  const number = normaliseNumber(options.number);
  const marker = number !== null ? String(number) : '?';
  const locator = formatLocator(options.locator, { pageLabels: true });
  const suffix = locator ? `, ${locator}` : '';
  return `(${marker}${suffix})`;
}

/**
 * Per-type renderer map. Canonical types not listed (website/pdf/other) fall back to `website`,
 * so adding a citation type needs an entry here only when it formats differently.
 */
const RENDERERS = { book, journal, newspaper, video, social_media: social };

/**
 * Full numbered reference-list entry: "1. Smith AB, Doe CD. Title. Journal. Year;Vol(Issue):Pages."
 * `options.number`, when given, prefixes "N. "; when absent the bare entry is returned (see file
 * header — citation-order numbering is the orchestrator's job, not this module's).
 * @param {Object} citation - normalised citation
 * @param {{html?: boolean, number?: number|string}} [options]
 * @returns {string}
 */
export function formatReference(citation, options = {}) {
  const html = options.html === true;
  const render = RENDERERS[citation.type] || website;
  const body = render(citation, html);
  const number = normaliseNumber(options.number);
  return number !== null ? `${number}. ${body}` : body;
}

function website(c, html) {
  const authors = formatAuthors(c.authors);
  // No period before the medium designator — "Title [Internet]." not "Title. [Internet]."
  const title = italic(sentenceCase(c.title), html);
  const year = getYear(c);
  const site = safe(c.siteName);
  const cited = citedClause(c);
  const url = safe(c.url);

  let ref = `${authors} ${title} [Internet].`;
  if (site) {
    ref += ` ${site};`;
  }
  ref += ` ${terminate(`${year}${cited}`)}`;
  if (isHttpUrl(url)) {
    ref += ` Available from: ${url}`;
  }
  return ref;
}

function book(c, html) {
  const authors = formatAuthors(c.authors);
  const title = italic(terminate(sentenceCase(c.title)), html);
  const year = getYear(c);
  const ex = c.extra || {};
  const edition = ex.edition ? `${safe(ex.edition)} ed.` : '';
  const place = safe(ex.place);
  const publisher = safe(c.publisher) || 'Publisher unknown';
  const placePublisher = place ? `${place}: ${publisher}` : publisher;
  const parts = [`${authors} ${title}`, edition, `${placePublisher}; ${terminate(year)}`].filter(
    Boolean
  );
  return parts.join(' ');
}

// Journal-article titles are never italicised (real NLM/Vancouver practice) — `html` is
// intentionally unused, kept only for a uniform `render(c, html)` call signature across RENDERERS.
function journal(c, _html) {
  const authors = formatAuthors(c.authors);
  const title = terminate(sentenceCase(c.title));
  const journalName = safe(c.siteName) || 'Journal name unknown';
  const year = getYear(c);
  const ex = c.extra || {};
  const volume = safe(ex.volume);
  const issue = safe(ex.issue);
  const pages = safe(ex.pages);

  let ref = `${authors} ${title} ${journalName}.`;
  if (volume || pages) {
    ref += ` ${year};${volume}`;
    if (issue) {
      ref += `(${issue})`;
    }
    if (pages) {
      ref += `:${pages}`;
    }
    ref += '.';
  } else {
    ref += ` ${terminate(year)}`;
  }
  if (c.doi) {
    ref += ` doi:${safe(c.doi).replace(/^https?:\/\/doi\.org\//i, '')}.`;
  }
  return ref;
}

function newspaper(c, html) {
  const authors = formatAuthors(c.authors);
  const title = terminate(sentenceCase(c.title));
  const paper = safe(c.siteName) || 'Newspaper name unknown';
  const p = dateParts(c.publicationDate);
  const dateStr = p ? `${p.year} ${p.monthShort} ${p.day}` : getYear(c);
  const body = terminate(`${authors} ${title} ${italic(paper, html)}. ${dateStr}`);
  return isHttpUrl(c.url) ? `${body} Available from: ${safe(c.url)}` : body;
}

function video(c, html) {
  const authors = formatAuthors(c.authors);
  // No period before the medium designator — "Title [Video]." not "Title. [Video]."
  const title = italic(sentenceCase(c.title), html);
  const year = getYear(c);
  let ref = `${authors} ${title} [Video]. ${terminate(year)}`;
  if (isHttpUrl(c.url)) {
    ref += ` Available from: ${safe(c.url)}`;
  }
  return ref;
}

function social(c, html) {
  const authors = formatAuthors(c.authors);
  const text = safe(c.title);
  const snippet = text.length > 40 ? `${text.substring(0, 40)}…` : text;
  const title = italic(snippet, html);
  const year = getYear(c);
  const platform = safe(c.siteName) || 'Social media';

  let ref = `${authors} ${title} [Internet]. ${platform}; ${terminate(year)}`;
  if (isHttpUrl(c.url)) {
    ref += ` Available from: ${safe(c.url)}`;
  }
  return ref;
}

export default { formatInText, formatReference };
