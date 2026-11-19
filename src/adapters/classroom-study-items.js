/**
 * Google Classroom To-do page DOM to LMS-neutral study items (see study-item.js).
 *
 * Classroom's API needs the identity permission and Google app verification, so the student-side
 * route is reading the To-do views the student already has open: /a/not-turned-in/all and
 * /a/missing/all. Pure: no fetches, no storage; the caller hands in the Document (or a root
 * element), the page URL and `now`. Output is plain strings and numbers; no markup is carried over.
 *
 * Selector strategy. Classroom's class names are minified and churn, so none are used. Everything
 * hangs off these hooks, each with its fallback:
 *  - Work item: any anchor whose href matches /c/<courseId>/a/<workId> (optional /u/<n> prefix)
 *    and resolves to classroom.google.com. No fallback; an item without such a link is skipped,
 *    because it has no stable id or url.
 *  - Item container: climb from that anchor while the parent still holds exactly one distinct
 *    work id (max 5 levels). Handles list items, role=listitem rows or an anchor wrapping the
 *    whole card alike.
 *  - Title: first text node inside the anchor that is not wholly due, points or status text (a
 *    title such as "Due process essay" or "Late Medieval sources" is still a title); falls back
 *    to the anchor's aria-label, then to the first text node in the container that does not
 *    start like due, points or status text.
 *  - Course: text of a link to /c/<courseId> (no /a/) in the container; falls back to the first
 *    remaining text node that does not start like due, points or status text; else ''.
 *  - Due text: the text node that matches the whole due grammar below.
 *  - Points: a text node like "100 points".
 *  - Page type: decided by the URL path, not the DOM.
 *
 * Assumptions (no live page was read; verify against a real Classroom session): the strings above
 * are English; due text is "Due Today|Tomorrow|Yesterday|<Mon..Sun>|<d Mon>|<Mon d>[ yyyy]" with an
 * optional ", h:mm AM/PM" or ", HH:mm"; a due date with no time means the end of that day.
 *
 * @module adapters/classroom-study-items
 */

import { sameOriginUrl } from './study-item.js';

