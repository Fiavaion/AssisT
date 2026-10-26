/**
 * Brief to outline: turns an assignment's brief and marking criteria into a skeleton the student
 * fills in, for the blank-page moment. It lays out headings and short prompts only; it never
 * writes the student's content.
 *
 *  - outlineFromDetail: the no-AI outline, from the criteria (or the brief's paragraphs).
 *  - buildOutlinePrompt: the prompt for the optional fuller outline via the student's AI mode.
 *  - renderOutlineSection: the buttons, the read-only result and Copy, for the This assignment card.
 *
 * Everything is injected through `deps`, so the card's live region and the shared AI client (which
 * applies the student's AI mode and consent) are reused and tests need neither.
 *
 * @module features/companion/brief-outline
 */

import { companionButton } from './companion-ui.js';
import { injectAIBadgeStyles } from '../../utils/ai-badge.js';

/** Most of the brief sent to the AI. */
const MAX_BRIEF_CHARS = 6000;
const MAX_MAIN_POINTS = 4;
const MAX_PROMPT_CHARS = 110;
const MAX_HEADING_WORDS = 6;
const MAX_SECTIONS = 6;
const PROMPTS_PER_SECTION = 2;
const SMALL_WORDS = new Set(['a', 'an', 'the', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'with']);
const ESSAY_WORDS = /\b(?:essay|dissertation|argue|argument|discuss|critically)\b/i;
/** Sections that are logistics or reference, not something the student writes: left out. */
const NOT_OUTLINE =
  /^(?:schedule|timeline|key dates|dates|deadlines?|examples?|references?|reading list|further reading|resources|useful links|links|bibliography|contacts?|tutor contacts?|staff contacts?|contact details|office hours|tutors?)$/i;
const LINK = /https?:\/\/|www\./i;

const BADGE_ICONS = { cloud: '☁️', local: '💻', webllm: '🌐' };

let idCounter = 0;

function shorten(text) {
  const one = String(text).replace(/\s+/g, ' ').trim();
  return one.length > MAX_PROMPT_CHARS ? `${one.slice(0, MAX_PROMPT_CHARS - 1).trimEnd()}…` : one;
}

function firstSentence(paragraph) {
  const text = String(paragraph).replace(/\s+/g, ' ').trim();
  const match = text.match(/^.*?[.!?](?=\s|$)/);
  return shorten(match ? match[0] : text);
}

/**
 * How strong a heading looks: 2 for ALL CAPS, 1 for ending in a colon, 0 otherwise (Title Case).
 * Briefs often put "Briefing:" items under a "SCHEDULE" heading, so strength tells a sub-heading
 * from the next section.
 */
function headingRank(line) {
  const text = String(line).replace(/\s+/g, ' ').trim();
  const letters = text.replace(/[^A-Za-z]/g, '');
  if (letters.length > 1 && letters === letters.toUpperCase()) {
    return 2;
  }
  return text.endsWith(':') ? 1 : 0;
}

/**
 * Is this brief line a section heading of the brief's own: a few words, no closing full stop, and
 * either ending in a colon, ALL CAPS, or Title Case.
 */
function isHeadingLine(line) {
  const text = String(line).replace(/\s+/g, ' ').trim();
  const words = text.replace(/:$/, '').split(' ').filter(Boolean);
  if (words.length === 0 || words.length > MAX_HEADING_WORDS || /[.!?]$/.test(text)) {
    return false;
  }
  if (headingRank(text) > 0) {
    return true;
  }
  return words.every((word, i) => /^[A-Z]/.test(word) || (i > 0 && SMALL_WORDS.has(word)));
}

/**
 * The brief split at its heading lines: [{heading, body: string[]}], or [] with under two.
 * Logistics and reference sections (a schedule, examples, links) are left out, with any Title Case
 * sub-headings under them ("Briefing", "Ideas presentation"), until the next major heading. Lines
 * carrying a link are left out too: they are things to look at, not points to write about.
 */
