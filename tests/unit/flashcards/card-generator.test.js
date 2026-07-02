/**
 * Deterministic flashcard-generation tests.
 */

import {
  fromCitation,
  fromHighlight,
  buildGenerationPrompt,
  parseGenerationResponse,
} from '../../../src/features/flashcards/card-generator.js';

describe('fromCitation', () => {
  test('builds both a who-wrote and a year card when all fields are present', () => {
    const cards = fromCitation({ title: 'Deep Work', authors: ['Cal Newport'], year: 2016 });
    expect(cards).toEqual([
      { front: 'Who wrote "Deep Work"?', back: 'Cal Newport' },
      { front: 'Year of "Deep Work"?', back: '2016' },
    ]);
  });

  test('accepts authors as {given, family} objects', () => {
    const cards = fromCitation({
      title: 'A Study',
      authors: [{ given: 'Ada', family: 'Lovelace' }, { given: 'Alan', family: 'Turing' }],
    });
    expect(cards).toEqual([{ front: 'Who wrote "A Study"?', back: 'Ada Lovelace, Alan Turing' }]);
  });

  test('accepts authors as a plain string', () => {
    const cards = fromCitation({ title: 'Solo Paper', authors: 'Jane Smith' });
    expect(cards).toEqual([{ front: 'Who wrote "Solo Paper"?', back: 'Jane Smith' }]);
  });

  test('omits the authors card when authors are absent', () => {
    const cards = fromCitation({ title: 'No Author Book', year: 1999 });
    expect(cards).toEqual([{ front: 'Year of "No Author Book"?', back: '1999' }]);
  });

  test('omits the year card when year is absent', () => {
    const cards = fromCitation({ title: 'Undated Work', authors: 'X. Author' });
    expect(cards).toEqual([{ front: 'Who wrote "Undated Work"?', back: 'X. Author' }]);
  });

  test('produces no cards when there is no title', () => {
    expect(fromCitation({ authors: 'Someone', year: 2020 })).toEqual([]);
  });

  test('produces no cards for a non-object citation', () => {
    expect(fromCitation(null)).toEqual([]);
    expect(fromCitation(undefined)).toEqual([]);
    expect(fromCitation('not a citation')).toEqual([]);
  });

  test('produces no cards for a completely empty citation', () => {
    expect(fromCitation({})).toEqual([]);
  });

  test('ignores an empty authors array', () => {
    const cards = fromCitation({ title: 'Empty Authors', authors: [], year: 2001 });
    expect(cards).toEqual([{ front: 'Year of "Empty Authors"?', back: '2001' }]);
  });
});

describe('fromHighlight', () => {
  const LONG_TEXT =
    'The extraordinary discovery changed everything we knew about ancient history forever.';

  test('returns null for text shorter than 8 words', () => {
    expect(fromHighlight({ text: 'Too short a sentence here' })).toBeNull();
  });

  test('returns null for empty or non-string text', () => {
    expect(fromHighlight({ text: '' })).toBeNull();
    expect(fromHighlight({ text: '   ' })).toBeNull();
    expect(fromHighlight({ text: 42 })).toBeNull();
    expect(fromHighlight({})).toBeNull();
  });

  test('blanks the longest eligible content word', () => {
    const card = fromHighlight({ text: LONG_TEXT });
    expect(card.back).toBe('extraordinary');
    expect(card.front).toBe(
      'The ____ discovery changed everything we knew about ancient history forever.'
    );
  });

  test('is deterministic: same input always yields the same card', () => {
    const first = fromHighlight({ text: LONG_TEXT });
    const second = fromHighlight({ text: LONG_TEXT });
    expect(first).toEqual(second);
  });

  test('breaks length ties by picking the first occurrence', () => {
    const text = 'alpha bravo delta could would about tiger eagle now here';
    const card = fromHighlight({ text });
    expect(card.back).toBe('alpha');
  });

  test('skips stopwords and short words, returning null when no candidate remains', () => {
    const text = 'when about there which would could these those where while';
    expect(fromHighlight({ text })).toBeNull();
  });

  test('attaches a trimmed pageTitle when provided', () => {
    const card = fromHighlight({ text: LONG_TEXT, pageTitle: '  My Notes Page  ' });
    expect(card.pageTitle).toBe('My Notes Page');
  });

  test('omits pageTitle when not provided or blank', () => {
    const withoutTitle = fromHighlight({ text: LONG_TEXT });
    expect(withoutTitle).not.toHaveProperty('pageTitle');

    const blankTitle = fromHighlight({ text: LONG_TEXT, pageTitle: '   ' });
    expect(blankTitle).not.toHaveProperty('pageTitle');
  });
});

