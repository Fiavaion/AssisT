/**
 * Citation style registry.
 *
 * Single entry point for multi-style formatting. Normalises the citation once (so every style
 * module can assume a clean shape), works out what the citation's reference list changes about it
 * (see reference-set.js), then delegates to the requested style.
 *
 * Public API:
 *   formatReference(citation, style, options)     -> reference-list entry
 *   formatInText(citation, style, options)        -> in-text citation
 *   formatBibliography(citations, style, options) -> the ordered, joined reference list
 *   referenceSetFor(citation, pool)               -> the set a single citation is formatted in
 *   STYLES / DEFAULT_STYLE                         -> for the style-picker UI
 *
 * `options.set` is the reference list the citation belongs to — for a single card, its collection
 * (`referenceSetFor`). It decides the year letters (2020a) in APA, Harvard and Chicago and the
 * short title in MLA's in-text citation. It is always passed explicitly; without one the citation
 * is formatted as the only entry in its list, so it never gains a letter. A bibliography's set is
 * the citations it is given, so an in-text citation formatted against that same set always
 * carries the letter its list entry does.
 *
 * `options.html === true` wraps italic parts in <em> and escapes everything else, so the output is
 * safe to set as HTML whatever the record carries; default plain text.
 */

import { normalizeCitation } from '../citation-types.js';
import { extractYear } from '../citation-model.js';
import { toReferenceHtml, stripItalicMarkers } from './shared.js';
import {
  assignYearLetters,
  sameAuthorCounts,
  authorKey,
  compareEntries,
  collectionOf,
} from './reference-set.js';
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

/** MLA 9 names the work instead of lettering the year; the three author-date styles letter. */
const MLA = 'mla9';

/** @returns {string} a known style id — unknown ids fall back to the default */
function styleId(style) {
  return FORMATTERS[style] ? style : DEFAULT_STYLE;
}

/**
 * What membership of the list changes about each citation, aligned with the list.
 * @param {string} id - style id
 * @param {Object[]} list - normalised citations
 * @returns {Array<{letter: string, namesWork: boolean}>}
 */
function listMarks(id, list) {
  if (id === MLA) {
    return sameAuthorCounts(list).map(count => ({ letter: '', namesWork: count > 1 }));
  }
  return assignYearLetters(list).map(letter => ({ letter, namesWork: false }));
}

/** @returns {Object} the citation normalised; anything that is not an object formats as empty */
function asCitation(citation) {
  return normalizeCitation(citation && typeof citation === 'object' ? citation : {});
}

/**
 * What a set member contributes to another citation's marks, worked out once per record object: a
 * library card formats itself against its whole collection on every render, so re-normalising
 * every member for every card was quadratic (half a minute for 500 cards). Records are replaced,
 * never changed in place (the store builds new objects on every refresh), so an object's facts
 * cannot go stale.
 * @type {WeakMap<Object, {citation: Object, who: string, year: string}>}
 */
const MEMBER_FACTS = new WeakMap();

/** @param {Object} raw - a set member @returns {{citation: Object, who: string, year: string}} */
function factsOf(raw) {
  let facts = MEMBER_FACTS.get(raw);
  if (!facts) {
    const citation = normalizeCitation(raw);
    facts = { citation, who: authorKey(citation), year: extractYear(citation.publicationDate) };
    MEMBER_FACTS.set(raw, facts);
  }
  return facts;
}

/**
 * The marks one citation carries in its set. Only works by the same author list can change them,
 * so only those are compared: the target's own copy in the set is replaced by the one being
 * formatted (a wizard draft carries edits the stored copy has not seen yet), and a citation not in
 * the set counts as a member of it.
 * @param {string} id - style id
 * @param {Object} target - the normalised citation being formatted
 * @param {Object} raw - the citation as the caller passed it
 * @param {Object[]} [set]
 * @returns {{letter: string, namesWork: boolean}}
 */
function marksInSet(id, target, raw, set) {
  const who = authorKey(target);
  if (!who) {
    return { letter: '', namesWork: false };
  }
  const hasId = target.id !== undefined && target.id !== null && target.id !== '';
  const targetId = hasId ? String(target.id) : null;
  // normalizeCitation keeps a record's id as it is, so the raw id is the one to compare.
  const isTarget = member => (hasId ? String(member.id) === targetId : member === raw);
  const year = extractYear(target.publicationDate);
  const peers = [target];
  for (const member of byAuthor(set).get(who) || []) {
    const facts = factsOf(member);
    if (!isTarget(member) && (id === MLA || facts.year === year)) {
      peers.push(facts.citation);
    }
  }
  return listMarks(id, peers)[0];
}

/**
 * A set's members grouped by author list, built once per set array. Every card in a collection is
 * handed the same array for a render (referenceSetFor caches it per pool), so each card looks up
 * its own author's works instead of scanning the collection. Sets are read as they stand: the store
 * and the pages build a new array whenever the library changes, and none is edited in place.
 * @type {WeakMap<Object[], Map<string, Object[]>>}
 */
const SET_INDEX = new WeakMap();