function briefSections(brief) {
  const sections = [];
  let current = null;
  /** The rank of the heading being left out, or -1 when nothing is. */
  let skippedRank = -1;
  for (const paragraph of brief) {
    if (isHeadingLine(paragraph)) {
      const heading = paragraph.replace(/\s+/g, ' ').trim().replace(/:$/, '');
      const rank = headingRank(paragraph);
      // A weaker heading straight under a section heading ("DELIVERABLES" then "Deck containing:")
      // is that section's first line, not a section of its own.
      if (current && current.body.length === 0 && rank < current.rank) {
        current.body.push(paragraph);
        continue;
      }
      // Only a heading at least as strong as the left-out one ends it; weaker ones sit under it.
      if (skippedRank < 0 || rank >= skippedRank) {
        skippedRank = NOT_OUTLINE.test(heading) ? rank : -1;
      }
      current = skippedRank >= 0 ? null : { heading, rank, body: [] };
      if (current) {
        sections.push(current);
      }
    } else if (!LINK.test(paragraph)) {
      current?.body.push(paragraph);
    }
  }
  return sections.length >= 2 ? sections.slice(0, MAX_SECTIONS) : [];
}

/** Each section as its heading and one or two "- " prompts from its first sentences. */
function sectionLines(sections) {
  const lines = [];
  for (const { heading, body } of sections) {
    const prompts = body.slice(0, PROMPTS_PER_SECTION).map(firstSentence);
    lines.push(heading);
    for (const prompt of prompts.length > 0 ? prompts : ['What does this part ask of you?']) {
      lines.push(`- ${prompt}`);
    }
    lines.push('');
  }
  return lines;
}

/**
 * The no-AI outline as plain text: a heading per line, a "- " prompt line under it.
 * @param {Object} detail - an AssignmentDetail (adapters/assignment-detail.js)
 * @returns {string}
 */
export function outlineFromDetail(detail) {
  const criteria = detail?.criteria || [];
  const brief = detail?.brief || [];
  const sections = criteria.length === 0 ? briefSections(brief) : [];
  const essayShaped = ESSAY_WORDS.test(`${detail?.title || ''} ${brief.join(' ')}`);
  if (sections.length > 0 && !essayShaped) {
    return sectionLines(sections).join('\n').trim();
  }
  const mainPoints = brief.filter(paragraph => !isHeadingLine(paragraph));
  const out = ['Introduction', '- What is this about, and what will you show?', ''];

  if (criteria.length > 0) {
    criteria.forEach((c, index) => {
      out.push(c.title || `Part ${index + 1}`);
      out.push(
        `- ${c.detail ? shorten(c.detail) : 'What will you say here, and what is your evidence?'}`
      );
      out.push('');
    });
  } else if (sections.length > 0) {
    out.push(...sectionLines(sections));
  } else if (mainPoints.length > 0) {
    mainPoints.slice(0, MAX_MAIN_POINTS).forEach((paragraph, index) => {
      out.push(`Main point ${index + 1}`);
      out.push(`- ${firstSentence(paragraph)}`);
      out.push('');
    });
  } else {
    out.push('Main points', '- What are the two or three things you want to say?', '');
  }

  out.push('Conclusion', '- What did you show, and what is the one thing to remember?');
  return out.join('\n');
}

/**
 * The prompt for a fuller outline. Asks for headings and one or two prompts each, never prose.
 * @param {Object} detail
 * @returns {string}
 */
export function buildOutlinePrompt(detail) {
  const criteria = (detail?.criteria || [])
    .map(c => `- ${c.title}${c.detail ? `: ${c.detail}` : ''}`)
    .join('\n');
  const brief = (detail?.brief || []).join('\n').slice(0, MAX_BRIEF_CHARS);
  return (
    'Make an outline for a student to fill in for this assignment. Give a heading for each ' +
    'section, then one or two short prompts under it, as questions the student can answer. Do ' +
    'not write any of the essay or any content for the student, and do not give answers. Plain ' +
    'text only: one heading per line, each prompt on its own line starting with "- ". Use only ' +
    'what is in the brief and the marking criteria. Every prompt is a question to the student ' +
    'as "you", never a statement: add no facts, opinions or examples of your own. Use UK ' +
    'English spelling.' +
    `\n\nTitle: ${detail?.title || 'Assignment'}` +
    `\n\nBrief:\n${brief || '(no written brief)'}` +
    (criteria ? `\n\nMarked on:\n${criteria}` : '')
  );
}

