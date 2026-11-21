/**
 * The one-time introduction to the four learning-site cards (My week, This assignment, This page,
 * My feedback library).
 *
 * Those cards are on by default on a learning site, so a student meets them without having asked.
 * This says once, in plain words, what they are, that AssisT reads nothing from the course until a
 * card is opened, and how to turn them off. It is built to be easy to ignore and impossible to get
 * stuck in:
 *
 *  - It never takes focus and never blocks the page; a keyboard student reaches it by Tab, in the
 *    same place the companion cards are (the end of the page), and Escape closes it from inside.
 *  - It is a named region, and its arrival is announced once through a polite live region.
 *  - It reads nothing from the course and makes no request. The only thing it keeps is the
 *    "answered" flag, a plain setting (companion-settings.js).
 *  - Either answer, "Got it" or "Switch these off", is remembered. A page change before the student
 *    answers is not an answer, so it comes back on the next page, but only three times in all: a
 *    card that returned for ever would be the nagging it is meant to avoid.
 *
 * What differs between learning sites is in one place, introLines, because Classroom support will
 * change and this wording has to follow it.
 *
 * @module features/companion/lms-intro
 */

import {
  LEARNING_SITE_CARDS,
  getActiveCompanionSettings,
  countLmsIntroShowing,
  hasSeenLmsIntro,
  markLmsIntroSeen,
  setCompanionEnabled,
} from './companion-settings.js';
import { createCompanionCard, companionButton, companionStatusRegion } from './companion-ui.js';
import { detectLms } from '../../adapters/lms-detect.js';
import { isTopFrame } from '../../content/utils/frame.js';

const INTRO_ID = 'assist-companion-lms-intro';
/** The AssisT home's two stand-ins for itself (lms-home.js): one is shown, by the level. */
const HOME_BUTTONS =
  '#assist-lms-home .assist-lms-home__toggle, #assist-lms-home .assist-lms-home__handle';

const PRIVACY_LINE =
  'AssisT reads nothing from your course until you open a card. What it reads stays on this ' +
  'device unless you ask an online AI to help.';
const ANNOUNCEMENT = "A short introduction to AssisT's course cards has appeared.";
const ARRIVAL_DELAY_MS = 150;
const SWITCHED_OFF_LINE =
  'Switched off. To turn them back on, open the AssisT popup and search for My week, ' +
  'This assignment, This page or My feedback library.';
const NOT_KEPT_LINE =
  'Switched off on this page. AssisT could not save that, so they may be back on the next page. ' +
  'You can switch them off in the AssisT popup: search for My week, This assignment, This page ' +
  'or My feedback library.';

const FULL_LINES = {
  myWeek: 'My week: what is due across your courses, in calm groups.',
  thisAssignment: 'This assignment: the steps in plain words, and a plan back from the due date.',
  thisPage: 'This page: how long it takes to read, a Calm mode, and your course read aloud.',
  feedbackLibrary: "My feedback library: your lecturers' comments in one place.",
};
const PAGE_LINE_WITHOUT_READING = 'This page: how long it takes to read, and a Calm mode.';

/**
 * What each learning site has to say for itself. Canvas and Moodle have all four cards. The others
 * list only what works there today, and say once what is not available, so the introduction never
 * promises more than the feature descriptions (companion-settings.js) do.
 */
const SITES = {
  canvas: { lines: FULL_LINES },
  moodle: { lines: FULL_LINES },
  classroom: {
    name: 'Google Classroom',
    lines: {
      myWeek: 'My week: what is due. Open your To-do page first.',
      thisAssignment:
        'This assignment: the brief in plain words, a plan back from the due date, a checklist ' +
        'and an outline. It cannot read your feedback on Classroom yet.',
      thisPage: PAGE_LINE_WITHOUT_READING,
    },
  },
  brightspace: {
    name: 'Brightspace',
    lines: {
      myWeek: 'My week: what is due. On Brightspace it cannot see what you have handed in.',
      thisPage: PAGE_LINE_WITHOUT_READING,
    },
  },
  blackboard: {
    name: 'Blackboard',
    lines: {
      myWeek: 'My week: a link to your Blackboard calendar.',
      thisPage: PAGE_LINE_WITHOUT_READING,
    },
  },
};

/**
 * The words for one learning site.
 *
 * @param {string} lms - a detectLms() answer
 * @param {string[]} [enabled] - the cards that are on; the rest are not mentioned
 * @returns {{cards: Array<{key: string, text: string}>, notes: string[]}} one line per card that
 *   works here and is on, and a note for what is not available here yet
 */
export function introLines(lms, enabled = LEARNING_SITE_CARDS) {
  const site = SITES[lms] || { name: 'this site', lines: {} };
  const cards = LEARNING_SITE_CARDS.filter(key => enabled.includes(key) && site.lines[key]).map(
    key => ({ key, text: site.lines[key] })
  );
  const notes =
    !site.lines.thisAssignment && enabled.includes('thisAssignment')
      ? [`This assignment is not available on ${site.name} yet.`]
      : [];
  return { cards, notes };
}

/** Bumped by cleanup(), so an init that was waiting on storage knows the page has moved on. */
let generation = 0;
/** The live card's own close(), so cleanup() takes its listeners down with it. */
let closeCard = null;
/** False only while cleanup() is closing the card: a page change is not an answer. */
let closeCountsAsAnswer = true;

