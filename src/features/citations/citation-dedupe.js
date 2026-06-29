/**
 * Duplicate-detection for citations.
 *
 * Computes a normalised identity key for each citation using the strongest available signal
 * (DOI > URL > content fingerprint), then surfaces duplicate groups and produces a stable
 * deduplicated set. Fully DETERMINISTIC — no chrome APIs, no DOM, no network, no AI.
 *
 * Philosophy: prefer the weakest possible signal that is still unambiguous. DOI is a canonical
 * global identifier; URL collapses protocol/case/trailing-slash noise; the content key handles
 * records with neither, using title + first-author family name + publication year.
 */

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Collapse runs of whitespace to a single space and trim.
 * @param {string} s
 * @returns {string}
 */
function collapseWS(s) {
  return String(s || '')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Extract the "family" part from an author string.
 * Handles "Family, Given" (comma-separated) and "Given Family" (space-separated).
 * @param {string} author
 * @returns {string} lowercased family name, or '' if the author string is absent.
 */
function familyName(author) {
  const a = String(author || '').trim();
  if (!a) {
    return '';
  }
  const commaIdx = a.indexOf(',');
  if (commaIdx !== -1) {
    return a.slice(0, commaIdx).trim().toLowerCase();
  }
  const parts = a.split(/\s+/);
  return parts[parts.length - 1].toLowerCase();
}

/**
 * Extract the first 4-digit run from a date string, or return ''.
 * @param {string} date
 * @returns {string}
 */
function extractYear(date) {
  const m = String(date || '').match(/\d{4}/);
  return m ? m[0] : '';
}

/**
 * Normalise a URL to `host + pathname` (lowercased, trailing slash removed,
 * querystring and hash dropped). Returns null if the URL is empty.
 * Falls back to the raw lowercased-trimmed string if URL parsing throws.
 * @param {string} rawUrl
 * @returns {string|null}
 */
function normaliseUrl(rawUrl) {
  const u = String(rawUrl || '').trim();
  if (!u) {
    return null;
  }
  try {
    const parsed = new URL(u);
    const path = parsed.pathname.replace(/\/+$/, '') || '';
    return (parsed.host + path).toLowerCase();
  } catch {
    return u.toLowerCase();
  }
}

/**
 * Strip a leading "https://doi.org/" (or "http://doi.org/" or "doi.org/") prefix
 * from a DOI string and lowercase the result.
 * @param {string} doi
 * @returns {string}
 */
function normaliseDoi(doi) {
  return String(doi || '')
    .trim()
    .replace(/^https?:\/\/doi\.org\//i, '')
    .replace(/^doi\.org\//i, '')
    .toLowerCase();
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Compute a normalised identity key for a citation.
 *
 * Priority:
 *   a. DOI present  → `doi:<normalised-doi>`
 *   b. URL present  → `url:<normalised-url>`
 *   c. Otherwise    → `c:<title>|<firstAuthorFamily>|<year>` (all lowercased)
 *
 * Two citations are considered "the same" iff their `citationKey` values are equal.
 *
 * @param {object} citation - A flat citation record (see the project citation shape).
 * @returns {string} A normalised, stable identity string.
 */
export function citationKey(citation) {
  const { doi, url, title = '', authors = [], publicationDate = '' } = citation || {};

  // a. DOI
  const doiNorm = normaliseDoi(doi);
  if (doiNorm) {
    return `doi:${doiNorm}`;
  }

  // b. URL
  const urlNorm = normaliseUrl(url);
  if (urlNorm) {
    return `url:${urlNorm}`;
  }

  // c. Content fingerprint
  const t = collapseWS(title).toLowerCase();
  const f = familyName(Array.isArray(authors) && authors.length ? authors[0] : '');
  const y = extractYear(publicationDate);
  return `c:${t}|${f}|${y}`;
}

/**
 * Find groups of citations that share the same identity key.
 *
 * Only groups with MORE THAN ONE member are returned; singletons are omitted.
 * Input order is preserved within each group, and groups are returned in the
 * order their first member appears in the input array.
 *
 * @param {object[]} citations - Array of flat citation records.
 * @returns {{ key: string, members: object[] }[]} Duplicate groups only.
 */
export function findDuplicateGroups(citations) {
  /** @type {Map<string, object[]>} */
  const map = new Map();
  for (const c of citations) {
    const k = citationKey(c);
    if (!map.has(k)) {
      map.set(k, []);
    }
    map.get(k).push(c);
  }
  const groups = [];
  for (const [key, members] of map) {
    if (members.length > 1) {
      groups.push({ key, members });
    }
  }
  return groups;
}

/**
 * Deduplicate a citation array.
 *
 * For each identity key the FIRST occurrence is kept; all subsequent citations with the
 * same key are moved to `removed`. The operation is stable — relative order within both
 * `kept` and `removed` arrays matches the original input order.
 *
 * Invariant: `kept.length + removed.length === citations.length`.
 *
 * @param {object[]} citations - Array of flat citation records.
 * @returns {{ kept: object[], removed: object[] }}
 */
export function dedupeCitations(citations) {
  const seen = new Set();
  const kept = [];
  const removed = [];
  for (const c of citations) {
    const k = citationKey(c);
    if (seen.has(k)) {
      removed.push(c);
    } else {
      seen.add(k);
      kept.push(c);
    }
  }
  return { kept, removed };
}
