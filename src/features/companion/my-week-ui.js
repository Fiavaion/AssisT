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
 * Once the week has loaded the card also helps the student plan: one calm note when a stretch of
 * days is busy (workload.js), a "Start in ten minutes" button with a first small step and a
 * countdown that can be paused or stopped (start-small.js), and a line on what changed since they
 * last looked (week-changes.js). The last needs the student's own-device answer and keeps only
 * ids, dates and states, through lms-data-store.js.
 *
 * Two more things sit with the week. On Canvas, a short "From your lecturers" group lists recent
 * course announcements (titles only); they come from the planner items the load already fetches, so
 * they add no request. And "Pick up where you left off" links to the last course page the student
 * opened in each of up to three courses (left-off.js), shown only on the student's own device.
 *
 * Opened on a page of one course (left-off.js currentCourse), the list puts that course first,
 * under its name, with its own work and announcements, then "Your other courses". It is the same
 * load split in two: the reads are account-wide either way.
 *
 * @module features/companion/my-week-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import {
  createCompanionCard,
  companionButton,
  companionStatusRegion,
  nextFrame,
  swapButton,
} from './companion-ui.js';
import { bucketTimeLeft } from './deadline-companion.js';
import { registerLmsCard, showInPanel, isInPanel, closeInPanel } from './lms-home.js';
import { findBusyStretches } from './workload.js';
import { pickStartItem, firstSmallStep, formatClock, createCountdown } from './start-small.js';
import { diffAgainstSnapshot, loadSnapshot, saveSnapshot, forgetSnapshot } from './week-changes.js';
import { getDeviceAnswer, renderDeviceQuestion } from './lms-data-store.js';
import {
  pageUrl,
  currentCourse,
  loadLastPages,
  forgetLastPages,
  startLeftOff,
  stopLeftOff,
} from './left-off.js';
import { detectLms } from '../../adapters/lms-detect.js';
import { getSharedCanvasClient } from '../../adapters/canvas-api.js';
import {
  normalisePlannerItem,
  normaliseMissingSubmission,
  normalisePlannerAnnouncement,
  recentAnnouncements,
} from '../../adapters/canvas-study-items.js';
import { createMoodleClient } from '../../adapters/moodle-api.js';
import { normaliseActionEvents } from '../../adapters/moodle-study-items.js';
import { createBrightspaceClient } from '../../adapters/brightspace-api.js';
import { normaliseDropboxFolders } from '../../adapters/brightspace-study-items.js';
import { classroomTodoView, parseClassroomTodo } from '../../adapters/classroom-study-items.js';
import { sameOriginUrl } from '../../adapters/study-item.js';
import { buildReport, createRequestRecorder } from './test-report.js';
import { isDebugLoggingEnabled } from '../../utils/debug-log.js';
import { createSavedUtterance } from '../../utils/speech-voice.js';

const CARD_KEY = 'myWeek';
const CARD_ID = 'assist-companion-my-week';
const CARD_TITLE = '📅 My week';
/** Its name on the AssisT home: the menu item and the panel tab. */
const CARD_LABEL = 'My week';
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
let refreshButton = null;
let reportEl = null;
/** The busy note, Start in ten minutes and what changed, above the list. */
let planEl = null;
/** Holds the once-only own-device question, below the list. */
let questionEl = null;
let questionCleanup = null;
/** Holds "Pick up where you left off", above the plan. */
let leftOffEl = null;
/** Holds the announcements group, below the list. */
let announceEl = null;
/** The recent announcements of the last good load (Canvas only), for the group and Read aloud. */
let announcements = [];
/** The items of the last good load, for the plan. */
let weekItems = [];
/** What changed since the student last looked, from the first good load of this card; null if none. */
let changes = null;
/** The snapshot read for this card: undefined until read, then the stored list or null. */
let baseline;
/** The running Start in ten minutes, or null: {item, countdown, clockEl, toggleEl}. */
let session = null;
/** The LMS this page belongs to, decided when the card registers with the AssisT home. */
let pageLms = null;
/** The course this page belongs to ({courseId, courseName}), read when the card opens; or null. */
let pageCourse = null;
/** Whether the last load was a good one, so a course part never claims "nothing due" otherwise. */
let weekLoaded = false;
/** Takes My week off the AssisT home, or null while it is not on it. */
let unregister = null;
/** The Moodle and Brightspace clients, one per content script, each created on first use. */
const clients = {};
/** What the clients asked and were told during the last load, for the test report. */
const recorder = createRequestRecorder();
/** The load in flight, or null. Only the load that owns it may clear it. */
let loadController = null;
/** The load whose result recordWeek is working on; a newer load or a closed card makes it stale. */
let snapshotLoad = null;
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

