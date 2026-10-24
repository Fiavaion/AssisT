import {
  countWords,
  readingMinutes,
  readingTimeLabel,
} from '../../../src/features/companion/reading-time.js';

describe('reading time', () => {
  test('counts words across spaces, newlines and punctuation', () => {
    expect(countWords('One two,  three\nfour — five.')).toBe(5);
    expect(countWords('')).toBe(0);
    expect(countWords(null)).toBe(0);
  });

  test('rounds up to whole minutes at a calm 200 words a minute by default', () => {
    expect(readingMinutes(0)).toBe(0);
    expect(readingMinutes(1)).toBe(1);
    expect(readingMinutes(200)).toBe(1);
    expect(readingMinutes(201)).toBe(2);
    expect(readingMinutes(1000, 250)).toBe(4);
  });

  test('a speed that is not a positive number falls back to the default', () => {
    expect(readingMinutes(400, 0)).toBe(2);
    expect(readingMinutes(400, NaN)).toBe(2);
  });

  test('says it in plain words', () => {
    expect(readingTimeLabel(0)).toBe('');
    expect(readingTimeLabel(30)).toBe('Under a minute to read');
    expect(readingTimeLabel(200)).toBe('About 1 minute to read');
    expect(readingTimeLabel(1250)).toBe('About 7 minutes to read');
  });
});
