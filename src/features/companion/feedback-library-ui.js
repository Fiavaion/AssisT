/**
 * My feedback library companion: the feedback the student's lecturers have left, gathered into one
 * place on this device, with the points that come up in more than one piece of work.
 *
 * On Canvas, "Gather my feedback" reads the student's own course submissions through the shared
 * Canvas client, one course after another: one request for the course list and one per course
 * (each following Canvas's paging, at most ten pages), cancelled when the card closes. On other
 * LMSs the library fills from assignment pages opened with This assignment. Only the lecturers'
 * words are kept, never a grade or score, and nothing leaves the device except through the
 * student's own AI mode when they ask for a summary. The wording is calm: it points out what comes
 * up often and never rates the work.
 *
 * @module features/companion/feedback-library-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import {
  createCompanionCard,
  companionButton,
  companionStatusRegion,
  swapButton,
} from './companion-ui.js';
import { dockChip, undockChip } from './chip-dock.js';
import { saveFeedback, listFeedback, clearFeedback } from './feedback-library-store.js';
import { findThemes } from './feedback-themes.js';
import { getDeviceAnswer, renderDeviceQuestion } from './lms-data-store.js';
import { detectLms } from '../../adapters/lms-detect.js';
import { getSharedCanvasClient } from '../../adapters/canvas-api.js';
import { htmlToParagraphs } from '../../adapters/assignment-detail.js';
import { getAIMode, generateWithAI, getFailureMessage } from '../shared/ai-feature-client.js';
import { getAIBadgeInfo, injectAIBadgeStyles } from '../../utils/ai-badge.js';
import { attachAccessibleHandler } from '../../utils/event-handlers.js';
import { createSavedUtterance } from '../../utils/speech-voice.js';
import { Z } from '../../utils/z-index.js';

const TOGGLE_ID = 'assist-companion-feedback-library-toggle';
const CARD_ID = 'assist-companion-feedback-library';
const BADGE_ICONS = { cloud: '☁️', local: '💻', webllm: '🌐' };
const MAX_AI_CHARS = 3000;

/** Reasons that mean the next course would fail the same way: stop asking. */
const STOP_REASONS = new Set(['rate-limited', 'offline', 'signed-out']);
const STOPPED_NOTES = {
  'rate-limited': 'Canvas asked for a short pause, so this is what was gathered so far.',
  offline: 'You seem to be offline, so this is what was gathered so far.',
  'signed-out': "You're signed out of Canvas, so this is what was gathered so far.",
};
const SHARED_EMPTY = 'On a shared device the library keeps nothing between visits.';

const STATE_MESSAGES = {
  'signed-out': "You're signed out of Canvas. Sign in, then press Gather my feedback again.",
  offline: 'You seem to be offline. Check your connection, then try again.',
  'rate-limited': 'Canvas asked for a short pause. Wait a minute, then try again.',
  forbidden: "Canvas wouldn't show your feedback just now. Try again in a moment.",
  error: 'Something went wrong gathering your feedback. Try again in a moment.',
};

let statusRegion = null;
let listEl = null;
let deviceEl = null;
let confirmEl = null;
let summaryBox = null;
let aiRow = null;
let buttonsEl = null;
let clearButton = null;
let readButton = null;
let stopButton = null;
let gatherButton = null;
let closeCardFn = null;
let stopDeviceQuestion = null;
let pageLms = null;
/** The gather in flight, or null. */
let gatherController = null;
/** The reading this card started, or null. */
let currentReading = null;
/** Entries from the last gather, kept so they can be saved if the student then says "my own device". */
let lastGathered = [];
/** The library as last shown: entries, and the themes found in them. */
let shown = { entries: [], themes: [] };
/** Marks the summary in progress, so a stale one leaves the card alone. */
let currentSummary = null;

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

function sameOriginHref(url) {
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.origin === window.location.origin ? parsed.href : null;
  } catch {
    return null;
  }
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ---- Gathering from Canvas ----

