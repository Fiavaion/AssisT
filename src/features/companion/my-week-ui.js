/**
 * My week companion: everything due, and everything waiting, across the student's courses, in
 * calm buckets.
 *
 * What it can read depends on the LMS the page belongs to (lms-detect.js):
 *  - Canvas: the planner and missing submissions.
 *  - Moodle: the calendar timeline.
 *  - Brightspace: each course's assignment folders. Brightspace does not say what has been handed
 *    in, so the card says so once, outside the live region.
 *  - Google Classroom: the To-do page the student has open, read from the page itself; anywhere
 *    else in Classroom the card links to that page.
 *  - Blackboard Ultra: nothing yet; the card says so and links to Blackboard's own calendar.
 *
 * Nothing is fetched until the student opens the card (and again when they press Refresh). The
 * read-only clients call the page's own origin with the student's own session, and nothing is
 * stored or sent anywhere else. One client per LMS serves the page (on Canvas, the content
 * script's shared client, which This assignment uses too), so its limit of two requests in flight
 * holds however often the card opens; a load is cancelled when the card closes, and Refresh does
 * nothing while one is out. Opening and Refresh each forget an earlier signed-out answer, so
 * signing in from another tab recovers without a reload. The wording follows
 * deadline-companion.js: no shame states, and work whose date has passed reads as "ready when you
 * are".
 *
 * @module features/companion/my-week-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import { createCompanionCard, companionButton, companionStatusRegion } from './companion-ui.js';
import { bucketTimeLeft } from './deadline-companion.js';
import { dockChip, undockChip } from './chip-dock.js';
import { detectLms } from '../../adapters/lms-detect.js';
import { getSharedCanvasClient } from '../../adapters/canvas-api.js';
import {
  normalisePlannerItem,
  normaliseMissingSubmission,
} from '../../adapters/canvas-study-items.js';
import { createMoodleClient } from '../../adapters/moodle-api.js';
import { normaliseActionEvents } from '../../adapters/moodle-study-items.js';
import { createBrightspaceClient } from '../../adapters/brightspace-api.js';
import { normaliseDropboxFolders } from '../../adapters/brightspace-study-items.js';
import { classroomTodoView, parseClassroomTodo } from '../../adapters/classroom-study-items.js';
import { buildReport, createRequestRecorder } from './test-report.js';
import { attachAccessibleHandler } from '../../utils/event-handlers.js';
import { createSavedUtterance } from '../../utils/speech-voice.js';
import { Z } from '../../utils/z-index.js';

const TOGGLE_ID = 'assist-companion-my-week-toggle';
const CARD_ID = 'assist-companion-my-week';
const WINDOW_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Bucket order and the words a student sees for each. */
const BUCKETS = [
  { key: 'past', heading: 'Ready when you are' },
  { key: 'today', heading: 'Today' },
  { key: 'tomorrow', heading: 'Tomorrow' },
  { key: 'this-week', heading: 'Later this week' },
  { key: 'next-week', heading: 'Next week' },
  { key: 'later', heading: 'Further ahead' },
  { key: 'undated', heading: 'No due date' },
];

const LMS_NAMES = {
  canvas: 'Canvas',
  moodle: 'Moodle',
  brightspace: 'Brightspace',
  classroom: 'Google Classroom',
  blackboard: 'Blackboard',
};

/** The words for each state, naming the LMS the student is on. */
function stateMessage(key, lms) {
  const name = LMS_NAMES[lms] || 'your LMS';
  const messages = {
    loading: 'Looking at your week…',
    'signed-out': `You're signed out of ${name}. Sign in, then press Refresh.`,
    offline: 'You seem to be offline. Check your connection, then press Refresh.',
    'rate-limited': `${name} asked for a short pause. Wait a minute, then press Refresh.`,
    forbidden: `${name} wouldn't show your week just now. Press Refresh to try again.`,
    error: 'Something went wrong getting your week. Press Refresh to try again.',
    // Classroom's To-do page is read as it stands, not for a window of dates.
    empty:
      lms === 'classroom'
        ? 'Nothing on this To-do page right now. Enjoy the space.'
        : 'Nothing due in the next two weeks, and nothing waiting. Enjoy the space.',
    partial:
      "Here is what loaded. Some of your work couldn't be checked, so press Refresh to try again.",
  };
  return messages[key] || messages.error;
}

