/**
 * Reference check — deterministic, offline in-text ↔ reference-list mismatch checker.
 *
 * In-text/reference-list mismatches are one of the most common mark-loss mechanisms in
 * student essays. This module cross-checks the citations written in an essay against the
 * student's saved citation library and reports, as data:
 *   - citedAndListed  — in-text citations with a matching library record (the good news)
 *   - citedNotListed  — in-text citations with no matching record (with a gentle suggestion
 *                       when a record differs only by year or by a one-keystroke spelling)
 *   - listedNotCited  — library records never cited in the text
 *
 * Pure module: no DOM, no chrome APIs, no network, no AI. Author parsing and year
 * resolution intentionally REUSE the formatter's own helpers (parseAuthor / getYear from
 * citation-styles/shared.js) so the checker agrees with what the formatter renders.
 *
 * DESIGN STANCE — reassurance, not policing. False alarms cause anxiety (the product's
 * anti-goal), so every ambiguity resolves toward NOT flagging:
 *   - Parentheticals with no plausible year ("(for example)", "(UK)") are ignored.
 *   - URLs in parentheses and years in prose ("In 2023 the study…") are never citations.
 *   - Year RANGES ("(1939-1945)", "Beethoven (1770–1827)") read as event/lifespan dates,
 *     not citations, and are ignored.
 *   - MLA bare "(Family 24)" is ambiguous with maths/ratios, so it is recognised ONLY when
 *     the family already exists in the library (the knownFamilies gate).
 *   - The inner (original) source of a secondary citation "(X, 1978, cited in Y, 2016)" is
 *     reported with `secondary: true` but is NEVER flagged as missing — style guides put
 *     only the outer source in the reference list.
 *   - A library record with no parseable author matches nothing (never guess) AND is never
 *     flagged as un-cited (we cannot verify it, so we stay silent).
 *   - A record used as a suggestion (year-mismatch / near-spelling) is not ALSO reported
 *     as never-cited: one problem, one message.
 *
 * MATCHING RULES (locked):
 *   - Case-insensitive first-author family + year. "et al." ignores the rest; a multi-author
 *     in-text cite matches on its FIRST family only.
 *   - "2023a" matches a record year 2023. Every undated marker a style prints — "n.d." and
 *     Harvard's "no date" — matches a record with no publication date, mirroring the formatter:
 *     the access date is never read as a publication year, so a record saved but never dated is
 *     the one an "(Author, no date)" citation points at.
 *   - Particle tolerance: "van der Berg" matches a record whose parsed family is "Berg" and
 *     vice versa (word-suffix match), because parseAuthor derives different families from
 *     "van der Berg, Anna" vs "Anna van der Berg".
 *   - Spelling suggestions use Damerau-Levenshtein distance 1, families >= 4 chars only
 *     (short names would produce noisy suggestions).
 *
 * KNOWN LIMITATIONS (v1, documented deliberately):
 *   - Footnote styles (Chicago notes-bibliography, OSCOLA) and numeric styles
 *     (Vancouver, IEEE "[12]") are OUT of scope.
 *   - Title-only / anonymous in-text forms — ("Title of work", 2020) — are not recognised.
 *   - Capitalised non-name phrases directly before a year can be over-extracted
 *     ("The Second World War, 1939"); rare in practice and bounded by the year requirement.
 *   - Only one "cited in" chain per citation segment is handled.
 */

import { normalizeCitation } from './citation-types.js';
import { parseAuthor, getYear } from './citation-styles/shared.js';

/** Lowercase surname particles that may precede the capitalised family word. */
const PARTICLES = new Set([
  'van',
  'von',
  'der',
  'den',
  'de',
  'la',
  'le',
  'du',
  'da',
  'di',
  'del',
  'della',
  'dos',
  'das',
  'ter',
  'ten',
  'te',
  'af',
  'av',
  'el',
  'al',
  'bin',
  'ibn',
  'y',
]);

/**
 * How a style spells an undated source: "n.d" / "n.d." (APA, MLA, Chicago) and "no date"
 * (Harvard — Cite Them Right, the default style). Written as character classes rather than an
 * `i` flag because the patterns these join also carry `\p{Lu}`, which case-insensitive matching
 * would stop distinguishing from a lowercase word.
 */
const UNDATED_SRC = String.raw`[nN]\.[dD]\.?|[nN][oO]\s+[dD][aA][tT][eE]`;

