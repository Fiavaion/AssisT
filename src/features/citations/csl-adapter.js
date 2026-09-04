/**
 * CSL-JSON adapter.
 *
 * CSL-JSON is the canonical INTERCHANGE model for citations: it is the input format a CSL
 * processor (citeproc) expects, it structures author names as objects, and it is the cleanest
 * shape to hand to AI features (e.g. the claim Sentinel) and to a CSL-JSON export.
 *
 * Storage stays in the flat AssisT shape (see citation-types.js `normalizeCitation`), which is
 * losslessly convertible to and from CSL-JSON via the two functions here. We deliberately do NOT
 * store a second nested CSL copy on every record — that would be a duplicate source of truth.
 *
 * Round-trip contract: `fromCSL(toCSL(x))` deep-equals `normalizeCitation(x)`. Fields CSL cannot
 * model (our canonical type, tags, projectId, timestamps, leftover `extra.*`) ride in a single
 * namespaced overflow key so the round-trip is exact; a foreign CSL item with no overflow still
 * converts to a sensible flat record.
 */

import { parseAuthor } from './citation-styles/shared.js';
import { normalizeType, normalizeCitation } from './citation-types.js';
import { extractYear } from './citation-model.js';

/** Overflow key carrying non-CSL fields needed for an exact flat round-trip. */
const OVERFLOW_KEY = 'assist:extras';

/** Canonical AssisT type → CSL-JSON `type`. */
const CANONICAL_TO_CSL = Object.freeze({
  website: 'webpage',
  book: 'book',
  chapter: 'chapter',
  journal: 'article-journal',
  newspaper: 'article-newspaper',
  video: 'motion_picture',
  social_media: 'post',
  pdf: 'webpage',
  thesis: 'thesis',
  other: 'document',
});

const pad = n => String(n).padStart(2, '0');

/** Flat author strings → CSL name objects ({family, given} or {literal} for orgs/single tokens). */
function authorsToCSL(authors) {
  return (authors || [])
    .filter(a => typeof a === 'string' && a.trim())
    .map(a => {
      const { family, given } = parseAuthor(a);
      return given ? { family, given } : { literal: a.trim() };
    });
}

/** CSL name objects → flat author strings ("Family, Given" / literal). */
function authorsFromCSL(cslAuthors) {
  return (cslAuthors || [])
    .map(a => {
      if (!a || typeof a !== 'object') {
        return '';
      }
      if (a.literal) {
        return String(a.literal);
      }
      if (a.family && a.given) {
        return `${a.family}, ${a.given}`;
      }
      return a.family || a.given || '';
    })
    .filter(Boolean);
}

/** A date string → CSL `{ 'date-parts': [[y(, m(, d))]] }`, preserving the source's precision. */
function dateToCSL(dateString) {
  const s = String(dateString || '').trim();
  if (!s) {
    return undefined;
  }
  if (/^\d{4}$/.test(s)) {
    return { 'date-parts': [[Number(s)]] };
  }
  const iso = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/);
  if (iso) {
    const parts = [Number(iso[1]), Number(iso[2])];
    if (iso[3]) {
      parts.push(Number(iso[3]));
    }
    return { 'date-parts': [parts] };
  }
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    return { 'date-parts': [[d.getFullYear(), d.getMonth() + 1, d.getDate()]] };
  }
  const y = extractYear(s);
  return y ? { 'date-parts': [[Number(y)]] } : undefined;
}

/** CSL `issued`/`accessed` → flat date string ('YYYY' | 'YYYY-MM' | 'YYYY-MM-DD' | ''). */
function cslDateToString(issued) {
  const parts = issued && issued['date-parts'] && issued['date-parts'][0];
  if (!Array.isArray(parts) || parts.length === 0) {
    return '';
  }
  const [y, m, d] = parts;
  if (m && d) {
    return `${y}-${pad(m)}-${pad(d)}`;
  }
  if (m) {
    return `${y}-${pad(m)}`;
  }
  return String(y);
}