/** Visible to screen readers only, until the student has something to read there. */
function hideVisually(el) {
  Object.assign(el.style, {
    position: 'absolute',
    width: '1px',
    height: '1px',
    margin: '-1px',
    padding: '0',
    overflow: 'hidden',
    clip: 'rect(0 0 0 0)',
    whiteSpace: 'nowrap',
  });
}

/** The AssisT button, or its handle when AssisT is put away; null when the home is not there. */
function homeButton() {
  return [...document.querySelectorAll(HOME_BUTTONS)].find(btn => !btn.hidden) || null;
}

/**
 * Show the introduction if this is a learning site, at least one of the four cards is on, and it
 * has not been answered on this device. Idempotent.
 *
 * @param {Object} [opts]
 * @param {(keys: string[]) => void} [opts.onSwitchedOff] - told which cards were switched off, so
 *   the bootstrapper can take them off the AssisT home there and then
 * @returns {Promise<void>}
 */
export async function init({ onSwitchedOff } = {}) {
  if (!isTopFrame() || document.getElementById(INTRO_ID)) {
    return;
  }
  const lms = detectLms();
  if (!lms) {
    return;
  }

  const startedIn = generation;
  let settings;
  let seen;
  try {
    [settings, seen] = await Promise.all([getActiveCompanionSettings(), hasSeenLmsIntro()]);
  } catch {
    return;
  }
  if (seen || startedIn !== generation || document.getElementById(INTRO_ID)) {
    return;
  }

  const enabled = LEARNING_SITE_CARDS.filter(key => settings[key] === true);
  const { cards, notes } = introLines(lms, enabled);
  if (cards.length === 0) {
    return;
  }

  const { root, body, close } = createCompanionCard({
    id: INTRO_ID,
    title: '👋 AssisT on this site',
    floating: true,
    hint: true,
    // Where focus goes is decided here: it goes to the AssisT button only if it was inside the
    // card, and a student who was typing in the page is not moved.
    focusOnClose: ({ hadFocus }) => (hadFocus ? homeButton() : null),
    onClose: () => {
      closeCard = null;
      if (closeCountsAsAnswer) {
        markLmsIntroSeen().catch(() => {});
      }
    },
  });
  closeCard = close;
  root.setAttribute('role', 'region');
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      close();
    }
  });

  const lead = document.createElement('p');
  lead.style.margin = '0 0 6px';
  lead.textContent =
    'Small cards you can open when you want them, from the AssisT button at the bottom right of the page:';
  body.appendChild(lead);

  const list = document.createElement('ul');
  list.style.margin = '0 0 8px';
  list.style.paddingLeft = '20px';
  for (const card of [...cards.map(c => c.text), ...notes]) {
    const item = document.createElement('li');
    item.textContent = card;
    list.appendChild(item);
  }
  body.appendChild(list);

  const privacy = document.createElement('p');
  privacy.style.margin = '0 0 8px';
  privacy.textContent = PRIVACY_LINE;
  body.appendChild(privacy);

  const status = companionStatusRegion(body);
  hideVisually(status);

  const actions = document.createElement('div');
  const gotIt = companionButton('Got it', close);
  const switchOff = companionButton(
    'Switch these off',
    async () => {
      // The answer counts however the writes go: the student asked for them off. A write that
      // fails (the extension was just updated, say) still switches them off on this page, and the
      // student is told it was not kept.
      let kept = true;
      for (const key of LEARNING_SITE_CARDS) {
        kept =
          (await setCompanionEnabled(key, false).then(
            () => true,
            () => false
          )) && kept;
      }
      onSwitchedOff?.(LEARNING_SITE_CARDS);
      markLmsIntroSeen().catch(() => {});

      lead.remove();
      list.remove();
      privacy.remove();
      switchOff.remove();
      status.removeAttribute('style');
      status.textContent = kept ? SWITCHED_OFF_LINE : NOT_KEPT_LINE;
      // The button that was pressed has gone; focus follows to the one that is left.
      gotIt.focus();
    },
    { secondary: true }
  );
  actions.appendChild(gotIt);
  actions.appendChild(switchOff);
  body.appendChild(actions);

  document.body.appendChild(root);

  // It has been shown, and can say so, once it is actually on screen. A dialog of the page's own
  // (Moodle's first-visit tour) or a card the student opened can hold it back, and a showing
  // nobody saw must not use up one of the three.
  let arrived = false;
  const arrive = () => {
    if (arrived || !root.isConnected || root.hidden) {
      return;
    }
    arrived = true;
    arrivalWatcher.disconnect();
    countLmsIntroShowing().catch(() => {});
    if (status.textContent === '') {
      status.textContent = ANNOUNCEMENT;
    }
  };
  // The wait lets the lane decide whether it is held back, and puts the live region in the page
  // before it has anything to say, so the words are announced.
  const arrivalWatcher = new MutationObserver(() => setTimeout(arrive, ARRIVAL_DELAY_MS));
  arrivalWatcher.observe(root, { attributes: true, attributeFilter: ['hidden'] });
  setTimeout(arrive, ARRIVAL_DELAY_MS);
}

/** Take the introduction off the page without answering it. Idempotent. */
export function cleanup() {
  generation += 1;
  closeCountsAsAnswer = false;
  try {
    closeCard?.();
  } finally {
    closeCountsAsAnswer = true;
  }
  closeCard = null;
  document.getElementById(INTRO_ID)?.remove();
}
