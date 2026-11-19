/**
 * This page companion: three small things for the LMS page the student has open.
 *
 *  - Reading time of the page's main content (no request; AssisT's own UI is not counted). On a
 *    Google Classroom assignment page, the instructions only (classroom-assignment.js).
 *  - Calm mode (calm-mode.js): hides the side panels, badges and banners and stops motion. A real
 *    switch; on or off applies at once and is remembered, and a page loads calm when it is on.
 *  - Listen to the course (course-playlist.js), on a Canvas course page or a Moodle course page:
 *    the course's pages read aloud in order, like a playlist, in the student's saved voice, with
 *    Start, Previous, Next and Stop, and "Now reading: <title> (3 of 12)" in the status region.
 *
 * Nothing is requested until the student presses Start (or Next or Previous): then the course's
 * module list once, and each page only when it is reached, one at a time through the shared Canvas
 * client or one same-origin GET on Moodle. Stop, closing the card and cleanup cancel the request in
 * flight and the speech. Fetched page text is held in memory for this card only, so Previous does
 * not ask again; closing the card forgets it.
 *
 * @module features/companion/this-page-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import { createCompanionCard, companionButton, companionStatusRegion } from './companion-ui.js';
import { dockChip, undockChip } from './chip-dock.js';
import { countWords, readingTimeLabel } from './reading-time.js';
import {
  applyCalmMode,
  calmModeLimited,
  removeCalmMode,
  isCalmModeApplied,
  getCalmMode,
  setCalmMode,
} from './calm-mode.js';
import {
  playlistSource,
  buildCanvasPlaylist,
  loadCanvasPage,
  buildMoodlePlaylist,
  loadMoodlePage,
} from './course-playlist.js';
import { detectLms } from '../../adapters/lms-detect.js';
import { getSharedCanvasClient } from '../../adapters/canvas-api.js';
import { readClassroomAssignment } from '../../adapters/classroom-assignment.js';
import { attachAccessibleHandler } from '../../utils/event-handlers.js';
import { createSavedUtterance } from '../../utils/speech-voice.js';
import { Z } from '../../utils/z-index.js';

const TOGGLE_ID = 'assist-companion-this-page-toggle';
const CARD_ID = 'assist-companion-this-page';
const CALM_SWITCH_ID = 'assist-this-page-calm';
const CALM_NOTE_ID = 'assist-this-page-calm-note';
const DOCK_KEY = 'this-page-toggle';

const LMS_NAMES = {
  canvas: 'Canvas',
  moodle: 'Moodle',
  brightspace: 'Brightspace',
  classroom: 'Google Classroom',
  blackboard: 'Blackboard',
};

/** Where each LMS keeps the page's own content, tried in order before <main>. */
const MAIN_CONTENT = {
  canvas: ['#content'],
  moodle: ['#region-main', '[role="main"]'],
};
const MAIN_FALLBACK = ['main', '[role="main"]'];

/** Not text the student reads: AssisT's UI, scripts, and the like. */
const NOT_READING = '[id^="assist-"], [class*="assist-"], script, style, noscript, template';
/** Classroom also writes icon names ("more_vert") and tooltips as hidden text. */
const NOT_READING_CLASSROOM = `${NOT_READING}, [aria-hidden="true"], [role="tooltip"]`;

function reasonMessage(reason, lms) {
  const name = LMS_NAMES[lms] || 'your LMS';
  const messages = {
    'signed-out': `You're signed out of ${name}. Sign in, then press Start.`,
    offline: 'You seem to be offline. Check your connection, then press Start.',
    'rate-limited': `${name} asked for a short pause. Wait a minute, then press Start.`,
    forbidden: `${name} wouldn't share the course pages just now. Press Start to try again.`,
  };
  return (
    messages[reason] || 'Something went wrong getting the course pages. Press Start to try again.'
  );
}

let pageLms = null;
let closeCardFn = null;
let statusRegion = null;
let playlistEl = null;
/** Bumped by cleanup, so an init still waiting on storage does nothing afterwards. */
let generation = 0;

/** The course playlist for this card: entries, and the playable ones among them. */
let playlist = null;
/** Index into playlist.pages of the page last started, or -1. */
let position = -1;
/** The modules read in flight, or null. */
let buildController = null;
/** The playback in progress: `{controller}`. Stale callbacks check it before touching state. */
let playback = null;
/** Paragraphs already fetched, per playlist entry, for this card only. */
const pageText = new Map();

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

/**
 * The words of the page's main content, without AssisT's own UI.
 * @param {string|null} lms
 * @returns {number}
 */
