/**
 * One Google Classroom assignment page (/c/<courseId>/a/<workId>/details) as an AssignmentDetail
 * (assignment-detail.js), read from the DOM the student has open.
 *
 * Classroom's API needs the identity permission and Google app verification, so, as for the To-do
 * page (classroom-study-items.js), the page itself is read. Pure: the caller hands in the Document,
 * the page URL and `now`; no fetch, no storage, and only plain text comes out.
 *
 * Measured on Classroom's teacher view of a demo class, November 2026, UI language en-GB. The
 * student view was not available and is UNMEASURED. Inside div[role="main"], in order: the stream
 * item (header block holding the h1; a meta row with the teacher, an aria-hidden "•" and the posted
 * date; a points row; the instructions as text nodes and <br>; an attachments block), then the
 * "Class comments" h2 that follows the item.
 *
 * Selector strategy: no class names, no jsname, no ids. Each field and its fallback:
 *  - Main: the first [role="main"] (or <main>) that is not hidden and holds an h1. None: not ready.
 *  - Title: the h1's text. No h1, or an empty one: not ready.
 *  - Item: the h1's [data-stream-item-id] ancestor (presence only); else the child of main that
 *    holds the h1. Its element children after the header block are the rows; an h2 inside the item
 *    ends them.
 *  - Teacher: the first text of the row just after the header, only when that row looks like the
 *    measured meta row (an aria-hidden "•", or a posted date after the name). Else null.
 *  - Points and due: text in the header block and in rows made only of points, due or no-due
 *    lines, matched by the To-do reader's grammar (shared, not forked). The h1 is never searched,
 *    so a title such as "Due process essay" or "Due Friday" is never a due date.
 *  - Instructions: the first row after those that has other text. Lines break at <br> and block
 *    elements; a blank line (two <br>) starts a new paragraph. Capped at MAX_INSTRUCTION_CHARS.
 *  - Complete: the instructions were found, or the h2 that follows the item has rendered. Until
 *    then the page may still be loading, and the caller can wait and read again.
 * Never read: aria-hidden branches (icon ligatures such as "assignment" and "more_vert"),
 * role="tooltip", buttons and form controls, scripts and styles, and anything after the item
 * (the class comments).
 * Not read, because the capture had none or the teacher view does not show it: attachments (their
 * block was empty), a rubric, the student's own work and status, private comments, a returned
 * mark. Those are left empty or null rather than guessed.
 *
 * Language: the due and points grammar is English, as the To-do reader's is. On a page whose
 * <html lang> is not English no date or points are read (never a wrong date); dueText then sends
 * the student to the page, and rows of short numeric text are taken as detail rows, not the brief.
 *
 * Material and question pages (/m/, /sa/, /mc/) are out of scope: their structure was not measured.
 *
 * @module adapters/classroom-assignment
 */

import { shortParagraphs } from './assignment-detail.js';
import {
  parseClassroomDue,
  isClassroomDueLine,
  isClassroomNoDue,
  classroomPoints,
} from './classroom-study-items.js';

const ORIGIN = 'https://classroom.google.com';
const ASSIGNMENT_PATH = /^\/(?:u\/\d+\/)?c\/([^/?#]+)\/a\/([^/?#]+)\/details\/?$/;

/** Most characters of instructions read; a brief longer than this is cut at a line. */
export const MAX_INSTRUCTION_CHARS = 20000;

/** Said in place of a due date that cannot be read on a page in another language. */
const DUE_ON_PAGE = 'shown on the assignment page';

const UNGRADED = /^ungraded$/i;
const SEPARATOR = /^[•·]$/;
const MONTH = '[a-z]{3,}\\.?';
/** "18 May", "May 18", "18 May 2026", "10:42", "(Edited 18 May)": a posted or edited date. */
const POSTED_DATE = new RegExp(
  `^\\(?(?:edited\\s+)?(?:\\d{1,2}\\s+${MONTH}|${MONTH}\\s+\\d{1,2}|\\d{1,2}:\\d{2}(?:\\s*[ap]m)?)` +
    '(?:,?\\s+\\d{4})?\\)?$',
  'i'
);
/** Not text a student reads on the page. */
const SKIPPED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'SVG',
  'BUTTON',
  'SELECT',
  'TEXTAREA',
  'INPUT',
]);
const BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'TR']);

