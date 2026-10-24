/**
 * Points that come up again and again in a student's feedback: words and two-word phrases found in
 * two or more separate pieces of work. Counting only; it never rates, scores or judges the work.
 *
 * @module features/companion/feedback-themes
 */

const MAX_THEMES = 6;
const MIN_PIECES = 2;

const STOPWORDS = new Set(
  (
    'the and for are but not you your yours with this that these those from have has had was were ' +
    'will would could should can may might also very more most much many some any all too just ' +
    'than then them they their there here what when where which who whom how why into onto over ' +
    'under about above below between through during before after again further once only own same ' +
    'such nor out off does did doing done been being its our ours his her hers him she ' +
    'let lets get got make made need needs needed please try ' +
    'good well great nice work works worked essay assignment paper piece overall point points ' +
    'student feedback comment comments mark marks lecturer'
  ).split(' ')
);

function fold(word) {
  if (word.length > 4 && word.endsWith('ies')) {
    return `${word.slice(0, -3)}y`;
  }
  if (word.length > 4 && word.endsWith('s') && !word.endsWith('ss')) {
    return word.slice(0, -1);
  }
  return word;
}

/** Each sentence-ish run of a text as a list of folded content words. */
function runsOf(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[.,;:!?()\n\r]+/)
    .map(run =>
      run
        .split(/[^a-z]+/)
        .filter(w => w.length >= 3)
        .map(fold)
        .filter(w => w.length >= 3 && !STOPWORDS.has(w))
    )
    .filter(run => run.length > 0);
}

function termsOf(entry) {
  const texts = [
    ...(entry.comments || []).map(c => c.text),
    ...(entry.rubric || []).map(r => r.comment),
  ];
  const terms = new Set();
  for (const text of texts) {
    for (const run of runsOf(text)) {
      run.forEach((word, i) => {
        terms.add(word);
        if (i > 0) {
          terms.add(`${run[i - 1]} ${word}`);
        }
      });
    }
  }
  return terms;
}

/**
 * @param {Object[]} entries - library entries ({comments:[{text}], rubric:[{comment}]})
 * @returns {{term: string, count: number, entries: Object[]}[]} at most six, most widespread first
 */
export function findThemes(entries) {
  const found = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    for (const term of termsOf(entry)) {
      if (!found.has(term)) {
        found.set(term, []);
      }
      found.get(term).push(entry);
    }
  }
  const recurring = [...found]
    .filter(([, list]) => list.length >= MIN_PIECES)
    .map(([term, list]) => ({ term, count: list.length, entries: list }));
  // A word that only ever appears inside a kept phrase adds nothing beside the phrase.
  const phrases = recurring.filter(t => t.term.includes(' '));
  const kept = recurring.filter(
    t =>
      t.term.includes(' ') ||
      !phrases.some(p => p.count === t.count && p.term.split(' ').includes(t.term))
  );
  kept.sort(
    (a, b) =>
      b.count - a.count ||
      Number(b.term.includes(' ')) - Number(a.term.includes(' ')) ||
      a.term.localeCompare(b.term)
  );
  return kept.slice(0, MAX_THEMES);
}
