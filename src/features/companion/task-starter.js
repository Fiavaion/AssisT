/**
 * Task-initiation "Start here" companion.
 *
 * ADHD-aware task-initiation paralysis is a starting-friction problem, not a
 * knowledge problem — a student stuck on a blank assignment page usually
 * knows HOW to write an essay; they can't find the first move. This module
 * turns an assignment's title/description into a concrete, tiny, verb-first
 * first step so the barrier to starting drops to "doable in under 5 minutes."
 *
 * Pure, synchronous, no AI, no network, no chrome.*, no DOM — safe to unit
 * test and to run from any context (content script, popup, offscreen). The
 * LLM prompt builder/parser are included for an optional AI-personalised
 * variant, but the deterministic templates in `firstSteps` always work with
 * AI fully off.
 */

/**
 * @typedef {'essay'|'discussion'|'quiz'|'reading'|'presentation'|'project'|'problem-set'|'generic'} AssignmentType
 */

/** How long the "just start" timer runs, in minutes. */
export const STARTER_TIMER_MINUTES = 5;

// Ordered most-specific-first; deterministic precedence — the first type
// whose signal fires wins. Keep discussion/quiz/reading ahead of essay so a
// "read chapter 4 and post a reply" blurb resolves to discussion, not essay.
const TYPE_SIGNALS = [
  { type: 'quiz', re: /\b(quiz|test|exam|multiple[- ]choice|midterm|final exam)\b/i },
  {
    type: 'discussion',
    re: /\b(discussion board|discussion post|post (?:a reply|your reply|and reply)|reply to (?:a |your )?(?:classmate|peer|thread)|forum post|respond to (?:at least )?\d+ (?:classmates|peers)|threaded discussion)\b/i,
  },
  {
    type: 'presentation',
    re: /\b(presentation|slide deck|slides|present(?:ing|ed)? (?:to|your)|powerpoint|pitch deck|poster session)\b/i,
  },
  {
    type: 'problem-set',
    re: /\b(problem set|problem[- ]?sets|solve (?:the |these |all )?(?:problems|equations|exercises)|worksheet|exercises? \d|homework problems|show your work)\b/i,
  },
  {
    type: 'reading',
    re: /\b(read (?:chapter|pages|the article|the text)|assigned reading|reading response|chapters? \d|pages? \d+[-–]\d+|read and (?:annotate|summarize))\b/i,
  },
  {
    type: 'project',
    re: /\b(group project|final project|capstone|project proposal|build a|design and build|term project)\b/i,
  },
  {
    type: 'essay',
    re: /\b(essay|paper|write (?:a|an|\d)|words?\b.*\b(minimum|maximum|count)|\d+[- ]word|research paper|thesis statement|argumentative|persuasive essay)\b/i,
  },
  // Broader, weaker discussion/reading fallbacks checked after the stronger
  // essay signal so "discuss the reading in your essay" still reads as essay.
  {
    type: 'discussion',
    re: /\b(discuss(?:ion)?|post (?:your|a) (?:thoughts|reaction|response))\b/i,
  },
  { type: 'reading', re: /\bread\b/i },
];

/**
 * Detect the assignment type from combined title + description text using
 * ordered keyword heuristics. Deterministic: same input always yields the
 * same type. Falls back to 'generic' when nothing matches.
 * @param {string} text
 * @returns {AssignmentType}
 */
export function detectAssignmentType(text) {
  const safeText = typeof text === 'string' ? text : '';
  if (!safeText.trim()) {
    return 'generic';
  }

  for (const { type, re } of TYPE_SIGNALS) {
    if (re.test(safeText)) {
      return type;
    }
  }
  return 'generic';
}

/**
 * Type-specific, warm, verb-first micro-step templates. Each list has
 * exactly 3 steps; step 1 is always doable in under 5 minutes. Never uses
 * dismissive "just do it" language.
 * @type {Record<AssignmentType, string[]>}
 */
