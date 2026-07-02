/**
 * Deterministic flashcard generation.
 *
 * `fromCitation` and `fromHighlight` build cards with plain string logic — no AI, no network.
 * `buildGenerationPrompt`/`parseGenerationResponse` are the thin, optional AI hook: a prompt
 * builder and a tolerant parser for whatever LLM the caller wires up elsewhere. Pure module —
 * no chrome.*, no Date.now().
 */

const MIN_CLOZE_WORDS = 8;
const MIN_CLOZE_WORD_LENGTH = 5;

// Common function words that make poor cloze targets (too easy / not "content").
const STOPWORDS = new Set([
  'about',
  'after',
  'again',
  'their',
  'there',
  'which',
  'would',
  'should',
  'could',
  'these',
  'those',
  'where',
  'while',
  'because',
  'before',
  'between',
  'through',
  'being',
  'doing',
  'having',
  'other',
  'another',
  'still',
  'though',
  'always',
  'never',
  'every',
  'something',
  'someone',
  'anything',
  'nothing',
  'everyone',
  'himself',
  'herself',
  'itself',
  'themselves',
  'ourselves',
  'yourself',
  'yourselves',
  'myself',
  'also',
  'from',
  'with',
  'that',
  'this',
  'then',
  'than',
  'when',
  'what',
  'into',
  'onto',
  'over',
  'under',
  'above',
  'below',
  'during',
  'until',
  'against',
  'among',
  'around',
  'within',
  'without',
  'toward',
  'towards',
]);

function formatAuthors(authors) {
  if (typeof authors === 'string') {
    const trimmed = authors.trim();
    return trimmed || null;
  }

  if (Array.isArray(authors) && authors.length > 0) {
    const names = authors
      .map(author => {
        if (typeof author === 'string') {
          return author.trim();
        }
        if (author && typeof author === 'object') {
          const given = author.given || author.firstName || '';
          const family = author.family || author.lastName || author.surname || '';
          return `${given} ${family}`.trim();
        }
        return '';
      })
      .filter(Boolean);
    return names.length > 0 ? names.join(', ') : null;
  }

  return null;
}

/**
 * Build simple recall cards from a citation record. Only emits a card for a fact that is
 * actually present — no placeholder/empty-field cards.
 * @param {{title?:string, authors?:*, year?:string|number}} citation
 * @returns {Array<{front:string, back:string}>}
 */
export function fromCitation(citation) {
  const cards = [];
  if (!citation || typeof citation !== 'object') {
    return cards;
  }

  const title = typeof citation.title === 'string' ? citation.title.trim() : '';
  const authors = formatAuthors(citation.authors);
  const year =
    citation.year !== null && citation.year !== undefined && String(citation.year).trim()
      ? String(citation.year).trim()
      : null;

  if (title && authors) {
    cards.push({ front: `Who wrote "${title}"?`, back: authors });
  }
  if (title && year) {
    cards.push({ front: `Year of "${title}"?`, back: year });
  }

  return cards;
}

/**
 * Build a cloze-deletion card from a captured text highlight: the longest content word
 * (>= 5 chars, not a stopword) is blanked out.
 * @param {{text:string, pageTitle?:string}} input
 * @returns {{front:string, back:string, pageTitle?:string}|null} null when there's too little text
 */
export function fromHighlight({ text, pageTitle } = {}) {
  if (typeof text !== 'string') {
    return null;
  }

  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }

  const wordCount = trimmed.split(/\s+/).length;
  if (wordCount < MIN_CLOZE_WORDS) {
    return null;
  }

  let best = null;
  const wordRegex = /[A-Za-z][A-Za-z'-]*/g;
  let match = wordRegex.exec(trimmed);
  while (match !== null) {
    const word = match[0];
    if (word.length >= MIN_CLOZE_WORD_LENGTH && !STOPWORDS.has(word.toLowerCase())) {
      if (!best || word.length > best.word.length) {
        best = { word, index: match.index };
      }
    }
    match = wordRegex.exec(trimmed);
  }

  if (!best) {
    return null;
  }

  const front = `${trimmed.slice(0, best.index)}____${trimmed.slice(best.index + best.word.length)}`;
  const card = { front, back: best.word };

  if (typeof pageTitle === 'string' && pageTitle.trim()) {
    card.pageTitle = pageTitle.trim();
  }

  return card;
}

/**
 * Build a prompt asking an LLM for a strict JSON array of {front, back} flashcards.
 * @param {string} sourceText
 * @param {number} [count=5]
 * @returns {string}
 */
export function buildGenerationPrompt(sourceText, count = 5) {
  const text = typeof sourceText === 'string' ? sourceText.trim() : '';

  return [
    `Generate exactly ${count} flashcards from the study material below.`,
    'Return ONLY a strict JSON array (no markdown, no code fences, no commentary) in this exact shape:',
    '[{"front": "question text", "back": "answer text"}]',
    'Each "front" must be a concise question and each "back" a concise answer, drawn only from the material.',
    'Study material:',
    text,
  ].join('\n');
}

/**
 * Parse an LLM's flashcard-generation response. Tolerates markdown code fences, surrounding
 * prose, and trailing commas. Returns null (never throws) when the content can't be salvaged.
 * @param {string} text
 * @returns {Array<{front:string, back:string}>|null}
 */
export function parseGenerationResponse(text) {
  if (typeof text !== 'string') {
    return null;
  }

  let cleaned = text.trim();
  if (!cleaned) {
    return null;
  }

  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start === -1 || end === -1 || end < start) {
    return null;
  }
  cleaned = cleaned.slice(start, end + 1);

  // Tolerate trailing commas before a closing ] or }.
  cleaned = cleaned.replace(/,\s*([\]}])/g, '$1');

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }

  if (!Array.isArray(parsed)) {
    return null;
  }

  const cards = [];
  for (const item of parsed) {
    if (
      item &&
      typeof item === 'object' &&
      typeof item.front === 'string' &&
      typeof item.back === 'string' &&
      item.front.trim() &&
      item.back.trim()
    ) {
      cards.push({ front: item.front.trim(), back: item.back.trim() });
    }
  }

  return cards.length > 0 ? cards : null;
}
