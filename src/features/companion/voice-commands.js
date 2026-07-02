/**
 * Voice-command grammar for hands-free control of AssisT.
 *
 * Pure module: no chrome.* APIs, no DOM. Takes a FINAL transcript string
 * (as produced by the STT engine's onResult/finalTranscript path) and
 * either recognises it as a command or returns null so the caller treats
 * it as ordinary dictation.
 *
 * Matching is deliberately conservative: the whole utterance (after an
 * optional wake word and a single leading filler are stripped) must match
 * a known phrase exactly. This avoids swallowing dictation text that
 * merely mentions a command word mid-sentence ("she told me to stop
 * reading" must stay dictation, not fire stop-reading).
 */

const WAKE_WORD = 'assist';

// Tolerate exactly one of these as a leading filler, in addition to the
// wake word (in either order): "assist please read this page",
// "please read this page", "hey open my library".
const FILLERS = ['could you', 'can you', 'please', 'hey'];

// Exact-phrase commands: normalized utterance -> action.
// (start-focus phrases WITHOUT a spoken duration also live here; the
// duration-bearing forms are matched separately via FOCUS_ARG_RE.)
const PHRASE_ACTIONS = {
  // read-page
  'read this page': 'read-page',
  'read the page': 'read-page',
  'read this': 'read-page',
  'read page': 'read-page',
  'read aloud': 'read-page',
  'start reading': 'read-page',

  // stop-reading
  stop: 'stop-reading',
  'stop reading': 'stop-reading',
  pause: 'stop-reading',
  'pause reading': 'stop-reading',

  // save-citation
  'cite this source': 'save-citation',
  'cite this': 'save-citation',
  'save citation': 'save-citation',
  'save this citation': 'save-citation',
  'capture source': 'save-citation',
  'capture this source': 'save-citation',

  // open-library
  'open my library': 'open-library',
  'open library': 'open-library',
  'open my citations': 'open-library',
  'open citations': 'open-library',

  // whats-due
  'whats due': 'whats-due',
  'what is due': 'whats-due',
  'whats due this week': 'whats-due',
  'what is due this week': 'whats-due',
  'show deadlines': 'whats-due',
  'show my deadlines': 'whats-due',

  // start-focus (no duration spoken)
  'start a focus session': 'start-focus',
  'start focus session': 'start-focus',
  'focus session': 'start-focus',
  'start a pomodoro': 'start-focus',
  'start pomodoro': 'start-focus',

  // summarize
  'summarize this': 'summarize',
  'summarize this page': 'summarize',
  'summarize the page': 'summarize',

  // simplify
  'simplify this': 'simplify',
  'simplify this page': 'simplify',
  'simplify the page': 'simplify',

  // open-calculator
  'open calculator': 'open-calculator',
  'open the calculator': 'open-calculator',

  // help
  help: 'help',
  'what can i say': 'help',
  'show help': 'help',
  'voice commands help': 'help',
};

// start-focus WITH a spoken duration: "focus for five minutes",
// "start a pomodoro for 10 minutes", "start a focus session for
// twenty five minutes".
const FOCUS_ARG_RE =
  /^(?:start (?:a )?focus session for|start (?:a )?pomodoro for|focus for|pomodoro for)\s+(.+?)\s+minutes?$/;