function plainText(html) {
  return htmlToParagraphs(html).join(' ').trim();
}

/** A library entry from one Canvas submission (with its assignment), or null if it has no lecturer words. */
function entryFromSubmission(submission, course, origin) {
  const assignment = submission?.assignment || {};
  const assignmentId = submission?.assignment_id ?? assignment.id;
  if (assignmentId === undefined || assignmentId === null) {
    return null;
  }
  const comments = [];
  let latest = null;
  for (const raw of Array.isArray(submission.submission_comments)
    ? submission.submission_comments
    : []) {
    const created = Date.parse(raw.created_at);
    if (Number.isFinite(created) && (latest === null || created > latest)) {
      latest = created;
    }
    // The student's own comments are not feedback.
    if (raw.author_id !== undefined && raw.author_id === submission.user_id) {
      continue;
    }
    const text = plainText(raw.comment);
    if (text) {
      comments.push({
        author: String(raw.author_name || raw.author?.display_name || 'Your lecturer').trim(),
        text,
      });
    }
  }

  const rubric = [];
  const assessment =
    submission.rubric_assessment && typeof submission.rubric_assessment === 'object'
      ? submission.rubric_assessment
      : {};
  const titles = new Map(
    (Array.isArray(assignment.rubric) ? assignment.rubric : []).map(c => [
      String(c.id),
      String(c.description || '').trim(),
    ])
  );
  for (const [criterionId, result] of Object.entries(assessment)) {
    const comment = String(result?.comments || '').trim();
    if (comment) {
      rubric.push({ title: titles.get(criterionId) || '', comment });
    }
  }
  if (comments.length === 0 && rubric.length === 0) {
    return null;
  }
  const graded = Date.parse(submission.graded_at);
  return {
    key: `${origin}|canvas|${assignmentId}`,
    source: 'canvas',
    title: String(assignment.name || '').trim(),
    courseName: String(course.name || '').trim(),
    url: assignment.html_url || '',
    gradedAt: Number.isFinite(graded) ? graded : latest,
    comments,
    rubric,
  };
}

/**
 * Courses, then each course's submissions, one at a time.
 * Stops at the first rate-limited, offline or signed-out answer: the rest would fail the same way
 * and only add load. What was gathered by then is kept and the reason is reported as `stoppedBy`.
 * @returns {Promise<{ok: true, entries: Object[], skipped: number, stoppedBy?: string}
 *   |{ok: false, reason: string}|null>}  null when cancelled
 */
async function fetchFeedback(signal) {
  const canvas = getSharedCanvasClient();
  canvas.forgetSignedOut();
  const courses = await canvas.getCourses({ signal });
  if (signal.aborted) {
    return null;
  }
  if (!courses.ok) {
    return courses;
  }
  const entries = [];
  let skipped = 0;
  for (const course of courses.data.filter(takenAsStudent)) {
    const result = await canvas.getCourseSubmissions({ courseId: course.id, signal });
    if (signal.aborted) {
      return null;
    }
    if (!result.ok) {
      if (STOP_REASONS.has(result.reason)) {
        return entries.length > 0
          ? { ok: true, entries, skipped: 1, stoppedBy: result.reason }
          : { ok: false, reason: result.reason };
      }
      skipped += 1;
      continue;
    }
    for (const submission of result.data) {
      const entry = entryFromSubmission(submission, course, window.location.origin);
      if (entry) {
        entries.push(entry);
      }
    }
  }
  if (skipped > 0 && skipped === courses.data.length && courses.data.length > 0) {
    return { ok: false, reason: 'error' };
  }
  return { ok: true, entries, skipped };
}

function cancelGather() {
  gatherController?.abort();
  gatherController = null;
}

/**
 * A course the student takes, not one they teach. A course listed without enrollments is kept;
 * Student View's test student is a "student_view" enrollment.
 */