/** Plausible citation year (1400s–2000s), optional disambiguating letter, or an undated marker. */
const YEAR_SRC = String.raw`(?:1[4-9]\d{2}|20\d{2})[a-z]?|${UNDATED_SRC}`;

/** A capitalised name word: "Smith", "Ó", "Súilleabháin", "O'Neill", "Smith-Jones", "J.". */
const WORD_SRC = String.raw`[\p{Lu}][\p{L}'’.-]*`;
/** Lowercase-apostrophe name forms: "d'Souza", "l'Estrange". */
const APOS_SRC = String.raw`[dDlLoO]['’][\p{Lu}][\p{L}'’.-]*`;
const PART_SRC = `(?:${[...PARTICLES].join('|')})`;
const FAMWORD_SRC = `(?:${WORD_SRC}|${APOS_SRC}|${PART_SRC})`;
/** A family name: 1–4 words of capitalised words and/or particles. */
const FAM_SRC = `${FAMWORD_SRC}(?: ${FAMWORD_SRC}){0,3}`;

/**
 * Narrative citations: "Smith (2023)", "Smith et al. (2023)", "Smith and Doe (2023)".
 * The leading lookbehind stops a particle matching the tail of a word ("whi-le van…");
 * the negative lookahead after the year rejects date ranges ("(1770–1827)" lifespans).
 */
const NARRATIVE_RE = new RegExp(
  `(?<![\\p{L}'’-])(${FAM_SRC}(?:\\s+et\\s+al\\.?|\\s+(?:and|&)\\s+${FAM_SRC})?)\\s*\\(\\s*((?:${YEAR_SRC}))(?![–-]\\d)[^)]*\\)`,
  'gu'
);

/**
 * First plausible year token inside a parenthetical segment. Must be preceded by
 * start/space/comma and followed by space/comma/semicolon/end — so digits embedded in
 * words, URLs, or ranges ("2019-2023") never qualify.
 */
const SEG_YEAR_RE = new RegExp(`(?:^|[\\s,])((?:${YEAR_SRC}))(?=[\\s,;)]|$)`, 'u');

/** Non-citation lead-ins that may precede the author list inside a parenthetical. */
const PREFIX_RE =
  /^(?:see\s+also|see|e\.g\.|cf\.|compare|but\s+see|for\s+example|as\s+in)[,:]?\s+/iu;

/** Secondary-citation connector: "…, cited in …" / "…, as cited in …". */
const CITED_IN_RE = /,?\s+(?:as\s+)?cited\s+in\s+/iu;