/**
 * Convert a flat AssisT citation to a CSL-JSON item.
 * @param {Object} flat - raw or normalised citation
 * @returns {Object} CSL-JSON item (with an `assist:extras` overflow key)
 */
export function toCSL(flat) {
  const c = normalizeCitation(flat) || {};
  const extra = c.extra || {};

  const csl = {
    type: CANONICAL_TO_CSL[c.type] || 'document',
    title: c.title || '',
  };
  if (c.url) {
    csl.URL = c.url;
  }
  if (c.doi) {
    csl.DOI = c.doi;
  }
  if (c.isbn) {
    csl.ISBN = c.isbn;
  }
  if (c.issn) {
    csl.ISSN = c.issn;
  }
  if (c.siteName) {
    csl['container-title'] = c.siteName;
  }
  if (c.publisher) {
    csl.publisher = c.publisher;
  }
  const authors = authorsToCSL(c.authors);
  if (authors.length) {
    csl.author = authors;
  }
  const issued = dateToCSL(c.publicationDate);
  if (issued) {
    csl.issued = issued;
  }
  const accessed = dateToCSL(c.accessDate);
  if (accessed) {
    csl.accessed = accessed;
  }
  if (extra.volume) {
    csl.volume = String(extra.volume);
  }
  if (extra.issue) {
    csl.issue = String(extra.issue);
  }
  if (extra.pages) {
    csl.page = String(extra.pages);
  }
  if (c.notes) {
    csl.note = c.notes;
  }

  // Overflow: only fields CSL can't natively carry. volume/issue/pages already mapped above.
  const { volume, issue, pages, ...restExtra } = extra;
  void volume;
  void issue;
  void pages;
  const overflow = {
    type: c.type,
    extra: restExtra,
    tags: c.tags || [],
    projectId: c.projectId ?? null,
  };
  if (c.id !== undefined) {
    overflow.id = c.id;
  }
  if (c.createdAt !== undefined) {
    overflow.createdAt = c.createdAt;
  }
  if (c.updatedAt !== undefined) {
    overflow.updatedAt = c.updatedAt;
  }
  csl[OVERFLOW_KEY] = overflow;

  return csl;
}

/**
 * Convert a CSL-JSON item to a flat AssisT citation. Reads the overflow bag when present (exact
 * round-trip); otherwise reconstructs best-effort from CSL fields (foreign import).
 * @param {Object} csl - CSL-JSON item
 * @returns {Object} normalised flat citation
 */
export function fromCSL(csl) {
  if (!csl || typeof csl !== 'object') {
    return csl;
  }
  const ov = csl[OVERFLOW_KEY] || {};
  const type = ov.type || normalizeType(csl.type);

  const extra = { ...(ov.extra || {}) };
  if (csl.volume) {
    extra.volume = String(csl.volume);
  }
  if (csl.issue) {
    extra.issue = String(csl.issue);
  }
  if (csl.page) {
    extra.pages = String(csl.page);
  }

  const flat = {
    type,
    url: csl.URL || '',
    title: csl.title || '',
    authors: authorsFromCSL(csl.author),
    publicationDate: cslDateToString(csl.issued),
    accessDate: cslDateToString(csl.accessed),
    publisher: csl.publisher || '',
    siteName: csl['container-title'] || '',
    doi: csl.DOI || '',
    isbn: csl.ISBN || '',
    issn: csl.ISSN || '',
    extra,
    notes: csl.note || '',
    tags: ov.tags || [],
    projectId: ov.projectId ?? null,
  };
  if (ov.id !== undefined) {
    flat.id = ov.id;
  }
  if (ov.createdAt !== undefined) {
    flat.createdAt = ov.createdAt;
  }
  if (ov.updatedAt !== undefined) {
    flat.updatedAt = ov.updatedAt;
  }

  return normalizeCitation(flat);
}

export default { toCSL, fromCSL };
