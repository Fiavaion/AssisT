/**
 * This assignment companion: the assignment the student has open, in two calm sections.
 *
 *  - Steps: the brief as short plain-text paragraphs, the due date in calm words, a first small
 *    step, and what it is marked on as a tick-list. The ticks are the student's own working, kept
 *    in memory for this page only and never stored. With AI on, "Summarise in plain words" asks
 *    the shared AI client (which applies the student's AI mode and consent) for a plainer version.
 *  - Before you submit, with a plain line once the work is handed in; then Make an outline and
 *    Ask your lecturer (their own sections, brief-outline.js and ask-lecturer.js).
 *  - Feedback: the comments, the rubric results per criterion, and, only when the student presses
 *    "Show my grade", the released grade (never shown or spoken unasked, never stored), or
 *    "No feedback yet" said kindly.
 *
 * Where it can read from (lms-detect.js and assignmentPage):
 *  - Canvas, /courses/:c/assignments/:a: the assignment and the student's own submission, through
 *    the content script's one shared Canvas client, which My week uses too (GET only, same
 *    origin, cancelled on close). Opening and Refresh each forget an earlier signed-out answer.
 *  - Moodle, /mod/assign/view.php?id=: the page itself, since Moodle offers no request for this
 *    to a page's own session.
 *  - Google Classroom, /c/<course>/a/<work>/details: the page itself (classroom-assignment.js),
 *    with no request at all. The brief, plan, checklist, outline and message work from it; the
 *    student's feedback is not read there, and the Feedback section says so in one sentence.
 *    Classroom renders after its URL changes, so a page the reader cannot accept yet, or a title
 *    but no instructions yet, is read again a few times before the card says it cannot read it.
 *  - Brightspace and Blackboard: no chip.
 *
 * Nothing is fetched until the student opens the card. Wording follows deadline-companion.js: no
 * shame states, and a date that has passed reads as "ready when you are".
 *
 * @module features/companion/this-assignment-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import {
  createCompanionCard,
  companionButton,
  companionStatusRegion,
  swapButton,
} from './companion-ui.js';
import { bucketTimeLeft } from './deadline-companion.js';
import { dockChip, undockChip } from './chip-dock.js';
import { detectLms } from '../../adapters/lms-detect.js';
import { getSharedCanvasClient } from '../../adapters/canvas-api.js';
import {
  assignmentPage,
  canvasAssignmentDetail,
  moodleAssignmentDetail,
} from '../../adapters/assignment-detail.js';
import {
  classroomAssignmentPage,
  readClassroomAssignment,
} from '../../adapters/classroom-assignment.js';
import { getAIMode, generateWithAI, getFailureMessage } from '../shared/ai-feature-client.js';
import { countWords, readingTimeLabel } from './reading-time.js';
import { planBackwards } from './plan-backwards.js';
import { buildIcs } from './ics.js';
import { extractRequirements } from './brief-requirements.js';
import { getProfileAddendum } from './profile-addendum.js';
import { getReadingLevelAddendum } from './reading-level.js';
import { renderOutlineSection } from './brief-outline.js';
import { plainWordsPrompt, answerLines } from './companion-prompts.js';
import { renderAskSection, readCourseName } from './ask-lecturer.js';
import { readWwwrootPath } from '../../adapters/moodle-api.js';
import { saveFeedback, entryFromDetail } from './feedback-library-store.js';
import { getAIBadgeInfo, injectAIBadgeStyles } from '../../utils/ai-badge.js';
import { attachAccessibleHandler } from '../../utils/event-handlers.js';
import { createSavedUtterance } from '../../utils/speech-voice.js';
import { Z } from '../../utils/z-index.js';

const TOGGLE_ID = 'assist-companion-this-assignment-toggle';
const CARD_ID = 'assist-companion-this-assignment';
const CHIP_KEY = 'this-assignment-toggle';

const LOAD_MESSAGES = {
  loading: 'Getting this assignment…',
  'signed-out': "You're signed out of Canvas. Sign in, then press Refresh.",
  offline: 'You seem to be offline. Check your connection, then press Refresh.',
  'rate-limited': 'Canvas asked for a short pause. Wait a minute, then press Refresh.',
  forbidden: "Canvas wouldn't show this assignment just now. Press Refresh to try again.",
  error: 'Something went wrong getting this assignment. Press Refresh to try again.',
  // Classroom: true whether the page is slow or is a shape AssisT cannot read.
  'classroom-unreadable':
    "AssisT can't read this assignment page just now. Press Refresh to try again.",
  partial:
    'Part of this assignment may still be loading on the page. Press Refresh in a moment to read it again.',
};

/** Google Classroom: what the card cannot read there, and where the student finds it. */
const CLASSROOM_FEEDBACK =
  "AssisT can't read feedback, private comments or a returned mark on Google Classroom yet. " +
  'They are on this assignment page in Classroom.';
