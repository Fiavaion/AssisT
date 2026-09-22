/**
 * "Is this right?" reassurance engine.
 *
 * A fully DETERMINISTIC verdict on a citation's completeness and plausibility — it runs with AI
 * off (FERPA/offline) and never calls a network or a model. It returns an overall green / amber /
 * red level plus plain-English, anxiety-reducing reasons (no error codes, no colour-only meaning).
 * AI may later phrase a softer suggestion for amber edge cases, but the verdict here stands alone.
 *
 * Philosophy: only flag genuine problems. We do NOT nag about "Given Family" vs "Family, Given" —
 * the formatters handle both — because a false alarm raises anxiety, the opposite of the goal.
 */

import { normalizeCitation } from './citation-types.js';
import { extractYear } from './citation-model.js';

export const LEVELS = Object.freeze({ GREEN: 'green', AMBER: 'amber', RED: 'red' });

/**
 * The field each reason concerns, so a UI can deep-link a "Fix this" action to the right
 * capture/edit step without parsing the prose message. `none` is the positive (green) verdict.
 * @enum {string}
 */
export const FIELDS = Object.freeze({
  TITLE: 'title',
  AUTHOR: 'author',
  YEAR: 'year',
  LINK: 'link',
  CONTAINER: 'container',
  NONE: 'none',
});

const RANK = { green: 0, amber: 1, red: 2 };

/** Earliest plausible publication year (printing press era) — guards against typos like "21". */
const MIN_YEAR = 1450;

/** An author entry that looks like noise rather than a name (digits, contact info, a sentence). */
function looksMalformed(author) {
  const a = String(author || '').trim();
  if (!a) {
    return true;
  }
  if (/[@]|https?:\/\//i.test(a)) {
    return true;
  }
  if (/\d/.test(a)) {
    return true;
  }
  if (a.split(/\s+/).length >= 4) {
    return true;
  }
  return false;
}

/**
 * Assess a citation. Pure and synchronous.
 * @param {Object} citation - raw or normalised citation
 * @returns {{ level: string, reasons: Array<{level: string, message: string}> }}
 */
export function assessCitation(citation) {
  const c = normalizeCitation(citation) || {};
  const issues = [];
  const add = (level, field, message) => issues.push({ level, field, message });

  // Title — the one truly required field.
  if (!c.title || !c.title.trim()) {
    add(LEVELS.RED, FIELDS.TITLE, 'Missing the title.');
  }

  // Authors.
  const authors = Array.isArray(c.authors) ? c.authors : [];
  if (authors.length === 0 || authors.every(a => /^anon/i.test(String(a).trim()))) {
    add(LEVELS.AMBER, FIELDS.AUTHOR, 'No author listed — it will read as “Anon.”.');
  } else {
    const bad = authors.find(looksMalformed);
    if (bad) {
      add(
        LEVELS.AMBER,
        FIELDS.AUTHOR,
        `An author entry looks off: “${bad}”. Check it’s just a name.`
      );
    }
  }

  // Year. A non-empty date we can't read a 4-digit year from is a silent-error trap: the styles
  // print "(no date)" for it, so "21" would reach the reference list as undated without a word.
  const pubRaw = String(c.publicationDate || '').trim();
  const pubYear = extractYear(pubRaw);
  if (pubRaw && !pubYear) {
    add(LEVELS.AMBER, FIELDS.YEAR, `Couldn’t read a year from the date “${pubRaw}”.`);
  }
  // The PUBLICATION year only. The access date used to stand in for it, so a source with no date
  // was told "looks complete" while every style printed it "(no date)" / "n.d." — the one warning
  // the student needed, withheld by the one field that is always filled in.
  const year = Number(pubYear);
  const nextYear = new Date().getFullYear() + 1;
  if (!year) {
    add(LEVELS.AMBER, FIELDS.YEAR, 'No publication year — add one if you can find it.');
  } else if (year < MIN_YEAR || year > nextYear) {
    add(LEVELS.RED, FIELDS.YEAR, `The year ${year} looks wrong.`);
  }

  // Locatability — a reader needs a way to find the source.
  if (!String(c.doi || '').trim() && !String(c.url || '').trim()) {
    add(LEVELS.AMBER, FIELDS.LINK, 'No link or DOI, so the source can’t be located.');
  }

  // Journal articles need a container title.
  if (c.type === 'journal' && !String(c.siteName || '').trim()) {
    add(LEVELS.AMBER, FIELDS.CONTAINER, 'No journal name for this article.');
  }

  if (issues.length === 0) {
    return {
      level: LEVELS.GREEN,
      reasons: [
        {
          level: LEVELS.GREEN,
          field: FIELDS.NONE,
          message: 'Looks complete — title, author and year are all there.',
        },
      ],
    };
  }

  const level = issues.reduce(
    (worst, i) => (RANK[i.level] > RANK[worst] ? i.level : worst),
    LEVELS.GREEN
  );
  return { level, reasons: issues };
}

export default { LEVELS, FIELDS, assessCitation };