const BRIGHTSPACE_NOTE =
  "Brightspace doesn't tell My week what you've handed in, so work you've already sent may " +
  'still be listed here.';

/** Where to send the student when My week cannot read the LMS from here. */
const GUIDES = {
  classroom: {
    message:
      'My week reads your Classroom To-do page. Open it, then open My week again to see your week here.',
    href: '/a/not-turned-in/all',
    label: 'Open your Classroom To-do page',
  },
  blackboard: {
    message: "My week can't read Blackboard yet. Your Blackboard calendar shows what is coming up.",
    href: '/ultra/calendar',
    label: 'Open your Blackboard calendar',
  },
};

let statusRegion = null;
let listEl = null;
let closeCardFn = null;
let groups = [];
let readButton = null;
let stopButton = null;
let reportEl = null;
/** The LMS this page belongs to, decided when the chip goes on. */
let pageLms = null;
/** The Moodle and Brightspace clients, one per content script, each created on first use. */
const clients = {};
/** What the clients asked and were told during the last load, for the test report. */
const recorder = createRequestRecorder();
/** The load in flight, or null. Only the load that owns it may clear it. */
let loadController = null;
/** The reading this card started, or null. Stale utterances check it before touching state. */
let currentReading = null;

function itemWhen(item, now) {
  if (item.dueAt === null) {
    return 'no due date';
  }
  const date = new Date(item.dueAt).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${date} · ${bucketTimeLeft(item.dueAt, now).label}`;
}

const STATE_LABELS = { submitted: 'Submitted', excused: 'Excused', complete: 'Marked done' };

function stateText(item) {
  return STATE_LABELS[item.state] || '';
}

/** Work whose date has passed that is not waiting for the student any more. */
function isPastAndSettled(item) {
  return item.kind === 'event' || item.kind === 'note' || stateText(item) !== '';
}

/**
 * Merge items by id (the first of a duplicate wins), drop past items that are not waiting for the
 * student (events, notes, and work submitted, excused or marked done), bucket the rest.
 */
function groupItems(items, now) {
  const byId = new Map();
  for (const item of items) {
    if (!byId.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  const buckets = new Map(BUCKETS.map(b => [b.key, []]));
  for (const item of byId.values()) {
    const key = item.dueAt === null ? 'undated' : bucketTimeLeft(item.dueAt, now).bucket;
    if (key === 'past' && isPastAndSettled(item)) {
      continue;
    }
    buckets.get(key).push(item);
  }
  return BUCKETS.map(b => ({
    ...b,
    items: buckets.get(b.key).sort((x, y) => (x.dueAt ?? 0) - (y.dueAt ?? 0)),
  })).filter(g => g.items.length > 0);
}

function sameOriginHref(url) {
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.origin === window.location.origin ? parsed.href : null;
  } catch {
    return null;
  }
}

function renderItem(item, now) {
  const li = document.createElement('li');
  li.style.margin = '6px 0';

  const href = item.url ? sameOriginHref(item.url) : null;
  let title;
  if (href) {
    title = document.createElement('a');
    title.href = href;
  } else {
    title = document.createElement('span');
  }
  title.textContent = item.title;
  title.style.fontWeight = '600';
  li.appendChild(title);

  const detail = [item.courseName, itemWhen(item, now), stateText(item)]
    .filter(Boolean)
    .join(' · ');
  const small = document.createElement('div');
  small.textContent = detail;
  small.style.fontSize = '13px';
  li.appendChild(small);
  return li;
}

function renderGroups(now) {
  listEl.replaceChildren();
  for (const group of groups) {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = group.heading;
    heading.style.fontSize = '14px';
    heading.style.margin = '10px 0 2px';
    section.appendChild(heading);
    const ul = document.createElement('ul');
    ul.style.margin = '0';
    ul.style.paddingLeft = '20px';
    for (const item of group.items) {
      ul.appendChild(renderItem(item, now));
    }
    section.appendChild(ul);
    listEl.appendChild(section);
  }
}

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

/** Cancel the load in flight, if any: its fetches, its place in the queue and any back-off. */
function cancelLoad() {
  loadController?.abort();
  loadController = null;
}

const withinWindow = (item, now) =>
  item.dueAt !== null && Math.abs(item.dueAt - now) <= WINDOW_DAYS * DAY_MS;

/**
 * This page's work as study items.
 * @returns {Promise<{ok: true, items: Object[], partial?: boolean, guide?: Object}
 *   | {ok: false, reason: string}>}
 */
async function fetchWeek(lms, signal, now) {
  const origin = window.location.origin;
  switch (lms) {
    case 'canvas': {
      const canvas = getSharedCanvasClient();
      canvas.forgetSignedOut();
      // The report lists this load's requests only, not This assignment's on the same client.
      const stopObserving = canvas.observeRequests((url, init, answer) => {
        if (init.signal === signal) {
          recorder.observe(url, init, answer);
        }
      });
      let planned;
      let missingWork;
      try {
        [planned, missingWork] = await Promise.all([
          canvas.getPlannerItems({
            start: new Date(now - WINDOW_DAYS * DAY_MS).toISOString(),
            end: new Date(now + WINDOW_DAYS * DAY_MS).toISOString(),
            signal,
          }),
          canvas.getMissingSubmissions({ signal }),
        ]);
      } finally {
        stopObserving();
      }
      if (!planned.ok) {
        return planned;
      }
      const plannerItems = planned.data.map(raw => normalisePlannerItem(raw, origin));
      const missingItems = missingWork.ok
        ? missingWork.data.map(raw => normaliseMissingSubmission(raw, origin))
        : [];
      return {
        ok: true,
        items: [...plannerItems, ...missingItems].filter(Boolean),
        partial: !missingWork.ok,
      };
    }
    case 'moodle': {
      clients.moodle ??= createMoodleClient({ fetchImpl: recorder.fetch });
      const events = await clients.moodle.getActionEvents({ signal });
      return events.ok ? { ok: true, items: normaliseActionEvents(events.data, origin) } : events;
    }
    case 'brightspace': {
      clients.brightspace ??= createBrightspaceClient({ fetchImpl: recorder.fetch });
      clients.brightspace.forgetSignedOut();
      const folders = await clients.brightspace.getAssignmentFolders({ signal });
      if (!folders.ok) {
        return folders;
      }
      // The folder list is every assignment the courses ever had; keep the same two weeks either
      // side that Canvas and Moodle are asked for.
      return {
        ok: true,
        items: normaliseDropboxFolders(folders.data, origin).filter(item =>
          withinWindow(item, now)
        ),
        partial: folders.skipped > 0 || folders.truncated,
      };
    }
    case 'classroom': {
      const url = window.location.href;
      if (!classroomTodoView(url)) {
        // Keep the /u/<n> account prefix, or the link opens the student's other Google account.
        const account = window.location.pathname.match(/^\/u\/\d+(?=\/)/)?.[0] || '';
        return {
          ok: true,
          items: [],
          guide: { ...GUIDES.classroom, href: account + GUIDES.classroom.href },
        };
      }
      const parsed = parseClassroomTodo(document, {
        url,
        now,
        exclude: document.getElementById(CARD_ID),
      });
      return { ok: true, items: parsed.ok ? parsed.items : [] };
    }
    case 'blackboard':
      return { ok: true, items: [], guide: GUIDES.blackboard };
    default:
      return { ok: false, reason: 'error' };
  }
}

/** A sentence's worth of way on: a same-origin link to where the student can see their week. */
function renderGuide(guide) {
  const href = sameOriginHref(guide.href);
  if (!href) {
    return;
  }
  const p = document.createElement('p');
  const link = document.createElement('a');
  link.href = href;
  link.textContent = guide.label;
  p.appendChild(link);
  listEl.appendChild(p);
}

async function loadWeek() {
  if (loadController) {
    return;
  }
  const controller = new AbortController();
  loadController = controller;
  recorder.startLoad();
  // On the next frame: a live region that gets its text in the same task it is inserted is often
  // not announced. A load that has already finished keeps its own message.
  nextFrame(() => {
    if (loadController === controller) {
      setStatus(stateMessage('loading', pageLms));
    }
  });

  const now = Date.now();
  const lms = pageLms;
  const result = await fetchWeek(lms, controller.signal, now);
  if (loadController !== controller) {
    return;
  }
  loadController = null;
  recorder.finishLoad(result.ok ? (result.partial ? 'partial' : 'ok') : result.reason);

  if (!result.ok) {
    groups = [];
    renderGroups(now);
    setStatus(stateMessage(result.reason, lms));
    return;
  }

  groups = groupItems(result.items, now);
  renderGroups(now);

  if (result.guide) {
    renderGuide(result.guide);
    setStatus(result.guide.message);
  } else if (result.partial) {
    setStatus(stateMessage('partial', lms));
  } else if (groups.length === 0) {
    setStatus(stateMessage('empty', lms));
  } else {
    const count = groups.reduce((sum, g) => sum + g.items.length, 0);
    setStatus(`Your week is ready: ${count} ${count === 1 ? 'item' : 'items'}.`);
  }
}

/** The plain-text test report: no titles, names, ids or links, only how each request went. */
async function makeTestReport() {
  const { requests, loadResult, loadedAt } = await recorder.snapshot();
  const manifest = chrome.runtime?.getManifest?.() || {};
  // Ask again with an empty document: if the host alone gives the same answer, the host matched.
  const hostOnly = detectLms(window.location, document.implementation.createHTMLDocument(''));
  return buildReport({
    version: manifest.version,
    versionName: manifest.version_name,
    userAgent: navigator.userAgent,
    lms: pageLms,
    signal: pageLms ? (hostOnly === pageLms ? 'host' : 'markers') : null,
    hostname: window.location.hostname,
    pathname: window.location.pathname,
    requests,
    loadResult,
    buckets: groups.map(g => ({ heading: g.heading, count: g.items.length })),
    loadedAt,
    now: Date.now(),
  });
}

/** When copying is refused, show the report in a box the student can select and copy by hand. */
function showReportBox(text) {
  if (!reportEl) {
    return;
  }
  reportEl.replaceChildren();
  const label = document.createElement('label');
  label.textContent = 'Test report (select all, then copy)';
  label.htmlFor = 'assist-my-week-report';
  label.style.display = 'block';
  label.style.fontSize = '13px';
  const box = document.createElement('textarea');
  box.id = 'assist-my-week-report';
  box.readOnly = true;
  box.rows = 8;
  box.style.width = '100%';
  box.style.boxSizing = 'border-box';
  box.value = text;
  reportEl.append(label, box);
  box.focus();
  box.select();
}

async function copyTestReport() {
  const text = await makeTestReport();
  if (!reportEl) {
    return;
  }
  reportEl.replaceChildren();
  try {
    await navigator.clipboard.writeText(text);
    setStatus('Report copied');
  } catch {
    showReportBox(text);
    setStatus("Copying didn't work here. The report is in the box below, ready to copy by hand.");
  }
}

function spokenWeek(now) {
  const parts = ['Your week.'];
  for (const group of groups) {
    parts.push(`${group.heading}.`);
    for (const item of group.items) {
      const course = item.courseName ? ` for ${item.courseName}` : '';
      const when = item.dueAt === null ? '' : `, ${bucketTimeLeft(item.dueAt, now).label}`;
      const done = stateText(item) ? `, ${stateText(item).toLowerCase()}` : '';
      parts.push(`${item.title}${course}${when}${done}.`);
    }
  }
  return parts.join(' ');
}

async function readAloud() {
  if (groups.length === 0) {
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
  const utterance = await createSavedUtterance(spokenWeek(Date.now()));
  if (currentReading !== reading) {
    return;
  }
  const ended = () => {
    if (currentReading === reading) {
      endReading();
    }
  };
  utterance.onend = ended;
  utterance.onerror = ended;
  showStop(true);
  window.speechSynthesis.speak(utterance);
  setStatus('Reading your week.');
}

/** Stop only means something while this card is reading; if it goes while focused, focus moves to Read aloud. */
function showStop(visible) {
  if (!stopButton) {
    return;
  }
  if (visible) {
    readButton?.after(stopButton);
    return;
  }
  const hadFocus = stopButton.contains(document.activeElement);
  stopButton.remove();
  if (hadFocus) {
    readButton?.focus();
  }
}

function endReading() {
  currentReading = null;
  showStop(false);
}

function stopReading() {
  window.speechSynthesis?.cancel();
  endReading();
}

function stopOwnReading() {
  if (currentReading) {
    stopReading();
  }
}

/** Focus the card's first action, or its close button when it has none (Blackboard). */
function focusCard() {
  const cardEl = document.getElementById(CARD_ID);
  (
    cardEl?.querySelector('button.assist-companion-btn') ||
    cardEl?.querySelector('.assist-companion-card__close')
  )?.focus();
}

function openCard() {
  cancelLoad();
  groups = [];

  const { root, body, close } = createCompanionCard({
    id: CARD_ID,
    title: '📅 My week',
    floating: true,
    escapeCloses: true,
    onClose: () => {
      cancelLoad();
      stopOwnReading();
      listEl = null;
      statusRegion = null;
      closeCardFn = null;
      readButton = null;
      stopButton = null;
      reportEl = null;
    },
  });
  closeCardFn = close;

  // Blackboard has nothing to fetch or read out, so it gets no Refresh or Read aloud.
  const buttons = document.createElement('div');
  if (pageLms !== 'blackboard') {
    buttons.appendChild(companionButton('↻ Refresh', () => loadWeek()));
    readButton = companionButton('Read aloud', () => readAloud(), { secondary: true });
    stopButton = companionButton('Stop', () => stopReading(), { secondary: true });
    buttons.appendChild(readButton);
  }
  buttons.appendChild(
    companionButton('Copy test report', () => copyTestReport(), { secondary: true })
  );
  body.appendChild(buttons);

  if (pageLms === 'brightspace') {
    const note = document.createElement('p');
    note.textContent = BRIGHTSPACE_NOTE;
    note.style.fontSize = '13px';
    body.appendChild(note);
  }

  statusRegion = companionStatusRegion(body);
  reportEl = document.createElement('div');
  body.appendChild(reportEl);
  listEl = document.createElement('div');
  body.appendChild(listEl);

  document.body.appendChild(root);
  focusCard();
  loadWeek();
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
  btn.textContent = '📅 my week';
  btn.setAttribute('aria-label', 'My week: what is due across your courses');
  btn.style.zIndex = String(Z.CONTROLS);
  btn.style.border = '1px solid #4e6f78';
  btn.style.background = '#4e6f78';
  btn.style.color = '#ffffff';
  btn.style.borderRadius = '999px';
  btn.style.padding = '8px 14px';
  btn.style.fontSize = '13px';
  btn.style.fontWeight = '600';
  btn.style.cursor = 'pointer';

  attachAccessibleHandler(btn, 'My week toggle', toggleCard);
  dockChip('my-week-toggle', btn);
}

/**
 * Mount the "my week" chip on any page lms-detect.js recognises when the feature is switched on.
 * The content script only runs on a host the manifest lists, or anywhere once the student has
 * allowed all sites, so a self-hosted LMS is reached that way. Makes no request. Idempotent.
 * @returns {Promise<void>}
 */
export async function init() {
  let enabled = false;
  try {
    enabled = await isCompanionEnabled('myWeek');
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

/** Remove the chip and card, and stop any reading this card started. Idempotent. */
export function cleanup() {
  // Closing through the card takes its Escape listener off the document.
  closeCardFn?.();
  stopOwnReading();
  cancelLoad();
  undockChip('my-week-toggle');
  document.getElementById(TOGGLE_ID)?.remove();
  document.getElementById(CARD_ID)?.remove();
  closeCardFn = null;
  listEl = null;
  statusRegion = null;
  readButton = null;
  stopButton = null;
  reportEl = null;
  groups = [];
  pageLms = null;
}