function mainContentWords(lms) {
  if (lms === 'classroom') {
    // An assignment page: the instructions, not the teacher, the dates or the class comments. A
    // page the reader cannot accept counts nothing: it may still show another assignment.
    const read = readClassroomAssignment(document, { url: window.location.href, now: Date.now() });
    if (read.ok) {
      return countWords(read.detail.brief.join(' '));
    }
    if (read.reason !== 'not-assignment-page') {
      return 0;
    }
  }
  const selectors = [...(MAIN_CONTENT[lms] || []), ...MAIN_FALLBACK];
  // The first one the browser shows: a page that changes in place (Classroom) leaves its earlier
  // main regions in the document, hidden by a stylesheet, ahead of the live one.
  const shown = el => typeof el.checkVisibility !== 'function' || el.checkVisibility();
  const main = selectors.map(s => [...document.querySelectorAll(s)].find(shown)).find(Boolean);
  if (!main) {
    return 0;
  }
  const copy = main.cloneNode(true);
  copy
    .querySelectorAll(lms === 'classroom' ? NOT_READING_CLASSROOM : NOT_READING)
    .forEach(el => el.remove());
  // Text nodes joined by spaces, so words either side of a tag are not run together.
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  const parts = [];
  while (walker.nextNode()) {
    parts.push(walker.currentNode.nodeValue);
  }
  return countWords(parts.join(' '));
}

function sectionHeading(text) {
  const heading = document.createElement('h3');
  heading.textContent = text;
  heading.style.fontSize = '14px';
  heading.style.margin = '10px 0 4px';
  return heading;
}

function renderReadingTime(body) {
  body.appendChild(sectionHeading('Reading time'));
  const p = document.createElement('p');
  p.style.margin = '0';
  p.textContent =
    readingTimeLabel(mainContentWords(pageLms)) || "There's no text on this page to time.";
  body.appendChild(p);
}

function onCalmChange(event) {
  const on = event.target.checked;
  if (on) {
    applyCalmMode(pageLms);
  } else {
    removeCalmMode();
  }
  setStatus(on ? 'Calm mode on.' : 'Calm mode off.');
  setCalmMode(on).catch(() => {
    setStatus(
      on
        ? "Calm mode is on for this page, but it couldn't be remembered for next time."
        : "Calm mode is off for this page, but it couldn't be remembered for next time."
    );
  });
}

function renderCalmMode(body) {
  body.appendChild(sectionHeading('Calm mode'));
  const label = document.createElement('label');
  label.htmlFor = CALM_SWITCH_ID;
  label.style.display = 'flex';
  label.style.alignItems = 'flex-start';
  label.style.gap = '8px';
  label.style.cursor = 'pointer';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = CALM_SWITCH_ID;
  input.setAttribute('role', 'switch');
  input.checked = isCalmModeApplied();
  input.style.marginTop = '4px';
  // A checkbox binds change directly: the shared helper's mousedown preventDefault would cancel
  // the flip (CLAUDE.md, event handler standard).
  input.addEventListener('change', onCalmChange);
  const text = document.createElement('span');
  text.textContent = 'Calm mode: hide side panels, badges and banners, and stop motion';
  label.append(input, text);
  body.appendChild(label);
  if (calmModeLimited(pageLms, window.location.pathname)) {
    const note = document.createElement('p');
    note.id = CALM_NOTE_ID;
    note.style.margin = '4px 0 0';
    note.textContent = 'Calm mode keeps quiz and submission panels on this page.';
    input.setAttribute('aria-describedby', CALM_NOTE_ID);
    body.appendChild(note);
  }
}

/** Show the whole playlist once; markCurrent() then moves the marker without re-rendering. */
function renderPlaylist() {
  if (!playlistEl || !playlist) {
    return;
  }
  playlist.pageItems = new Map();
  const list = document.createElement('ul');
  list.style.margin = '6px 0 0';
  list.style.paddingLeft = '20px';
  playlist.entries.forEach(entry => {
    const li = document.createElement('li');
    li.style.margin = '4px 0';
    if (entry.kind === 'section') {
      li.textContent = entry.title;
      li.style.fontWeight = '600';
      li.style.listStyle = 'none';
      li.style.marginLeft = '-20px';
    } else if (entry.kind === 'page') {
      li.textContent = entry.title;
      playlist.pageItems.set(entry, li);
    } else {
      if (entry.url) {
        const link = document.createElement('a');
        link.href = entry.url;
        link.textContent = entry.title;
        li.appendChild(link);
      } else {
        li.append(entry.title);
      }
      li.append(` (${entry.typeLabel}), not read aloud: open it`);
    }
    list.appendChild(li);
  });
  playlistEl.replaceChildren(list);
}