const CAP_WORD_RE = /^[\p{Lu}][\p{L}'’.-]*$/u;
const APOS_WORD_RE = /^[dDlLoO]['’][\p{Lu}][\p{L}'’.-]*$/u;

/**
 * True when the string plausibly is a family name (or organisation acronym):
 * 1–4 words, each a capitalised word or a known particle, ending on a capitalised word.
 * @param {string} text
 * @returns {boolean}
 */
function isFamilyName(text) {
  const words = text.split(/\s+/u).filter(Boolean);
  if (words.length === 0 || words.length > 4) {
    return false;
  }
  const last = words[words.length - 1];
  if (!CAP_WORD_RE.test(last) && !APOS_WORD_RE.test(last)) {
    return false;
  }
  return words.every(
    w => CAP_WORD_RE.test(w) || APOS_WORD_RE.test(w) || PARTICLES.has(w.toLowerCase())
  );
}

/**
 * Strip possessives and sentence punctuation from a family token ("Smith's" -> "Smith").
 * Single-letter initials ("J.") keep their dot.
 * @param {string} token
 * @returns {string}
 */
function cleanToken(token) {
  let s = token
    .trim()
    .replace(/['’]s$/u, '')
    .replace(/['’]$/u, '');
  if (s.length > 2) {
    s = s.replace(/\.+$/u, '');
  }
  return s;
}

/**
 * Parse the author part of a citation ("Smith & Doe", "Smith et al.", "van der Berg and
 * O'Neill") into family names. Returns null when any token does not look like a name —
 * the not-a-citation signal.
 * @param {string} text
 * @returns {{families: string[], etAl: boolean}|null}
 */
function parseAuthorPart(text) {
  let s = String(text || '').trim();
  let etAl = false;
  const etAlMatch = s.match(/[\s,]+et\s+al\.?$/iu);
  if (etAlMatch) {
    etAl = true;
    s = s.slice(0, etAlMatch.index);
  }
  s = s.replace(/[\s,]+$/u, '');
  if (!s) {
    return null;
  }
  const families = s
    .split(/\s*(?:,|&|\band\b)\s*/iu)
    .map(cleanToken)
    .filter(Boolean);
  if (families.length === 0 || !families.every(isFamilyName)) {
    return null;
  }
  return { families, etAl };
}

/**
 * Canonicalise a year token: every undated spelling ("n.d", "n.d.", "no date", whatever the
 * style prints) folds to "n.d."; digits are kept as written ("2019a").
 * @param {string} token
 * @returns {string}
 */
function normaliseYearToken(token) {
  const t = String(token).trim();
  return /^(?:n\.d\.?|no\s+date)$/iu.test(t) ? 'n.d.' : t;
}

/**
 * Parse one parenthetical segment (already split on ';' and 'cited in') into families +
 * year. Returns null for anything that does not read as a citation.
 * @param {string} text
 * @param {Set<string>|null} knownFamilies - lowercase families for the MLA bare form
 * @returns {{families: string[], year: string|null}|null}
 */
function parseSegmentText(text, knownFamilies) {
  let s = String(text || '')
    .trim()
    .replace(/^[\s,]+/u, '');
  let prev;
  do {
    prev = s;
    s = s.replace(PREFIX_RE, '');
  } while (s !== prev);
  if (!s || /:\/\/|\bwww\./iu.test(s)) {
    return null;
  }

  const ym = SEG_YEAR_RE.exec(s);
  if (!ym) {
    // MLA bare "(Family 24)" — ambiguous with maths, so gated on a known library family.
    if (!knownFamilies || knownFamilies.size === 0) {
      return null;
    }
    const mla = s.match(/^(.+?)\s+\d{1,4}(?:\s*[–-]\s*\d{1,4})?$/u);
    if (!mla) {
      return null;
    }
    const parsed = parseAuthorPart(mla[1]);
    if (!parsed || parsed.families.length !== 1) {
      return null;
    }
    if (!knownFamilies.has(parsed.families[0].toLowerCase())) {
      return null;
    }
    return { families: parsed.families, year: null };
  }

  const authorsText = s.slice(0, ym.index).replace(/[\s,]+$/u, '');
  if (!authorsText) {
    return null;
  }
  const parsed = parseAuthorPart(authorsText);
  if (!parsed) {
    return null;
  }
  return { families: parsed.families, year: normaliseYearToken(ym[1]) };
}

/**
 * Split parenthetical content on ';' keeping each segment's offset within the content.
 * @param {string} content
 * @returns {Array<{text: string, offset: number}>}
 */
function splitSegments(content) {
  const segments = [];
  let start = 0;
  for (let i = 0; i <= content.length; i++) {
    if (i === content.length || content[i] === ';') {
      segments.push({ text: content.slice(start, i), offset: start });
      start = i + 1;
    }
  }
  return segments;
}

/**
 * Extract the in-text citations from an essay.
 *
 * Recognises parenthetical APA/Harvard/Chicago author-date forms (with prefixes, locators,
 * year suffixes, n.d., semicolon multi-cites, and "cited in" secondary chains), narrative
 * forms ("Smith (2023)"), and — only when `knownFamilies` is provided — the MLA bare form
 * "(Family 24)".
 *
 * @param {string} essayText
 * @param {Set<string>|Iterable<string>} [knownFamilies] - library family names (any case);
 *   enables the MLA bare form for those families only
 * @returns {Array<{raw: string, families: string[], year: string|null, index: number,
 *   secondary: boolean}>} entries in document order; `year` is null only for MLA bare
 *   cites; `index` is the segment's start position in the essay
 */
export function extractInTextCitations(essayText, knownFamilies = null) {
  const text = typeof essayText === 'string' ? essayText : '';
  const kf = knownFamilies ? new Set([...knownFamilies].map(f => String(f).toLowerCase())) : null;
  const entries = [];

  // Parenthetical citations.
  const parenRe = /\(([^()]*)\)/g;
  let pm;
  while ((pm = parenRe.exec(text)) !== null) {
    const contentStart = pm.index + 1;
    for (const seg of splitSegments(pm[1])) {
      const lead = seg.text.length - seg.text.trimStart().length;
      const segIndex = contentStart + seg.offset + lead;
      const segText = seg.text.trim();
      if (!segText) {
        continue;
      }

      const cim = CITED_IN_RE.exec(segText);
      if (cim) {
        const innerText = segText.slice(0, cim.index).trim();
        const outerText = segText.slice(cim.index + cim[0].length).trim();
        const inner = parseSegmentText(innerText, kf);
        const outer = parseSegmentText(outerText, kf);
        if (inner) {
          entries.push({
            raw: innerText,
            families: inner.families,
            year: inner.year,
            index: segIndex,
            secondary: true,
          });
        }
        if (outer) {
          entries.push({
            raw: outerText,
            families: outer.families,
            year: outer.year,
            index: segIndex + cim.index + cim[0].length,
            secondary: false,
          });
        }
        continue;
      }

      const parsed = parseSegmentText(segText, kf);
      if (parsed) {
        entries.push({
          raw: segText,
          families: parsed.families,
          year: parsed.year,
          index: segIndex,
          secondary: false,
        });
      }
    }
  }

  // Narrative citations.
  NARRATIVE_RE.lastIndex = 0;
  let nm;
  while ((nm = NARRATIVE_RE.exec(text)) !== null) {
    const parsed = parseAuthorPart(nm[1]);
    if (!parsed) {
      continue;
    }
    entries.push({
      raw: nm[0],
      families: parsed.families,
      year: normaliseYearToken(nm[2]),
      index: nm.index,
      secondary: false,
    });
  }

  entries.sort((a, b) => a.index - b.index);
  return entries;
}

/**
 * Case-insensitive family comparison with particle tolerance: "van der berg" matches
 * "berg" (word-suffix in either direction) because parseAuthor derives different families
 * from the two stored author forms.
 * @param {string} a - lowercase family
 * @param {string} b - lowercase family
 * @returns {boolean}
 */
function familiesMatch(a, b) {
  if (!a || !b) {
    return false;
  }
  return a === b || a.endsWith(` ${b}`) || b.endsWith(` ${a}`);
}

/**
 * Year comparison: null (MLA bare) matches any year; "2023a" matches "2023";
 * "n.d." matches only a record resolved to "n.d.".
 * @param {string|null} inYear - year from the in-text citation
 * @param {string} recYear - year resolved from the record (getYear)
 * @returns {boolean}
 */
function yearsMatch(inYear, recYear) {
  if (inYear === null) {
    return true;
  }
  if (inYear === 'n.d.') {
    return recYear === 'n.d.';
  }
  return inYear.replace(/[a-z]$/iu, '') === recYear;
}

/**
 * True when two lowercase strings are exactly one Damerau-Levenshtein edit apart
 * (substitution, insertion, deletion, or adjacent transposition).
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function isEditDistanceOne(a, b) {
  if (a === b) {
    return false;
  }
  const [s, t] = a.length <= b.length ? [a, b] : [b, a];
  if (t.length - s.length > 1) {
    return false;
  }
  if (s.length === t.length) {
    const diffs = [];
    for (let i = 0; i < s.length; i++) {
      if (s[i] !== t[i]) {
        diffs.push(i);
      }
    }
    if (diffs.length === 1) {
      return true;
    }
    return (
      diffs.length === 2 &&
      diffs[1] === diffs[0] + 1 &&
      s[diffs[0]] === t[diffs[1]] &&
      s[diffs[1]] === t[diffs[0]]
    );
  }
  let i = 0;
  while (i < s.length && s[i] === t[i]) {
    i++;
  }
  return s.slice(i) === t.slice(i + 1);
}

/**
 * Cross-check an essay's in-text citations against the citation library.
 *
 * @param {string} essayText
 * @param {Object[]} citations - citation records (normalised defensively here)
 * @returns {{
 *   citedAndListed: Array<{inText: Object, citation: Object}>,
 *   citedNotListed: Array<{raw: string, families: string[], year: string|null,
 *     suggestion: {type: string, family: string, year: string, citation: Object}|null}>,
 *   listedNotCited: Object[],
 *   counts: {inText: number, matched: number, problems: number}
 * }}
 */
export function checkReferences(essayText, citations) {
  const records = Array.isArray(citations)
    ? citations.map(normalizeCitation).filter(c => c && typeof c === 'object')
    : [];
  const library = records.map(citation => {
    const family = parseAuthor((citation.authors && citation.authors[0]) || '').family.trim();
    return {
      citation,
      family,
      key: family.toLowerCase(),
      year: getYear(citation),
      cited: false,
      suggested: false,
    };
  });
  const knownFamilies = new Set(library.map(e => e.key).filter(Boolean));
  const inText = extractInTextCitations(essayText, knownFamilies);

  const citedAndListed = [];
  const citedNotListed = [];
  const missingKeys = new Set();

  for (const entry of inText) {
    const fam = (entry.families[0] || '').toLowerCase();
    const familyHits = library.filter(e => e.key && familiesMatch(fam, e.key));
    const match = familyHits.find(e => yearsMatch(entry.year, e.year));
    if (match) {
      match.cited = true;
      citedAndListed.push({ inText: entry, citation: match.citation });
      continue;
    }
    if (entry.secondary) {
      // The original inside "(X, cited in Y)" is not expected in the reference list.
      continue;
    }

    let suggestion = null;
    if (familyHits.length > 0) {
      const near = familyHits[0];
      familyHits.forEach(e => {
        e.suggested = true;
      });
      suggestion = {
        type: 'year-mismatch',
        family: near.family,
        year: near.year,
        citation: near.citation,
      };
    } else if (fam.length >= 4) {
      const near = library.find(e => e.key.length >= 4 && isEditDistanceOne(fam, e.key));
      if (near) {
        near.suggested = true;
        suggestion = {
          type: 'spelling',
          family: near.family,
          year: near.year,
          citation: near.citation,
        };
      }
    }

    const dedupeKey = `${fam}|${entry.year === null ? '' : entry.year.replace(/[a-z]$/iu, '')}`;
    if (!missingKeys.has(dedupeKey)) {
      missingKeys.add(dedupeKey);
      citedNotListed.push({
        raw: entry.raw,
        families: entry.families,
        year: entry.year,
        suggestion,
      });
    }
  }

  const listedNotCited = library
    .filter(e => e.key && !e.cited && !e.suggested)
    .map(e => e.citation);

  return {
    citedAndListed,
    citedNotListed,
    listedNotCited,
    counts: {
      inText: inText.length,
      matched: citedAndListed.length,
      problems: citedNotListed.length + listedNotCited.length,
    },
  };
}

/**
 * Display label for an in-text entry: "Smith (2023)" / "Smith (n.d.)" / "Heaney" (MLA).
 * @param {{families: string[], year: string|null}} entry
 * @returns {string}
 */
function entryLabel(entry) {
  const family = entry.families[0];
  return entry.year ? `${family} (${entry.year})` : family;
}

/**
 * Turn a checkReferences result into short, concrete, anxiety-aware sentences for the UI.
 * Never blaming; problems read as next steps, and suggestions as gentle questions.
 * @param {Object} result - a checkReferences result
 * @returns {string[]} one message per situation
 */
export function describeCheckResult(result) {
  if (!result || !result.counts || result.counts.inText === 0) {
    return ['No citations found in this text yet — nothing to check.'];
  }
  const messages = [];
  const missing = result.citedNotListed || [];
  const unused = result.listedNotCited || [];

  if (missing.length === 0) {
    messages.push('Every source you cite is in your reference list — nice work.');
  } else {
    const labels = missing.map(m => {
      let label = entryLabel(m);
      if (m.suggestion && m.suggestion.type === 'year-mismatch') {
        label += ` — your list has ${m.suggestion.family} (${m.suggestion.year}); same source?`;
      } else if (m.suggestion && m.suggestion.type === 'spelling') {
        label += ` — did you mean ${m.suggestion.family}?`;
      }
      return label;
    });
    messages.push(
      missing.length === 1
        ? `1 source you cite isn't in your list yet: ${labels[0]}.`
        : `${missing.length} sources you cite aren't in your list yet: ${labels.join(', ')}.`
    );
  }

  if (unused.length > 0) {
    const labels = unused.map(c => {
      const family =
        parseAuthor((c.authors && c.authors[0]) || '').family || c.title || 'Untitled source';
      return `${family} (${getYear(c)})`;
    });
    messages.push(
      unused.length === 1
        ? `1 source in your list is never cited in the text (markers often check this): ${labels[0]}.`
        : `${unused.length} sources in your list are never cited in the text (markers often check this): ${labels.join(', ')}.`
    );
  }

  return messages;
}

export default { extractInTextCitations, checkReferences, describeCheckResult };
