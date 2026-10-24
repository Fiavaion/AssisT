/**
 * Unit tests for feedback-themes.js: words and phrases that recur across the student's feedback.
 */

const { findThemes } = require('../../../src/features/companion/feedback-themes.js');

const e = (key, ...texts) => ({
  key,
  title: key,
  comments: texts.map(text => ({ author: 'L', text })),
  rubric: [],
});

describe('findThemes', () => {
  it('finds a word that comes up in two or more pieces of work', () => {
    const themes = findThemes([
      e('a', 'Your referencing needs care.'),
      e('b', 'Good, but the referencing slipped.'),
      e('c', 'Lovely structure.'),
    ]);
    const hit = themes.find(t => t.term === 'referencing');
    expect(hit.count).toBe(2);
    expect(hit.entries.map(x => x.key)).toEqual(['a', 'b']);
  });

  it('counts distinct assignments, not repeats inside one', () => {
    expect(
      findThemes([e('a', 'Sources, sources, sources.'), e('b', 'Nothing else here.')])
    ).toEqual([]);
  });

  it('folds simple plurals and ignores case', () => {
    const themes = findThemes([e('a', 'More Sources please'), e('b', 'one source is thin')]);
    expect(themes.map(t => t.term)).toContain('source');
  });

  it('finds two-word phrases and prefers them to their single words', () => {
    const themes = findThemes([
      e('a', 'Add a topic sentence.'),
      e('b', 'Each paragraph needs a topic sentence.'),
    ]);
    expect(themes.map(t => t.term)).toContain('topic sentence');
    expect(themes.map(t => t.term)).not.toContain('topic');
  });

  it('reads rubric comments too', () => {
    const rubric = [{ title: 'Sources', comment: 'Use more evidence.' }];
    const themes = findThemes([
      { key: 'a', comments: [], rubric },
      { key: 'b', comments: [{ author: 'L', text: 'Evidence is thin.' }], rubric: [] },
    ]);
    expect(themes.map(t => t.term)).toContain('evidence');
  });

  it('removes stopwords and keeps at most six themes', () => {
    const text = 'alpha bravo charlie delta echo foxtrot golf hotel';
    expect(findThemes([e('a', text), e('b', text)]).length).toBeLessThanOrEqual(6);
    expect(findThemes([e('a', 'the and with this'), e('b', 'the and with this')])).toEqual([]);
  });

  it('copes with empty input', () => {
    expect(findThemes([])).toEqual([]);
    expect(findThemes(undefined)).toEqual([]);
  });
});