const ORIGIN = 'https://classroom.google.com';
const WORK_HREF = /\/c\/([^/?#]+)\/a\/([^/?#]+)/;
const COURSE_HREF = /\/c\/([^/?#]+)\/?(?:[?#]|$)/;
const MAX_CLIMB = 5;
const DAY_MS = 86400000;

const VIEW_PATHS = {
  'not-turned-in': /^\/(?:u\/\d+\/)?a\/not-turned-in\/all\/?$/,
  missing: /^\/(?:u\/\d+\/)?a\/missing\/all\/?$/,
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const DUE_TEXT = /^due\b/i;
const WEEKDAY_WORD =
  'mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?';
const MONTH_WORD =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|' +
  'sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
/** The whole of a due line, as the module header describes it; "Due process essay" is not one. */
const DUE_GRAMMAR = new RegExp(
  '^due[\\s:]+(?:today|tomorrow|yesterday|(?:' +
    WEEKDAY_WORD +
    ')\\.?|\\d{1,2}\\s+(?:' +
    MONTH_WORD +
    ')\\.?(?:\\s+\\d{4})?|(?:' +
    MONTH_WORD +
    ')\\.?\\s+\\d{1,2}(?:,?\\s+\\d{4})?)(?:,\\s*\\d{1,2}:\\d{2}(?:\\s*[ap]m)?)?$',
  'i'
);
const NO_DUE = /^no due date$/i;
const POINTS_TEXT = /^(\d+(?:\.\d+)?)\s+points?$/i;
const STATUS_WORDS =
  'assigned|posted|missing|done|done late|turned in|returned|graded|no grade|late';
const STATUS_TEXT = new RegExp(`^(${STATUS_WORDS})\\b`, 'i');
const STATUS_ONLY = new RegExp(`^(${STATUS_WORDS})$`, 'i');

/** Local date at 00:00 for the day containing `ms`. */
function startOfDay(ms) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Time of day from ", 11:59 PM" / ", 14:05"; defaults to the end of the day; null if invalid. */
function timeOfDay(text) {
  const m = text.match(/(\d{1,2}):(\d{2})\s*(am|pm)?\s*$/i);
  if (!m) {
    return [23, 59];
  }
  let hours = Number(m[1]);
  const minutes = Number(m[2]);
  const meridiem = m[3] && m[3].toLowerCase();
  if (minutes > 59 || hours > 23 || (meridiem && (hours < 1 || hours > 12))) {
    return null;
  }
  if (meridiem === 'pm' && hours < 12) {
    hours += 12;
  } else if (meridiem === 'am' && hours === 12) {
    hours = 0;
  }
  return [hours, minutes];
}

function resolveWeekday(today, target, mode) {
  const step = mode === 'missing' ? -1 : 1;
  let offset = step;
  while ((((today.getDay() + offset) % 7) + 7) % 7 !== target) {
    offset += step;
  }
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
}

function resolveCalendarDate(word, today, mode) {
  const m =
    word.match(/^(\d{1,2})\s+([a-z]{3,})\.?(?:\s+(\d{4}))?$/) ||
    word.match(/^([a-z]{3,})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/);
  if (!m) {
    return null;
  }
  const dayFirst = /^\d/.test(m[1]);
  const dayNum = Number(dayFirst ? m[1] : m[2]);
  const month = MONTHS.indexOf((dayFirst ? m[2] : m[1]).slice(0, 3));
  if (month < 0) {
    return null;
  }
  const years = m[3]
    ? [Number(m[3])]
    : [today.getFullYear() - 1, today.getFullYear(), today.getFullYear() + 1];
  let best = null;
  for (const year of years) {
    const candidate = new Date(year, month, dayNum);
    const usable = candidate.getMonth() === month && (mode !== 'missing' || candidate <= today);
    if (usable && (!best || Math.abs(candidate - today) < Math.abs(best - today))) {
      best = candidate;
    }
  }
  if (best && !m[3] && Math.abs(best - today) > 183 * DAY_MS) {
    return null;
  }
  return best;
}

/**
 * Parse Classroom's due text to epoch ms (local time), or null when there is no usable date.
 * Relative words and bare weekdays resolve around `now`: forwards for open work, backwards for
 * the missing view. A date with no year picks the year that lands nearest `now` (nearest past one for missing).
 *
 * @param {string} text   e.g. "Due Tomorrow", "Due Fri, 11:59 PM", "Due 23 Oct", "No due date"
 * @param {number} now    epoch ms
 * @param {'open'|'missing'} [mode='open']
 * @returns {number|null}
 */
export function parseClassroomDue(text, now, mode = 'open') {
  if (typeof text !== 'string' || !DUE_TEXT.test(text.trim()) || !Number.isFinite(now)) {
    return null;
  }
  const body = text
    .trim()
    .replace(DUE_TEXT, '')
    .replace(/^[\s:]+/, '');
  const datePart = body.split(/,\s*(?=\d{1,2}:\d{2})/)[0];
  const time = timeOfDay(body);
  if (!time) {
    return null;
  }
  const today = startOfDay(now);
  const word = datePart.trim().toLowerCase();
  const dayOffset = { today: 0, tomorrow: 1, yesterday: -1 }[word];
  let day;
  if (dayOffset !== undefined) {
    day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + dayOffset);
  } else if (/^[a-z]+$/.test(word) && WEEKDAYS.includes(word.slice(0, 3))) {
    day = resolveWeekday(today, WEEKDAYS.indexOf(word.slice(0, 3)), mode);
  } else {
    day = resolveCalendarDate(word, today, mode);
  }
  if (!day) {
    return null;
  }
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), time[0], time[1]).getTime();
}

/**
 * The due, no-due and points grammar above, for the assignment page reader
 * (classroom-assignment.js), so the two readers share one grammar.
 */
export const isClassroomDueLine = text => DUE_GRAMMAR.test(clean(text));
export const isClassroomNoDue = text => NO_DUE.test(clean(text));
/** @returns {number|null} the points in "100 points" / "1 point", or null for anything else */
export function classroomPoints(text) {
  const m = clean(text).match(POINTS_TEXT);
  return m ? Number(m[1]) : null;
}

/**
 * Which To-do view a URL is, or null for any other page or origin.
 * @param {string} url
 * @returns {'not-turned-in'|'missing'|null}
 */
export function classroomTodoView(url) {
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
  for (const [view, pattern] of Object.entries(VIEW_PATHS)) {
    if (pattern.test(parsed.pathname)) {
      return view;
    }
  }
  return null;
}

const clean = value => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

/** Visible text nodes under `el`, trimmed, in document order, skipping aria-hidden branches. */
function textLeaves(el) {
  const leaves = [];
  const walk = node => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const text = clean(child.nodeValue);
        if (text) {
          leaves.push(text);
        }
      } else if (child.nodeType === 1) {
        const tag = child.tagName.toLowerCase();
        if (tag !== 'script' && tag !== 'style' && child.getAttribute('aria-hidden') !== 'true') {
          walk(child);
        }
      }
    }
  };
  walk(el);
  return leaves;
}

