/**
 * One Google Classroom assignment page (/u/<n>/c/<courseId>/a/<workId>/details) as an
 * AssignmentDetail (assignment-detail.js), read from the DOM the student has open.
 *
 * Classroom's API needs the identity permission and Google app verification, so, as for the To-do
 * page (classroom-study-items.js), the page itself is read. Pure: the caller hands in the Document,
 * the page URL and `now`; no fetch, no storage, and only plain text comes out.
 *
 * The rule: a field is read only on a positive, measured signal. Anything else is "can't see it"
 * (null, an empty brief, or not ready), never a guess. A student trusts this card as "your
 * assignment", so a wrong date, another assignment's text or someone's private words must not
 * appear in it.
 *
 * Measured 2026-11-19 on Classroom's TEACHER view of one assignment with no due date, UI en-GB:
 *   [role="main"]                       stale mains from earlier in-place navigation stay in the
 *                                       document, hidden only by an ancestor's CSS
 *     DIV
 *       DIV[data-stream-item-id]        the item; its id is exactly atob(<workId in the URL>)
 *         DIV                           header: icon ligature, h1 > span title, the options menu
 *         DIV                           meta row: teacher, aria-hidden "•", posted and edited date
 *         DIV > DIV > DIV               points row ("100 points")
 *       DIV > SPAN                      the instructions: the item's next sibling, text nodes and <br>
 *     … attachments block, then the class comments block with its h2 headings
 * Checked 2026-11-20 on a STUDENT account, same language. The order is the same, and:
 *  - the due line shares the points row: "100 points" | "Due 30 Nov". Also "Due Tomorrow, 17:00",
 *    and "Due 08:55" for work due today. No due date or no points: the page says nothing.
 *  - once a mark is returned the points text is "72 points out of a possible 100" (the "72 /100"
 *    on screen is aria-hidden). Only the 100 is read, never the mark.
 *  - after the instructions come a rubric block, a link attachment, then "Your work" and "Private
 *    comments" (h2s inside main, outside the item), then the class comments. None is the item's
 *    next sibling, so none is the brief; with no instructions the item has no next sibling.
 *  - opened from the Stream or the To-do page, the page was there within 2.5 s of the URL changing.
 * NOT measured: an attachment that is a file, and formatted instructions.
 *
 * How each field is read (no class names, no jsname):
 *  - Main: a visible [role="main"] or <main> with a visible h1. Visible means checkVisibility()
 *    where the browser has it, and no hidden, aria-hidden or inline display:none/visibility:hidden
 *    on the element or an ancestor.
 *  - Item: the h1's [data-stream-item-id] ancestor, and its id must equal the URL's workId decoded
 *    from base64. This tie stops a stale or different assignment being read. No tie: not ready.
 *    There is no fallback to a wrapper or to main.
 *  - Title: the h1's readable text. Empty: not ready.
 *  - Teacher: the first text of the row after the header, only when that row is the measured meta
 *    row (a direct aria-hidden "•" child) and the name is short.
 *  - Points and due: texts in the item's rows after the header, read only when a text matches the
 *    shared grammar (classroom-study-items.js). Every other text in the item is ignored: never
 *    shown, never the brief. The header is never searched, so a title such as "Due process
 *    essay" is never a due date.
 *  - Instructions: only the item's next sibling, and only when it is prose: text nodes, <br>,
 *    inline formatting and lists, at least one text outside a link, and no attribute or element
 *    that marks a panel or a control. Anything else gives an empty brief; nothing further along
 *    is looked at.
 *  - Complete: the instructions were accepted, or an h2 follows the item (the comments block has
 *    rendered). Until then the page may still be loading, and the caller can read again.
 *
 * Language: the brief is found by structure, so it is read in any UI language. The due and points
 * grammar is English: on a page whose <html lang> is absent or not English no date or points are
 * read, and dueText sends the student to the page.
 *
 * Dates: a due line with no year is taken only when it lands in the same calendar year as `now`,
 * or within 45 days of it. A bare weekday ("Due Thursday") does not say which week, so it is not
 * a date. Either way the page's own words are kept in dueText.
 *
 * Material and question pages (/m/, /sa/, /mc/) are out of scope: their structure was not measured.
 *
 * @module adapters/classroom-assignment
 */

import { shortParagraphs } from './assignment-detail.js';
import { parseClassroomDue, isClassroomDueLine, classroomPoints } from './classroom-study-items.js';