/** @param {Object[]} [set] @returns {Map<string, Object[]>} author key → members */
function byAuthor(set) {
  if (!Array.isArray(set)) {
    return new Map();
  }
  let index = SET_INDEX.get(set);
  if (!index) {
    index = new Map();
    for (const member of set) {
      if (member && typeof member === 'object') {
        const { who } = factsOf(member);
        if (who) {
          if (!index.has(who)) {
            index.set(who, []);
          }
          index.get(who).push(member);
        }
      }
    }
    SET_INDEX.set(set, index);
  }
  return index;
}

/**
 * The citation as a style module receives it: its list marks attached as `listMarks`, always
 * overwriting anything a stored record might carry under that name.
 * @param {Object} citation - normalised citation
 * @param {Object} marks
 * @returns {Object}
 */
function withMarks(citation, marks) {
  return { ...citation, listMarks: marks };
}

/**
 * Render one reference through a style module, and — in HTML mode — do the escaping here rather
 * than trust every sink in four style modules with metadata that may have been scraped off a page.
 * The style marks its italics; the record's own markers are stripped first so only the style can
 * open one; the finished string is escaped and the markers become <em> last.
 * @param {Object} formatter - a style module
 * @param {Object} citation - normalised citation
 * @param {Object} marks - its list marks
 * @param {{html?: boolean}} options
 * @returns {string}
 */
function renderReference(formatter, citation, marks, options) {
  if (options.html !== true) {
    return formatter.formatReference(withMarks(citation, marks), options);
  }
  return toReferenceHtml(
    formatter.formatReference(withMarks(stripItalicMarkers(citation), marks), options)
  );
}

/**
 * The set a single citation is formatted in: its collection, or every unfiled citation when it
 * has none. Callers pass the pool they hold (the store's citations, the popup's list).
 * @param {Object} citation
 * @param {Object[]} pool
 * @returns {Object[]}
 */
export function referenceSetFor(citation, pool) {
  if (!Array.isArray(pool)) {
    return [];
  }
  let byCollection = POOL_INDEX.get(pool);
  if (!byCollection) {
    byCollection = new Map();
    for (const member of pool) {
      // Removed (trashed) citations are in nobody's reference list.
      if (member && typeof member === 'object' && !member.deletedAt) {
        const home = collectionOf(member);
        if (!byCollection.has(home)) {
          byCollection.set(home, []);
        }
        byCollection.get(home).push(member);
      }
    }
    POOL_INDEX.set(pool, byCollection);
  }
  return byCollection.get(collectionOf(citation)) || [];
}

/**
 * A pool's members grouped by collection, built once per pool array, so a list of cards finds each
 * card's set without scanning the library once per card. The set returned is shared: read it, never
 * change it. Pools are read as they stand (see SET_INDEX).
 * @type {WeakMap<Object[], Map<string, Object[]>>}
 */
const POOL_INDEX = new WeakMap();

/**
 * @param {Object} citation
 * @param {string} [style]
 * @param {{html?: boolean, set?: Object[]}} [options]
 * @returns {string}
 */
export function formatReference(citation, style = DEFAULT_STYLE, options = {}) {
  const id = styleId(style);
  const target = asCitation(citation);
  return renderReference(
    FORMATTERS[id],
    target,
    marksInSet(id, target, citation, options.set),
    options
  );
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
 * `options.set` is the reference list, as for formatReference.
 *
 * @param {Object} citation
 * @param {string} [style]
 * @param {{locator?: string, set?: Object[]}} [options]
 * @returns {string}
 */
export function formatInText(citation, style = DEFAULT_STYLE, options = {}) {
  const id = styleId(style);
  const target = asCitation(citation);
  const marks = marksInSet(id, target, citation, options.set);
  return FORMATTERS[id].formatInText(withMarks(target, marks), options);
}

/**
 * The reference list of exactly these citations, in the style's order, joined by blank lines.
 * In MLA 9 the second and later works by the same author open with "---.".
 * @param {Array<Object>} citations
 * @param {string} [style]
 * @param {{html?: boolean}} [options]
 * @returns {string}
 */
export function formatBibliography(citations, style = DEFAULT_STYLE, options = {}) {
  const id = styleId(style);
  const list = (citations || []).filter(c => c && typeof c === 'object').map(normalizeCitation);
  const marks = listMarks(id, list);
  const compare = compareEntries({ byYear: id !== MLA, undatedFirst: id === 'apa7' });
  const order = list.map((_, i) => i).sort((i, j) => compare(list[i], list[j]));
  return order
    .map((i, position) => {
      const previous = position > 0 ? list[order[position - 1]] : null;
      const who = authorKey(list[i]);
      const repeatsAuthor = id === MLA && !!who && !!previous && authorKey(previous) === who;
      return renderReference(FORMATTERS[id], list[i], { ...marks[i], repeatsAuthor }, options);
    })
    .join('\n\n');
}

export default {
  STYLES,
  DEFAULT_STYLE,
  formatReference,
  formatInText,
  formatBibliography,
  referenceSetFor,
};
