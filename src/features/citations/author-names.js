/**
 * Author name canonicalisation.
 *
 * Pages state authors in whatever order suits their own layout — "Charles R Harris" on PubMed
 * Central, "Harris, Charles R." on Nature, "Women and Equalities Unit" on GOV.UK — while every
 * citation style needs the family name first. These three functions turn what a page (or a BibTeX
 * or RIS file) says into the "Family, Given" form the styles render, without inventing anything.
 *
 * Pure string functions: no DOM, no Chrome APIs, no I/O. Safe to reuse anywhere in the citation
 * core, including a future Safari build.
 */

/**
 * Nobiliary and patronymic particles that belong to the family name, not the given name.
 * Longer particles ("van der") fall out of this list on their own: the family name starts at the
 * FIRST particle found, so every word from "van" onwards is kept together.
 */
const PARTICLES = new Set([
  'van',
  'der',
  'den',
  'de',
  'la',
  'del',
  'della',
  'di',
  'da',
  'du',
  'le',
  'von',
  'zu',
  'ter',
  'ten',
  'af',
  'y',
  'bin',
  'ibn',
  'al',
]);

/**
 * Words that make a name an organisation rather than a person. An organisation is never reordered
 * and never split on "and" — "Women and Equalities Unit" is one author, not two.
 */
const ORGANISATION_WORDS = new Set([
  'unit',
  'department',
  'office',
  'ministry',
  'agency',
  'council',
  'organisation',
  'organization',
  'university',
  'institute',
  'committee',
  'group',
  'board',
  'trust',
  'association',
  'society',
  'foundation',
  'ltd',
  'inc',
  'press',
  'museum',
  'gallery',
  'library',
  'government',
  'commission',
  'bureau',
  'service',
  'centre',
  'center',
  'team',
  'project',
  'wikimedia',
  'contributors',
]);

/** Splits an author list on the separators pages and bibliography files actually use. */
const SEPARATORS = /(\s+and\s+|\s*;\s*|\s+&\s+)/i;

/**
 * Is this name an organisation rather than a person?
 * @param {string} raw - a single author name
 * @returns {boolean}
 */
export function isOrganisation(raw) {
  if (typeof raw !== 'string') {
    return false;
  }
  return raw
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .some(word => ORGANISATION_WORDS.has(word));
}

/**
 * Canonicalise one author name to "Family, Given".
 *
 * Already-canonical names ("Smith, J.") pass through with their spacing tidied; organisations and
 * single-token names ("Aristotle") keep their reading order; everything else is reordered with any
 * particle kept on the family name ("Stéfan J van der Walt" -> "van der Walt, Stéfan J").
 * @param {string} raw - a single author name
 * @returns {string} the canonical name, or '' if there was nothing usable
 */
export function canonicalName(raw) {
  if (typeof raw !== 'string') {
    return '';
  }
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) {
    return '';
  }

  if (name.includes(',')) {
    const [family, ...rest] = name.split(',');
    const given = rest.join(', ').trim();
    return given ? `${family.trim()}, ${given}` : family.trim();
  }

  if (isOrganisation(name)) {
    return name;
  }

  const tokens = name.split(' ');
  if (tokens.length < 2) {
    return name;
  }

  // The family name starts at the first particle that still leaves a given name before it and a
  // surname after it; failing that, at the last token.
  let familyStart = tokens.length - 1;
  for (let i = 1; i < tokens.length - 1; i++) {
    const token = tokens[i].toLowerCase();
    if (!PARTICLES.has(token)) {
      continue;
    }
    // A one-letter particle ("y") is spelled in lower case; an upper-case "Y" is a middle initial.
    if (token.length === 1 && tokens[i] !== token) {
      continue;
    }
    // "y" joins two surnames rather than introducing one: José Ortega y Gasset.
    familyStart = token === 'y' && i > 1 ? i - 1 : i;
    break;
  }

  return `${tokens.slice(familyStart).join(' ')}, ${tokens.slice(0, familyStart).join(' ')}`;
}

/**
 * Split a run-together author string into canonical names.
 *
 * Splits on " and ", ";" and " & ", then puts back any split that cut an organisation's own name in
 * half: a fragment that cannot stand alone as an author is rejoined to its neighbour when the pair
 * reads as one organisation.
 * @param {string} raw - e.g. "Smith, J. and Doe, M." or "Women and Equalities Unit"
 * @returns {Array<string>} canonical names, in the order given
 */
export function splitAuthorList(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    return [];
  }

  const pieces = raw.split(SEPARATORS);
  const parts = [];
  for (let i = 0; i < pieces.length; i += 2) {
    parts.push({ text: pieces[i].trim(), separator: pieces[i + 1] || '' });
  }

  const merged = [];
  for (const part of parts) {
    const previous = merged[merged.length - 1];
    if (previous) {
      const joined = `${previous.text}${previous.separator}${part.text}`;
      if (isOrganisation(joined) && !(standsAlone(previous.text) && standsAlone(part.text))) {
        previous.text = joined;
        previous.separator = part.separator;
        continue;
      }
    }
    merged.push({ ...part });
  }

  return merged.map(part => canonicalName(part.text)).filter(Boolean);
}

/**
 * Could this fragment be an author on its own? A lone word that is not an organisation ("Women")
 * is the tell-tale of a split that landed inside an organisation's name.
 * @param {string} text
 * @returns {boolean}
 */
function standsAlone(text) {
  return isOrganisation(text) || text.split(' ').filter(Boolean).length >= 2;
}

export default { canonicalName, isOrganisation, splitAuthorList };