/** Shown in Plan backwards when the page gives no due date the card can read. */
const NO_DUE_PLAN =
  "AssisT can't see a due date to plan back from, so there's no plan here. The first small step above is a good place to start.";

/**
 * A Classroom page still rendering is read again this often, this many times in all: 3.5 s. A
 * student account's page, opened from the Stream, was there 1.2 to 2.5 s after the click.
 */
const CLASSROOM_RETRY_MS = 500;
const CLASSROOM_READS = 8;

const BADGE_ICONS = { cloud: '☁️', local: '💻', webllm: '🌐' };

/** Which LMS and which assignment, decided when the chip goes on. */
let pageLms = null;
let pageIds = null;
/** Ticked criteria ids: this page only, in memory only. */
const ticked = new Set();
/** The course's name: Canvas's own when it was read, else what the page shows. */
const courseNameNow = () => canvasCourseName ?? readCourseName(document, pageLms);

/** Ticked "Before you submit" lines: this page only, in memory only. */
const requirementsTicked = new Set();

let detail = null;
/** The course's name from Canvas, or null when it could not be read (the page's own is used). */
let canvasCourseName = null;
let planSection = null;
let planBody = null;
let submitSection = null;
let submitBody = null;
/** The "N of M marking points ticked" line, kept in step with the rubric ticks. */
let rubricCount = null;
/** The plan shown now, so the calendar file matches it exactly. */
let currentPlan = [];
let feedbackUnavailable = false;
/** Whether the student has pressed Show my grade on this card. Never stored. */
let gradeShown = false;
/**
 * The rating and marks for each rubric criterion on the page, shown and hidden with the grade: a
 * rating such as "Full marks" is a grade in words.
 */
let markParts = [];
let statusRegion = null;
let stepsBody = null;
let feedbackBody = null;
let summaryBox = null;
let aiRow = null;
let closeCardFn = null;
let stopButton = null;
/** The read button whose reading is running, so Stop can sit beside it. */
let readingFrom = null;
/** The load in flight, or null. Only the load that owns it may clear it. */
let loadController = null;
/** The reading this card started, or null. Stale utterances check it before touching state. */
let currentReading = null;
/** The summary request in flight; a closed card or a newer press makes an answer stale. */
let currentSummary = null;
/** Undo for the checklist's change listeners, run before each re-render. */
let checklistCleanups = [];
/** Undo for the outline and ask sections, run when the card closes. */
let sectionCleanups = [];

function setStatus(text) {
  if (statusRegion) {
    statusRegion.textContent = text;
  }
}

function nextFrame(callback) {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(callback);
  } else {
    setTimeout(callback, 0);
  }
}

function el(tag, text, style = {}) {
  const node = document.createElement(tag);
  if (text !== undefined) {
    node.textContent = text;
  }
  Object.assign(node.style, style);
  return node;
}

const SUBHEADING = { fontSize: '14px', margin: '10px 0 2px' };
const LIST = { margin: '0', paddingLeft: '20px' };

function capitalise(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The due date in calm words, never shaming a date that has passed. */
function dueSentence(d, now) {
  if (d.dueAt !== null) {
    const date = new Date(d.dueAt).toLocaleString(undefined, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
    });
    const { bucket, label } = bucketTimeLeft(d.dueAt, now);
    return bucket === 'past'
      ? `The due date was ${date}. Ready when you are.`
      : `Due ${date}. ${capitalise(label)}.`;
  }
  if (d.dueText) {
    return `Due: ${d.dueText}.`;
  }
  // Classroom is read from the page alone, so the card can say what it sees, not what was set.
  return pageLms === 'classroom'
    ? "AssisT can't see a due date on this page."
    : 'No due date is set.';
}

function firstSmallStep(d) {
  if (d.brief.length > 0) {
    return 'First small step: read the first paragraph of the brief below, and nothing else yet.';
  }
  if (d.criteria.length > 0) {
    return 'First small step: read the first line of the checklist below.';
  }
  return 'First small step: look over the assignment page for five minutes, then pick one thing to start with.';
}

function pointsText(points) {
  return points === 1 ? '1 point' : `${points} points`;
}

function cancelLoad() {
  loadController?.abort();
  loadController = null;
}

/** Resolves after `ms`, or at once when the load is cancelled. */
function pause(ms, signal) {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });
}

/**
 * Read the Classroom page, again a few times while it is still rendering. Only ever the page the
 * chip was put on: Classroom changes the URL and the page in place, and the card is taken down on
 * every navigation (companion_reinit), so a URL that no longer matches stops the read.
 */