describe('buildGenerationPrompt', () => {
  test('requests the default count of 5 cards', () => {
    const prompt = buildGenerationPrompt('Photosynthesis converts light into chemical energy.');
    expect(prompt).toContain('Generate exactly 5 flashcards');
  });

  test('honours a custom count', () => {
    const prompt = buildGenerationPrompt('Some material.', 12);
    expect(prompt).toContain('Generate exactly 12 flashcards');
  });

  test('embeds the source text and requests strict JSON', () => {
    const prompt = buildGenerationPrompt('Mitochondria are the powerhouse of the cell.', 3);
    expect(prompt).toContain('Mitochondria are the powerhouse of the cell.');
    expect(prompt).toContain('"front"');
    expect(prompt).toContain('"back"');
  });

  test('tolerates a non-string sourceText without throwing', () => {
    expect(() => buildGenerationPrompt(null)).not.toThrow();
    expect(() => buildGenerationPrompt(undefined)).not.toThrow();
  });
});

describe('parseGenerationResponse', () => {
  test('parses a plain JSON array', () => {
    const text = '[{"front":"Q1","back":"A1"},{"front":"Q2","back":"A2"}]';
    expect(parseGenerationResponse(text)).toEqual([
      { front: 'Q1', back: 'A1' },
      { front: 'Q2', back: 'A2' },
    ]);
  });

  test('strips a markdown JSON code fence', () => {
    const text = '```json\n[{"front":"Q1","back":"A1"}]\n```';
    expect(parseGenerationResponse(text)).toEqual([{ front: 'Q1', back: 'A1' }]);
  });

  test('extracts the array from surrounding prose', () => {
    const text = 'Sure, here are your cards:\n[{"front":"Q1","back":"A1"}]\nEnjoy!';
    expect(parseGenerationResponse(text)).toEqual([{ front: 'Q1', back: 'A1' }]);
  });

  test('tolerates trailing commas at both object and array level', () => {
    const text = '[{"front":"Q1","back":"A1",},{"front":"Q2","back":"A2"},]';
    expect(parseGenerationResponse(text)).toEqual([
      { front: 'Q1', back: 'A1' },
      { front: 'Q2', back: 'A2' },
    ]);
  });

  test('returns null for unparsable garbage', () => {
    expect(parseGenerationResponse('not json at all, sorry!')).toBeNull();
  });

  test('returns null when the JSON is a non-array value', () => {
    expect(parseGenerationResponse('{"front":"Q1","back":"A1"}')).toBeNull();
  });

  test('filters out malformed items and keeps well-formed ones', () => {
    const text = '[{"front":"Q1","back":"A1"},{"front":""},{"back":"A3"},{"front":"Q4","back":"A4"}]';
    expect(parseGenerationResponse(text)).toEqual([
      { front: 'Q1', back: 'A1' },
      { front: 'Q4', back: 'A4' },
    ]);
  });

  test('returns null when every item is malformed', () => {
    const text = '[{"front":""},{"back":""},{"nope":true}]';
    expect(parseGenerationResponse(text)).toBeNull();
  });

  test('returns null for empty, whitespace-only, or non-string input', () => {
    expect(parseGenerationResponse('')).toBeNull();
    expect(parseGenerationResponse('   ')).toBeNull();
    expect(parseGenerationResponse(null)).toBeNull();
    expect(parseGenerationResponse(undefined)).toBeNull();
    expect(parseGenerationResponse(42)).toBeNull();
  });

  test('round-trips a well-formed model response built around the prompt contract', () => {
    const modelResponse =
      '```json\n[\n  {"front": "What is 2+2?", "back": "4"},\n  {"front": "Capital of France?", "back": "Paris"}\n]\n```';
    expect(parseGenerationResponse(modelResponse)).toEqual([
      { front: 'What is 2+2?', back: '4' },
      { front: 'Capital of France?', back: 'Paris' },
    ]);
  });
});
