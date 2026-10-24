/**
 * Reading time: how long a piece of text takes to read, in calm whole minutes.
 *
 * 200 words a minute is deliberately slower than the usual adult average (about 238), so the
 * estimate does not make a student who reads more slowly feel behind. Pure: no DOM, no storage.
 *
 * @module features/companion/reading-time
 */

const DEFAULT_WPM = 200;

/** Words in a piece of text: runs of letters or digits, so dashes and punctuation do not count. */
export function countWords(text) {
  if (typeof text !== 'string') {
    return 0;
  }
  return (text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) || []).length;
}

/** Whole minutes to read `words` words, rounded up; 0 for none. */
export function readingMinutes(words, wpm = DEFAULT_WPM) {
  const speed = Number.isFinite(wpm) && wpm > 0 ? wpm : DEFAULT_WPM;
  return words > 0 ? Math.ceil(words / speed) : 0;
}

/** "About 4 minutes to read", or "" when there is nothing to read. */
export function readingTimeLabel(words, wpm = DEFAULT_WPM) {
  if (!(words > 0)) {
    return '';
  }
  if (words < (Number.isFinite(wpm) && wpm > 0 ? wpm : DEFAULT_WPM) / 2) {
    return 'Under a minute to read';
  }
  const minutes = readingMinutes(words, wpm);
  return `About ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} to read`;
}