const ORIGIN = 'https://classroom.google.com';
const ASSIGNMENT_PATH = /^\/(?:u\/\d+\/)?c\/([^/?#]+)\/a\/([^/?#]+)\/details\/?$/;

/** Most characters of instructions read; a brief longer than this is cut at a line. */
export const MAX_INSTRUCTION_CHARS = 20000;

/** Said in place of a due date that cannot be read on a page in another language. */
export const DUE_ON_PAGE = 'shown on the assignment page';

const SEPARATOR = /^[•·]$/;
const MAX_TEACHER_CHARS = 100;
/** A due date with no year is believed this near `now` when it falls in another year. */
const YEAR_EDGE_MS = 45 * 86400000;
const RELATIVE_DAYS = new Set(['today', 'tomorrow', 'yesterday']);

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
/**
 * The elements instructions may hold. Only text and <br> were measured; inline formatting and
 * lists are allowed because Classroom lets teachers format instructions.
 */
const INSTRUCTION_TAGS = new Set([
  'B',
  'I',
  'U',
  'STRONG',
  'EM',
  'SPAN',
  'A',
  'UL',
  'OL',
  'LI',
  'P',
  'DIV',
  'BR',
]);
const BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'UL', 'OL']);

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

/** The stream item id a URL's workId stands for: its base64 decoded, digits only, else null. */
function itemIdFor(workId) {
  let text;
  try {
    text = decodeURIComponent(workId);
  } catch {
    return null;
  }
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]+$/.test(base64) || base64.length % 4 === 1) {
    return null;
  }
  try {
    const decoded = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
    return /^\d+$/.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * Is `el` shown? The browser's own answer where it has one (a stale main is hidden by an
 * ancestor's stylesheet), and the attributes and inline styles, which jsdom can also express.
 */
export function isVisible(el) {
  if (
    typeof el.checkVisibility === 'function' &&
    !el.checkVisibility({ visibilityProperty: true })
  ) {
    return false;
  }
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    if (
      node.hidden ||
      node.getAttribute('aria-hidden') === 'true' ||
      node.style?.display === 'none' ||
      node.style?.visibility === 'hidden'
    ) {
      return false;
    }
  }
  return true;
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

/** Readable text nodes under `el`, trimmed, in document order. */
export function leaves(el) {
  const out = [];
  const walk = node => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const text = clean(child.nodeValue);
        if (text) {
          out.push(text);
        }
      } else if (child.nodeType === 1 && !skipped(child)) {
        walk(child);
      }
    }
  };
  walk(el);
  return out;
}

/**
 * The live h1 and the item it belongs to, tied to the URL's workId, or null. Every visible main
 * is tried, so a stale main the browser still calls visible cannot stand in for the live one.
 */
function findItem(doc, itemId) {
  for (const main of doc.querySelectorAll('[role="main"], main')) {
    if (!isVisible(main)) {
      continue;
    }
    for (const h1 of main.querySelectorAll('h1')) {
      const item = h1.closest('[data-stream-item-id]');
      if (
        item &&
        main.contains(item) &&
        item.getAttribute('data-stream-item-id') === itemId &&
        isVisible(h1)
      ) {
        return { main, h1, item };
      }
    }
  }
  return null;
}

/** An attribute that marks a panel, a control or something not written by the teacher. */
const markingAttribute = name =>
  name === 'role' ||
  name === 'tabindex' ||
  name === 'hidden' ||
  name.startsWith('aria-') ||
  name.startsWith('data-');

/**
 * Is `block` instructions as measured: only allowed elements, no marking attribute, and at least
 * one text outside a link (an attachments block is links alone)?
 */
function isProse(block) {
  let prose = false;
  const walk = (el, inLink) => {
    if (!INSTRUCTION_TAGS.has(el.tagName.toUpperCase())) {
      return false;
    }
    for (const attr of el.attributes) {
      if (markingAttribute(attr.name.toLowerCase())) {
        return false;
      }
    }
    const linked = inLink || el.tagName.toUpperCase() === 'A';
    for (const child of el.childNodes) {
      if (child.nodeType === 1) {
        if (!walk(child, linked)) {
          return false;
        }
      } else if (child.nodeType === 3 && !linked && clean(child.nodeValue)) {
        prose = true;
      }
    }
    return true;
  };
  return walk(block, false) && prose;
}

