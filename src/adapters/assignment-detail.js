/**
 * One assignment, as the "This assignment" companion card shows it: the brief, the due date, what
 * it is marked on, and the student's feedback, all as plain text.
 *
 * Two sources give the same shape:
 *  - Canvas: the assignment and the student's own submission from canvas-api.js.
 *  - Moodle: the assignment page the student has open (mod/assign/view.php). Moodle's web services
 *    for this are not open to a page's own session, so the page's markup is read instead. The
 *    selectors below are Moodle 4.x's, each with a fallback; the labels matched ("Due", "Grade",
 *    "Feedback comments", "Graded by") are the English language pack's.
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
function shortParagraphs(lines) {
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
  const rubric = Array.isArray(a.rubric) ? a.rubric : [];

  const criteria = rubric.map(c => ({
    id: String(c.id),
    title: clean(c.description),
    detail: htmlToParagraphs(c.long_description).join(' '),
    points: finiteOrNull(c.points),
  }));

  const feedback = emptyFeedback();
  const s = submission || {};
  feedback.grade = canvasGrade(s.grade, points);

  for (const comment of Array.isArray(s.submission_comments) ? s.submission_comments : []) {
    const text = (comment.comment || '').trim();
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
    const rating = (c.ratings || []).find(r => r.id === result.rating_id);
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

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/**
 * Moodle's English long date ("Friday, 31 October 2026, 5:00 PM", or 24-hour "17:00") as local
 * time. Anything else gives null, and the card shows Moodle's own words instead.
 */
function parseMoodleDate(text) {
  const match = text.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4}),?\s+(\d{1,2}):(\d{2})\s*([AP]M)?/i);
  if (!match) {
    return null;
  }
  const month = MONTHS.indexOf(match[2].toLowerCase());
  if (month < 0) {
    return null;
  }
  let hour = Number(match[4]);
  const meridiem = match[6]?.toUpperCase();
  if (meridiem === 'PM' && hour < 12) {
    hour += 12;
  } else if (meridiem === 'AM' && hour === 12) {
    hour = 0;
  }
  const ms = new Date(Number(match[3]), month, Number(match[1]), hour, Number(match[5])).getTime();
  return Number.isFinite(ms) ? ms : null;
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

function moodleDue(doc) {
  // Moodle 4.x: the activity dates under the page heading ("Due: ...").
  for (const row of doc.querySelectorAll(
    '[data-region="activity-dates"] > div, .activity-dates > div'
  )) {
    const match = clean(row.textContent).match(/^Due:\s*(.+)$/i);
    if (match) {
      return match[1];
    }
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

function rubricCriteria(rubric) {
  if (!rubric) {
    return [];
  }
  return [...rubric.querySelectorAll('.criterion')].map((row, index) => {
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

function rubricResults(rubric) {
  if (!rubric) {
    return [];
  }
  return [...rubric.querySelectorAll('.criterion')].map(row => {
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
 * Read the Moodle assignment page the student has open.
 * @param {Document} doc
 * @returns {AssignmentDetail}
 */
export function moodleAssignmentDetail(doc) {
  const feedbackBox = doc.querySelector('.feedback') || doc.querySelector('.feedbacktable');
  const feedbackRubric = feedbackBox?.querySelector('.gradingform_rubric') || null;
  // The rubric a student is shown before marking sits outside the feedback; after marking it may
  // only appear inside it, and the checklist still comes from it then.
  const shownRubric =
    [...doc.querySelectorAll('.gradingform_rubric')].find(
      el => !feedbackBox || !feedbackBox.contains(el)
    ) || feedbackRubric;

  const feedback = emptyFeedback();
  if (feedbackBox) {
    const rows = labelledRows(feedbackBox.querySelector('table'));
    const grade = rowValue(rows, /^Grade$/i);
    feedback.grade = grade ? clean(grade.textContent) || null : null;
    const gradedBy = rowValue(rows, /^Graded by$/i);
    const author = (gradedBy && clean(gradedBy.textContent)) || 'Your lecturer';
    const comments = rowValue(rows, /^Feedback comments$/i);
    const text = textLines(comments).join('\n');
    if (text) {
      feedback.comments.push({ author, text });
    }
    feedback.rubric = rubricResults(feedbackRubric);
  }

  const dueText = moodleDue(doc);
  const intro = doc.querySelector('#intro') || doc.querySelector('.activity-description');

  return {
    title: moodleTitle(doc),
    brief: shortParagraphs(textLines(intro)),
    dueAt: dueText ? parseMoodleDate(dueText) : null,
    dueText,
    points: null,
    criteria: rubricCriteria(shownRubric),
    feedback,
    fileTypes: [],
    submitted: moodleSubmitted(doc),
  };
}
