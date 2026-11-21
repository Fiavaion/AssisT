/**
 * One assignment, as the "This assignment" companion card shows it: the brief, the due date, what
 * it is marked on, and the student's feedback, all as plain text.
 *
 * Two sources give the same shape:
 *  - Canvas: the assignment and the student's own submission from canvas-api.js.
 *  - Moodle: the assignment page the student has open (mod/assign/view.php). Moodle's web services
 *    for this are not open to a page's own session, so the page's markup is read instead. The
 *    selectors below are Moodle 4.5's, each with a fallback. The due date, the marker and the
 *    feedback comment are read whatever the site language; only the grade and submission-status
 *    rows are matched by the English language pack's labels ("Grade", "Submission status").
 *
 * Page HTML is parsed (DOMParser) or walked, never inserted: everything that leaves this module is
 * text, and scripts, styles and form controls are skipped.
 *
 * @typedef {Object} AssignmentDetail
 * @property {string} title
 * @property {string[]} brief - short plain-text paragraphs
 * @property {number|null} dueAt - ms epoch
 * @property {string|null} dueText - the date in the LMS's own words, when that is all there is
 * @property {number|null} points
 * @property {{id: string, title: string, detail: string, points: number|null}[]} criteria
 * @property {string[]} fileTypes - file extensions the LMS says are accepted (lower case, no dot);
 *   empty when it does not say
 * @property {boolean|null} submitted - true when the student has handed it in, null when the
 *   source does not say
 * @property {string|null} [lecturer] - the teacher's name, when the page shows it plainly
 *   (Google Classroom only; the message to the lecturer greets them by it)
 * @property {{grade: string|null, comments: {author: string, text: string}[],
 *   rubric: {title: string, rating: string, points: string, comment: string}[]}} feedback
 *
 * @module adapters/assignment-detail
 */

/** Longest a paragraph of the brief is left before it is broken at sentence ends. */
const MAX_PARAGRAPH_CHARS = 240;

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TD',
  'TH',
  'TR',
  'UL',
]);

/** Never text for a student to read. */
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

const clean = text => (text || '').replace(/\s+/g, ' ').trim();

/** An LMS list can hold a null or a stray value where a record should be; those are passed over. */
const isRecord = value => value !== null && typeof value === 'object';

/**
 * The lines of text in a node, one per block element or line break.
 * @param {Node|null} node
 * @returns {string[]}
 */
function textLines(node) {
  const lines = [];
  if (!node) {
    return lines;
  }
  let current = '';
  const flush = () => {
    const line = clean(current);
    if (line) {
      lines.push(line);
    }
    current = '';
  };
  const walk = parent => {
    for (const child of parent.childNodes) {
      if (child.nodeType === 3) {
        current += child.nodeValue;
        continue;
      }
      if (child.nodeType !== 1) {
        continue;
      }
      const tag = child.tagName.toUpperCase();
      if (SKIPPED_TAGS.has(tag)) {
        continue;
      }
      if (tag === 'BR') {
        flush();
        continue;
      }
      const block = BLOCK_TAGS.has(tag);
      if (block) {
        flush();
      }
      walk(child);
      if (block) {
        flush();
      }
    }
  };
  walk(node);
  flush();
  return lines;
}

/** Break a long paragraph at sentence ends into pieces of at most MAX_PARAGRAPH_CHARS. */
export function shortParagraphs(lines) {
  const out = [];
  for (const line of lines) {
    if (line.length <= MAX_PARAGRAPH_CHARS) {
      out.push(line);
      continue;
    }
    let piece = '';
    for (const sentence of line.split(/(?<=[.!?])\s+/)) {
      if (piece && piece.length + 1 + sentence.length > MAX_PARAGRAPH_CHARS) {
        out.push(piece);
        piece = sentence;
      } else {
        piece = piece ? `${piece} ${sentence}` : sentence;
      }
    }
    if (piece) {
      out.push(piece);
    }
  }
  return out;
}

/**
 * HTML from the LMS as short plain-text paragraphs. Parsed into an inert document, so nothing in
 * it runs or loads.
 * @param {string|null|undefined} html
 * @returns {string[]}
 */
