/**
 * The one place companion features keep LMS-derived data on the device (draft ADR 0012/0014).
 *
 * Rules it enforces, so no feature has to remember them:
 *  - Local only (`chrome.storage.local`), never sync.
 *  - Nothing is kept until the student says this is their own device. "No, it's shared" keeps
 *    nothing and drops what was kept before; features then work for the open page only.
 *  - Only the stores named in LMS_DATA_NAMES exist, so "clear all" really clears all.
 *
 * Grades are never stored here; each feature stores the minimum it needs.
 *
 * @module features/companion/lms-data-store
 */

import { companionButton } from './companion-ui.js';

export const LMS_DATA_NAMES = ['weekSnapshot', 'feedbackLibrary', 'lastPages'];

/** What each store holds, in the words a student sees in Your data. One label per name. */
export const LMS_DATA_LABELS = {
  weekSnapshot: "This week's deadlines, as last seen",
  feedbackLibrary: 'Your feedback library: comments your lecturers left you',
  lastPages: 'The last pages you read in your courses',
};

const DEVICE_KEY = 'lmsDataDevice';
const storageKey = name => `lmsData_${name}`;

function checkName(name) {
  if (!LMS_DATA_NAMES.includes(name)) {
    throw new Error(`Unknown LMS data store: ${name}`);
  }
}

/** 'own', 'shared', or null when the student has not been asked yet. */
export async function getDeviceAnswer() {
  const result = await chrome.storage.local.get(DEVICE_KEY);
  const answer = result[DEVICE_KEY];
  return answer === 'own' || answer === 'shared' ? answer : null;
}

/** Record the answer. 'shared' also drops everything kept so far. */
export async function setDeviceAnswer(answer) {
  if (answer !== 'own' && answer !== 'shared') {
    return;
  }
  await chrome.storage.local.set({ [DEVICE_KEY]: answer });
  if (answer === 'shared') {
    await clearAllLmsData();
  }
}

/** The stored value, or null. */
export async function readLmsData(name) {
  checkName(name);
  if ((await getDeviceAnswer()) !== 'own') {
    return null;
  }
  const result = await chrome.storage.local.get(storageKey(name));
  return result[storageKey(name)] ?? null;
}

/** Keep `value`. Resolves false, keeping nothing, unless this is the student's own device. */
export async function writeLmsData(name, value) {
  checkName(name);
  if ((await getDeviceAnswer()) !== 'own') {
    return false;
  }
  await chrome.storage.local.set({ [storageKey(name)]: value });
  // The answer can change in the popup while the write is on its way. "Shared" means nothing is
  // kept, so a write that lost that race is taken back.
  if ((await getDeviceAnswer()) !== 'own') {
    await chrome.storage.local.remove(storageKey(name));
    return false;
  }
  return true;
}

export async function clearLmsData(name) {
  checkName(name);
  await chrome.storage.local.remove(storageKey(name));
}

/** Clear every store. Resolves the number of stores cleared. */
export async function clearAllLmsData() {
  await chrome.storage.local.remove(LMS_DATA_NAMES.map(storageKey));
  return LMS_DATA_NAMES.length;
}

const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), select, textarea, [tabindex="0"]';

/** Put focus somewhere real after the question has removed itself. */
function moveFocus(container, focusAfter) {
  let target = typeof focusAfter === 'function' ? focusAfter() : focusAfter;
  if (!target || !target.isConnected) {
    target = null;
    // Only inside the AssisT card: never reach out to a control of the LMS page.
    const scope = container.closest('.assist-companion-card') || container.parentElement;
    target = scope ? scope.querySelector(FOCUSABLE) : null;
  }
  if (!target) {
    target = container;
    if (!target.hasAttribute('tabindex')) {
      target.setAttribute('tabindex', '-1');
    }
  }
  target.focus();
}

/**
 * The once-only question, inline in a card: "Is this your own device?". Removes itself once
 * answered, moves keyboard focus on (so it never falls to the page body) and tells `onAnswer`.
 * Focus goes to `focusAfter` (an element, or a function returning one) when it is on the page;
 * otherwise to the first focusable control in the same AssisT card; otherwise to the container itself.
 * @param {HTMLElement} container
 * @param {{onAnswer: (answer: 'own'|'shared') => void, setStatus: (text: string) => void,
 *   focusAfter?: HTMLElement|(() => HTMLElement|null)|null}} deps
 * @returns {() => void} cleanup
 */
export function renderDeviceQuestion(container, { onAnswer, setStatus, focusAfter }) {
  const box = document.createElement('div');
  const question = document.createElement('p');
  question.textContent =
    'Is this your own device? If it is, AssisT can remember what was due, your feedback and the ' +
    'last course pages you opened, here on this device only. On a shared computer it keeps nothing.';
  question.style.margin = '8px 0 4px';
  box.appendChild(question);

  const answer = async value => {
    try {
      await setDeviceAnswer(value);
    } catch (error) {
      // The question stays, so the student can answer again.
      console.warn('[AssisT] Could not record the device answer:', error);
      setStatus('Your answer could not be saved. Try again.');
      return;
    }
    box.remove();
    moveFocus(container, focusAfter);
    setStatus(
      value === 'own'
        ? 'Thanks. AssisT will remember things on this device only.'
        : "Thanks. AssisT won't keep anything on this device."
    );
    onAnswer(value);
  };
  box.appendChild(companionButton("Yes, it's mine", () => answer('own')));
  box.appendChild(companionButton("No, it's shared", () => answer('shared'), { secondary: true }));
  container.appendChild(box);
  return () => box.remove();
}