function takenAsStudent(course) {
  const types = Array.isArray(course?.enrollments) ? course.enrollments.map(e => e?.type) : null;
  return !types || types.some(type => type === 'student' || type === 'student_view');
}

async function gather() {
  if (gatherController) {
    return;
  }
  const controller = new AbortController();
  gatherController = controller;
  nextFrame(() => {
    if (gatherController === controller) {
      setStatus('Looking through your courses for feedback…');
    }
  });

  const result = await fetchFeedback(controller.signal);
  if (gatherController !== controller || result === null) {
    return;
  }
  gatherController = null;
  if (!result.ok) {
    setStatus(STATE_MESSAGES[result.reason] || STATE_MESSAGES.error);
    return;
  }

  lastGathered = result.entries;
  await askAboutDeviceOnce();
  const saved = await saveFeedback(result.entries);
  await showLibrary();
  if (!listEl) {
    return;
  }
  const total = shown.entries.length;
  let partial = '';
  if (result.stoppedBy) {
    partial = ` ${STOPPED_NOTES[result.stoppedBy]} Try again later for the rest.`;
  } else if (result.skipped > 0) {
    partial = ' Some courses could not be checked, so try again later.';
  }
  const where = saved || total === 0 ? '' : ' It is kept for this page only.';
  setStatus(
    total === 0
      ? `No feedback from your lecturers found yet.${partial}`
      : `Your feedback library has ${plural(total, 'piece', 'pieces')} of work.${where}${partial}`
  );
}

// ---- The device question ----

/** The card's first action button, or its close button, where focus lands when the question goes. */
function firstActionOf() {
  const cardEl = document.getElementById(CARD_ID);
  return (
    cardEl?.querySelector('button.assist-companion-btn') ||
    cardEl?.querySelector('.assist-companion-card__close') ||
    null
  );
}

/** Ask whether this is the student's own device, once, when the card opens or before the first save. */
async function askAboutDeviceOnce() {
  let answer = null;
  try {
    answer = await getDeviceAnswer();
  } catch {
    answer = null;
  }
  if (answer !== null || !deviceEl || deviceEl.childElementCount > 0) {
    return;
  }
  stopDeviceQuestion = renderDeviceQuestion(deviceEl, {
    setStatus,
    focusAfter: firstActionOf,
    onAnswer: async given => {
      stopDeviceQuestion?.();
      stopDeviceQuestion = null;
      deviceEl?.replaceChildren();
      if (given === 'own') {
        const saved = await saveFeedback(lastGathered);
        if (lastGathered.length > 0) {
          setStatus(saved ? 'Saved on this device.' : 'Your answer is noted.');
        }
      } else {
        showSharedNote();
        setStatus('Understood. Your feedback is kept for this page only.');
      }
    },
  });
}

const SHARED_NOTE = 'Shared device: your feedback is kept for this page only.';

/** One line in the card when the student has said the device is shared. */
function showSharedNote() {
  if (!deviceEl) {
    return;
  }
  const p = document.createElement('p');
  p.textContent = SHARED_NOTE;
  p.style.fontSize = '13px';
  deviceEl.replaceChildren(p);
}

async function noteSharedDevice() {
  try {
    if ((await getDeviceAnswer()) === 'shared') {
      showSharedNote();
    }
  } catch {
    // No note; the library still works.
  }
}

// ---- The library ----

function heading(text) {
  const h = document.createElement('h3');
  h.textContent = text;
  h.style.fontSize = '14px';
  h.style.margin = '10px 0 2px';
  return h;
}

function renderThemes(themes) {
  const section = document.createElement('section');
  section.appendChild(heading('Your lecturers often mention'));
  const ul = document.createElement('ul');
  ul.style.margin = '0';
  ul.style.paddingLeft = '20px';
  for (const theme of themes) {
    const li = document.createElement('li');
    li.textContent = `${theme.term}, in ${plural(theme.count, 'piece', 'pieces')} of work`;
    ul.appendChild(li);
  }
  section.appendChild(ul);
  return section;
}