export function htmlToParagraphs(html) {
  if (!html || typeof html !== 'string') {
    return [];
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return shortParagraphs(textLines(doc.body));
}

/**
 * Is this an assignment page the card can read, and which one?
 * @param {Location|URL} loc
 * @param {string|null} lms - from detectLms()
 * @returns {{courseId: string, assignmentId: string}|{cmid: string}|null}
 */
export function assignmentPage(loc, lms) {
  if (lms === 'canvas') {
    const match = loc.pathname.match(/^\/courses\/(\d+)\/assignments\/(\d+)\/?$/);
    return match ? { courseId: match[1], assignmentId: match[2] } : null;
  }
  if (lms === 'moodle') {
    if (!/\/mod\/assign\/view\.php$/.test(loc.pathname)) {
      return null;
    }
    const id = new URLSearchParams(loc.search).get('id');
    return id && /^\d+$/.test(id) ? { cmid: id } : null;
  }
  return null;
}

const SUBMITTED_STATES = new Set(['submitted', 'pending_review']);

/** Canvas: the submission's state or submit time; null when there is no submission data. */
function canvasSubmitted(submission) {
  if (!submission || (submission.workflow_state === undefined && !submission.submitted_at)) {
    return null;
  }
  if (submission.submitted_at) {
    return true;
  }
  if (submission.workflow_state === 'graded') {
    // Graded on paper or marked missing has no hand-in to speak of: say nothing rather than guess.
    return submission.submission_type || submission.attempt > 0 ? true : null;
  }
  return SUBMITTED_STATES.has(submission.workflow_state);
}

/** Canvas's allowed_extensions as lower-case extensions without dots. */
function canvasFileTypes(allowed) {
  return Array.isArray(allowed)
    ? allowed
        .filter(ext => typeof ext === 'string')
        .map(ext => ext.trim().replace(/^\./, '').toLowerCase())
        .filter(Boolean)
    : [];
}

const emptyFeedback = () => ({ grade: null, comments: [], rubric: [] });

const finiteOrNull = value => (Number.isFinite(value) ? value : null);

function parseDue(value) {
  if (!value) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function canvasGrade(grade, points) {
  if (grade === null || grade === undefined || String(grade).trim() === '') {
    return null;
  }
  const text = String(grade).trim();
  return /^\d+(\.\d+)?$/.test(text) && Number.isFinite(points) ? `${text} out of ${points}` : text;
}

/**
 * @param {Object} assignment - GET /api/v1/courses/:c/assignments/:a
 * @param {Object|null} submission - GET .../submissions/self with comments and rubric assessment
 * @returns {AssignmentDetail}
 */
export function canvasAssignmentDetail(assignment, submission) {
  const a = assignment || {};
  const points = finiteOrNull(a.points_possible);
  const rubric = Array.isArray(a.rubric) ? a.rubric.filter(isRecord) : [];

  const criteria = rubric.map(c => ({
    id: String(c.id),
    title: clean(c.description),
    detail: htmlToParagraphs(c.long_description).join(' '),
    points: finiteOrNull(c.points),
  }));

  const feedback = emptyFeedback();
  const s = submission || {};
  feedback.grade = canvasGrade(s.grade, points);

  const comments = Array.isArray(s.submission_comments) ? s.submission_comments : [];
  for (const comment of comments.filter(isRecord)) {
    const text = typeof comment.comment === 'string' ? comment.comment.trim() : '';
    if (!text) {
      continue;
    }
    const isOwn = s.user_id !== undefined && comment.author_id === s.user_id;
    const author = isOwn
      ? 'You'
      : clean(comment.author_name) || clean(comment.author?.display_name) || 'Your lecturer';
    feedback.comments.push({ author, text });
  }

  const assessment =
    s.rubric_assessment && typeof s.rubric_assessment === 'object' ? s.rubric_assessment : {};
  for (const c of rubric) {
    const result = assessment[c.id];
    if (!result) {
      continue;
    }
    const ratings = Array.isArray(c.ratings) ? c.ratings.filter(isRecord) : [];
    const rating = ratings.find(r => r.id === result.rating_id);
    const scored = Number.isFinite(result.points);
    feedback.rubric.push({
      title: clean(c.description),
      rating: clean(rating?.description),
      points: scored
        ? Number.isFinite(c.points)
          ? `${result.points} of ${c.points}`
          : String(result.points)
        : '',
      comment: (result.comments || '').trim(),
    });
  }

  return {
    title: clean(a.name),
    brief: htmlToParagraphs(a.description),
    dueAt: parseDue(a.due_at),
    dueText: null,
    points,
    criteria,
    feedback,
    fileTypes: canvasFileTypes(a.allowed_extensions),
    submitted: canvasSubmitted(submission),
  };
}

// ---- Moodle ----
// Checked against a real Moodle 4.5.4 (Boost) page as a student sees it. Older releases and the
// Classic theme keep the fallbacks below; they are unconfirmed there.

/** A date line longer than this is not a date. */
const MAX_DATE_TEXT = 200;

/** Per page language: month names and am/pm markers as the browser's own Intl data writes them. */
const dateTables = new Map();

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A BCP 47 tag the browser knows, from Moodle's `<html lang>` ("pt-br", "de_du"); else English. */
function knownLocale(lang) {
  const tag = String(lang || '')
    .replace(/_/g, '-')
    .trim();
  for (const candidate of [tag, tag.split('-')[0]]) {
    try {
      if (candidate && Intl.DateTimeFormat.supportedLocalesOf(candidate).length > 0) {
        return candidate;
      }
    } catch {
      // Not a language tag: try the next form, then English.
    }
  }
  return 'en';
}

/** "p. m." and "PM." alike: lower case, no dots or spaces, so markers compare equal. */
const markerForm = text => (text || '').replace(/[.\s  ]+/g, '').toLowerCase();

function dateTable(lang) {
  const locale = knownLocale(lang);
  if (dateTables.has(locale)) {
    return dateTables.get(locale);
  }
  // A name two months share (a short form, say) is dropped, so it can never pick the wrong month.
  const byName = new Map();
  const addName = (name, month) => {
    const key = name.toLocaleLowerCase(locale).replace(/\.$/, '').trim();
    if (!/\p{L}/u.test(key)) {
      return;
    }
    byName.set(key, byName.has(key) && byName.get(key) !== month ? -1 : month);
  };
  for (let month = 0; month < 12; month++) {
    const sample = new Date(2026, month, 14, 13, 0);
    for (const width of ['long', 'short']) {
      addName(new Intl.DateTimeFormat(locale, { month: width }).format(sample), month);
      const inDate = new Intl.DateTimeFormat(locale, { day: 'numeric', month: width })
        .formatToParts(sample)
        .find(part => part.type === 'month');
      if (inDate) {
        addName(inDate.value, month);
      }
    }
  }
  const dayPeriod = hour =>
    markerForm(
      new Intl.DateTimeFormat(locale, { hour: 'numeric', hour12: true })
        .formatToParts(new Date(2026, 0, 1, hour))
        .find(part => part.type === 'dayPeriod')?.value
    );
  const table = {
    locale,
    // Longest first, so "deireadh fómhair" is taken before anything inside it.
    months: [...byName].filter(([, month]) => month >= 0).sort((a, b) => b[0].length - a[0].length),
    am: new Set(['am', dayPeriod(1)].filter(Boolean)),
    pm: new Set(['pm', dayPeriod(13)].filter(Boolean)),
  };
  dateTables.set(locale, table);
  return table;
}

/**
 * Moodle's date line ("Friday, 31 October 2026, 5:00 PM", "vendredi 31 octobre 2026, 17:00",
 * "Freitag, 31. Oktober 2026, 17:00") as local time, whatever the site language and the order of
 * its parts. It needs exactly one month name of the page language, one four-digit year, one day
 * number and one time (24-hour, or 12-hour with that language's am/pm marker; an hour up to 12
 * with some other word against it is not trusted), and a real calendar
 * date. Anything else, including all-numeric dates whose day/month order cannot be known, gives
 * null, and the card shows Moodle's own words instead of a wrong date.
 * @param {string} text
 * @param {string} lang - the page's `<html lang>`
 * @returns {number|null} ms epoch
 */
function parseMoodleDate(text, lang) {
  if (!text || text.length > MAX_DATE_TEXT) {
    return null;
  }
  const table = dateTable(lang);
  let rest = text.toLocaleLowerCase(table.locale);

  const months = new Set();
  for (const [name, month] of table.months) {
    const pattern = new RegExp(`(?<![\\p{L}\\d])${escapeRegExp(name)}\\.?(?![\\p{L}\\d])`, 'gu');
    rest = rest.replace(pattern, () => {
      months.add(month);
      return ' ';
    });
  }
  if (months.size !== 1) {
    return null;
  }

  const times = [...rest.matchAll(/(?<![\d:])(\d{1,2}):(\d{2})(?::\d{2})?(?![\d:])/g)];
  if (times.length !== 1) {
    return null;
  }
  const [time] = times;
  const before = markerForm(rest.slice(Math.max(0, time.index - 10), time.index));
  const after = markerForm(
    rest.slice(time.index + time[0].length, time.index + time[0].length + 10)
  );
  const marked = markers => [...markers].some(m => after.startsWith(m) || before.endsWith(m));
  const am = marked(table.am);
  const pm = marked(table.pm);
  if (am && pm) {
    return null;
  }
  let hour = Number(time[1]);
  const minute = Number(time[2]);
  if (am || pm) {
    if (hour < 1 || hour > 12) {
      return null;
    }
    hour = (hour % 12) + (pm ? 12 : 0);
  } else if (hour <= 12 && (/^\s*\p{L}/u.test(after) || /\p{L}$/u.test(before))) {
    // A word against the time that is no marker this browser knows ("5:00 nachm.") may be one it
    // does not, and then morning and afternoon cannot be told apart.
    return null;
  }
  if (hour > 23 || minute > 59) {
    return null;
  }
  rest = rest.slice(0, time.index) + ' ' + rest.slice(time.index + time[0].length);

  const years = [...rest.matchAll(/(?<!\d)\d{4}(?!\d)/g)];
  if (years.length !== 1) {
    return null;
  }
  const year = Number(years[0][0]);
  rest = rest.slice(0, years[0].index) + ' ' + rest.slice(years[0].index + 4);
  const days = [...rest.matchAll(/(?<!\d)\d{1,2}(?!\d)/g)];
  if (days.length !== 1 || year < 1900 || year > 2200) {
    return null;
  }
  const day = Number(days[0][0]);
  const [month] = months;

  const date = new Date(year, month, day, hour, minute);
  const real = date.getFullYear() === year && date.getMonth() === month && date.getDate() === day;
  return real ? date.getTime() : null;
}

/** A table's rows as [label, value cell], for Moodle's two-column status and feedback tables. */
function labelledRows(table) {
  if (!table) {
    return [];
  }
  return [...table.querySelectorAll('tr')]
    .filter(tr => tr.cells.length >= 2)
    .map(tr => [clean(tr.cells[0].textContent), tr.cells[tr.cells.length - 1]]);
}

function rowValue(rows, pattern) {
  return rows.find(([label]) => pattern.test(label))?.[1] || null;
}

/** True only when the status row plainly says "Submitted for grading"; otherwise null. */
function moodleSubmitted(doc) {
  const cell = rowValue(
    labelledRows(doc.querySelector('.submissionstatustable table')),
    /^Submission status$/i
  );
  return cell && /^Submitted for grading/i.test(clean(cell.textContent)) ? true : null;
}

function moodleTitle(doc) {
  const heading =
    doc.querySelector('.page-header-headings h1') ||
    doc.querySelector('#region-main h2') ||
    doc.querySelector('h1');
  if (heading && clean(heading.textContent)) {
    return clean(heading.textContent);
  }
  return clean((doc.title || '').split('|')[0]);
}

/** The English labels of the activity dates; a page with none of them is in another language. */
const ENGLISH_DATE_LABEL = /^(opened|opens|due|closes|closed)\b/i;

function activityDates(doc) {
  return [
    ...doc.querySelectorAll('[data-region="activity-dates"] > div, .activity-dates > div'),
  ].map(row => {
    const strong = row.querySelector('strong');
    if (!strong) {
      const match = clean(row.textContent).match(/^(Due):\s*(.*)$/i);
      return { label: match ? match[1] : '', value: match ? match[2] : clean(row.textContent) };
    }
    const copy = row.cloneNode(true);
    copy.querySelector('strong').remove();
    return { label: clean(strong.textContent), value: clean(copy.textContent) };
  });
}

function moodleDue(doc) {
  // Moodle 4.x: the activity dates under the page heading, "Opened:" then "Due:". In another
  // language the labels are not known, so the last of two lines is taken (the due date follows the
  // opening date); a single unlabelled line could be either, so it is not guessed.
  const rows = activityDates(doc);
  const named = rows.some(row => ENGLISH_DATE_LABEL.test(row.label));
  const due = named
    ? rows.find(row => /^due\b/i.test(row.label))
    : rows.length >= 2
      ? rows[rows.length - 1]
      : null;
  if (due?.value) {
    return due.value;
  }
  // Older pages, and 4.x with the dates hidden: the submission status table's "Due date" row.
  const cell = rowValue(
    labelledRows(doc.querySelector('.submissionstatustable table')),
    /^Due date$/i
  );
  return cell ? clean(cell.textContent) || null : null;
}

function firstNumber(text) {
  const match = (text || '').match(/\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
}

/** Both advanced-grading forms a student can be shown: a rubric and a marking guide. */
const GRADING_FORM = '.gradingform_rubric, .gradingform_guide';

const isGuide = form => form.matches('.gradingform_guide');

/** "31 / 40" as "31 of 40" (how it is read aloud); anything else as Moodle wrote it. */
function scoreText(text) {
  const words = clean(text);
  const match = words.match(/^([\d.,]+)\s*\/\s*([\d.,]+)$/);
  return match ? `${match[1]} of ${match[2]}` : words;
}

/** The criteria a form shows: a rubric's levels give the top score, a guide states the maximum. */
function formCriteria(form) {
  if (!form) {
    return [];
  }
  if (isGuide(form)) {
    return [...form.querySelectorAll('.criterion')].map((row, index) => ({
      id: `moodle-criterion-${index}`,
      title: clean(row.querySelector('.criterionshortname')?.textContent),
      detail: clean(row.querySelector('.criteriondescription')?.textContent),
      points: firstNumber(row.querySelector('.criteriondescriptionscore')?.textContent),
    }));
  }
  return [...form.querySelectorAll('.criterion')].map((row, index) => {
    const scores = [...row.querySelectorAll('.level .score')]
      .map(el => firstNumber(el.textContent))
      .filter(n => n !== null);
    return {
      id: `moodle-criterion-${index}`,
      title: clean(row.querySelector('.description')?.textContent),
      detail: '',
      points: scores.length ? Math.max(...scores) : null,
    };
  });
}

/** What the marker gave per criterion: a rubric's ticked level, or a guide's score and remark. */
function formResults(form) {
  if (!form) {
    return [];
  }
  if (isGuide(form)) {
    return [...form.querySelectorAll('.criterion')].map(row => ({
      title: clean(row.querySelector('.criterionshortname')?.textContent),
      rating: '',
      points: scoreText(row.querySelector('td.score')?.textContent),
      comment: clean(row.querySelector('td.remark > div:not(.hidden)')?.textContent),
    }));
  }
  return [...form.querySelectorAll('.criterion')].map(row => {
    const checked = row.querySelector('.level.checked');
    return {
      title: clean(row.querySelector('.description')?.textContent),
      rating: clean(checked?.querySelector('.definition')?.textContent),
      points: clean(checked?.querySelector('.score')?.textContent),
      comment: clean(row.querySelector('.remark')?.textContent),
    };
  });
}

/**
 * The marker's name from the "Graded by" cell. The row is found by its link to the user's profile,
 * so it does not depend on the label's language; the initials avatar is not part of the name.
 */
function markerName(rows) {
  const cell =
    rows.find(([, value]) => value.querySelector('a[href*="/user/view.php"]'))?.[1] ||
    rowValue(rows, /^Graded by$/i);
  if (!cell) {
    return '';
  }
  const copy = cell.cloneNode(true);
  copy.querySelectorAll('.userinitials, img, [aria-hidden="true"]').forEach(el => el.remove());
  return clean(copy.textContent);
}

/**
 * The feedback comment as text. Moodle prints a truncated summary and, beside it, the full text
 * in a hidden block; only the full text is read, so nothing is said twice. Found by the plugin's
 * class, so the row label's language does not matter.
 */
function feedbackComment(box, rows) {
  const full = box.querySelector('[class*="full_assignfeedback_comments"]');
  const cell =
    full ||
    box.querySelector('[class*="summary_assignfeedback_comments"]')?.closest('td') ||
    rowValue(rows, /^Feedback comments$/i);
  return textLines(cell).join('\n');
}

/**
 * Read the Moodle assignment page the student has open.
 * @param {Document} doc
 * @returns {AssignmentDetail}
 */
export function moodleAssignmentDetail(doc) {
  const feedbackBox = doc.querySelector('.feedback') || doc.querySelector('.feedbacktable');
  const feedbackForm = feedbackBox?.querySelector(GRADING_FORM) || null;
  // The form a student is shown before marking sits outside the feedback; after marking it may
  // only appear inside it, and the checklist still comes from it then.
  const shownForm =
    [...doc.querySelectorAll(GRADING_FORM)].find(el => !feedbackBox || !feedbackBox.contains(el)) ||
    feedbackForm;

  const feedback = emptyFeedback();
  if (feedbackBox) {
    const rows = labelledRows(feedbackBox.querySelector('table'));
    const grade = rowValue(rows, /^Grade$/i);
    feedback.grade = grade ? clean(grade.textContent) || null : null;
    const text = feedbackComment(feedbackBox, rows);
    if (text) {
      feedback.comments.push({ author: markerName(rows) || 'Your lecturer', text });
    }
    feedback.rubric = formResults(feedbackForm);
  }

  const dueText = moodleDue(doc);
  const intro = doc.querySelector('#intro') || doc.querySelector('.activity-description');

  return {
    title: moodleTitle(doc),
    brief: shortParagraphs(textLines(intro)),
    dueAt: dueText ? parseMoodleDate(dueText, doc.documentElement?.getAttribute('lang')) : null,
    dueText,
    points: null,
    criteria: formCriteria(shownForm),
    feedback,
    fileTypes: [],
    submitted: moodleSubmitted(doc),
  };
}