async function readClassroomPage(signal) {
  let result = null;
  for (let attempt = 0; attempt < CLASSROOM_READS; attempt += 1) {
    if (attempt > 0) {
      await pause(CLASSROOM_RETRY_MS, signal);
      if (signal.aborted) {
        return { ok: false, reason: 'classroom-unreadable' };
      }
    }
    const url = window.location.href;
    if (classroomAssignmentPage(url)?.workId !== pageIds?.workId) {
      return { ok: false, reason: 'classroom-unreadable' };
    }
    result = readClassroomAssignment(document, { url, now: Date.now() });
    if (result.ok && result.complete) {
      break;
    }
  }
  if (!result.ok) {
    return { ok: false, reason: 'classroom-unreadable' };
  }
  return { ok: true, detail: result.detail, feedbackUnavailable: false, partial: !result.complete };
}

/**
 * @returns {Promise<{ok: true, detail: Object, feedbackUnavailable: boolean, partial?: boolean}
 *   | {ok: false, reason: string}>}
 */
async function fetchDetail(signal) {
  if (pageLms === 'moodle') {
    return { ok: true, detail: moodleAssignmentDetail(document), feedbackUnavailable: false };
  }
  if (pageLms === 'classroom') {
    return readClassroomPage(signal);
  }
  const client = getSharedCanvasClient();
  client.forgetSignedOut();
  const ids = { ...pageIds, signal };
  const [assignment, submission, course] = await Promise.all([
    client.getAssignment(ids),
    client.getOwnSubmission(ids),
    // The name is a nicety: a failed read never fails the card.
    Promise.resolve(client.getCourse?.(ids)).catch(() => null),
  ]);
  if (!assignment.ok) {
    return assignment;
  }
  const name = course?.ok && typeof course.data?.name === 'string' ? course.data.name.trim() : '';
  return {
    ok: true,
    courseName: name || null,
    detail: canvasAssignmentDetail(assignment.data, submission.ok ? submission.data : null),
    feedbackUnavailable: !submission.ok,
  };
}

function tickedCount() {
  return detail ? detail.criteria.filter(c => ticked.has(c.id)).length : 0;
}

function renderChecklist(criteria) {
  const ul = el('ul', undefined, { ...LIST, listStyle: 'none', paddingLeft: '0' });
  criteria.forEach((criterion, index) => {
    const li = el('li', undefined, { margin: '6px 0' });
    const label = el('label', undefined, {
      display: 'flex',
      alignItems: 'flex-start',
      gap: '8px',
      cursor: 'pointer',
    });
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = `${CARD_ID}-criterion-${index}`;
    box.checked = ticked.has(criterion.id);
    box.style.minWidth = '20px';
    box.style.minHeight = '20px';
    box.style.margin = '2px 0 0';
    const words = el('span');
    const title = el('span', criterion.title || `Part ${index + 1}`, { fontWeight: '600' });
    words.appendChild(title);
    if (criterion.points !== null) {
      words.appendChild(document.createTextNode(` (${pointsText(criterion.points)})`));
    }
    if (criterion.detail) {
      words.appendChild(el('span', criterion.detail, { display: 'block', fontSize: '13px' }));
    }
    // A checkbox takes `change` directly: the shared helper's preventDefault on mousedown would
    // cancel the tick.
    const onChange = () => {
      if (box.checked) {
        ticked.add(criterion.id);
      } else {
        ticked.delete(criterion.id);
      }
      setStatus(`${tickedCount()} of ${criteria.length} ticked.`);
      updateRubricCount();
    };
    box.addEventListener('change', onChange);
    checklistCleanups.push(() => box.removeEventListener('change', onChange));
    label.appendChild(box);
    label.appendChild(words);
    li.appendChild(label);
    ul.appendChild(li);
  });
  return ul;
}

function renderSteps(now) {
  stepsBody.replaceChildren();
  if (!detail) {
    return;
  }
  if (detail.title) {
    stepsBody.appendChild(el('p', detail.title, { fontWeight: '600', margin: '4px 0' }));
  }
  const due = el('p', dueSentence(detail, now), { margin: '4px 0' });
  if (detail.points !== null) {
    due.textContent += ` Worth ${pointsText(detail.points)}.`;
  }
  stepsBody.appendChild(due);
  stepsBody.appendChild(el('p', firstSmallStep(detail), { margin: '4px 0' }));

  stepsBody.appendChild(el('h4', 'The brief', SUBHEADING));
  if (detail.brief.length === 0) {
    stepsBody.appendChild(
      el(
        'p',
        pageLms === 'classroom'
          ? "AssisT can't see the instructions on this page."
          : 'There is no written brief on this page.'
      )
    );
  }
  const readingTime = readingTimeLabel(countWords(detail.brief.join(' ')));
  if (readingTime) {
    stepsBody.appendChild(el('p', readingTime, { fontSize: '13px', margin: '0 0 6px' }));
  }
  for (const paragraph of detail.brief) {
    // pre-line shows the line breaks a Classroom brief keeps within a paragraph.
    stepsBody.appendChild(el('p', paragraph, { margin: '0 0 8px', whiteSpace: 'pre-line' }));
  }

  if (detail.criteria.length > 0) {
    stepsBody.appendChild(el('h4', 'What it is marked on', SUBHEADING));
    stepsBody.appendChild(
      el('p', 'Tick each one when you feel you have covered it. Only you see these ticks.', {
        fontSize: '13px',
        margin: '0 0 4px',
      })
    );
    stepsBody.appendChild(renderChecklist(detail.criteria));
  }
}