function renderEntry(entry) {
  const li = document.createElement('li');
  li.style.margin = '6px 0';
  const href = entry.url ? sameOriginHref(entry.url) : null;
  const title = document.createElement(href ? 'a' : 'span');
  if (href) {
    title.href = href;
  }
  title.textContent = entry.title || 'Untitled work';
  title.style.fontWeight = '600';
  li.appendChild(title);
  if (entry.gradedAt) {
    const small = document.createElement('div');
    small.style.fontSize = '13px';
    small.textContent = new Date(entry.gradedAt).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    li.appendChild(small);
  }
  for (const comment of entry.comments) {
    const p = document.createElement('p');
    p.style.margin = '2px 0';
    p.textContent = `${comment.author}: ${comment.text}`;
    li.appendChild(p);
  }
  for (const row of entry.rubric) {
    const p = document.createElement('p');
    p.style.margin = '2px 0';
    p.textContent = row.title ? `${row.title}: ${row.comment}` : row.comment;
    li.appendChild(p);
  }
  return li;
}

/** Entries by course, courses ordered by their newest piece of work, entries newest first. */
function groupByCourse(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const name = entry.courseName || 'Other work';
    if (!groups.has(name)) {
      groups.set(name, []);
    }
    groups.get(name).push(entry);
  }
  return [...groups].map(([name, items]) => ({ name, items }));
}

async function showLibrary() {
  const prefix = `${window.location.origin}|`;
  const entries = (await listFeedback()).filter(e => e.key.startsWith(prefix));
  if (!listEl) {
    return;
  }
  const themes = findThemes(entries);
  shown = { entries, themes };
  let shared = false;
  try {
    shared = (await getDeviceAnswer()) === 'shared';
  } catch {
    shared = false;
  }
  if (!listEl) {
    return;
  }
  listEl.replaceChildren();
  if (entries.length === 0) {
    const p = document.createElement('p');
    const fills =
      pageLms === 'canvas'
        ? 'Press Gather my feedback to bring your lecturers’ comments together.'
        : 'This fills from the assignment pages you open with This assignment.';
    p.textContent = shared
      ? `Nothing here yet. ${pageLms === 'canvas' ? `${fills} ` : ''}${SHARED_EMPTY}`
      : `Nothing here yet. ${fills}`;
    listEl.appendChild(p);
    return;
  }
  if (themes.length > 0) {
    listEl.appendChild(renderThemes(themes));
  }
  for (const group of groupByCourse(entries)) {
    const section = document.createElement('section');
    section.appendChild(heading(group.name));
    const ul = document.createElement('ul');
    ul.style.margin = '0';
    ul.style.paddingLeft = '20px';
    for (const entry of group.items) {
      ul.appendChild(renderEntry(entry));
    }
    section.appendChild(ul);
    listEl.appendChild(section);
  }
}

// ---- Read aloud ----

function spokenLibrary() {
  const parts = ['Your feedback library.'];
  if (shown.themes.length > 0) {
    parts.push(
      `Your lecturers often mention ${shown.themes
        .map(t => `${t.term}, in ${plural(t.count, 'piece', 'pieces')} of work`)
        .join('; ')}.`
    );
  }
  for (const group of groupByCourse(shown.entries)) {
    parts.push(`${group.name}.`);
    for (const entry of group.items) {
      parts.push(`${entry.title || 'Untitled work'}.`);
      entry.comments.forEach(c => parts.push(`${c.author} said: ${c.text}`));
      entry.rubric.forEach(r => parts.push(r.title ? `${r.title}: ${r.comment}` : r.comment));
    }
  }
  return parts.join(' ');
}

