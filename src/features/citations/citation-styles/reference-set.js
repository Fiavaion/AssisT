/**
 * The reference list a citation belongs to, and what belonging to it changes.
 *
 * A formatted citation is not a function of one record. Two works by the same author in the same
 * year are told apart by letters (2020a, 2020b) in APA 7, Harvard and Chicago 17, and by a short
 * title in MLA 9's in-text citation; the letters are assigned within the reference list of ONE
 * document, so the in-text citation and the list entry must be computed over the same set.
 * STYLE-RULES.md (2026-09-26) holds the verified rules.
 *
 * The set is always passed in by the caller. Nothing here reads a store: a bibliography or an
 * export uses exactly the citations being output, and a single card uses its collection
 * (`referenceSetFor` in index.js, keyed by `collectionOf`), so an essay's collection behaves as one
 * reference list.
 *
 * Pure functions over normalised citations: no DOM, no Chrome APIs.
 */

import { extractYear } from '../citation-model.js';
import { parseAuthor, initials, safe, LEADING_ARTICLE } from './shared.js';

/**
 * A title as the styles alphabetise it: lower case, leading quotation marks and an initial
 * A/An/The ignored.
 * @param {string} title
 * @returns {string}
 */
export function titleSortKey(title) {
  return safe(title)
    .trim()
    .replace(/^["'“”‘’«(\[]+/, '')
    .replace(LEADING_ARTICLE, '')
    .toLowerCase();
}

/**
 * Who a work is by, as a comparable key: each author's family name, initials and any suffix, in
 * the order given. "Smith, John" and "John Smith" and "Smith, J." are the same author; a
 * different list, or the same names in a different order, is not. '' when there is no author.
 * @param {Object} citation - normalised citation
 * @returns {string}
 */
export function authorKey(citation) {
  const authors = citation && Array.isArray(citation.authors) ? citation.authors : [];
  return authors
    .map(raw => {
      const { family, given, suffix } = parseAuthor(raw);
      return [family, initials(given), suffix].filter(Boolean).join(' ').toLowerCase();
    })
    .filter(Boolean)
    .join('|');
}

/** Stable last resort, so two identical titles still get the same letter every time. */
function byTitleThenId(a, b) {
  return (
    titleSortKey(a.title).localeCompare(titleSortKey(b.title)) ||
    safe(a.title).localeCompare(safe(b.title)) ||
    safe(a.id).localeCompare(safe(b.id))
  );
}

/**
 * The n-th year letter: a … z, then aa, ab … (a list with 27 works by one author in one year is
 * improbable, but it must not print "{").
 * @param {number} n - zero-based
 * @returns {string}
 */
function letterAt(n) {
  let out = '';
  let i = n;
  do {
    out = String.fromCharCode(97 + (i % 26)) + out;
    i = Math.floor(i / 26) - 1;
  } while (i >= 0);
  return out;
}

/**
 * Year letters for every citation in a list: same author list + same year (or both undated) and
 * more than one such work → a, b, c by title, the initial article ignored. Works with no author
 * are never lettered — their titles already tell them apart.
 * @param {Object[]} list - normalised citations
 * @returns {string[]} one letter (or '') per citation, in list order
 */
export function assignYearLetters(list) {
  const letters = list.map(() => '');
  const groups = new Map();
  list.forEach((citation, index) => {
    const who = authorKey(citation);
    if (!who) {
      return;
    }
    const key = `${who}\u0000${extractYear(citation.publicationDate)}`;
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(index);
  });
  for (const members of groups.values()) {
    if (members.length < 2) {
      continue;
    }
    members
      .slice()
      .sort((i, j) => byTitleThenId(list[i], list[j]))
      .forEach((index, n) => {
        letters[index] = letterAt(n);
      });
  }
  return letters;
}

/**
 * How many works in the list share each citation's author list (0 for an authorless work) — MLA 9
 * names the work in the text only when the author has more than one in the list.
 * @param {Object[]} list - normalised citations
 * @returns {number[]}
 */
export function sameAuthorCounts(list) {
  const keys = list.map(authorKey);
  const counts = new Map();
  for (const key of keys) {
    if (key) {
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return keys.map(key => (key ? counts.get(key) : 0));
}

/**
 * Reference-list order. Alphabetical by the author list (the title, initial article ignored, when
 * there is no author); then, except in MLA, earliest year first; then by title, which is also the
 * order the year letters follow.
 *
 * An undated work among one author's dated works: APA 7 puts "n.d." first (§9.46); Harvard and
 * Chicago, whose guides do not say, keep it after the dated ones.
 * @param {{byYear: boolean, undatedFirst?: boolean}} rules - byYear is false for MLA 9, which
 *   orders one author's works by title; undatedFirst is true for APA 7
 * @returns {(a: Object, b: Object) => number}
 */
export function compareEntries({ byYear, undatedFirst = false }) {
  const undated = undatedFirst ? '0000' : '9999';
  const lead = c => authorKey(c) || titleSortKey(c.title);
  const year = c => extractYear(c.publicationDate) || undated;
  return (a, b) =>
    lead(a).localeCompare(lead(b)) ||
    (byYear ? year(a).localeCompare(year(b)) : 0) ||
    byTitleThenId(a, b);
}

/**
 * A collection id as a comparable key; '' for an unfiled citation.
 * @param {Object} citation
 * @returns {string}
 */
export function collectionOf(citation) {
  const id = citation && citation.projectId;
  return id === undefined || id === null || id === '' ? '' : String(id);
}
