/**
 * The prompts the LMS cards send to the student's AI mode, and the tidy-up of what comes back.
 *
 * Pure: strings in, strings out, so the wording can be tested, and measured against a real model,
 * without a page. Every prompt speaks to the student as "you", adds nothing of its own and asks for
 * UK spelling; answerLines() then removes what small local models add anyway (a title line, a
 * "Here is..." opener, markdown marks), because a prompt alone does not hold them to it.
 *
 * @module features/companion/companion-prompts
 */

export const MAX_BRIEF_CHARS = 6000;
export const MAX_FEEDBACK_CHARS = 3000;
const MAX_CRITERIA = 30;
const MAX_CRITERION_CHARS = 400;

/** How every answer is voiced. One sentence set, so the three prompts cannot drift apart. */
const VOICE =
  'Speak to the student as "you". Start straight away, with no title, label or greeting. Use UK ' +
  'English spelling (for example "organise", "colour", "analyse").';

function criteriaList(criteria, withDetail) {
  return (criteria || [])
    .slice(0, MAX_CRITERIA)
    .map(c =>
      `- ${c.title}${withDetail && c.detail ? `: ${c.detail}` : ''}`.slice(0, MAX_CRITERION_CHARS)
    )
    .join('\n');
}

/**
 * "Summarise in plain words" in This assignment.
 * @param {Object} detail - an AssignmentDetail
 * @param {string} [addenda] - the learner-profile and reading-level additions, already worded
 * @returns {string}
 */
export function plainWordsPrompt(detail, addenda = '') {
  const criteria = criteriaList(detail?.criteria, false);
  return (
    'Rewrite this assignment brief for a student in plain words. Use short sentences, then a ' +
    'short list of the things to do. Add nothing that is not in the brief. Keep every rule, ' +
    'deadline and penalty in the brief, stated calmly and plainly. You are not the lecturer: ' +
    'say "your lecturer" or "your course", never "we", "us" or "our". ' +
    VOICE +
    `${addenda}\n\n` +
    `Brief:\n${(detail?.brief || []).join('\n').slice(0, MAX_BRIEF_CHARS)}` +
    (criteria ? `\n\nMarked on:\n${criteria}` : '')
  );
}

/** The headings of an outline written one heading per line with "- " lines under it. */
export function outlineHeadings(outline) {
  return String(outline ?? '')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('- '));
}

/**
 * The fuller outline in This assignment. The headings are AssisT's own, taken from the brief; the
 * model only adds questions under them, so it has no room to invent a section.
 * @param {Object} detail - an AssignmentDetail
 * @param {string} skeleton - the no-AI outline (brief-outline.js outlineFromDetail)
 * @returns {string}
 */
export function outlinePrompt(detail, skeleton) {
  const criteria = criteriaList(detail?.criteria, true);
  const brief = (detail?.brief || []).join('\n').slice(0, MAX_BRIEF_CHARS);
  return (
    'Add questions to this outline for a student to fill in. Keep these headings, in this ' +
    'order, and add no others:\n' +
    outlineHeadings(skeleton).join('\n') +
    '\n\nUnder each heading write two or three short questions the student can answer, each on ' +
    'its own line starting with "- ". Every line under a heading is a question to the student ' +
    'as "you" and ends with a question mark, never a statement. Do not write any of the essay ' +
    'and do not give answers. Use only what is in the brief and the marking criteria: add no ' +
    'facts, opinions or examples of your own. Plain text only, starting with the first ' +
    'heading. Use UK English spelling (for example "organise", "colour", "behaviour").' +
    `\n\nTitle: ${detail?.title || 'Assignment'}` +
    `\n\nBrief:\n${brief || '(no written brief)'}` +
    (criteria ? `\n\nMarked on:\n${criteria}` : '')
  );
}

const sameHeading = (a, b) =>
  a
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase() ===
  b
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase();

/**
 * The model's fuller outline, held to the skeleton: only the skeleton's headings, in its order,
 * and under each only lines that are questions. A statement, an invented section or a title line
 * is dropped, because the outline promises that nothing is written for the student.
 * @param {string} text - the model's answer
 * @param {string} skeleton - the no-AI outline the prompt was built from
 * @returns {string} the outline, or '' when the answer kept to none of it
 */
export function outlineFromAnswer(text, skeleton) {
  const headings = outlineHeadings(skeleton);
  const questions = new Map(headings.map(heading => [heading, []]));
  let current = null;
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw
      .replace(/^\s*#+\s*/, '')
      .replace(/\*\*/g, '')
      .trim();
    if (!line) {
      continue;
    }
    const bullet = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (!bullet) {
      current = headings.find(heading => sameHeading(heading, line.replace(/:$/, ''))) ?? null;
    } else if (current && bullet[1].endsWith('?')) {
      questions.get(current).push(bullet[1]);
    }
  }
  const out = [];
  for (const heading of headings) {
    const asked = questions.get(heading);
    if (asked.length > 0) {
      out.push(heading, ...asked.map(question => `- ${question}`), '');
    }
  }
  return out.join('\n').trim();
}

/**
 * "Summarise the themes" in the feedback library.
 * @param {Array<{term: string, count: number}>} themes - recurring points, already counted
 * @param {string[]} comments - the lecturers' words
 * @returns {string}
 */
export function themesPrompt(themes, comments) {
  const points = (themes || [])
    .map(t => `- ${t.term} (${t.count} ${t.count === 1 ? 'piece' : 'pieces'} of work)`)
    .join('\n');
  return (
    "Here are points that recur in a student's feedback from their lecturers. Write a short, " +
    'calm summary in plain words of what the lecturers often mention, and one small thing to ' +
    'try next time. Do not grade, rate or judge. Add nothing that is not in the feedback. Say ' +
    '"your lecturers" and "your work", never "the student". ' +
    VOICE +
    `\n\nRecurring points:\n${points}\n\nThe feedback:\n` +
    (comments || []).join('\n').slice(0, MAX_FEEDBACK_CHARS)
  );
}

/** A first line that only announces the answer: "Summary:", "Here is the brief in plain words:". */
const OPENER = /^(?:here(?:'s| is| are)\b|sure\b|certainly\b|okay\b|of course\b)[^.!?]*[:.!]?$/i;
/** A first line that is a title and nothing else: a few words, no sentence end, maybe a colon. */
const TITLE = /^[A-Z][^.!?]{0,60}:$/;

/**
 * An AI answer as plain lines for the card: markdown marks off, blank lines out, and a title or
 * "Here is..." line at the top dropped when something follows it.
 * @param {string} text
 * @returns {string[]}
 */
export function answerLines(text) {
  const lines = String(text ?? '')
    .split('\n')
    .map(line =>
      line
        .replace(/^[\s#>*-]+/, '')
        .replace(/\*\*/g, '')
        .trim()
    )
    .filter(Boolean);
  while (lines.length > 1 && (OPENER.test(lines[0]) || TITLE.test(lines[0]))) {
    lines.shift();
  }
  return lines;
}