async function readAloud() {
  if (shown.entries.length === 0) {
    setStatus('There is nothing to read yet.');
    return;
  }
  if (!window.speechSynthesis) {
    setStatus("Reading aloud isn't available in this browser.");
    return;
  }
  const reading = {};
  currentReading = reading;
  window.speechSynthesis.cancel();
  const utterance = await createSavedUtterance(spokenLibrary());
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
  swapButton(readButton, stopButton);
  window.speechSynthesis.speak(utterance);
  setStatus('Reading your feedback library.');
}

function endReading(message) {
  currentReading = null;
  swapButton(stopButton, readButton);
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

// ---- Summarise the themes (only with an AI mode on) ----

async function summarise(modeInfo) {
  if (shown.themes.length === 0) {
    setStatus('There are no recurring points to summarise yet.');
    return;
  }
  const run = {};
  currentSummary = run;
  setStatus('Writing a short summary of the themes…');
  const themes = shown.themes
    .map(t => `- ${t.term} (${plural(t.count, 'piece', 'pieces')} of work)`)
    .join('\n');
  const comments = shown.entries
    .flatMap(e => [...e.comments.map(c => c.text), ...e.rubric.map(r => r.comment)])
    .join('\n')
    .slice(0, MAX_AI_CHARS);
  const prompt =
    "Here are points that recur in a student's feedback from their lecturers. Write a short, " +
    'calm summary in plain words of what the lecturers often mention, and one small thing the ' +
    'student could try next time. Do not grade, rate or judge the student. Add nothing that is ' +
    'not in the feedback. Speak to the student as "you" ("your lecturers often mention"), ' +
    'never "the student". Start straight away, with no title or label. Use UK English spelling.' +
    `\n\nRecurring points:\n${themes}\n\nThe feedback:\n${comments}`;
  try {
    const { text } = await generateWithAI(prompt, modeInfo, {
      feature: 'feedbackLibrary',
      maxTokens: 400,
    });
    if (currentSummary !== run || !summaryBox) {
      return;
    }
    summaryBox.replaceChildren(heading('The themes in plain words'));
    for (const line of String(text).split('\n')) {
      const words = line
        .replace(/^[\s#>*-]+/, '')
        .replace(/\*\*/g, '')
        .trim();
      if (words) {
        const p = document.createElement('p');
        p.textContent = words;
        p.style.margin = '0 0 6px';
        summaryBox.appendChild(p);
      }
    }
    setStatus('The summary is below the buttons.');
  } catch (error) {
    if (currentSummary === run) {
      setStatus(getFailureMessage(error));
    }
  }
}

async function maybeAddSummarise() {
  let modeInfo;
  try {
    modeInfo = await getAIMode('feedbackLibrary');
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
  const badge = document.createElement('span');
  badge.textContent = `${BADGE_ICONS[mode]} ${label}`;
  badge.className = `assist-ai-badge assist-ai-badge--${mode}`;
  row.appendChild(
    companionButton('✨ Summarise the themes', () => summarise(modeInfo), { secondary: true })
  );
  row.appendChild(badge);
}

// ---- Clear library ----

function askToClear() {
  if (!confirmEl || confirmEl.childElementCount > 0) {
    return;
  }
  const question = document.createElement('p');
  question.textContent =
    'Clear the library? This removes the copy AssisT keeps on this device. Your feedback stays in your LMS.';
  const row = document.createElement('div');
  const keep = companionButton('Keep it', () => closeConfirm(true), { secondary: true });
  const yes = companionButton('Yes, clear it', async () => {
    await clearFeedback();
    lastGathered = [];
    // The summary is never stored, only shown: clearing takes it off the card, and one still
    // being written is dropped.
    currentSummary = null;
    summaryBox?.replaceChildren();
    closeConfirm(false);
    await showLibrary();
    setStatus('Your feedback library is cleared.');
    focusFirstAction();
  });
  row.append(yes, keep);
  confirmEl.append(question, row);
  setStatus('Clear the library? Choose Yes, clear it, or Keep it.');
  keep.focus();
}

function closeConfirm(returnFocus) {
  confirmEl?.replaceChildren();
  if (returnFocus) {
    clearButton?.focus();
    setStatus('Kept.');
  }
}

// ---- The card ----

function focusFirstAction() {
  const cardEl = document.getElementById(CARD_ID);
  (
    cardEl?.querySelector('button.assist-companion-btn') ||
    cardEl?.querySelector('.assist-companion-card__close')
  )?.focus();
}

function resetRefs() {
  statusRegion = null;
  listEl = null;
  deviceEl = null;
  confirmEl = null;
  summaryBox = null;
  aiRow = null;
  buttonsEl = null;
  clearButton = null;
  readButton = null;
  stopButton = null;
  gatherButton = null;
  closeCardFn = null;
  currentSummary = null;
  stopDeviceQuestion?.();
  stopDeviceQuestion = null;
}

function openCard() {
  cancelGather();
  shown = { entries: [], themes: [] };
  lastGathered = [];

  const { root, body, close } = createCompanionCard({
    id: CARD_ID,
    title: '🗂 My feedback library',
    floating: true,
    escapeCloses: true,
    onClose: () => {
      cancelGather();
      stopOwnReading();
      resetRefs();
    },
  });
  closeCardFn = close;

  buttonsEl = document.createElement('div');
  if (pageLms === 'canvas') {
    gatherButton = companionButton('Gather my feedback', () => gather());
    buttonsEl.appendChild(gatherButton);
  }
  readButton = companionButton('Read aloud', () => readAloud(), { secondary: true });
  stopButton = companionButton('Stop', () => stopReading(), { secondary: true });
  clearButton = companionButton('Clear library', () => askToClear(), { secondary: true });
  buttonsEl.append(readButton, clearButton);
  body.appendChild(buttonsEl);

  aiRow = document.createElement('div');
  body.appendChild(aiRow);
  confirmEl = document.createElement('div');
  body.appendChild(confirmEl);
  deviceEl = document.createElement('div');
  body.appendChild(deviceEl);
  statusRegion = companionStatusRegion(body);
  summaryBox = document.createElement('div');
  body.appendChild(summaryBox);
  listEl = document.createElement('div');
  body.appendChild(listEl);

  document.body.appendChild(root);
  focusFirstAction();
  showLibrary();
  noteSharedDevice();
  askAboutDeviceOnce();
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
  btn.textContent = '🗂 my feedback';
  btn.setAttribute('aria-label', 'My feedback library: your lecturers’ comments in one place');
  btn.style.zIndex = String(Z.CONTROLS);
  btn.style.border = '1px solid #4e6f78';
  btn.style.background = '#4e6f78';
  btn.style.color = '#ffffff';
  btn.style.borderRadius = '999px';
  btn.style.padding = '8px 14px';
  btn.style.fontSize = '13px';
  btn.style.fontWeight = '600';
  btn.style.cursor = 'pointer';

  attachAccessibleHandler(btn, 'My feedback library toggle', toggleCard);
  dockChip('feedback-library-toggle', btn);
}

/**
 * Mount the "my feedback" chip on any page lms-detect.js recognises when the feature is switched
 * on. Makes no request. Idempotent.
 * @returns {Promise<void>}
 */
export async function init() {
  let enabled = false;
  try {
    enabled = await isCompanionEnabled('feedbackLibrary');
  } catch {
    return;
  }
  const lms = detectLms();
  if (!enabled || !lms) {
    return;
  }
  pageLms = lms;
  if (document.getElementById(TOGGLE_ID)) {
    return;
  }
  mountToggleButton();
}

/** Remove the chip and card, stop any reading and cancel any gather. Idempotent. */
export function cleanup() {
  closeCardFn?.();
  stopOwnReading();
  cancelGather();
  undockChip('feedback-library-toggle');
  document.getElementById(TOGGLE_ID)?.remove();
  document.getElementById(CARD_ID)?.remove();
  resetRefs();
  shown = { entries: [], themes: [] };
  lastGathered = [];
  pageLms = null;
}
