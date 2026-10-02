/**
 * Reading-level dial — one preference that shapes AI summaries and simplification output.
 *
 * Three honest levels (no reading-age pseudoscience in the UI copy): standard, plain language,
 * and very plain. The addendum is appended to the summarization/simplification prompts; empty
 * when the summaryDial companion toggle is off or the level is standard.
 *
 * @module features/companion/reading-level
 */

import { isCompanionEnabled } from './companion-settings.js';

const READING_LEVEL_KEY = 'companionReadingLevel';

export const READING_LEVELS = [
  { id: 'standard', label: 'Standard', addendum: '' },
  {
    id: 'plain',
    label: 'Plain language',
    addendum:
      'Write in plain language: short sentences, common words, one idea per sentence, and keep any list to a few items.',
  },
  {
    id: 'very-plain',
    label: 'Very plain',
    addendum:
      // Swap, never add: asking for each technical term to be explained in brackets pulled against
      // a 1-2 sentence summary, and a small local model kept the brackets and dropped the brevity.
      'Write as plainly as possible: very short sentences, everyday words only, one idea per sentence. Use an everyday word in place of a technical term.',
  },
];

export async function getReadingLevel() {
  const stored = await chrome.storage.local.get(READING_LEVEL_KEY);
  const id = stored[READING_LEVEL_KEY];
  return READING_LEVELS.some(l => l.id === id) ? id : 'standard';
}

export async function setReadingLevel(id) {
  if (!READING_LEVELS.some(l => l.id === id)) {
    throw new Error(`Unknown reading level: ${id}`);
  }
  await chrome.storage.local.set({ [READING_LEVEL_KEY]: id });
}

/**
 * The prompt addendum for the current level ('' when off or standard).
 * @returns {Promise<string>}
 */
export async function getReadingLevelAddendum() {
  try {
    if (!(await isCompanionEnabled('summaryDial'))) {
      return '';
    }
    const level = await getReadingLevel();
    const found = READING_LEVELS.find(l => l.id === level);
    return found && found.addendum ? `\n\n${found.addendum}` : '';
  } catch {
    return '';
  }
}