const ONES = {
  zero: 0,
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
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

/**
 * Screen-reader-friendly catalogue for a "what can I say" help overlay.
 * @type {Array<{action: string, example: string, description: string}>}
 */
export const COMMAND_HELP = [
  {
    action: 'read-page',
    example: 'Read this page',
    description: 'Start reading the current page aloud.',
  },
  {
    action: 'stop-reading',
    example: 'Stop reading',
    description: 'Stop or pause text-to-speech playback.',
  },
  {
    action: 'save-citation',
    example: 'Cite this source',
    description: 'Save a citation for the current page or selection.',
  },
  { action: 'open-library', example: 'Open my library', description: 'Open the citation library.' },
  { action: 'whats-due', example: "What's due this week", description: 'Show upcoming deadlines.' },
  {
    action: 'start-focus',
    example: 'Start a focus session for 25 minutes',
    description: 'Start a focus/pomodoro timer, optionally with a spoken duration.',
  },
  {
    action: 'summarize',
    example: 'Summarize this page',
    description: 'Ask AI to summarize the current page.',
  },
  {
    action: 'simplify',
    example: 'Simplify this',
    description: 'Ask AI to simplify the current page text.',
  },
  {
    action: 'open-calculator',
    example: 'Open calculator',
    description: 'Open the accessible calculator.',
  },
  {
    action: 'help',
    example: 'What can I say',
    description: 'Show the list of available voice commands.',
  },
];

/**
 * Lowercase, strip punctuation, collapse whitespace.
 * @param {string} text
 * @returns {string}
 */
function normalize(text) {
  return text
    .toLowerCase()
    .replace(/['"]/g, '') // drop apostrophes/quotes: "what's" -> "whats"
    .replace(/[.,!?;:()-]/g, ' ') // other punctuation becomes a word break
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strip at most one leading wake word ("assist") and at most one leading
 * filler phrase, in either order.
 * @param {string} normalized
 * @returns {string}
 */
function stripLeadIns(normalized) {
  let words = normalized.length ? normalized.split(' ') : [];
  let wakeStripped = false;
  let fillerStripped = false;
  let changed = true;

  while (changed && (!wakeStripped || !fillerStripped)) {
    changed = false;

    if (!wakeStripped && words[0] === WAKE_WORD) {
      words = words.slice(1);
      wakeStripped = true;
      changed = true;
      continue;
    }

    if (!fillerStripped) {
      for (const filler of FILLERS) {
        const fillerWords = filler.split(' ');
        if (
          words.length >= fillerWords.length &&
          words.slice(0, fillerWords.length).join(' ') === filler
        ) {
          words = words.slice(fillerWords.length);
          fillerStripped = true;
          changed = true;
          break;
        }
      }
    }
  }

  return words.join(' ').trim();
}

/**
 * Parse a spoken number phrase ("five", "twenty five") or a literal digit
 * string ("25") into an integer.
 * @param {string} phrase
 * @returns {number|null}
 */
function parseNumberPhrase(phrase) {
  const trimmed = phrase.trim();
  if (!trimmed) {
    return null;
  }

  if (/^\d+$/.test(trimmed)) {
    return parseInt(trimmed, 10);
  }

  const words = trimmed.split(/\s+/).filter(Boolean);

  if (words.length === 1) {
    if (Object.prototype.hasOwnProperty.call(ONES, words[0])) {
      return ONES[words[0]];
    }
    if (Object.prototype.hasOwnProperty.call(TENS, words[0])) {
      return TENS[words[0]];
    }
    return null;
  }

  if (
    words.length === 2 &&
    Object.prototype.hasOwnProperty.call(TENS, words[0]) &&
    Object.prototype.hasOwnProperty.call(ONES, words[1]) &&
    ONES[words[1]] > 0 &&
    ONES[words[1]] < 10
  ) {
    return TENS[words[0]] + ONES[words[1]];
  }

  return null;
}

/**
 * Parse a final STT transcript into a companion voice command.
 * @param {string} transcript - a FINAL transcript (not interim/partial).
 * @returns {{action: string, args?: Object, matchedPhrase: string}|null}
 *   null means "not a recognised command" — treat as dictation.
 */
export function parseCommand(transcript) {
  if (typeof transcript !== 'string') {
    return null;
  }

  const normalized = normalize(transcript);
  if (!normalized) {
    return null;
  }

  const stripped = stripLeadIns(normalized);
  if (!stripped) {
    return null;
  }

  const exactAction = PHRASE_ACTIONS[stripped];
  if (exactAction) {
    return { action: exactAction, matchedPhrase: stripped };
  }

  const focusMatch = stripped.match(FOCUS_ARG_RE);
  if (focusMatch) {
    const minutes = parseNumberPhrase(focusMatch[1]);
    if (minutes !== null && minutes > 0) {
      return { action: 'start-focus', args: { minutes }, matchedPhrase: stripped };
    }
  }

  return null;
}