function plainLines(text) {
  return String(text)
    .split('\n')
    .map(line =>
      line
        .replace(/^\s*#+\s*/, '')
        .replace(/^\s*[*•]\s+/, '- ')
        .replace(/\*\*/g, '')
        .trimEnd()
    )
    .join('\n')
    .trim();
}

/**
 * Append a badge for the AI mode in use.
 * @param {HTMLElement} row
 * @param {{mode: string, label: string}} info
 */
export function appendAIBadge(row, info) {
  injectAIBadgeStyles();
  const mode = BADGE_ICONS[info?.mode] ? info.mode : 'local';
  const badge = document.createElement('span');
  badge.textContent = `${BADGE_ICONS[mode]} ${info?.label || 'AI'}`;
  badge.className = `assist-ai-badge assist-ai-badge--${mode}`;
  row.appendChild(badge);
}

/**
 * Render the "Make an outline" section into `container`.
 *
 * @param {HTMLElement} container
 * @param {() => Object|null} getDetail - the current AssignmentDetail, or null before it loads
 * @param {Object} deps
 * @param {(text: string) => void} deps.setStatus - the card's one live region
 * @param {() => Promise<string>} deps.getAIMode - 'off' or the mode in use
 * @param {(prompt: string, opts: {maxTokens: number}) => Promise<{text: string}>} deps.generateWithAI
 * @param {() => Promise<{mode: string, label: string}>} deps.getAIBadgeInfo
 * @param {(error: Error) => string} deps.getFailureMessage
 * @returns {() => void} cleanup
 */
export function renderOutlineSection(container, getDetail, deps) {
  const id = `assist-outline-${++idCounter}`;
  let alive = true;
  let run = null;

  const section = document.createElement('section');
  const heading = document.createElement('h3');
  heading.textContent = 'Make an outline';
  Object.assign(heading.style, { fontSize: '15px', margin: '12px 0 4px' });
  const hint = document.createElement('p');
  hint.textContent =
    'A skeleton of headings and questions to answer in your own words. Nothing is written for you.';
  Object.assign(hint.style, { fontSize: '13px', margin: '0 0 6px' });
  const row = document.createElement('div');

  const label = document.createElement('label');
  label.htmlFor = `${id}-text`;
  label.textContent = 'Your outline';
  Object.assign(label.style, { display: 'block', fontWeight: '600', margin: '8px 0 2px' });
  const box = document.createElement('textarea');
  box.id = `${id}-text`;
  box.readOnly = true;
  box.rows = 10;
  Object.assign(box.style, {
    width: '100%',
    boxSizing: 'border-box',
    font: 'inherit',
    lineHeight: '1.5',
  });

  const say = text => {
    if (alive) {
      deps.setStatus(text);
    }
  };

  const withDetail = () => {
    const detail = getDetail();
    if (!detail) {
      say('The assignment is not ready yet. Press Refresh, then try again.');
    }
    return detail;
  };

  row.appendChild(
    companionButton('Make an outline', () => {
      const detail = withDetail();
      if (!detail) {
        return;
      }
      run = null;
      box.value = outlineFromDetail(detail);
      say('Outline ready in the box below.');
    })
  );

  const copyButton = companionButton(
    'Copy outline',
    async () => {
      if (!box.value) {
        say('Make an outline first, then copy it.');
        return;
      }
      try {
        await navigator.clipboard.writeText(box.value);
        say('Outline copied.');
      } catch {
        say("Couldn't copy. Select the outline in the box and copy it yourself.");
      }
    },
    { secondary: true }
  );
  row.appendChild(copyButton);

  async function fuller() {
    const detail = withDetail();
    if (!detail) {
      return;
    }
    const mine = {};
    run = mine;
    say('Making a fuller outline…');
    try {
      const { text } = await deps.generateWithAI(buildOutlinePrompt(detail), { maxTokens: 700 });
      if (!alive || run !== mine) {
        return;
      }
      box.value = plainLines(text);
      say('Fuller outline ready in the box below.');
    } catch (error) {
      if (alive && run === mine) {
        say(deps.getFailureMessage(error));
      }
    }
  }

  section.append(heading, hint, row, label, box);
  container.appendChild(section);

  (async () => {
    let mode = 'off';
    try {
      mode = await deps.getAIMode();
    } catch {
      return;
    }
    if (!alive || !mode || mode === 'off') {
      return;
    }
    let info = { mode, label: '' };
    try {
      info = await deps.getAIBadgeInfo();
    } catch {
      // The badge falls back to a generic label.
    }
    if (!alive) {
      return;
    }
    row.insertBefore(
      companionButton('✨ Make a fuller outline', fuller, { secondary: true }),
      copyButton
    );
    appendAIBadge(row, info);
  })();

  return () => {
    alive = false;
    run = null;
    section.remove();
  };
}
