/**
 * What an assignment brief actually asks for, found in its text: length in words, a page limit,
 * the file type to hand in, a referencing style and a minimum number of sources. Pure: no DOM,
 * no storage. It reports only what it finds, once per kind, in a steady order.
 *
 * @typedef {Object} Requirement
 * @property {'words'|'pages'|'fileType'|'referencing'|'sources'} kind
 * @property {string} text - a short plain sentence for a tick-list
 *
 * @module features/companion/brief-requirements
 */

const NUMBER = String.raw`\d{1,3}(?:,\d{3})+|\d+`;
const RANGE_JOIN = String.raw`\s*(?:-|–|—|to)\s*`;
const MAX_WORDS = String.raw`(?:no more than|not more than|up to|at most|maximum(?: of)?|max\.?|not exceeding|not to exceed|(?:must|should|shall|may|can|will)?\s*not exceed|(?:no|not) longer than|under)`;
const MIN_WORDS = String.raw`(?:at least|minimum(?: of)?|min\.?|no fewer than|no less than)`;

const QUALIFIER = new RegExp(String.raw`(${MAX_WORDS}|${MIN_WORDS})\s*$`, 'i');
const MAX_ONLY = new RegExp(`^${MAX_WORDS}$`, 'i');

/** "No more than ", "At least ", or "About " for what came just before a count. */
function lead(before) {
  const match = QUALIFIER.exec(before.slice(-30));
  if (!match) {
    return 'About';
  }
  return MAX_ONLY.test(match[1].trim()) ? 'No more than' : 'At least';
}

/** 1500 and "1,500" both read "1,500". */
const group = digits => digits.replace(/,/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * Counts of something ("1500 words", "3-5 pages"): a maximum, a minimum, a range ("Between X and
 * Y"), or a target ("About X"), never a limit the brief does not state.
 */
function countRequirement(text, unit) {
  const between = new RegExp(
    String.raw`\bbetween\s+(${NUMBER})\s+and\s+(${NUMBER})[\s-]*${unit}\b`,
    'i'
  );
  const plain = new RegExp(
    String.raw`(${NUMBER})(?:${RANGE_JOIN}(${NUMBER}))?[\s-]*${unit}\b`,
    'i'
  );
  const match = between.exec(text) || plain.exec(text);
  if (!match) {
    return null;
  }
  const first = group(match[1]);
  const second = match[2] ? group(match[2]) : null;
  const noun = unit === 'words?' ? 'words' : first === '1' && !second ? 'page' : 'pages';
  const end = match.index + match[0].length;
  if (second) {
    return { text: `Between ${first} and ${second} ${noun}`, end };
  }
  const before = text.slice(0, match.index);
  return { text: `${lead(before)} ${first} ${noun}`, end };
}

function wordsRequirement(text) {
  const found = countRequirement(text, 'words?');
  if (!found) {
    return null;
  }
  const tolerance = /^[\s,(]*(?:\+\s*\/?\s*-|±|plus or minus)\s*(\d{1,2})\s*%/i.exec(
    text.slice(found.end, found.end + 40)
  );
  return {
    kind: 'words',
    text: tolerance ? `${found.text}, give or take ${tolerance[1]}%` : found.text,
  };
}

function pagesRequirement(text) {
  const found = countRequirement(text, 'pages?');
  return found ? { kind: 'pages', text: found.text } : null;
}

const FILE_TYPES = [
  [/(?:^|[^\p{L}\p{N}])\.?pdf\b/iu, 'PDF'],
  [/(?:^|[^\p{L}\p{N}])\.?docx?\b/iu, 'DOCX'],
  [/\bword (?:document|file)\b/i, 'Word document'],
  [/(?:^|[^\p{L}\p{N}])\.?pptx?\b/iu, 'PPTX'],
  [/(?:^|[^\p{L}\p{N}])\.?xlsx?\b/iu, 'XLSX'],
  [/(?:^|[^\p{L}\p{N}])\.?zip\b/iu, 'ZIP'],
];

const HAND_IN = /\b(?:submit|submitted|upload|uploaded|hand in|handed in|file format|format)\b/i;

function fileTypeRequirement(text) {
  // Only sentences about handing in, so a PDF on the reading list is not a requirement.
  const sentences = text.split(/(?<=[.!?])\s+/).filter(s => HAND_IN.test(s));
  const found = [];
  for (const sentence of sentences) {
    for (const [pattern, name] of FILE_TYPES) {
      if (pattern.test(sentence) && !found.includes(name)) {
        found.push(name);
      }
    }
  }
  if (found.length === 0) {
    return null;
  }
  return { kind: 'fileType', text: `Submit as a ${found.join(' or ')}` };
}

const STYLES = String.raw`(Harvard|APA(?:\s*(?:7th|7|6th|6))?|MLA|IEEE|OSCOLA|Vancouver|Chicago)`;
const STYLE_CONTEXT =
  /\b(?:referenc\w*|cit(?:e|ed|es|ing|ation\w*)|style|bibliograph\w*|format)\b/i;
/** Names that also mean something else, so they need a referencing word nearby. */
const NEEDS_CONTEXT = /^(?:chicago|mla|ieee)$/i;

function referencingRequirement(text) {
  const pattern = new RegExp(`\\b${STYLES}\\b`, 'gi');
  for (const match of text.matchAll(pattern)) {
    const name = match[1].replace(/\s+/g, ' ');
    const around = text.slice(Math.max(0, match.index - 60), match.index + match[0].length + 60);
    if (NEEDS_CONTEXT.test(name) && !STYLE_CONTEXT.test(around)) {
      continue;
    }
    return { kind: 'referencing', text: `Reference in ${name} style` };
  }
  return null;
}

const NUMBER_WORDS = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
};

const SOURCES = new RegExp(
  `${MIN_WORDS}\\s+(\\d+|${Object.keys(NUMBER_WORDS).join('|')})\\s+` +
    '((?:[a-z-]+\\s+){0,2}?(?:sources|references|citations|articles|books|papers))\\b',
  'i'
);

function sourcesRequirement(text) {
  const match = SOURCES.exec(text);
  if (!match) {
    return null;
  }
  const count = /^\d+$/.test(match[1]) ? match[1] : String(NUMBER_WORDS[match[1].toLowerCase()]);
  return { kind: 'sources', text: `Use at least ${count} ${match[2].toLowerCase()}` };
}

const FINDERS = [
  wordsRequirement,
  pagesRequirement,
  fileTypeRequirement,
  referencingRequirement,
  sourcesRequirement,
];

/**
 * @param {string[]|null|undefined} paragraphs - the brief as plain-text paragraphs
 * @returns {Requirement[]} what was found, at most one per kind
 */
export function extractRequirements(paragraphs) {
  if (!Array.isArray(paragraphs)) {
    return [];
  }
  const text = paragraphs.filter(p => typeof p === 'string').join('\n');
  if (!text.trim()) {
    return [];
  }
  return FINDERS.map(find => find(text)).filter(Boolean);
}
