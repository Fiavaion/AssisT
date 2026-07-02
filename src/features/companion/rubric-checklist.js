/**
 * Rubric → plain-language checklist for ND students.
 *
 * Canvas renders a grading rubric as an HTML table, but the exact markup
 * varies across Canvas versions/skins. `parseRubric` reads it defensively
 * by structure (a row with a description cell + a points cell), using the
 * common Canvas class names (`rubric_table`, `.criterion`,
 * `.description_title`, `.points_possible`, `.rating`) only as hints, never
 * as a hard requirement. `toChecklist` turns the parsed criteria into
 * unambiguous, one-line "am I done" checklist items so ticking a box is
 * never a judgment call. Pure, synchronous, no AI, no network, no
 * chrome.* — safe to unit test and to run from any context.
 */

/** @typedef {{label: string, description: string, points: number|null}} RubricRating */
/** @typedef {{criterion: string, points: number|null, ratings: RubricRating[]}} RubricCriterion */
/** @typedef {{id: string, text: string, done: false}} ChecklistItem */

const POINTS_WORD = /\b\d+(?:\.\d+)?\s*(?:pts?|points?)\b/i;

// Verbs a criterion can already start with and still read as an imperative
// checklist instruction ("Include three sources", "Cite all quotes").
const IMPERATIVE_VERBS = new Set([
  'address',
  'analyse',
  'analyze',
  'apply',
  'argue',
  'avoid',
  'build',
  'check',
  'cite',
  'clarify',
  'complete',
  'create',
  'define',
  'demonstrate',
  'describe',
  'develop',
  'discuss',
  'edit',
  'ensure',
  'explain',
  'follow',
  'format',
  'identify',
  'include',
  'integrate',
  'justify',
  'list',
  'maintain',
  'meet',
  'organise',
  'organize',
  'present',
  'proofread',
  'provide',
  'reference',
  'revise',
  'show',
  'state',
  'structure',
  'summarise',
  'summarize',
  'support',
  'use',
  'write',
]);

/**
 * Read a numeric point value out of text, or null if there isn't one.
 * @param {string|null|undefined} text
 * @returns {number|null}
 */
function toNumber(text) {
  if (typeof text !== 'string') {
    return null;
  }
  const match = text.match(/-?\d+(?:\.\d+)?/);
  if (!match) {
    return null;
  }
  const n = parseFloat(match[0]);
  return Number.isNaN(n) ? null : n;
}

/**
 * Locate the rows that hold one criterion each, preferring Canvas's own
 * `tr.criterion` hint and falling back to any table row shaped like a
 * criterion (a description-ish cell plus at least one more cell).
 * @param {Element} root
 * @returns {Element[]}
 */
function findCriterionRows(root) {
  const explicit = root.querySelectorAll('tr.criterion');
  if (explicit.length > 0) {
    return Array.from(explicit);
  }

  const table = root.querySelector('table.rubric_table') || root.querySelector('table');
  if (!table) {
    return [];
  }

  const rows = Array.from(table.querySelectorAll('tr')).filter(tr => {
    if (tr.closest('thead')) {
      return false;
    }
    if (/\b(rubric_title|total|score_display|criterion_header)\b/.test(tr.className || '')) {
      return false;
    }
    const cells = tr.querySelectorAll('td, th');
    return cells.length >= 2;
  });
  return rows;
}

/**
 * Extract the human-readable description of a criterion row.
 * @param {Element} row
 * @returns {string}
 */
function extractDescription(row) {
  const titleEl = row.querySelector('.description_title');
  if (titleEl && titleEl.textContent.trim()) {
    return titleEl.textContent.trim();
  }

  const descCell = row.querySelector('.criterion_description, td.description');
  if (descCell) {
    const inner = descCell.querySelector('.description_title, .long_description');
    if (inner && inner.textContent.trim()) {
      return inner.textContent.trim();
    }
    const text = descCell.textContent.trim();
    if (text) {
      return text.split('\n')[0].trim();
    }
  }

  const firstCell = row.querySelector('td, th');
  if (firstCell && firstCell.textContent.trim()) {
    return firstCell.textContent.trim();
  }

  return '';
}

