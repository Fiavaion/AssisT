/**
 * Google Classroom To-do page DOM to LMS-neutral study items (see study-item.js).
 *
 * Classroom's API needs the identity permission and Google app verification, so the student-side
 * route is reading the To-do views the student already has open: /a/not-turned-in/all and
 * /a/missing/all. Pure: no fetches, no storage; the caller hands in the Document (or a root
 * element), the page URL and `now`. Output is plain strings and numbers; no markup is carried over.
 *
 * The page, as a student account showed it on 2026-11-20 (English, en-GB). Class names are
 * minified and change, so none are used:
 *  - Work item: an anchor whose href matches /c/<courseId>/a/<workId> (optional /u/<n> prefix) and
 *    resolves to classroom.google.com. The anchor wraps the whole row.
 *  - Inside the anchor, in order: an icon (aria-hidden), the title, the class name, then the due
 *    line, then the due line again in two parts for narrow windows. So the first line is the
 *    title, the second the class name, whatever they say ("Tomorrow" can be a title), and only
 *    the third can be the due line.
 *  - Due line: no "Due" in front. "Today, 08:55", "Tomorrow, 17:00", "Wednesday 25 Nov"; work
 *    with no due date says "Posted Yesterday" instead, as two pieces of text in one paragraph.
 *    No points are shown.
 *  - Groups ("No due date", "This week", "Next week", "Later") open one at a time. A closed group
 *    keeps its rows in the document, undisplayed, and they are read: they are the student's work.
 *  - Classroom keeps the page the student came from in the document, inside an aria-hidden block.
 *    Work links in there belong to another view (the Done tab, say) and are left out.
 *  - Page type: decided by the URL path, not the DOM.
 *
 * The assignment page (classroom-assignment.js) shares the grammar and puts "Due" in front:
 * "Due 30 Nov", "Due Tomorrow, 17:00", and for work due today at a set time just "Due 08:55".
 * Its points line is "100 points" until a mark is returned, then "72 points out of a possible 100".
 *
 * A date with no time means the end of that day. A line the grammar does not know gives no date.
 *
 * @module adapters/classroom-study-items
 */

import { sameOriginUrl } from './study-item.js';

const ORIGIN = 'https://classroom.google.com';
const WORK_HREF = /\/c\/([^/?#]+)\/a\/([^/?#]+)/;
const DAY_MS = 86400000;

const VIEW_PATHS = {
  'not-turned-in': /^\/(?:u\/\d+\/)?a\/not-turned-in\/all\/?$/,
  missing: /^\/(?:u\/\d+\/)?a\/missing\/all\/?$/,
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const DUE_PREFIX = /^due[\s:]+/i;
const WEEKDAY_WORD =
  'mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?';
const MONTH_WORD =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|' +
  'sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const TIME_WORD = '\\d{1,2}:\\d{2}(?:\\s*[ap]m)?';
const CALENDAR_DATE = `\\d{1,2}\\s+(?:${MONTH_WORD})\\.?(?:\\s+\\d{4})?|(?:${MONTH_WORD})\\.?\\s+\\d{1,2}(?:,?\\s+\\d{4})?`;
/** When work is due, without "Due": a day with an optional time, or a time alone (today). */
const WHEN =
  `(?:(?:today|tomorrow|yesterday|(?:${WEEKDAY_WORD})\\.?|` +
  `(?:(?:${WEEKDAY_WORD})\\.?,?\\s+)?(?:${CALENDAR_DATE}))(?:,\\s*${TIME_WORD})?|${TIME_WORD})`;
const WHEN_LINE = new RegExp(`^${WHEN}$`, 'i');
/** The whole of a due line on an assignment page; "Due process essay" is not one. */
const DUE_LINE = new RegExp(`^due[\\s:]+${WHEN}$`, 'i');
const TIME_ONLY = new RegExp(`^${TIME_WORD}$`, 'i');
const WEEKDAY_THEN_DATE = new RegExp(`^(${WEEKDAY_WORD})\\.?,?\\s+(.+)$`);
const POINTS_TEXT = /^(\d+(?:\.\d+)?)\s+points?$/i;
/** With a mark returned the page says "72 points out of a possible 100": only the 100 is read. */
const POINTS_POSSIBLE = /^\d+(?:\.\d+)?\s+points?\s+out of a possible\s+(\d+(?:\.\d+)?)$/i;

const clean = value => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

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

/** "wednesday 25 nov" to that date, or null when the 25th is not a Wednesday. */
function resolveNamedDate(word, today, mode) {
  const named = word.match(WEEKDAY_THEN_DATE);
  const day = resolveCalendarDate(named ? named[2] : word, today, mode);
  if (day && named && day.getDay() !== WEEKDAYS.indexOf(named[1].slice(0, 3))) {
    return null;
  }
  return day;
}

/**
 * Parse Classroom's due text to epoch ms (local time), or null when there is no usable date.
 * "Due" in front is optional: an assignment page has it, a To-do row does not. Relative words and
 * bare weekdays resolve around `now`: forwards for open work, backwards for the missing view. A
 * date with no year picks the year that lands nearest `now` (nearest past one for missing). A time
 * alone is today.
 *
 * @param {string} text   e.g. "Due Tomorrow, 17:00", "Wednesday 25 Nov", "Due 08:55"
 * @param {number} now    epoch ms
 * @param {'open'|'missing'} [mode='open']
 * @returns {number|null}
 */
export function parseClassroomDue(text, now, mode = 'open') {
  const body = clean(text).replace(DUE_PREFIX, '');
  if (!WHEN_LINE.test(body) || !Number.isFinite(now)) {
    return null;
  }
  const time = timeOfDay(body);
  if (!time) {
    return null;
  }
  const today = startOfDay(now);
  const word = body
    .split(/,\s*(?=\d{1,2}:\d{2})/)[0]
    .trim()
    .toLowerCase();
  const dayOffset = { today: 0, tomorrow: 1, yesterday: -1 }[word];
  let day;
  if (TIME_ONLY.test(word)) {
    day = today;
  } else if (dayOffset !== undefined) {
    day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + dayOffset);
  } else if (/^[a-z]+$/.test(word) && WEEKDAYS.includes(word.slice(0, 3))) {
    day = resolveWeekday(today, WEEKDAYS.indexOf(word.slice(0, 3)), mode);
  } else {
    day = resolveNamedDate(word, today, mode);
  }
  if (!day) {
    return null;
  }
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), time[0], time[1]).getTime();
}

