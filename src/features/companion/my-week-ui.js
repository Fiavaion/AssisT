/**
 * My week companion: everything due, and everything waiting, across the student's Canvas courses,
 * in calm buckets.
 *
 * Nothing is fetched until the student opens the card (and again when they press Refresh). The
 * read-only Canvas client calls the page's own origin with the student's own session, and nothing
 * is stored or sent anywhere else. One client serves the page, so its limit of two requests in
 * flight holds however often the card opens; a load is cancelled when the card closes, and Refresh
 * does nothing while one is out. The wording follows deadline-companion.js: no shame states, and
 * work whose date has passed reads as "ready when you are".
 *
 * @module features/companion/my-week-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import {
  createCompanionCard,
  companionButton,
  companionStatusRegion,
  isCanvasHost,
} from './companion-ui.js';
import { bucketTimeLeft } from './deadline-companion.js';
import { dockChip, undockChip } from './chip-dock.js';
import { createCanvasClient } from '../../adapters/canvas-api.js';
import {
  normalisePlannerItem,
  normaliseMissingSubmission,
} from '../../adapters/canvas-study-items.js';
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

const STATE_MESSAGES = {
  loading: 'Looking at your week…',
  'signed-out': "You're signed out of Canvas. Sign in, then press Refresh.",
  offline: 'You seem to be offline. Check your connection, then press Refresh.',
  'rate-limited': 'Canvas asked for a short pause. Wait a minute, then press Refresh.',
  forbidden: "Canvas wouldn't show your week just now. Press Refresh to try again.",
  error: 'Something went wrong getting your week. Press Refresh to try again.',
  empty: 'Nothing due in the next two weeks, and nothing waiting. Enjoy the space.',
  partial:
    "Here is what loaded. Some of your work couldn't be checked, so press Refresh to try again.",
};

let statusRegion = null;
let listEl = null;
let closeCardFn = null;
let groups = [];
let readButton = null;
let stopButton = null;
/** One Canvas client per content script, created on first use. */
let canvasClient = null;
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
 * Merge planner and missing-work items by id, drop past items that are not waiting for the student
 * (events, notes, and work submitted, excused or marked done), bucket the rest.
 */
function groupItems(plannerItems, missingItems, now) {
  const byId = new Map();
  for (const item of [...plannerItems, ...missingItems]) {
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

async function loadWeek() {
  if (loadController) {
    return;
  }
  const controller = new AbortController();
  loadController = controller;
  // On the next frame: a live region that gets its text in the same task it is inserted is often
  // not announced. A load that has already finished keeps its own message.
  nextFrame(() => {
    if (loadController === controller) {
      setStatus(STATE_MESSAGES.loading);
    }
  });

  const now = Date.now();
  canvasClient ??= createCanvasClient();
  const { signal } = controller;
  const [planned, missingWork] = await Promise.all([
    canvasClient.getPlannerItems({
      start: new Date(now - WINDOW_DAYS * DAY_MS).toISOString(),
      end: new Date(now + WINDOW_DAYS * DAY_MS).toISOString(),
      signal,
    }),
    canvasClient.getMissingSubmissions({ signal }),
  ]);
  if (loadController !== controller) {
    return;
  }
  loadController = null;

  if (!planned.ok) {
    groups = [];
    renderGroups(now);
    setStatus(STATE_MESSAGES[planned.reason] || STATE_MESSAGES.error);
    return;
  }

  const origin = window.location.origin;
  const plannerItems = planned.data.map(raw => normalisePlannerItem(raw, origin)).filter(Boolean);
  const missingItems = missingWork.ok
    ? missingWork.data.map(raw => normaliseMissingSubmission(raw, origin)).filter(Boolean)
    : [];
  groups = groupItems(plannerItems, missingItems, now);
  renderGroups(now);

  if (!missingWork.ok) {
    setStatus(STATE_MESSAGES.partial);
  } else if (groups.length === 0) {
    setStatus(STATE_MESSAGES.empty);
  } else {
    const count = groups.reduce((sum, g) => sum + g.items.length, 0);
    setStatus(`Your week is ready: ${count} ${count === 1 ? 'item' : 'items'}.`);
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

function focusCard() {
  document.getElementById(CARD_ID)?.querySelector('button.assist-companion-btn')?.focus();
}

function openCard() {
  cancelLoad();
  groups = [];

  const { root, body, close } = createCompanionCard({
    id: CARD_ID,
    title: '📅 My week',
    floating: true,
    onClose: () => {
      cancelLoad();
      stopOwnReading();
      listEl = null;
      statusRegion = null;
      closeCardFn = null;
      readButton = null;
      stopButton = null;
    },
  });
  closeCardFn = close;

  const buttons = document.createElement('div');
  buttons.appendChild(companionButton('↻ Refresh', () => loadWeek()));
  readButton = companionButton('Read aloud', () => readAloud(), { secondary: true });
  stopButton = companionButton('Stop', () => stopReading(), { secondary: true });
  buttons.appendChild(readButton);
  body.appendChild(buttons);

  statusRegion = companionStatusRegion(body);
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
 * Mount the "my week" chip on a Canvas page when the feature is switched on. Makes no request.
 * Idempotent.
 * @returns {Promise<void>}
 */
export async function init() {
  let enabled = false;
  try {
    enabled = await isCompanionEnabled('myWeek');
  } catch {
    return;
  }
  if (!enabled || !isCanvasHost()) {
    return;
  }
  if (document.getElementById(TOGGLE_ID)) {
    return;
  }
  mountToggleButton();
}

/** Remove the chip and card, and stop any reading this card started. Idempotent. */
export function cleanup() {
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
  groups = [];
}
