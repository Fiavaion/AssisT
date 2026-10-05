/**
 * The consent window: the first-use question, asked from an extension window (ADR 0009).
 *
 * Every outside service but dictation needs a Chrome host permission, asked for in the same press
 * as the consent. A content script has no `chrome.permissions`, so when a page feature asks first,
 * `utils/consent-panel.js` sends CONSENT_WINDOW_OPEN here and this module opens
 * `pages/consent/consent.html` in a small popup window. The window asks Chrome for the host in the
 * student's press, then sends CONSENT_WINDOW_ANSWERED; this module records the answer, only for a
 * question it still holds, passes it to the frame that asked and closes the window. A window closed
 * without an answer is passed on as "dismissed": nothing was recorded. A page that asks again while
 * its window is open sends CONSENT_WINDOW_FOCUS, and the window is brought forward.
 *
 * The question (which service, the word or passage it concerns, who asked) waits in
 * `chrome.storage.session`, which content scripts cannot read and which outlives a worker restart.
 * The page text never goes into the window's address.
 *
 * @module background/consent-window
 */

import { DESTINATIONS, recordConsent } from '../utils/consent.js';
import { OPTIONAL_HOST_ORIGINS } from './third-party-requests.js';

const PAGE = 'src/pages/consent/consent.html';
const KEY_PREFIX = 'assist_consent_window_';

/** Room for the question at the default text size and with text spacing increased (SC 1.4.12). */
const WINDOW_SIZE = Object.freeze({ width: 520, height: 560 });

/**
 * The session key a question is kept under, for the window to read.
 * @param {string} request
 * @returns {string}
 */
export function consentWindowKey(request) {
  return `${KEY_PREFIX}${request}`;
}

function needsWindow(destination) {
  return (
    typeof destination === 'string' &&
    Object.hasOwn(DESTINATIONS, destination) &&
    Object.hasOwn(OPTIONAL_HOST_ORIGINS, destination)
  );
}

function fromConsentPage(sender) {
  const page = chrome.runtime.getURL(PAGE);
  return (
    sender?.id === chrome.runtime.id &&
    typeof sender.url === 'string' &&
    (sender.url === page || sender.url.startsWith(`${page}?`))
  );
}

async function openWindow(message, sender) {
  if (!needsWindow(message.destination) || typeof sender?.tab?.id !== 'number') {
    return { success: false };
  }
  const request = crypto.randomUUID();
  const key = consentWindowKey(request);
  const question = {
    destination: message.destination,
    detail: typeof message.detail === 'string' ? message.detail : '',
    detailLabel: typeof message.detailLabel === 'string' ? message.detailLabel : '',
    declinedBefore: message.declinedBefore === true,
    tabId: sender.tab.id,
    frameId: typeof sender.frameId === 'number' ? sender.frameId : 0,
  };
  try {
    // Kept before the window opens, so the window always finds its question.
    await chrome.storage.session.set({ [key]: question });
    const created = await chrome.windows.create({
      url: `${chrome.runtime.getURL(PAGE)}?request=${request}`,
      type: 'popup',
      focused: true,
      ...WINDOW_SIZE,
    });
    // The window may already have answered, and its question been forgotten; never bring it back.
    const current = (await chrome.storage.session.get(key))[key];
    if (current) {
      await chrome.storage.session.set({ [key]: { ...current, windowId: created.id } });
      // A window closed before its id was kept went unmatched by windows.onRemoved.
      const stillOpen = await chrome.windows.get(created.id).then(
        () => true,
        () => false
      );
      if (!stillOpen) {
        await handleConsentWindowClosed(created.id);
      }
    }
    return { success: true, request };
  } catch (error) {
    console.error('[AssisT] Could not open the consent window:', error);
    await chrome.storage.session.remove(key).catch(() => {});
    return { success: false };
  }
}

/** Tell the frame that asked, and forget the question. A tab that has gone is not an error. */
async function settle(request, question, answer) {
  await chrome.storage.session.remove(consentWindowKey(request));
  try {
    await chrome.tabs.sendMessage(
      question.tabId,
      { type: 'CONSENT_WINDOW_ANSWER', request, answer },
      { frameId: question.frameId }
    );
  } catch {
    // The page that asked was closed or navigated away; nobody is waiting.
  }
}

async function answered(message, sender) {
  if (!fromConsentPage(sender) || typeof message.request !== 'string') {
    return { success: false };
  }
  const key = consentWindowKey(message.request);
  const question = (await chrome.storage.session.get(key))[key];
  if (!question) {
    return { success: false };
  }
  // Recorded here, for a question this worker still holds, so a window whose question has closed
  // can never record an answer nobody asked for.
  const granted = message.answer === 'granted';
  await recordConsent(question.destination, granted);
  await settle(message.request, question, granted ? 'granted' : 'declined');
  if (typeof question.windowId === 'number') {
    await chrome.windows.remove(question.windowId).catch(() => {});
  }
  return { success: true };
}

/** The page asked again while its window is open: bring the window forward. */
async function focusWindow(message, sender) {
  if (typeof message.request !== 'string') {
    return { success: false };
  }
  const key = consentWindowKey(message.request);
  const question = (await chrome.storage.session.get(key))[key];
  if (!question || question.tabId !== sender?.tab?.id || typeof question.windowId !== 'number') {
    return { success: false };
  }
  try {
    await chrome.windows.update(question.windowId, { focused: true, drawAttention: true });
    return { success: true };
  } catch {
    return { success: false };
  }
}

/**
 * The worker's handler for CONSENT_WINDOW_OPEN and CONSENT_WINDOW_FOCUS (from a content script)
 * and CONSENT_WINDOW_ANSWERED (from the consent window).
 *
 * @param {Object} message
 * @param {chrome.runtime.MessageSender} sender
 * @param {Function} sendResponse
 * @returns {boolean} true when the message was this handler's (the reply is asynchronous)
 */
export function handleConsentWindowMessage(message, sender, sendResponse) {
  if (message?.type === 'CONSENT_WINDOW_OPEN') {
    openWindow(message, sender).then(sendResponse);
    return true;
  }
  if (message?.type === 'CONSENT_WINDOW_ANSWERED') {
    answered(message, sender).then(sendResponse);
    return true;
  }
  if (message?.type === 'CONSENT_WINDOW_FOCUS') {
    focusWindow(message, sender).then(sendResponse);
    return true;
  }
  return false;
}

/**
 * A window closed. If it was a consent window still waiting for an answer, the frame that asked
 * hears "dismissed": the student gave no answer, so nothing was recorded or sent.
 *
 * @param {number} windowId
 * @returns {Promise<void>}
 */
export async function handleConsentWindowClosed(windowId) {
  const all = await chrome.storage.session.get(null);
  for (const [key, question] of Object.entries(all || {})) {
    if (key.startsWith(KEY_PREFIX) && question?.windowId === windowId) {
      await settle(key.slice(KEY_PREFIX.length), question, 'dismissed');
    }
  }
}