/**
 * Extract the points-possible value for a criterion row, preferring the
 * Canvas `.points_possible`/`.criterion_points` hints and falling back to
 * scanning every cell for the largest "N pts" style value.
 * @param {Element} row
 * @returns {number|null}
 */
function extractPoints(row) {
  const possibleEl = row.querySelector('.points_possible, .criterion_points');
  if (possibleEl) {
    const n = toNumber(possibleEl.textContent);
    if (n !== null) {
      return n;
    }
  }

  const cells = Array.from(row.querySelectorAll('td'));
  let max = null;
  for (const cell of cells) {
    const text = cell.textContent || '';
    const matches = text.matchAll(/(\d+(?:\.\d+)?)\s*(?:pts?|points?)\b/gi);
    for (const m of matches) {
      const n = parseFloat(m[1]);
      if (!Number.isNaN(n) && (max === null || n > max)) {
        max = n;
      }
    }
  }
  return max;
}

/**
 * Extract the rating tiers (e.g. Excellent/Good/Poor) for a criterion row.
 * Nested markup inside a rating cell is fine — descendants are searched.
 * @param {Element} row
 * @returns {RubricRating[]}
 */
function extractRatings(row) {
  const ratingCells = row.querySelectorAll('td.rating, .rating');
  const ratings = [];

  for (const cell of ratingCells) {
    const labelEl = cell.querySelector('.rating_description, .description');
    const label = labelEl
      ? labelEl.textContent.trim()
      : (cell.textContent || '').trim().split('\n')[0].trim();
    if (!label) {
      continue;
    }

    const pointsEl = cell.querySelector('.points');
    const points = pointsEl ? toNumber(pointsEl.textContent) : toNumber(cell.textContent);

    ratings.push({ label, description: label, points });
  }

  return ratings;
}

/**
 * Parse a Canvas assignment rubric (an HTML table, possibly nested inside
 * other markup) into a flat list of criteria. Defensive by design — any
 * unparseable / unexpected structure returns `[]` rather than throwing.
 * @param {Element} rootElement
 * @returns {RubricCriterion[]}
 */
export function parseRubric(rootElement) {
  try {
    if (!rootElement || typeof rootElement.querySelectorAll !== 'function') {
      return [];
    }

    const rows = findCriterionRows(rootElement);
    const criteria = [];

    for (const row of rows) {
      const description = extractDescription(row);
      if (!description) {
        continue;
      }

      criteria.push({
        criterion: description,
        points: extractPoints(row),
        ratings: extractRatings(row),
      });
    }

    return criteria;
  } catch {
    return [];
  }
}

/**
 * Remove trailing/embedded point values ("(10 pts)", "5 / 10 points",
 * "- 10 pts") so a checklist item reads as an instruction, not a score.
 * @param {string} text
 * @returns {string}
 */