/** Text that might be due, points or status text: kept out of the course-name fallback. */
const isMeta = text =>
  DUE_TEXT.test(text) || NO_DUE.test(text) || POINTS_TEXT.test(text) || STATUS_TEXT.test(text);

/** Text that is nothing but due, points or status text: never a title, whatever it starts with. */
const isWholeMeta = text =>
  DUE_GRAMMAR.test(text) || NO_DUE.test(text) || POINTS_TEXT.test(text) || STATUS_ONLY.test(text);

function workIdOf(anchor) {
  const m = (anchor.getAttribute('href') || '').match(WORK_HREF);
  return m ? m[2] : null;
}

function containerFor(anchor, workId) {
  let node = anchor;
  for (let i = 0; i < MAX_CLIMB; i += 1) {
    const parent = node.parentElement;
    if (!parent || parent.tagName === 'BODY' || parent.tagName === 'HTML') {
      break;
    }
    const ids = new Set();
    for (const a of parent.querySelectorAll('a[href]')) {
      const id = workIdOf(a);
      if (id) {
        ids.add(id);
      }
    }
    if (ids.size !== 1 || !ids.has(workId)) {
      break;
    }
    node = parent;
  }
  return node;
}

function readCourseName(container, title, leaves) {
  for (const link of container.querySelectorAll('a[href]')) {
    if (COURSE_HREF.test(link.getAttribute('href') || '')) {
      const name = clean(link.textContent);
      if (name) {
        return name;
      }
    }
  }
  return leaves.find(t => t !== title && !isMeta(t)) || '';
}

function readItem(anchor, view, now) {
  const [, courseId, workId] = anchor.getAttribute('href').match(WORK_HREF);
  const container = containerFor(anchor, workId);
  const leaves = textLeaves(container);

  const title =
    textLeaves(anchor).find(t => !isWholeMeta(t)) ||
    clean(anchor.getAttribute('aria-label')) ||
    leaves.find(t => !isMeta(t)) ||
    '';
  if (!title) {
    return null;
  }

  const dueText = leaves.find(t => DUE_GRAMMAR.test(t)) || '';
  const pointsText = leaves.find(t => POINTS_TEXT.test(t));

  return {
    id: `classroom:assignment:${workId}`,
    source: 'classroom',
    courseId,
    courseName: readCourseName(container, title, leaves),
    title,
    kind: 'assignment',
    dueAt: parseClassroomDue(dueText, now, view === 'missing' ? 'missing' : 'open'),
    assignedAt: null,
    url: sameOriginUrl(anchor.getAttribute('href'), ORIGIN),
    state: view === 'missing' ? 'missing' : 'open',
    points: pointsText ? Number(pointsText.match(POINTS_TEXT)[1]) : null,
  };
}

/**
 * Study items from a Classroom To-do page.
 *
 * @param {Document|Element} root
 * @param {{url: string, now: number, exclude?: Element|null}} options  page URL (decides the
 *   view), current epoch ms, and an element whose links are not the page's own (the My week card)
 * @returns {{ok: true, view: 'not-turned-in'|'missing', items: import('./study-item.js').StudyItem[]}
 *   | {ok: false, reason: 'not-todo-page', items: []}}
 */
export function parseClassroomTodo(root, { url, now, exclude = null } = {}) {
  const view = classroomTodoView(url);
  if (!view || !root || typeof root.querySelectorAll !== 'function') {
    return { ok: false, reason: 'not-todo-page', items: [] };
  }
  const seen = new Set();
  const items = [];
  for (const anchor of root.querySelectorAll('a[href]')) {
    if (exclude?.contains(anchor)) {
      continue;
    }
    const workId = workIdOf(anchor);
    if (!workId || seen.has(workId) || !sameOriginUrl(anchor.getAttribute('href'), ORIGIN)) {
      continue;
    }
    const item = readItem(anchor, view, now);
    if (item) {
      seen.add(workId);
      items.push(item);
    }
  }
  return { ok: true, view, items };
}