/**
 * Mark the page being read, in place, so focus on a link in the list is not lost.
 * @param {object|null} [current] - the page being read; null clears the mark
 */
function markCurrent(current = playlist?.pages[position]) {
  for (const [entry, li] of playlist?.pageItems || []) {
    const isCurrent = entry === current;
    li.textContent = isCurrent ? `${entry.title} (now reading)` : entry.title;
    li.style.fontWeight = isCurrent ? '600' : '';
    if (isCurrent) {
      li.setAttribute('aria-current', 'true');
    } else {
      li.removeAttribute('aria-current');
    }
  }
}

/** Make the playlist if there is none yet. @returns {Promise<boolean>} whether there is one */
async function ensurePlaylist() {
  if (playlist) {
    return true;
  }
  if (buildController) {
    return false;
  }
  const source = playlistSource(window.location, pageLms);
  if (!source) {
    return false;
  }
  let entries;
  if (source.lms === 'canvas') {
    const controller = new AbortController();
    buildController = controller;
    nextFrame(() => {
      if (buildController === controller) {
        setStatus('Finding the course pages…');
      }
    });
    const client = getSharedCanvasClient();
    client.forgetSignedOut();
    const result = await buildCanvasPlaylist({
      client,
      courseId: source.courseId,
      signal: controller.signal,
    });
    if (buildController !== controller) {
      return false;
    }
    buildController = null;
    if (!result.ok) {
      if (result.reason !== 'aborted') {
        setStatus(reasonMessage(result.reason, pageLms));
      }
      return false;
    }
    entries = result.entries;
  } else {
    entries = buildMoodlePlaylist(document);
  }
  playlist = { source, entries, pages: entries.filter(e => e.kind === 'page') };
  position = -1;
  renderPlaylist();
  if (playlist.pages.length === 0) {
    setStatus('This course has no pages to read aloud. Everything in it is listed below to open.');
    return false;
  }
  return true;
}

async function fetchPageText(entry, signal) {
  if (pageText.has(entry)) {
    return { ok: true, paragraphs: pageText.get(entry) };
  }
  const result =
    playlist.source.lms === 'canvas'
      ? await loadCanvasPage({
          client: getSharedCanvasClient(),
          courseId: playlist.source.courseId,
          pageUrl: entry.pageUrl,
          signal,
        })
      : await loadMoodlePage({ url: entry.url, signal });
  if (result.ok) {
    pageText.set(entry, result.paragraphs);
  }
  return result;
}

/** End the playback without a word: its request, its speech, and every callback it left. */
function haltPlayback() {
  const current = playback;
  playback = null;
  if (current) {
    current.controller.abort();
    window.speechSynthesis?.cancel();
  }
}

async function playAt(index) {
  haltPlayback();
  if (!window.speechSynthesis) {
    setStatus("Reading aloud isn't available in this browser.");
    return;
  }
  const token = { controller: new AbortController() };
  playback = token;
  position = index;
  window.speechSynthesis.cancel();
  markCurrent();
  const entry = playlist.pages[index];
  const total = playlist.pages.length;
  nextFrame(() => {
    if (playback === token) {
      setStatus(`Now reading: ${entry.title} (${index + 1} of ${total})`);
    }
  });
  const result = await fetchPageText(entry, token.controller.signal);
  if (playback !== token) {
    return;
  }
  if (!result.ok) {
    playback = null;
    setStatus(`Couldn't open ${entry.title}. ${reasonMessage(result.reason, pageLms)}`);
    return;
  }
  if (result.paragraphs.length === 0) {
    playback = null;
    setStatus(`${entry.title} has no text to read aloud. Press Next to go on.`);
    return;
  }
  speakFrom(token, result.paragraphs, 0);
}

async function speakFrom(token, paragraphs, i) {
  const utterance = await createSavedUtterance(paragraphs[i]);
  if (playback !== token) {
    return;
  }
  utterance.onend = () => {
    if (playback !== token) {
      return;
    }
    if (i + 1 < paragraphs.length) {
      speakFrom(token, paragraphs, i + 1);
    } else if (position + 1 < playlist.pages.length) {
      playAt(position + 1);
    } else {
      playback = null;
      markCurrent(null);
      setStatus("That's the end of the course pages.");
    }
  };
  utterance.onerror = () => {
    if (playback === token) {
      playback = null;
      setStatus('Reading stopped.');
    }
  };
  window.speechSynthesis.speak(utterance);
}