const clean = text => (text || '').replace(/\s+/g, ' ').trim();

/**
 * Is this URL a Classroom assignment page, and which one?
 * @param {string} url
 * @returns {{courseId: string, workId: string}|null}
 */
export function classroomAssignmentPage(url) {
  if (typeof url !== 'string') {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== ORIGIN) {
    return null;
  }
  const match = parsed.pathname.match(ASSIGNMENT_PATH);
  return match ? { courseId: match[1], workId: match[2] } : null;
}

/** An element whose text is not for reading: hidden, an icon, a tooltip or a control. */
function skipped(el) {
  return (
    SKIPPED_TAGS.has(el.tagName.toUpperCase()) ||
    el.hidden ||
    el.getAttribute('aria-hidden') === 'true' ||
    el.getAttribute('role') === 'tooltip'
  );
}

/** Readable text nodes under `el`, trimmed, in document order, leaving out `except`. */
function leaves(el, except = null) {
  const out = [];
  const walk = node => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const text = clean(child.nodeValue);
        if (text) {
          out.push(text);
        }
      } else if (child.nodeType === 1 && child !== except && !skipped(child)) {
        walk(child);
      }
    }
  };
  walk(el);
  return out;
}

/**
 * The instructions as paragraphs: lines break at <br> and block elements, and a blank line (two
 * <br> in a row) starts a new paragraph. Lines within a paragraph are joined with "\n".
 */
function instructionParagraphs(block) {
  const paragraphs = [];
  let lines = [];
  let current = '';
  let used = 0;
  let full = false;
  const endParagraph = () => {
    if (lines.length) {
      paragraphs.push(lines.join('\n'));
    }
    lines = [];
  };
  const endLine = blankEnds => {
    const line = clean(current);
    current = '';
    if (full) {
      return;
    }
    if (!line) {
      if (blankEnds) {
        endParagraph();
      }
      return;
    }
    // The +1 counts the line break or space the line is joined with.
    if (used + line.length + 1 > MAX_INSTRUCTION_CHARS) {
      full = true;
      return;
    }
    used += line.length + 1;
    lines.push(line);
  };
  const walk = node => {
    for (const child of node.childNodes) {
      if (full) {
        return;
      }
      if (child.nodeType === 3) {
        current += child.nodeValue;
      } else if (child.nodeType === 1 && !skipped(child)) {
        const tag = child.tagName.toUpperCase();
        if (tag === 'BR') {
          endLine(true);
          continue;
        }
        const block = BLOCK_TAGS.has(tag);
        if (block) {
          endLine(false);
        }
        walk(child);
        if (block) {
          endLine(false);
        }
      }
    }
  };
  walk(block);
  endLine(false);
  endParagraph();
  return shortParagraphs(paragraphs);
}

function findMain(doc) {
  return (
    [...doc.querySelectorAll('[role="main"], main')].find(
      main => !main.closest('[hidden], [aria-hidden="true"]') && main.querySelector('h1') !== null
    ) || null
  );
}

/** The item that holds the h1: its stream item, else the child of main that holds it. */
function findItem(main, h1) {
  const marked = h1.closest('[data-stream-item-id]');
  if (marked && main.contains(marked)) {
    return marked;
  }
  let node = h1;
  while (node.parentElement && node.parentElement !== main) {
    node = node.parentElement;
  }
  return node;
}