function renderItem(item, now) {
  const li = document.createElement('li');
  li.style.margin = '6px 0';

  const href = item.url ? sameOriginUrl(item.url, window.location.origin) : null;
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

function headingEl(level, text) {
  const heading = document.createElement(level);
  heading.textContent = text;
  heading.style.fontSize = '14px';
  heading.style.margin = '10px 0 2px';
  return heading;
}

/** One titled group: a heading (level 3 unless it sits inside a course part) and a list. */
function groupSection(heading, rows, level = 'h3') {
  const section = document.createElement('section');
  section.appendChild(headingEl(level, heading));
  const ul = document.createElement('ul');
  ul.style.margin = '0';
  ul.style.paddingLeft = '20px';
  rows.forEach(row => ul.appendChild(row));
  section.appendChild(ul);
  return section;
}

/** A list row whose title is a link when `url` is on this origin, with a line of detail below. */
function linkRow(title, url, detail) {
  const li = document.createElement('li');
  li.style.margin = '6px 0';
  const href = url ? sameOriginUrl(url, window.location.origin) : null;
  const text = document.createElement(href ? 'a' : 'span');
  if (href) {
    text.href = href;
  }
  text.textContent = title;
  text.style.fontWeight = '600';
  li.appendChild(text);
  if (detail) {
    const small = document.createElement('div');
    small.textContent = detail;
    small.style.fontSize = '13px';
    li.appendChild(small);
  }
  return li;
}

/** Inside a course, the list has a part for it and a part for the rest. */
const OTHER_COURSES = 'Your other courses';
const NOTHING_HERE = 'Nothing due here in the next two weeks, and nothing waiting.';
const LECTURERS = 'From your lecturers';

/** Inside a course, after a good load that found something: the week is shown in course parts. */
function splitByCourse() {
  return Boolean(pageCourse) && weekLoaded && (groups.length > 0 || announcements.length > 0);
}

/**
 * The week in parts. Off a course page, one part with no heading. Inside a course, that course
 * first, always, under the name the page gives it (or its work, or "This course"), then the other
 * courses when they have anything.
 * @returns {{heading: string|null, here: boolean, groups: Object[], announcements: Object[]}[]}
 */
function weekParts(now) {
  if (!splitByCourse()) {
    return [{ heading: null, here: false, groups, announcements }];
  }
  const isHere = entry => entry.courseId === pageCourse.courseId;
  const named = [...weekItems, ...announcements].find(entry => isHere(entry) && entry.courseName);
  const here = {
    heading: pageCourse.courseName || named?.courseName || 'This course',
    here: true,
    groups: groupItems(weekItems.filter(isHere), now),
    announcements: announcements.filter(isHere),
  };
  const others = {
    heading: OTHER_COURSES,
    here: false,
    groups: groupItems(
      weekItems.filter(item => !isHere(item)),
      now
    ),
    announcements: announcements.filter(a => !isHere(a)),
  };
  return others.groups.length > 0 || others.announcements.length > 0 ? [here, others] : [here];
}

const postedText = ms => `Posted ${dayText(ms)}`;

function lecturersSection(list, level) {
  return groupSection(
    LECTURERS,
    list.map(a =>
      linkRow(a.title, a.url, [a.courseName, postedText(a.postedAt)].filter(Boolean).join(' · '))
    ),
    level
  );
}

function renderGroups(now) {
  listEl.replaceChildren();
  for (const part of weekParts(now)) {
    // A course part holds its buckets one heading level down; off a course page they are level 3.
    const level = part.heading ? 'h4' : 'h3';
    let holder = listEl;
    if (part.heading) {
      holder = document.createElement('section');
      const heading = headingEl('h3', part.heading);
      // A size above the buckets inside it, so the two parts read as two.
      heading.style.fontSize = '16px';
      holder.appendChild(heading);
      listEl.appendChild(holder);
    }
    if (part.here && part.groups.length === 0) {
      const p = document.createElement('p');
      p.textContent = NOTHING_HERE;
      holder.appendChild(p);
    }
    for (const group of part.groups) {
      holder.appendChild(
        groupSection(
          group.heading,
          group.items.map(item => renderItem(item, now)),
          level
        )
      );
    }
    // Inside a course each part carries its own announcements; otherwise they sit below the list.
    if (part.heading && part.announcements.length > 0) {
      holder.appendChild(lecturersSection(part.announcements, 'h4'));
    }
  }
}

/** The "From your lecturers" group below the list, or nothing (inside a course, see renderGroups). */
function renderAnnouncements() {
  if (!announceEl) {
    return;
  }
  announceEl.replaceChildren();
  if (announcements.length === 0 || splitByCourse()) {
    return;
  }
  announceEl.appendChild(lecturersSection(announcements, 'h3'));
}

/**
 * "Pick up where you left off": the last page of up to three courses. Reads the device's store only
 * on the student's own device, so before the question is answered, or on a shared device, nothing
 * is read and nothing shows.
 */
async function renderLeftOff() {
  const el = leftOffEl;
  if (!el || (await getDeviceAnswer()) !== 'own') {
    return;
  }
  const here = pageUrl(pageLms, window.location, document);
  const pages = await loadLastPages(window.location.origin, here);
  if (leftOffEl !== el || pages.length === 0) {
    return;
  }
  el.replaceChildren(
    groupSection(
      'Pick up where you left off',
      pages.map(page =>
        linkRow(page.courseName ? `${page.courseName}: ${page.title}` : page.title, page.url, '')
      )
    )
  );
}

function setStatus(text) {
  if (statusRegion) {
    statusRegion.textContent = text;
  }
}

const dayText = ms =>
  new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

/** One calm sentence about the first busy stretch, or ''. */
function busyNote(items, now) {
  const stretches = findBusyStretches(items, now);
  if (stretches.length === 0) {
    return '';
  }
  const [first] = stretches;
  const what =
    first.type === 'day'
      ? `${first.count} things are due on ${dayText(first.startAt)}.`
      : `${first.count} things are due between ${dayText(first.startAt)} and ${dayText(first.endAt)}.`;
  const more = stretches.length > 1 ? ' Another busy stretch follows it.' : '';
  return `A busy stretch ahead: ${what} Starting one early spreads it out.${more}`;
}

/** The "since you last looked" line, with the changed titles beneath it. */
function renderChanges(diff) {
  const wrap = document.createElement('div');
  const titles = [];
  const parts = [];
  const add = (list, text) => {
    if (list.length > 0) {
      parts.push(`${list.length} ${text}`);
      list.forEach(i => titles.push(i.title));
    }
  };
  add(diff.added, 'new');
  add(diff.moved, 'with a new date');
  add(diff.submitted, 'handed in');

  const line = document.createElement('p');
  line.textContent = `Since you last looked: ${parts.length ? parts.join(', ') : 'nothing has changed'}.`;
  line.style.margin = '8px 0 4px';
  wrap.appendChild(line);
  if (titles.length === 0) {
    return wrap;
  }
  const list = document.createElement('ul');
  list.style.margin = '0';
  list.style.paddingLeft = '20px';
  for (const title of new Set(titles)) {
    const li = document.createElement('li');
    li.textContent = title;
    list.appendChild(li);
  }
  if (titles.length <= 2) {
    wrap.appendChild(list);
  } else {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Show what changed';
    details.append(summary, list);
    wrap.appendChild(details);
  }
  return wrap;
}

/** Stop the Start in ten minutes countdown, if one is running. */
function stopSession() {
  session?.countdown.stop();
  session = null;
}

function endSession(message) {
  const hadFocus = planEl?.contains(document.activeElement);
  stopSession();
  renderPlan(Date.now());
  if (hadFocus) {
    planEl?.querySelector('button')?.focus();
  }
  nextFrame(() => statusRegion && setStatus(message));
}

function startTen() {
  const item = pickStartItem(weekItems, Date.now());
  if (!item || session) {
    return;
  }
  const step = firstSmallStep(item);
  const countdown = createCountdown({
    onTick: ms => {
      if (session?.countdown === countdown && session.clockEl) {
        session.clockEl.textContent = formatClock(ms);
      }
    },
    onEnd: () =>
      endSession(
        'Ten minutes is up. Well done for starting. Keep going if you like, or stop here.'
      ),
  });
  session = { item, countdown, clockEl: null, toggleEl: null };
  countdown.start();
  renderPlan(Date.now());
  session.toggleEl?.focus();
  nextFrame(() => statusRegion && setStatus(`Ten minutes started. First small step: ${step}`));
}

function renderSession() {
  const panel = document.createElement('div');
  const heading = document.createElement('p');
  heading.style.margin = '8px 0 2px';
  const strong = document.createElement('strong');
  strong.textContent = session.item.title;
  heading.append('Start with: ', strong);
  const step = document.createElement('p');
  step.textContent = firstSmallStep(session.item);
  step.style.margin = '0 0 4px';

  const clock = document.createElement('p');
  clock.setAttribute('role', 'timer');
  clock.setAttribute('aria-live', 'off');
  clock.style.fontSize = '20px';
  clock.style.fontWeight = '600';
  clock.style.margin = '4px 0';
  clock.textContent = formatClock(session.countdown.remainingMs());
  session.clockEl = clock;

  const current = session;
  const toggle = companionButton('Pause', () => {
    if (current.countdown.state() === 'running') {
      current.countdown.pause();
      toggle.textContent = 'Resume';
    } else {
      current.countdown.resume();
      toggle.textContent = 'Pause';
    }
  });
  if (current.countdown.state() === 'paused') {
    toggle.textContent = 'Resume';
  }
  session.toggleEl = toggle;
  const stop = companionButton(
    'Stop',
    () => endSession('Stopped. You can start again whenever you like.'),
    { secondary: true }
  );
  panel.append(heading, step, clock, toggle, stop);
  return panel;
}

/** Draw the plan: the busy note, the Start button or the running countdown, and what changed. */
function renderPlan(now) {
  if (!planEl) {
    return;
  }
  planEl.replaceChildren();
  const note = busyNote(weekItems, now);
  if (note) {
    const p = document.createElement('p');
    p.textContent = note;
    p.style.margin = '8px 0 4px';
    planEl.appendChild(p);
  }
  if (session) {
    planEl.appendChild(renderSession());
  } else if (pickStartItem(weekItems, now)) {
    planEl.appendChild(companionButton('Start in ten minutes', () => startTen()));
  }
  if (changes) {
    planEl.appendChild(renderChanges(changes));
  }
}

/**
 * After a fully successful load: on the student's own device, compare with what they saw last time
 * and keep this week; if they have not been asked yet, ask once, below the list. On a shared
 * device nothing is kept and nothing is said.
 */
async function recordWeek(controller, items, now) {
  const origin = window.location.origin;
  const stale = () => !listEl || snapshotLoad !== controller;
  snapshotLoad = controller;
  const answer = await getDeviceAnswer();
  if (stale() || answer === 'shared') {
    return;
  }
  if (answer === null) {
    if (questionEl && questionEl.childElementCount === 0) {
      questionCleanup = renderDeviceQuestion(questionEl, {
        setStatus,
        focusAfter: () => refreshButton,
        onAnswer: async value => {
          if (value === 'own' && listEl) {
            baseline = null;
            await saveSnapshot(origin, weekItems, now, windowFor(now)).catch(error =>
              console.warn('[My week] Could not keep this week:', error)
            );
          }
          if (value === 'own') {
            noteThisPage();
          }
        },
      });
    }
    return;
  }
  if (baseline === undefined) {
    baseline = await loadSnapshot(origin);
    if (stale()) {
      return;
    }
    changes = diffAgainstSnapshot(baseline, items, now);
    renderPlan(now);
  }
  await saveSnapshot(origin, items, now, windowFor(now));
}

/** Forget what the student has seen, and say so. */
async function forgetSeen() {
  await Promise.all([forgetSnapshot(), forgetLastPages()]);
  leftOffEl?.replaceChildren();
  baseline = null;
  changes = null;
  renderPlan(Date.now());
  setStatus("Forgotten. AssisT no longer remembers what you've seen here.");
}

/** Cancel the load in flight, if any: its fetches, its place in the queue and any back-off. */
function cancelLoad() {
  loadController?.abort();
  loadController = null;
}

/** The date range a load for `now` covers, kept with the snapshot. */
const windowFor = now => ({ start: now - WINDOW_DAYS * DAY_MS, end: now + WINDOW_DAYS * DAY_MS });

const withinWindow = (item, now) =>
  item.dueAt !== null && Math.abs(item.dueAt - now) <= WINDOW_DAYS * DAY_MS;

/**
 * This page's work as study items.
 * @returns {Promise<{ok: true, items: Object[], announcements?: Object[], partial?: boolean,
 *   guide?: Object}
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
            start: new Date(windowFor(now).start).toISOString(),
            end: new Date(windowFor(now).end).toISOString(),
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
      // Announcements ride in the same planner answer, so reading them costs no request.
      const announced = recentAnnouncements(
        planned.data.map(raw => normalisePlannerAnnouncement(raw, origin)).filter(Boolean),
        now
      );
      const missingItems = missingWork.ok
        ? missingWork.data.map(raw => normaliseMissingSubmission(raw, origin))
        : [];
      return {
        ok: true,
        items: [...plannerItems, ...missingItems].filter(Boolean),
        announcements: announced,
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
  const href = sameOriginUrl(guide.href, window.location.origin);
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
  let result;
  try {
    result = await fetchWeek(lms, controller.signal, now);
  } catch {
    // Anything unexpected still ends the load, or Refresh would wait on it for good.
    result = { ok: false, reason: 'error' };
  }
  if (loadController !== controller) {
    return;
  }
  loadController = null;
  recorder.finishLoad(result.ok ? (result.partial ? 'partial' : 'ok') : result.reason);

  weekLoaded = result.ok;
  if (!result.ok) {
    groups = [];
    weekItems = [];
    announcements = [];
    renderGroups(now);
    renderAnnouncements();
    renderPlan(now);
    setStatus(stateMessage(result.reason, lms));
    return;
  }

  groups = groupItems(result.items, now);
  weekItems = result.items;
  announcements = result.announcements || [];
  renderGroups(now);
  renderAnnouncements();
  renderPlan(now);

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

  if (!result.partial && !result.guide && result.items.length > 0) {
    try {
      await recordWeek(controller, result.items, now);
    } catch (error) {
      // Best effort: the week is already on screen; only "what changed" is lost this time.
      console.warn('[My week] Could not keep this week:', error);
    }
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

/** The week as one passage, in the order the list shows it. */
function spokenWeek(now) {
  const parts = ['Your week.'];
  for (const part of weekParts(now)) {
    if (part.heading) {
      parts.push(`${part.heading}.`);
    }
    if (part.here && part.groups.length === 0) {
      parts.push(NOTHING_HERE);
    }
    for (const group of part.groups) {
      parts.push(`${group.heading}.`);
      for (const item of group.items) {
        const course = item.courseName ? ` for ${item.courseName}` : '';
        const when = item.dueAt === null ? '' : `, ${bucketTimeLeft(item.dueAt, now).label}`;
        const done = stateText(item) ? `, ${stateText(item).toLowerCase()}` : '';
        parts.push(`${item.title}${course}${when}${done}.`);
      }
    }
    if (part.announcements.length > 0) {
      parts.push(`${LECTURERS}.`);
      for (const a of part.announcements) {
        const course = a.courseName ? ` for ${a.courseName}` : '';
        parts.push(`${a.title}${course}, ${postedText(a.postedAt).toLowerCase()}.`);
      }
    }
  }
  return parts.join(' ');
}

async function readAloud() {
  if (groups.length === 0 && announcements.length === 0) {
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
      endReading('Finished reading.');
    }
  };
  utterance.onend = ended;
  utterance.onerror = ended;
  swapButton(readButton, stopButton);
  window.speechSynthesis.speak(utterance);
  setStatus('Reading your week.');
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

/** Drop the plan: the countdown, the question, what changed. */
function resetPlan() {
  stopSession();
  questionCleanup?.();
  questionCleanup = null;
  snapshotLoad = null;
  planEl = null;
  questionEl = null;
  leftOffEl = null;
  announceEl = null;
  announcements = [];
  weekItems = [];
  weekLoaded = false;
  pageCourse = null;
  changes = null;
  baseline = undefined;
}

function openCard() {
  cancelLoad();
  resetPlan();
  groups = [];
  // Read on each opening: a single-page LMS can move to another course without a reload.
  pageCourse = currentCourse(pageLms, window.location, document);

  const { root, body, close } = createCompanionCard({
    id: CARD_ID,
    title: CARD_TITLE,
    escapeCloses: false,
    // The AssisT home moves focus when the card leaves its panel.
    focusOnClose: () => null,
    onClose: () => {
      cancelLoad();
      stopOwnReading();
      resetPlan();
      listEl = null;
      statusRegion = null;
      closeCardFn = null;
      readButton = null;
      stopButton = null;
      refreshButton = null;
      reportEl = null;
    },
  });
  closeCardFn = close;

  // Blackboard has nothing to fetch or read out, so it gets no Refresh or Read aloud.
  const buttons = document.createElement('div');
  if (pageLms !== 'blackboard') {
    refreshButton = companionButton('↻ Refresh', () => loadWeek());
    buttons.appendChild(refreshButton);
    readButton = companionButton('Read aloud', () => readAloud(), { secondary: true });
    stopButton = companionButton('Stop', () => stopReading(), { secondary: true });
    buttons.appendChild(readButton);
    buttons.appendChild(
      companionButton("Forget what I've seen", () => forgetSeen(), { secondary: true })
    );
  }
  // A support tool, not a student one: only Debug mode offers it.
  if (isDebugLoggingEnabled()) {
    buttons.appendChild(
      companionButton('Copy test report', () => copyTestReport(), { secondary: true })
    );
  }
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
  leftOffEl = document.createElement('div');
  body.appendChild(leftOffEl);
  planEl = document.createElement('div');
  body.appendChild(planEl);
  listEl = document.createElement('div');
  body.appendChild(listEl);
  announceEl = document.createElement('div');
  body.appendChild(announceEl);
  questionEl = document.createElement('div');
  body.appendChild(questionEl);

  // The home selects the new tab and moves focus to it, as the ARIA tabs pattern does.
  showInPanel({ key: CARD_KEY, title: CARD_LABEL, root, close });
  loadWeek();
  // Best effort, like noteThisPage: storage that cannot be read just leaves the line out.
  renderLeftOff().catch(() => {});
}

/** From the AssisT home: select the card's tab when it is open, else open it. */
function showCard() {
  const root = document.getElementById(CARD_ID);
  if (root && isInPanel(CARD_KEY)) {
    showInPanel({ key: CARD_KEY, title: CARD_LABEL, root, close: closeCardFn });
    return;
  }
  openCard();
}

/**
 * Put My week on the AssisT home on any page lms-detect.js recognises when the feature is switched
 * on. The content script only runs on a host the manifest lists, or anywhere once the student has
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
  // Registering again replaces the earlier entry, so a second init leaves one.
  unregister = registerLmsCard({ key: CARD_KEY, label: CARD_LABEL, short: 'Week', open: showCard });
  noteThisPage();
}

/** Note the open course page for "Pick up where you left off". Best effort: a failure is not shown. */
function noteThisPage() {
  startLeftOff(pageLms).catch(() => {});
}

/** Close the card, take My week off the AssisT home, and stop any reading it started. Idempotent. */
export function cleanup() {
  closeInPanel(CARD_KEY);
  unregister?.();
  unregister = null;
  stopOwnReading();
  stopLeftOff();
  resetPlan();
  cancelLoad();
  closeCardFn = null;
  listEl = null;
  statusRegion = null;
  readButton = null;
  stopButton = null;
  reportEl = null;
  groups = [];
  pageLms = null;
}