// ---- Plan backwards ----

function assignmentKind(title) {
  if (/\b(quiz|test|exam)\b/i.test(title)) {
    return 'quiz';
  }
  if (/\b(discussion|forum)\b/i.test(title)) {
    return 'discussion';
  }
  return 'assignment';
}

function stepDay(at, now) {
  const today = new Date(now);
  const day = new Date(at);
  if (today.toDateString() === day.toDateString()) {
    return 'Today';
  }
  return day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

function currentPlanFor(now) {
  return planBackwards({
    dueAt: detail.dueAt,
    now,
    kind: assignmentKind(detail.title),
    criteriaCount: detail.criteria.length,
  });
}

const slug = text =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const localDate = ms => {
  const d = new Date(ms);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Hand the plan to the student as a calendar file; nothing is sent anywhere. */
function downloadPlan() {
  if (!detail || currentPlan.length === 0) {
    setStatus('There is no plan to download yet.');
    return;
  }
  const title = detail.title || 'Assignment';
  const page = slug(
    `${window.location.hostname}${window.location.pathname}${window.location.search}`
  );
  const ics = buildIcs(
    currentPlan.map(step => ({
      uid: `assist-plan-${page}-${step.key}@assist`,
      date: localDate(step.at),
      summary: `${title}: ${step.text}`,
      description: 'A small step towards your assignment, planned in AssisT.',
    }))
  );
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slug(title).slice(0, 50) || 'assignment'}-plan.ics`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  setStatus(
    `Calendar file downloaded with ${currentPlan.length} ${currentPlan.length === 1 ? 'step' : 'steps'}. Open it to add them to your calendar.`
  );
}

/**
 * On Classroom a missing due date is said in Plan backwards, since the page is all the card has;
 * elsewhere the section stays hidden without a plan, as before.
 */
const saysNoDue = () => pageLms === 'classroom' && detail !== null && detail.dueAt === null;

function renderPlan(now) {
  planBody.replaceChildren();
  currentPlan = detail ? currentPlanFor(now) : [];
  planSection.hidden = currentPlan.length === 0 && !saysNoDue();
  if (currentPlan.length === 0) {
    if (saysNoDue()) {
      planBody.appendChild(el('p', NO_DUE_PLAN, { margin: '4px 0' }));
    }
    return;
  }
  planBody.appendChild(
    el('p', 'Small steps back from the due date. Change them to suit you.', {
      fontSize: '13px',
      margin: '0 0 4px',
    })
  );
  const ol = el('ol', undefined, LIST);
  for (const step of currentPlan) {
    ol.appendChild(el('li', `${stepDay(step.at, now)}: ${step.text}`, { margin: '4px 0' }));
  }
  planBody.appendChild(ol);
  const row = el('div', undefined, { marginTop: '8px' });
  row.appendChild(companionButton('Download a calendar file (.ics)', downloadPlan));
  planBody.appendChild(row);
}

// ---- Before you submit ----

function updateRubricCount() {
  if (rubricCount && detail) {
    rubricCount.textContent = `${tickedCount()} of ${detail.criteria.length} marking points ticked.`;
  }
}

/** "jpg", "jpg or pdf", "jpg, pdf or mp4". */
function joinOr(items) {
  return items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
}

/**
 * What the brief asks for, plus the file types the LMS states, unless the brief already names a
 * file type.
 */
function submitRequirements(d) {
  const found = extractRequirements(d.brief);
  if (d.fileTypes?.length > 0 && !found.some(r => r.kind === 'fileType')) {
    found.push({ kind: 'fileType', text: `Hand in as ${joinOr(d.fileTypes)}` });
  }
  return found;
}

function renderSubmit(now) {
  submitBody.replaceChildren();
  rubricCount = null;
  const requirements = detail ? submitRequirements(detail) : [];
  const hasCriteria = detail !== null && detail.criteria.length > 0;
  const handedIn = detail?.submitted === true;
  submitSection.hidden = requirements.length === 0 && !hasCriteria && !handedIn;
  if (submitSection.hidden) {
    return;
  }
  if (handedIn) {
    submitBody.appendChild(
      el('p', "You've handed this in.", { fontWeight: '600', margin: '4px 0' })
    );
  }
  if (requirements.length > 0) {
    submitBody.appendChild(
      el(
        'p',
        'Check these before you hand in. Tick each one when you have checked it. Only you see these ticks.',
        {
          fontSize: '13px',
          margin: '0 0 4px',
        }
      )
    );
    const ul = el('ul', undefined, { ...LIST, listStyle: 'none', paddingLeft: '0' });
    requirements.forEach((requirement, index) => {
      const li = el('li', undefined, { margin: '6px 0' });
      const label = el('label', undefined, {
        display: 'flex',
        alignItems: 'flex-start',
        gap: '8px',
        cursor: 'pointer',
      });
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = `${CARD_ID}-requirement-${index}`;
      box.checked = requirementsTicked.has(requirement.text);
      box.style.minWidth = '20px';
      box.style.minHeight = '20px';
      box.style.margin = '2px 0 0';
      const onChange = () => {
        if (box.checked) {
          requirementsTicked.add(requirement.text);
        } else {
          requirementsTicked.delete(requirement.text);
        }
        const done = requirements.filter(r => requirementsTicked.has(r.text)).length;
        setStatus(`${done} of ${requirements.length} checked.`);
      };
      box.addEventListener('change', onChange);
      checklistCleanups.push(() => box.removeEventListener('change', onChange));
      label.appendChild(box);
      label.appendChild(el('span', requirement.text));
      li.appendChild(label);
      ul.appendChild(li);
    });
    submitBody.appendChild(ul);
  }
  if (hasCriteria) {
    rubricCount = el('p', undefined, { margin: '6px 0 0' });
    submitBody.appendChild(rubricCount);
    updateRubricCount();
  }
  submitBody.appendChild(el('p', dueSentence(detail, now), { margin: '6px 0 0' }));
}

/**
 * A released grade is never put on the card unasked: seeing a mark by surprise, or hearing it
 * read out in a library, can be distressing. The student presses Show to see it and Hide to put
 * it away again. The choice lives in memory for this card only, so every new page starts hidden.
 * The button changes in place, so keyboard focus stays on it.
 */
function paintMarkParts() {
  for (const part of markParts) {
    part.node.textContent = gradeShown ? part.text : '';
  }
}

function renderGradeToggle(grade, gradeOnly) {
  const wrap = el('div', undefined, { margin: '4px 0' });
  if (gradeOnly) {
    wrap.appendChild(
      el('p', 'Your lecturer has released a grade. It is yours to see whenever you want to.', {
        margin: '0 0 4px',
      })
    );
  }
  const line = el('p', undefined, { fontWeight: '600', margin: '4px 0' });
  line.id = `${CARD_ID}-grade`;
  const toggle = companionButton('Show my grade', () => {
    gradeShown = !gradeShown;
    paint();
    paintMarkParts();
    if (gradeShown) {
      setStatus(grade ? `Grade: ${grade}.` : 'Your marks are shown.');
    } else {
      setStatus('Grade hidden.');
    }
  });
  const paint = () => {
    toggle.textContent = gradeShown ? 'Hide my grade' : 'Show my grade';
    toggle.setAttribute('aria-expanded', String(gradeShown));
    line.textContent = gradeShown && grade ? `Grade: ${grade}` : '';
  };
  toggle.setAttribute('aria-controls', line.id);
  paint();
  wrap.append(toggle, line);
  return wrap;
}

function renderFeedback() {
  feedbackBody.replaceChildren();
  markParts = [];
  if (!detail) {
    return;
  }
  const f = detail.feedback;
  if (pageLms === 'classroom') {
    feedbackBody.appendChild(el('p', CLASSROOM_FEEDBACK));
    return;
  }
  if (feedbackUnavailable) {
    feedbackBody.appendChild(
      el('p', "Your feedback couldn't be checked just now. Press Refresh to try again.")
    );
    return;
  }
  if (!f.grade && f.comments.length === 0 && f.rubric.length === 0) {
    feedbackBody.appendChild(
      el('p', 'No feedback yet. When your lecturer adds some, it will be here for you.')
    );
    return;
  }
  // A criterion's rating and marks are part of the grade, so one button holds them all back.
  if (f.grade || f.rubric.some(result => result.rating || result.points)) {
    feedbackBody.appendChild(renderGradeToggle(f.grade, f.comments.length + f.rubric.length === 0));
  }
  if (f.comments.length > 0) {
    feedbackBody.appendChild(el('h4', 'Comments', SUBHEADING));
    const ul = el('ul', undefined, LIST);
    for (const comment of f.comments) {
      const li = el('li', undefined, { margin: '6px 0' });
      li.appendChild(el('span', comment.author, { fontWeight: '600', display: 'block' }));
      for (const line of comment.text.split('\n')) {
        if (line.trim()) {
          li.appendChild(el('p', line, { margin: '0 0 4px' }));
        }
      }
      ul.appendChild(li);
    }
    feedbackBody.appendChild(ul);
  }
  if (f.rubric.length > 0) {
    feedbackBody.appendChild(el('h4', 'Rubric results', SUBHEADING));
    const ul = el('ul', undefined, LIST);
    for (const result of f.rubric) {
      const li = el('li', undefined, { margin: '6px 0' });
      li.appendChild(el('span', result.title, { fontWeight: '600' }));
      const line = [result.rating, result.points].filter(Boolean).join(', ');
      if (line) {
        const marks = el('span');
        markParts.push({ node: marks, text: `: ${line}` });
        li.appendChild(marks);
      }
      if (result.comment) {
        li.appendChild(el('p', result.comment, { margin: '2px 0 0', fontSize: '13px' }));
      }
      ul.appendChild(li);
    }
    feedbackBody.appendChild(ul);
  }
  paintMarkParts();
}

function renderAll(now) {
  renderSteps(now);
  renderPlan(now);
  renderSubmit(now);
  renderFeedback();
}

function clearChecklist() {
  for (const undo of checklistCleanups) {
    undo();
  }
  checklistCleanups = [];
}

/** The Canvas assignment id, or the Moodle cmid, of the page the card is open on. */
function pageAssignmentId() {
  return pageIds?.assignmentId ?? pageIds?.cmid ?? null;
}

/**
 * Hand the lecturer's feedback to the library. The store keeps it only when the student has said
 * this is their own device; a failure is a console note and never reaches the card.
 */
function keepFeedback(d) {
  const f = d.feedback;
  const assignmentId = pageAssignmentId();
  if (assignmentId === null || (f.comments.length === 0 && f.rubric.length === 0)) {
    return;
  }
  const entry = entryFromDetail(d, {
    origin: window.location.origin,
    source: pageLms,
    assignmentId,
    courseName: courseNameNow(),
    url: window.location.href,
  });
  if (!entry) {
    return;
  }
  Promise.resolve(saveFeedback(entry)).catch(error => {
    console.warn('[AssisT] Could not keep this feedback:', error);
  });
}

async function loadDetail() {
  if (loadController) {
    return;
  }
  const controller = new AbortController();
  loadController = controller;
  nextFrame(() => {
    if (loadController === controller) {
      setStatus(LOAD_MESSAGES.loading);
    }
  });

  const result = await fetchDetail(controller.signal);
  if (loadController !== controller) {
    return;
  }
  loadController = null;

  clearChecklist();
  summaryBox?.replaceChildren();
  if (!result.ok) {
    detail = null;
    renderAll(Date.now());
    setStatus(LOAD_MESSAGES[result.reason] || LOAD_MESSAGES.error);
    return;
  }
  detail = result.detail;
  canvasCourseName = result.courseName ?? null;
  feedbackUnavailable = result.feedbackUnavailable;
  renderAll(Date.now());
  setStatus(result.partial ? LOAD_MESSAGES.partial : 'This assignment is ready.');
  // Sections drawn before the detail arrived (the message to the lecturer) catch up now.
  for (const section of sectionCleanups) {
    section.refresh?.();
  }
  keepFeedback(detail);
}

// ---- Read aloud ----

function spokenSteps(now) {
  const parts = ['Steps.'];
  if (detail.title) {
    parts.push(`${detail.title}.`);
  }
  parts.push(dueSentence(detail, now), firstSmallStep(detail));
  if (detail.brief.length > 0) {
    parts.push('The brief.', ...detail.brief);
  }
  if (detail.criteria.length > 0) {
    parts.push('What it is marked on.');
    for (const c of detail.criteria) {
      parts.push(`${c.title}${c.points !== null ? `, ${pointsText(c.points)}` : ''}.`);
    }
  }
  return parts.join(' ');
}

function spokenPlan(now) {
  const parts = ['Plan backwards.'];
  if (currentPlan.length === 0 && saysNoDue()) {
    parts.push(NO_DUE_PLAN);
  }
  for (const step of currentPlan) {
    parts.push(`${stepDay(step.at, now)}: ${step.text}.`);
  }
  return parts.join(' ');
}

function spokenSubmit(now) {
  const parts = ['Before you submit.'];
  if (detail.submitted === true) {
    parts.push("You've handed this in.");
  }
  for (const requirement of submitRequirements(detail)) {
    parts.push(`${requirement.text}.`);
  }
  if (detail.criteria.length > 0) {
    parts.push(`${tickedCount()} of ${detail.criteria.length} marking points ticked.`);
  }
  parts.push(dueSentence(detail, now));
  return parts.join(' ');
}

function spokenFeedback() {
  const f = detail.feedback;
  if (pageLms === 'classroom') {
    return CLASSROOM_FEEDBACK;
  }
  if (feedbackUnavailable) {
    return "Your feedback couldn't be checked just now.";
  }
  if (!f.grade && f.comments.length === 0 && f.rubric.length === 0) {
    return 'No feedback yet.';
  }
  const parts = ['Your feedback.'];
  if (f.grade && gradeShown) {
    parts.push(`Grade: ${f.grade}.`);
  }
  for (const c of f.comments) {
    parts.push(`${c.author} says: ${c.text.replace(/\n/g, ' ')}`);
  }
  for (const r of f.rubric) {
    const line = gradeShown ? [r.rating, r.points].filter(Boolean).join(', ') : '';
    parts.push(`${r.title}${line ? `: ${line}` : ''}.${r.comment ? ` ${r.comment}` : ''}`);
  }
  return parts.join(' ');
}

async function readAloud(which, button) {
  if (!detail) {
    setStatus('There is nothing to read yet.');
    return;
  }
  if (!window.speechSynthesis) {
    setStatus("Reading aloud isn't available in this browser.");
    return;
  }
  // A press while reading starts again; anything still being prepared from an earlier press, or
  // ending because of this cancel, sees it is no longer current and leaves the state alone.
  const reading = {};
  currentReading = reading;
  window.speechSynthesis.cancel();
  const now = Date.now();
  const text = {
    steps: () => spokenSteps(now),
    plan: () => spokenPlan(now),
    submit: () => spokenSubmit(now),
    feedback: spokenFeedback,
  }[which]();
  const utterance = await createSavedUtterance(text);
  if (currentReading !== reading) {
    return;
  }
  const ended = () => {
    if (currentReading === reading) {
      endReading('Finished reading.');
    }
  };
  utterance.onend = ended;
  utterance.onerror = ended;
  // Stop stands in for the read button that started, so a section read before this one gets
  // its button back first.
  swapButton(stopButton, readingFrom);
  readingFrom = button;
  swapButton(readingFrom, stopButton);
  window.speechSynthesis.speak(utterance);
  setStatus(
    {
      steps: 'Reading the steps.',
      plan: 'Reading the plan.',
      submit: 'Reading the checklist.',
      feedback: 'Reading your feedback.',
    }[which]
  );
}

function endReading(message) {
  currentReading = null;
  swapButton(stopButton, readingFrom);
  readingFrom = null;
  setStatus(message);
}

function stopReading() {
  window.speechSynthesis?.cancel();
  endReading('Stopped.');
}

function stopOwnReading() {
  if (currentReading) {
    stopReading();
  }
}

// ---- Summarise in plain words ----

async function summarise(modeInfo) {
  if (!detail || detail.brief.length === 0) {
    setStatus('There is no brief to summarise.');
    return;
  }
  const run = {};
  currentSummary = run;
  setStatus('Making a plain-words version of the brief…');
  const addenda = `${await getProfileAddendum()}${await getReadingLevelAddendum('summary')}`;
  if (currentSummary !== run) {
    return;
  }
  try {
    const { text } = await generateWithAI(plainWordsPrompt(detail, addenda), modeInfo, {
      feature: 'thisAssignment',
      maxTokens: 500,
    });
    if (currentSummary !== run || !summaryBox) {
      return;
    }
    summaryBox.replaceChildren(el('h4', 'In plain words', SUBHEADING));
    for (const words of answerLines(text)) {
      summaryBox.appendChild(el('p', words, { margin: '0 0 6px' }));
    }
    setStatus('The plain-words version is below the buttons.');
  } catch (error) {
    if (currentSummary === run) {
      setStatus(getFailureMessage(error));
    }
  }
}

/** The AI button and badge, only when the student has an AI mode switched on. */
async function maybeAddSummarise() {
  let modeInfo;
  try {
    modeInfo = await getAIMode('thisAssignment');
  } catch {
    return;
  }
  if (!modeInfo || modeInfo.isOff || !aiRow) {
    return;
  }
  const row = aiRow;
  let badgeInfo = { mode: 'off', label: '' };
  try {
    badgeInfo = await getAIBadgeInfo();
  } catch {
    // The badge falls back to the mode's own label below.
  }
  if (aiRow !== row) {
    return;
  }
  injectAIBadgeStyles();
  const mode = BADGE_ICONS[badgeInfo.mode] ? badgeInfo.mode : 'local';
  const label = badgeInfo.mode === 'off' ? modeInfo.displayLabel : badgeInfo.label;
  const badge = el('span', `${BADGE_ICONS[mode]} ${label}`);
  badge.className = `assist-ai-badge assist-ai-badge--${mode}`;
  row.appendChild(
    companionButton('✨ Summarise in plain words', () => summarise(modeInfo), { secondary: true })
  );
  row.appendChild(badge);
}

// ---- The card ----

function buildSection(body, heading, readLabel, which) {
  const section = document.createElement('section');
  section.appendChild(el('h3', heading, { fontSize: '15px', margin: '12px 0 4px' }));
  const buttons = document.createElement('div');
  const read = companionButton(readLabel, () => readAloud(which, read), { secondary: true });
  buttons.appendChild(read);
  section.appendChild(buttons);
  body.appendChild(section);
  return { section, buttons };
}

function clearSections() {
  for (const undo of sectionCleanups) {
    undo();
  }
  sectionCleanups = [];
}

/** What the outline and ask sections need from the card: its status line and the shared AI client. */
function sectionDeps() {
  return {
    setStatus,
    getAIMode: async () => {
      const info = await getAIMode('thisAssignment');
      return !info || info.isOff ? 'off' : info.aiMode || 'on';
    },
    generateWithAI: async (prompt, opts) =>
      generateWithAI(prompt, await getAIMode('thisAssignment'), {
        feature: 'thisAssignment',
        ...opts,
      }),
    getAIBadgeInfo,
    getFailureMessage,
  };
}

function forgetCard() {
  cancelLoad();
  stopOwnReading();
  clearChecklist();
  clearSections();
  currentSummary = null;
  detail = null;
  canvasCourseName = null;
  feedbackUnavailable = false;
  gradeShown = false;
  statusRegion = null;
  stepsBody = null;
  feedbackBody = null;
  planSection = null;
  planBody = null;
  submitSection = null;
  submitBody = null;
  rubricCount = null;
  currentPlan = [];
  summaryBox = null;
  aiRow = null;
  closeCardFn = null;
  stopButton = null;
}

function openCard() {
  forgetCard();
  const { root, body, close } = createCompanionCard({
    id: CARD_ID,
    title: '📝 This assignment',
    floating: true,
    escapeCloses: true,
    onClose: forgetCard,
  });
  closeCardFn = close;

  const top = document.createElement('div');
  top.appendChild(companionButton('↻ Refresh', () => loadDetail()));
  body.appendChild(top);
  statusRegion = companionStatusRegion(body);
  stopButton = companionButton('Stop', () => stopReading(), { secondary: true });

  const steps = buildSection(body, 'Steps', 'Read steps aloud', 'steps');
  aiRow = steps.buttons;
  summaryBox = document.createElement('div');
  steps.section.appendChild(summaryBox);
  stepsBody = document.createElement('div');
  steps.section.appendChild(stepsBody);

  const plan = buildSection(body, 'Plan backwards', 'Read plan aloud', 'plan');
  planSection = plan.section;
  planSection.hidden = true;
  planBody = document.createElement('div');
  planSection.appendChild(planBody);

  const submit = buildSection(body, 'Before you submit', 'Read checklist aloud', 'submit');
  submitSection = submit.section;
  submitSection.hidden = true;
  submitBody = document.createElement('div');
  submitSection.appendChild(submitBody);

  const getDetail = () => detail;
  sectionCleanups.push(
    renderOutlineSection(body, getDetail, sectionDeps()),
    renderAskSection(body, getDetail, {
      ...sectionDeps(),
      lms: pageLms,
      origin: window.location.origin,
      wwwrootPath: readWwwrootPath(document),
      getCourseName: courseNameNow,
    })
  );

  const feedback = buildSection(body, 'Feedback', 'Read feedback aloud', 'feedback');
  feedbackBody = document.createElement('div');
  feedback.section.appendChild(feedbackBody);

  document.body.appendChild(root);
  root.querySelector('button.assist-companion-btn')?.focus();
  loadDetail();
  maybeAddSummarise();
}

function toggleCard() {
  if (document.getElementById(CARD_ID)) {
    closeCardFn?.();
    document.getElementById(CARD_ID)?.remove();
    return;
  }
  openCard();
}

function mountToggleButton() {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = TOGGLE_ID;
  btn.textContent = '📝 this assignment';
  btn.setAttribute('aria-label', 'This assignment: the steps and your feedback');
  btn.style.zIndex = String(Z.CONTROLS);
  btn.style.border = '1px solid #4e6f78';
  btn.style.background = '#4e6f78';
  btn.style.color = '#ffffff';
  btn.style.borderRadius = '999px';
  btn.style.padding = '8px 14px';
  btn.style.fontSize = '13px';
  btn.style.fontWeight = '600';
  btn.style.cursor = 'pointer';

  attachAccessibleHandler(btn, 'This assignment toggle', toggleCard);
  dockChip(CHIP_KEY, btn);
}

/**
 * Mount the chip on a Canvas, Moodle or Google Classroom assignment page when the feature is
 * switched on. Makes no request. Idempotent.
 * @returns {Promise<void>}
 */
export async function init() {
  let enabled = false;
  try {
    enabled = await isCompanionEnabled('thisAssignment');
  } catch {
    return;
  }
  if (!enabled) {
    return;
  }
  const lms = detectLms();
  const ids =
    lms === 'classroom'
      ? classroomAssignmentPage(window.location.href)
      : assignmentPage(window.location, lms);
  if (!ids) {
    return;
  }
  pageLms = lms;
  pageIds = ids;
  if (document.getElementById(TOGGLE_ID)) {
    return;
  }
  mountToggleButton();
}

/** Remove the chip and card, stop this card's reading, and forget the ticks. Idempotent. */
export function cleanup() {
  // Closing through the card takes its Escape listener off the document.
  closeCardFn?.();
  forgetCard();
  undockChip(CHIP_KEY);
  document.getElementById(TOGGLE_ID)?.remove();
  document.getElementById(CARD_ID)?.remove();
  ticked.clear();
  requirementsTicked.clear();
  pageLms = null;
  pageIds = null;
}