function stripPoints(text) {
  return text
    .replace(/\(\s*\d+(?:\.\d+)?\s*(?:pts?|points?)\s*\)/gi, '')
    .replace(/\b\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?\s*(?:pts?|points?)\b/gi, '')
    .replace(POINTS_WORD, '')
    .replace(/[-–—:]\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Ensure the text reads as an imperative instruction. If it already starts
 * with a recognised verb it's left alone; otherwise "Check " is prefixed
 * (a safe, generic imperative that still yields a concrete yes/no check).
 * @param {string} text
 * @returns {string}
 */
function leadWithVerb(text) {
  const trimmed = text.trim();
  const firstWord = (trimmed.split(/\s+/)[0] || '').toLowerCase().replace(/[^a-z]/g, '');
  // Accept the base verb ("cite") and its 3rd-person-singular form ("cites")
  // so a criterion already phrased as a statement still reads as imperative.
  const base = firstWord.endsWith('s') ? firstWord.slice(0, -1) : firstWord;
  if (IMPERATIVE_VERBS.has(firstWord) || IMPERATIVE_VERBS.has(base)) {
    return trimmed;
  }
  return trimmed ? `Check ${trimmed}` : 'Check this criterion';
}

/**
 * Sentence case: lower-case the whole string, then capitalise the first
 * letter, so "GRAMMAR and Spelling" reads as a normal sentence.
 * @param {string} text
 * @returns {string}
 */
function toSentenceCase(text) {
  if (!text) {
    return text;
  }
  const lower = text.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * Truncate to at most `maxLen` characters, breaking on a word boundary and
 * appending a single ellipsis character so the result never exceeds maxLen.
 * @param {string} text
 * @param {number} maxLen
 * @returns {string}
 */
function truncate(text, maxLen) {
  if (text.length <= maxLen) {
    return text;
  }
  const sliced = text.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace > 0 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trimEnd()}…`;
}

/**
 * Turn one parsed criterion into a single plain-language checklist line.
 * @param {RubricCriterion} criterion
 * @returns {string}
 */
function criterionToText(criterion) {
  const raw = criterion && typeof criterion.criterion === 'string' ? criterion.criterion : '';
  let text = stripPoints(raw) || 'this criterion';
  text = leadWithVerb(text);
  text = toSentenceCase(text);
  text = truncate(text, 120);
  return text;
}

/**
 * Convert parsed rubric criteria into a flat "am I done" checklist. Each
 * item is a single imperative, plain-language line so ticking it is a
 * concrete, unambiguous check rather than a subjective judgment call.
 * @param {RubricCriterion[]} criteria
 * @returns {ChecklistItem[]}
 */
export function toChecklist(criteria) {
  if (!Array.isArray(criteria)) {
    return [];
  }
  return criteria.map((criterion, index) => ({
    id: `rubric-item-${index + 1}`,
    text: criterionToText(criterion),
    done: false,
  }));
}

/**
 * Build a prompt asking an LLM for a one-line "what this actually means"
 * gloss per criterion, returned as a strict JSON array of strings so the
 * response is trivial to parse deterministically.
 * @param {RubricCriterion[]} criteria
 * @returns {string}
 */
export function buildRephrasePrompt(criteria) {
  const list = Array.isArray(criteria) ? criteria : [];
  const lines = list.map((c, i) => `${i + 1}. ${(c && c.criterion) || ''}`).join('\n');

  return [
    'You are helping a neurodivergent student understand a grading rubric.',
    'For each numbered criterion below, write ONE short, plain-language',
    'sentence explaining what the grader is actually looking for. Use',
    'concrete, everyday language and do not just restate the criterion.',
    '',
    'Criteria:',
    lines,
    '',
    `Respond with ONLY a strict JSON array of exactly ${list.length} strings,`,
    'in the same order as the criteria above. No markdown, no extra text.',
  ].join('\n');
}

/**
 * Tolerantly extract a JSON array of strings from an LLM response: strips
 * markdown code fences, ignores surrounding prose, and rejects anything
 * that isn't a same-length array of strings.
 * @param {string} text
 * @param {number} [expectedCount]
 * @returns {string[]|null}
 */
export function parseRephraseResponse(text, expectedCount) {
  if (typeof text !== 'string') {
    return null;
  }

  let cleaned = text.trim();
  cleaned = cleaned
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();

  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start === -1 || end === -1 || end < start) {
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }

  if (!Array.isArray(parsed)) {
    return null;
  }
  if (typeof expectedCount === 'number' && parsed.length !== expectedCount) {
    return null;
  }
  if (!parsed.every(item => typeof item === 'string')) {
    return null;
  }

  return parsed;
}