/**
 * The due and points grammar above, for the assignment page reader (classroom-assignment.js), so
 * the two readers share one grammar.
 */
export const isClassroomDueLine = text => DUE_LINE.test(clean(text));
/**
 * @returns {number|null} the points possible in "100 points", "1 point" or "72 points out of a
 *   possible 100" (never the 72, which is the student's mark), or null for anything else
 */
export function classroomPoints(text) {
  const line = clean(text);
  const m = line.match(POINTS_POSSIBLE) || line.match(POINTS_TEXT);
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

/**
 * The lines of text under `el` in document order, skipping aria-hidden branches. A line is the
 * whole text of the innermost element that holds text of its own, so "Posted Yesterday", which the
 * page keeps as two pieces of text in one paragraph, is one line and never a "Yesterday".
 */
function textLines(el) {
  const lines = [];
  const walk = node => {
    if ([...node.childNodes].some(child => child.nodeType === 3 && clean(child.nodeValue))) {
      lines.push(clean(node.textContent));
      return;
    }
    for (const child of node.children) {
      const tag = child.tagName.toLowerCase();
      if (tag !== 'script' && tag !== 'style' && child.getAttribute('aria-hidden') !== 'true') {
        walk(child);
      }
    }
  };
  walk(el);
  return lines;
}

function workIdOf(anchor) {
  const m = (anchor.getAttribute('href') || '').match(WORK_HREF);
  return m ? m[2] : null;
}

function readItem(anchor, view, now) {
  const [, courseId, workId] = anchor.getAttribute('href').match(WORK_HREF);
  // Only the third line can be the due line: the lines after it repeat it in parts, and a time
  // read on its own from there would say "today".
  const [title, courseName = '', dueText = ''] = textLines(anchor);
  if (!title) {
    return null;
  }
  const mode = view === 'missing' ? 'missing' : 'open';

  return {
    id: `classroom:assignment:${workId}`,
    source: 'classroom',
    courseId,
    courseName,
    title,
    kind: 'assignment',
    dueAt: parseClassroomDue(dueText, now, mode),
    assignedAt: null,
    url: sameOriginUrl(anchor.getAttribute('href'), ORIGIN),
    state: mode,
    points: null,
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
    if (exclude?.contains(anchor) || anchor.closest('[aria-hidden="true"]')) {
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