const STEP_TEMPLATES = {
  essay: [
    'Write one sentence saying what you think the answer is — rough is fine',
    'List two things you already know about the topic, in any order',
    'Open a blank document and paste in the assignment prompt as a title',
  ],
  discussion: [
    'Jot two words about your first reaction to the topic',
    'Read just the first reply someone else posted, if there is one',
    'Type one sentence — you can add more once it exists',
  ],
  quiz: [
    'Open the quiz page and look at just the first question',
    'Write down what topic the quiz covers, in a few words',
    'Set a 5-minute timer and skim your notes for that topic only',
  ],
  reading: [
    'Read just the first paragraph and the headings',
    'Note the title and how many pages it is — nothing else yet',
    'Skim the first sentence of each section for one minute',
  ],
  presentation: [
    'Write the title of your presentation on a blank slide',
    'List three words that describe what it is about',
    'Open the template and pick a colour or theme — that counts as starting',
  ],
  project: [
    'Write one sentence describing what the finished project looks like',
    'List one thing you will need to start, like a tool or a file',
    'Create a new folder or document with the project name',
  ],
  'problem-set': [
    'Open the first problem and copy it out by hand',
    'Circle or underline the numbers and units in problem one',
    'Write down which topic or formula problem one is testing',
  ],
  generic: [
    'Open the assignment page and read just the title',
    'Write one sentence about what this task is asking for',
    'Set a 5-minute timer and look at it for that long, nothing more',
  ],
};

/**
 * Generate 3 concrete, verb-first, type-specific micro-steps for the given
 * assignment. Deterministic — no AI. Step 1 is always doable in under 5
 * minutes; every step is <= 90 characters and free of dismissive language.
 * @param {{title?: string, description?: string}} [assignment]
 * @returns {string[]} exactly 3 steps
 */
export function firstSteps(assignment) {
  const title = assignment && typeof assignment.title === 'string' ? assignment.title : '';
  const description =
    assignment && typeof assignment.description === 'string' ? assignment.description : '';
  const type = detectAssignmentType(`${title} ${description}`);
  const template = STEP_TEMPLATES[type] || STEP_TEMPLATES.generic;
  return template.slice(0, 3);
}

/**
 * Build a prompt asking an LLM for exactly 3 ultra-small first actions for
 * this specific assignment, as a strict JSON array of strings.
 * @param {{title?: string, description?: string}} [assignment]
 * @returns {string}
 */
export function buildStepsPrompt(assignment) {
  const title =
    assignment && typeof assignment.title === 'string' && assignment.title.trim()
      ? assignment.title.trim()
      : 'Untitled assignment';
  const description =
    assignment && typeof assignment.description === 'string' ? assignment.description.trim() : '';

  return [
    'A student is stuck on a blank page before starting this assignment and needs the tiniest possible first move.',
    `Assignment title: ${title}`,
    description
      ? `Assignment description: ${description}`
      : 'Assignment description: (none provided)',
    '',
    'Suggest exactly 3 ultra-small first actions, specific to THIS assignment (not generic advice).',
    `Each action must be concrete, verb-first, and 90 characters or fewer.`,
    'The first action must be doable in under 5 minutes.',
    'Never use dismissive language like "just start" or "simply".',
    '',
    'Respond with ONLY a strict JSON array of exactly 3 strings, no other text. Example:',
    '["Write one sentence about what the assignment is asking", "List two things you already know", "Open a blank document"]',
  ].join('\n');
}

/**
 * Tolerantly extract a JSON array from a raw LLM response: strips Markdown
 * code fences and surrounding prose, then locates the first top-level `[...]`
 * array. Enforces exactly 3 non-empty strings; strings longer than 120
 * characters are trimmed with an ellipsis rather than rejected outright.
 * Returns null on anything that can't be coerced into a valid 3-step list.
 * @param {string} text
 * @returns {string[]|null}
 */
export function parseStepsResponse(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return null;
  }

  // Strip Markdown code fences (```json ... ``` or ``` ... ```).
  const unfenced = text.replace(/```[a-zA-Z]*\n?/g, '').replace(/```/g, '');

  // Find the first balanced-looking JSON array in the text.
  const start = unfenced.indexOf('[');
  const end = unfenced.lastIndexOf(']');
  if (start === -1 || end === -1 || end < start) {
    return null;
  }

  const candidate = unfenced.slice(start, end + 1);

  let parsed;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return null;
  }

  if (!Array.isArray(parsed) || parsed.length !== 3) {
    return null;
  }

  const steps = [];
  for (const item of parsed) {
    if (typeof item !== 'string') {
      return null;
    }
    const trimmed = item.trim();
    if (!trimmed) {
      return null;
    }
    steps.push(trimmed.length > 120 ? `${trimmed.slice(0, 117)}...` : trimmed);
  }

  return steps;
}