/**
 * The instructions as paragraphs: lines break at <br> and block elements, and a blank line (two
 * <br> in a row) starts a new paragraph. Lines within a paragraph are joined with "\n".
 * Only called on a block isProse accepted.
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
      } else if (child.nodeType === 1) {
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

/** The measured meta row: a name cell first, then a direct aria-hidden "•" cell. */
function isMetaRow(row) {
  const cells = row ? [...row.children] : [];
  return (
    cells.length >= 2 &&
    cells[0].getAttribute('aria-hidden') !== 'true' &&
    cells.some(
      cell => cell.getAttribute('aria-hidden') === 'true' && SEPARATOR.test(clean(cell.textContent))
    )
  );
}

/** The teacher's name in a meta row, or null when it is empty or too long to be a name. */
function teacherOf(row) {
  const name = leaves(row.children[0]).join(' ');
  return name && name.length <= MAX_TEACHER_CHARS ? name : null;
}

/**
 * A due line read under the assignment page's stricter rules, on top of parseClassroomDue: no
 * bare weekday, and no year-less date far from `now` in another year.
 */
function readDue(line, now) {
  const words = line.replace(/^due[\s:]+/i, '');
  const day = words.split(',')[0].trim().toLowerCase().replace(/\.$/, '');
  // The grammar has passed, so one word that is not today, tomorrow or yesterday is a weekday.
  if (/^[a-z]+$/.test(day) && !RELATIVE_DAYS.has(day)) {
    return { dueAt: null, dueText: words };
  }
  let dueAt = parseClassroomDue(line, now, 'open');
  if (dueAt !== null && !RELATIVE_DAYS.has(day) && !/\b\d{4}\b/.test(words)) {
    const sameYear = new Date(dueAt).getFullYear() === new Date(now).getFullYear();
    if (!sameYear && Math.abs(dueAt - now) > YEAR_EDGE_MS) {
      dueAt = null;
    }
  }
  return { dueAt, dueText: words };
}

/** Whether an h2 follows the item inside main: the measured end of the item has rendered. */
function itemEnded(main, item) {
  return [...main.querySelectorAll('h2')].some(
    h2 => !item.contains(h2) && item.compareDocumentPosition(h2) & 4
  );
}

/**
 * The live item element of the assignment the URL names, tied by its id as readClassroomAssignment
 * ties it, or null. For read aloud, which needs the element it is reading.
 * @param {Document} doc
 * @param {string} url
 * @returns {Element|null}
 */
export function classroomAssignmentItem(doc, url) {
  const page = classroomAssignmentPage(url);
  const itemId = page ? itemIdFor(page.workId) : null;
  return itemId && doc ? (findItem(doc, itemId)?.item ?? null) : null;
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
  const page = classroomAssignmentPage(url);
  if (!page) {
    return { ok: false, reason: 'not-assignment-page' };
  }
  const itemId = itemIdFor(page.workId);
  const found =
    itemId && doc && typeof doc.querySelectorAll === 'function' ? findItem(doc, itemId) : null;
  const title = found ? leaves(found.h1).join(' ') : '';
  if (!title) {
    return { ok: false, reason: 'not-ready' };
  }
  const { main, h1, item } = found;
  const english = /^en(?:-|$)/i.test(doc.documentElement?.getAttribute('lang') || '');

  const children = [...item.children];
  const rows = children.slice(children.findIndex(child => child.contains(h1)) + 1);
  const meta = isMetaRow(rows[0]);
  const lecturer = meta ? teacherOf(rows[0]) : null;
  // The rows after the meta row: the points and the due line share one. Only texts the grammar
  // recognises are used below.
  const details = (meta ? rows.slice(1) : rows).flatMap(row => leaves(row));

  let dueAt = null;
  let dueText = null;
  let points = null;
  if (english) {
    const dueLine = details.find(isClassroomDueLine);
    if (dueLine) {
      ({ dueAt, dueText } = readDue(dueLine, now));
    }
    points = details.map(classroomPoints).find(p => p !== null) ?? null;
  } else {
    dueText = DUE_ON_PAGE;
  }

  const block = item.nextElementSibling;
  const brief = block && isProse(block) ? instructionParagraphs(block) : [];

  return {
    ok: true,
    complete: brief.length > 0 || itemEnded(main, item),
    detail: {
      title,
      brief,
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