async function start() {
  if (await ensurePlaylist()) {
    playAt(Math.max(position, 0));
  }
}

async function step(delta) {
  if (!playlist || position < 0) {
    await start();
    return;
  }
  const target = position + delta;
  if (target < 0) {
    setStatus('This is the first page in the course.');
    return;
  }
  if (target >= playlist.pages.length) {
    setStatus('This is the last page in the course.');
    return;
  }
  playAt(target);
}

function cancelBuild() {
  buildController?.abort();
  buildController = null;
}

function stop() {
  const wasBusy = playback !== null || buildController !== null;
  cancelBuild();
  haltPlayback();
  markCurrent(null);
  setStatus(wasBusy ? 'Stopped.' : 'Nothing is being read.');
}

function renderListen(body) {
  body.appendChild(sectionHeading('Listen to the course'));
  const p = document.createElement('p');
  p.style.margin = '0';
  if (pageLms !== 'canvas' && pageLms !== 'moodle') {
    p.textContent = `Listen to the course isn't available on ${LMS_NAMES[pageLms] || 'this LMS'} yet.`;
    body.appendChild(p);
    return;
  }
  if (!playlistSource(window.location, pageLms)) {
    p.textContent =
      pageLms === 'canvas'
        ? 'Open any page in one of your courses, then open This page to hear the course read aloud.'
        : "Open a course's main page, then open This page to hear the course read aloud.";
    body.appendChild(p);
    return;
  }
  p.textContent = "Hear the course's pages read aloud, one after another.";
  body.appendChild(p);
  const buttons = document.createElement('div');
  buttons.append(
    companionButton('Start', () => start()),
    companionButton('Previous', () => step(-1), { secondary: true }),
    companionButton('Next', () => step(1), { secondary: true }),
    companionButton('Stop', () => stop(), { secondary: true })
  );
  body.appendChild(buttons);
}

function resetCardState() {
  cancelBuild();
  haltPlayback();
  playlist = null;
  position = -1;
  pageText.clear();
  statusRegion = null;
  playlistEl = null;
  closeCardFn = null;
}

function openCard() {
  resetCardState();
  const { root, body, close } = createCompanionCard({
    id: CARD_ID,
    title: '📄 This page',
    floating: true,
    escapeCloses: true,
    onClose: resetCardState,
  });
  closeCardFn = close;

  renderReadingTime(body);
  renderCalmMode(body);
  renderListen(body);
  statusRegion = companionStatusRegion(body);
  playlistEl = document.createElement('div');
  body.appendChild(playlistEl);

  document.body.appendChild(root);
  (
    body.querySelector('input, button') || root.querySelector('.assist-companion-card__close')
  )?.focus();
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
  btn.textContent = '📄 this page';
  btn.setAttribute('aria-label', 'This page: reading time, calm mode and listening to the course');
  btn.style.zIndex = String(Z.CONTROLS);
  btn.style.border = '1px solid #4e6f78';
  btn.style.background = '#4e6f78';
  btn.style.color = '#ffffff';
  btn.style.borderRadius = '999px';
  btn.style.padding = '8px 14px';
  btn.style.fontSize = '13px';
  btn.style.fontWeight = '600';
  btn.style.cursor = 'pointer';
  attachAccessibleHandler(btn, 'This page toggle', toggleCard);
  dockChip(DOCK_KEY, btn);
}

/**
 * Mount the "this page" chip on any page lms-detect.js recognises when the feature is switched
 * on, and apply calm mode if the student turned it on. Makes no request. Idempotent.
 * @returns {Promise<void>}
 */
export async function init() {
  const run = ++generation;
  let enabled = false;
  try {
    enabled = await isCompanionEnabled('thisPage');
  } catch {
    return;
  }
  const lms = detectLms();
  if (run !== generation || !enabled || !lms) {
    return;
  }
  pageLms = lms;
  if (!document.getElementById(TOGGLE_ID)) {
    mountToggleButton();
  }
  const calm = await getCalmMode();
  if (run === generation && calm) {
    applyCalmMode(lms);
  }
}

/** Remove the chip, the card and calm mode, and stop any reading this card started. Idempotent. */
export function cleanup() {
  generation += 1;
  // Closing through the card takes its Escape listener off the document.
  closeCardFn?.();
  resetCardState();
  undockChip(DOCK_KEY);
  document.getElementById(TOGGLE_ID)?.remove();
  document.getElementById(CARD_ID)?.remove();
  removeCalmMode();
  pageLms = null;
}
