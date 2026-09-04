/**
 * CrossRef API Integration for DOI Metadata Enrichment
 *
 * CrossRef is a free API that provides metadata for academic publications via DOI lookup.
 * No API key required for basic usage (50 requests/second limit).
 *
 * API Documentation: https://api.crossref.org
 * Best Practice: Include mailto in User-Agent for higher rate limits
 *
 * Zero-Barrier Accessibility: Completely free, no signup required
 */

import { normalizeType } from './citation-types.js';

const CROSSREF_API_BASE = 'https://api.crossref.org/works/';
const USER_AGENT = 'AssisT-Extension/0.1.0 (mailto:noreply@example.com)';

/**
 * Fetch metadata from CrossRef API using DOI
 * @param {string} doi - Digital Object Identifier (e.g., "10.1000/xyz123")
 * @returns {Promise<Object|null>} - Enriched metadata or null if not found
 */
export async function fetchDOIMetadata(doi) {
  if (!doi) {
    return null;
  }

  // Clean DOI (remove URL prefix if present)
  const cleanDOI = doi.replace(/^(https?:\/\/)?(dx\.)?doi\.org\//, '');

  try {
    const response = await fetch(`${CROSSREF_API_BASE}${encodeURIComponent(cleanDOI)}`, {
      headers: {
        'User-Agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      if (response.status === 404) {
        console.warn(`[CrossRef] DOI not found: ${cleanDOI}`);
        return null;
      }
      throw new Error(`CrossRef API error: ${response.status}`);
    }

    const data = await response.json();
    return parseCrossRefResponse(data);
  } catch (error) {
    console.error('[CrossRef] API request failed:', error);
    return null;
  }
}

/**
 * Parse CrossRef API response into citation metadata format
 * @param {Object} data - CrossRef API response
 * @returns {Object} - Parsed metadata
 */
function parseCrossRefResponse(data) {
  const message = data.message;
  if (!message) {
    return null;
  }

  // Preserve the fine-grained CrossRef type as a sub-type; the canonical type is derived
  // from it. Journal/book metadata is stored on siteName + extra.* so it survives
  // createCitation (the data model only persists siteName + extra, not flat journal fields).
  const subtype = mapCrossRefType(message.type);
  const containerTitle = message['container-title']?.[0] || '';
  const metadata = {
    title: message.title?.[0] || '',
    authors: [],
    publicationDate: '',
    publisher: message.publisher || '',
    doi: message.DOI || '',
    type: normalizeType(subtype),
    siteName: containerTitle, // journal/book/container title
    extra: {
      subtype,
      volume: message.volume || '',
      issue: message.issue || '',
      pages: message.page || '',
      // Provenance the UI can trust: these details are the publisher's own record, not a guess
      // scraped off a page. The wizard's verification lock reads this and nothing else.
      verified: { source: 'crossref', at: new Date().toISOString() },
    },
    issn: message.ISSN?.[0] || '',
    isbn: message.ISBN?.[0] || '',
    url: message.URL || `https://doi.org/${message.DOI}`,
  };

  // Parse authors
  if (message.author && Array.isArray(message.author)) {
    metadata.authors = message.author
      .map(author => {
        if (author.family && author.given) {
          return `${author.family}, ${author.given}`;
        } else if (author.family) {
          return author.family;
        } else if (author.name) {
          return author.name;
        }
        return '';
      })
      .filter(name => name.length > 0);
  }

  // Parse publication date (CrossRef uses date-parts array)
  if (message.published && message.published['date-parts']) {
    const dateParts = message.published['date-parts'][0];
    if (dateParts) {
      const [year, month, day] = dateParts;
      metadata.publicationDate = formatDate(year, month, day);
    }
  } else if (message['published-online'] && message['published-online']['date-parts']) {
    const dateParts = message['published-online']['date-parts'][0];
    if (dateParts) {
      const [year, month, day] = dateParts;
      metadata.publicationDate = formatDate(year, month, day);
    }
  }

  // Fallback to access date if no publication date
  if (!metadata.publicationDate) {
    metadata.accessDate = new Date().toISOString().split('T')[0];
  }

  return metadata;
}

/**
 * Map CrossRef type to citation type
 * @param {string} crossrefType - CrossRef resource type
 * @returns {string} - Citation type
 */
function mapCrossRefType(crossrefType) {
  const typeMap = {
    'journal-article': 'journal',
    book: 'book',
    'book-chapter': 'bookSection',
    'proceedings-article': 'conferencePaper',
    report: 'report',
    dataset: 'dataset',
    'posted-content': 'preprint',
  };

  return typeMap[crossrefType] || 'webpage';
}

/**
 * Format date from date-parts array
 * @param {number} year
 * @param {number} month
 * @param {number} day
 * @returns {string} - ISO date string (YYYY-MM-DD)
 */
function formatDate(year, month, day) {
  if (!year) {
    return '';
  }

  const parts = [year];
  if (month) {
    parts.push(String(month).padStart(2, '0'));
  }
  if (day) {
    parts.push(String(day).padStart(2, '0'));
  }

  return parts.join('-');
}

/**
 * The metadata fields CrossRef itself can vouch for. A record's `extra.verified.fields` lists the
 * subset CrossRef actually supplied on a given lookup, and the wizard locks exactly those — never a
 * page guess wearing CrossRef's name. `type` is absent on purpose: the canonical type is the
 * student's own categorisation (CrossRef's own is kept on `extra.subtype`).
 */
export const VERIFIED_FIELD_KEYS = Object.freeze([
  'title',
  'authors',
  'publicationDate',
  'url',
  'doi',
  'siteName',
  'publisher',
]);

/**
 * True when CrossRef actually returned something for a field, rather than an empty placeholder.
 * @param {string|string[]|undefined} value
 * @returns {boolean}
 */
function hasValue(value) {
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return String(value === undefined || value === null ? '' : value).trim().length > 0;
}

/**
 * Enrich existing citation metadata with CrossRef data.
 *
 * For the fields CrossRef vouches for, CrossRef's own record wins wherever it supplied a value —
 * a page-scraped title like "Attention Is All You Need | ExampleBlog" is a guess, and stamping it
 * "verified" would be a lie. Page values fill only the gaps CrossRef left. Everything else (the
 * student's type choice, notes, tags) is untouched, and `extra.verified.fields` records exactly
 * which keys came from CrossRef so the UI can claim those and no others.
 *
 * @param {Object} existingMetadata - Current citation metadata
 * @param {string} doi - DOI to lookup
 * @returns {Promise<Object>} - Enriched metadata
 */
export async function enrichMetadataWithDOI(existingMetadata, doi) {
  const crossrefData = await fetchDOIMetadata(doi);
  if (!crossrefData) {
    return existingMetadata;
  }

  const merged = { ...crossrefData, ...existingMetadata };

  // CrossRef wins per verified key when it has one; the page fills the rest.
  const fields = [];
  for (const key of VERIFIED_FIELD_KEYS) {
    if (hasValue(crossrefData[key])) {
      merged[key] = crossrefData[key];
      fields.push(key);
    }
  }

  // Prefer CrossRef's specific type when the page only had a generic guess.
  const existingType = String(existingMetadata.type || '').toLowerCase();
  const existingTypeIsGeneric = ['', 'website', 'webpage', 'other', 'pdf'].includes(existingType);
  merged.type = existingTypeIsGeneric ? crossrefData.type : existingMetadata.type;

  // Journal metadata (volume/issue/pages/subtype) merges per key with existing values winning,
  // except the provenance mark: this lookup just happened, so a stale mark on the incoming record
  // must not outlive it.
  merged.extra = {
    ...(crossrefData.extra || {}),
    ...(existingMetadata.extra || {}),
    verified: { ...(crossrefData.extra?.verified || {}), fields },
  };

  // Always keep the DOI that was looked up, even if the record itself omitted one.
  merged.doi = merged.doi || doi;

  return merged;
}

/**
 * Validate DOI format
 * @param {string} doi - DOI string
 * @returns {boolean} - True if valid DOI format
 */
export function isValidDOI(doi) {
  if (!doi) {
    return false;
  }

  // DOI format: 10.{4+ digits}/{suffix}
  const doiRegex = /^10\.\d{4,9}\/[-._;()/:A-Z0-9]+$/i;
  const cleanDOI = doi.replace(/^(https?:\/\/)?(dx\.)?doi\.org\//, '');

  return doiRegex.test(cleanDOI);
}

export default {
  fetchDOIMetadata,
  enrichMetadataWithDOI,
  isValidDOI,
};