/** The measured meta row: name, an aria-hidden "•", posted date. */
function isMetaRow(row) {
  const texts = leaves(row);
  if (texts.length < 1) {
    return false;
  }
  const separated = [...row.querySelectorAll('[aria-hidden="true"]')].some(el =>
    SEPARATOR.test(clean(el.textContent))
  );
  return separated || (texts.length >= 2 && texts.slice(1).every(t => POSTED_DATE.test(t)));
}

/** A row that is only points, due or no-due text (or, off English, only short numeric text). */
function isDetailRow(texts, english) {
  if (texts.length === 0) {
    return false;
  }
  return english
    ? texts.every(
        t =>
          isClassroomDueLine(t) ||
          isClassroomNoDue(t) ||
          classroomPoints(t) !== null ||
          UNGRADED.test(t)
      )
    : texts.every(t => t.length <= 40 && /\d/.test(t));
}

/** Whether an h2 follows the item inside main: the measured end of the item has rendered. */
function itemEnded(main, item) {
  return [...main.querySelectorAll('h2')].some(
    h2 => !item.contains(h2) && item.compareDocumentPosition(h2) & 4
  );
}

/**
 * Read the Classroom assignment page the student has open.
 *
 * @param {Document} doc
 * @param {{url: string, now: number}} options - the page URL and the current epoch ms
 * @returns {{ok: true, complete: boolean, detail: import('./assignment-detail.js').AssignmentDetail}
 *   | {ok: false, reason: 'not-assignment-page'|'not-ready'}}
 */
export function readClassroomAssignment(doc, { url, now } = {}) {
  if (!classroomAssignmentPage(url)) {
    return { ok: false, reason: 'not-assignment-page' };
  }
  const main = doc && typeof doc.querySelectorAll === 'function' ? findMain(doc) : null;
  const h1 = main
    ? [...main.querySelectorAll('h1')].find(h => !h.closest('[hidden], [aria-hidden="true"]'))
    : null;
  const title = h1 ? leaves(h1).join(' ') : '';
  if (!title) {
    return { ok: false, reason: 'not-ready' };
  }
  const english = /^en\b/i.test(doc.documentElement?.getAttribute('lang') || 'en');

  const item = findItem(main, h1);
  const children = item === h1 ? [] : [...item.children];
  const headerIndex = children.findIndex(child => child.contains(h1));
  let rows = children.slice(headerIndex + 1);
  const ending = rows.findIndex(row => row.tagName === 'H2' || row.querySelector('h2'));
  const endsInside = ending >= 0;
  if (endsInside) {
    rows = rows.slice(0, ending);
  }

  // The header's text without the title: the student view may put its due line here.
  // The title is never searched, so a header block that is the h1 itself gives nothing here.
  const header = children[headerIndex];
  const details = header && header !== h1 ? leaves(header, h1) : [];

  let lecturer = null;
  let instructions = null;
  rows.forEach((row, index) => {
    if (instructions) {
      return;
    }
    const texts = leaves(row);
    if (index === 0 && isMetaRow(row)) {
      lecturer = texts[0].length <= 100 ? texts[0] : null;
      return;
    }
    if (texts.length === 0) {
      return;
    }
    if (isDetailRow(texts, english)) {
      details.push(...texts);
      return;
    }
    instructions = row;
  });

  let dueAt = null;
  let dueText = null;
  let points = null;
  if (english) {
    const dueLine = details.find(isClassroomDueLine);
    if (dueLine) {
      dueAt = parseClassroomDue(dueLine, now, 'open');
      dueText = dueLine.replace(/^due[\s:]+/i, '');
    }
    points = details.map(classroomPoints).find(p => p !== null) ?? null;
  } else {
    dueText = DUE_ON_PAGE;
  }

  return {
    ok: true,
    complete: instructions !== null || endsInside || itemEnded(main, item),
    detail: {
      title,
      brief: instructions ? instructionParagraphs(instructions) : [],
      dueAt,
      dueText,
      points,
      criteria: [],
      fileTypes: [],
      submitted: null,
      lecturer,
      feedback: { grade: null, comments: [], rubric: [] },
    },
  };
}
