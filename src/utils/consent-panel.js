/**
 * The first-use consent panel (ADR 0006).
 *
 * A student who skipped the first-run wizard is asked here, the first time they use a feature that
 * sends something to an outside service: which service, what exactly is sent, allow or not now.
 * Allow records a yes and the caller completes the request; not now (or Escape) records a no, and
 * the feature then shows `createDeclinedNotice`, which says nothing was sent and offers Allow in
 * place, so the student is never asked again unprompted.
 *
 * The panel lives in the host page's DOM, which the page's own scripts can reach. So Allow acts
 * only on an event the browser produced from real input (`event.isTrusted`); a click a page script
 * dispatched cannot say yes on a student's behalf. "Not now" needs no such check.
 *
 * Built with createElement and textContent throughout: the only page-derived text shown (the
 * word or passage being sent) never passes through markup.
 *
 * @module utils/consent-panel
 */

import { DESTINATIONS, recordConsent } from './consent.js';
import { attachAccessibleHandler } from './event-handlers.js';
import { trapFocus } from './focus-trap.js';
import { returnFocusAfterDialog } from './dialog-return-focus.js';
import { Z } from './z-index.js';

const STYLE_ID = 'assist-consent-styles';
const DETAIL_MAX_CHARS = 100;

/**
 * The panel has its own surface, so it follows the system's light or dark scheme and holds AA in
 * both. The notice sits inside another feature's surface, whose scheme it cannot know, so its text
 * inherits that surface's colour and its one button carries its own AA pair with a two-tone focus
 * ring that shows against light and dark alike. No fixed heights anywhere, so text spacing
 * (SC 1.4.12) can grow freely.
 */
const STYLES = `
.assist-consent-backdrop {
  position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.55); padding: 16px; box-sizing: border-box;
}
.assist-consent-backdrop .assist-consent-dialog {
  --assist-consent-bg: #ffffff; --assist-consent-text: #1a1a1a; --assist-consent-muted: #404040;
  --assist-consent-primary: #1a56db; --assist-consent-on-primary: #ffffff;
  --assist-consent-border: #595959; --assist-consent-focus: #1a56db;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
  font-size: 16px; line-height: 1.5; text-align: left;
  color: var(--assist-consent-text); background: var(--assist-consent-bg);
  border-radius: 12px; padding: 1.5em; width: min(30em, 100%); max-height: 100%;
  overflow-y: auto; box-sizing: border-box; box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
}
@media (prefers-color-scheme: dark) {
  .assist-consent-backdrop .assist-consent-dialog {
    --assist-consent-bg: #1f2328; --assist-consent-text: #f3f4f6; --assist-consent-muted: #d1d5db;
    --assist-consent-primary: #93c5fd; --assist-consent-on-primary: #111827;
    --assist-consent-border: #9ca3af; --assist-consent-focus: #93c5fd;
  }
}
.assist-consent-backdrop .assist-consent-title {
  margin: 0 0 0.75em; font-size: 1.25em; font-weight: 600; line-height: 1.4;
  color: var(--assist-consent-text);
}
.assist-consent-backdrop .assist-consent-dialog p { margin: 0 0 0.75em; color: var(--assist-consent-text); }
.assist-consent-backdrop .assist-consent-dialog p.assist-consent-muted { color: var(--assist-consent-muted); }
.assist-consent-backdrop .assist-consent-detail {
  display: block; margin-top: 0.25em; font-style: italic; overflow-wrap: anywhere;
}
.assist-consent-backdrop .assist-consent-actions,
.assist-consent-notice .assist-consent-actions {
  display: flex; flex-wrap: wrap; gap: 0.75em; margin-top: 1em;
}
.assist-consent-backdrop button.assist-consent-btn,
.assist-consent-notice button.assist-consent-btn {
  min-height: 44px; min-width: 44px; padding: 0.5em 1.25em; border-radius: 6px;
  font: inherit; font-weight: 600; line-height: 1.5; cursor: pointer; text-align: center;
}
.assist-consent-backdrop button.assist-consent-btn {
  border: 2px solid var(--assist-consent-border); background: transparent;
  color: var(--assist-consent-text);
}
.assist-consent-backdrop button.assist-consent-btn--primary {
  background: var(--assist-consent-primary); border-color: var(--assist-consent-primary);
  color: var(--assist-consent-on-primary);
}
.assist-consent-backdrop button.assist-consent-btn:focus-visible {
  outline: 3px solid var(--assist-consent-focus); outline-offset: 2px;
}
.assist-consent-notice { line-height: 1.5; text-align: left; color: inherit; }
.assist-consent-notice p { margin: 0 0 0.5em; color: inherit; }
.assist-consent-notice button.assist-consent-btn {
  border: 2px solid #1a56db; background: #1a56db; color: #ffffff;
}
.assist-consent-notice button.assist-consent-btn:focus-visible {
  outline: none; box-shadow: 0 0 0 2px #ffffff, 0 0 0 5px #1a56db;
}
`;

let idCounter = 0;

/** One open question per destination, so two lookups at once share a panel and an answer. */
const pending = new Map();

/**
 * Allow counts only for input the browser produced itself.
 * @param {Event} event
 * @returns {boolean}
 */
function isGenuineEvent(event) {
  return !!event && event.isTrusted === true;
}

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) {
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLES;
  (document.head || document.documentElement).appendChild(style);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function shorten(text) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  return flat.length > DETAIL_MAX_CHARS ? `${flat.slice(0, DETAIL_MAX_CHARS - 1)}…` : flat;
}

/**
 * The feature dialog still open under the panel, if any: the last modal dialog in the document
 * that is not hidden. (returnFocusAfterDialog does nothing once focus is somewhere, so the
 * selection after it is only a fallback.)
 * @returns {HTMLElement|null}
 */
function openDialogBeneath() {
  const open = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter(
    dialog => !dialog.closest('[hidden]')
  );
  return open.length ? open[open.length - 1] : null;
}

function makeButton(label, primary) {
  const node = element(
    'button',
    `assist-consent-btn${primary ? ' assist-consent-btn--primary' : ''}`,
    label
  );
  node.type = 'button';
  return node;
}

/**
 * Ask the student, once, whether a destination may be used.
 *
 * @param {string} destination - a key of DESTINATIONS
 * @param {Object} [options]
 * @param {string} [options.detail] - the exact thing that would be sent (the word, the passage),
 *   shown as text so the student sees precisely what leaves the device
 * @param {HTMLElement} [options.returnFocus] - where focus goes if closing leaves it nowhere
 * @param {(event: Event) => boolean} [options.acceptsEvent] - which events may say yes; real
 *   input only unless a test says otherwise
 * @returns {Promise<'granted'|'declined'>}
 */
export function askForConsent(destination, options = {}) {
  const description = DESTINATIONS[destination];
  if (!Object.hasOwn(DESTINATIONS, destination) || !description) {
    return Promise.resolve('declined');
  }
  if (pending.has(destination)) {
    return pending.get(destination);
  }

  const { detail, returnFocus, acceptsEvent = isGenuineEvent } = options;

  const answer = new Promise(resolve => {
    ensureStyles();
    const id = `assist-consent-${++idCounter}`;

    const backdrop = element('div', 'assist-consent-backdrop');
    backdrop.setAttribute('data-assist-consent-panel', destination);
    backdrop.style.zIndex = String(Z.MODAL);

    const dialog = element('div', 'assist-consent-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', `${id}-title`);
    dialog.setAttribute('aria-describedby', `${id}-body`);

    const title = element('h2', 'assist-consent-title', `Use ${description.service}?`);
    title.id = `${id}-title`;

    const body = element('div');
    body.id = `${id}-body`;
    body.appendChild(
      element(
        'p',
        '',
        `To ${description.action}, AssisT sends ${description.sends} to ${description.service}, a free online service.`
      )
    );
    if (typeof detail === 'string' && detail.trim()) {
      const what = element('p', '', 'This time that is:');
      const quoted = element('span', 'assist-consent-detail', `“${shorten(detail)}”`);
      quoted.setAttribute('data-assist-consent-detail', '');
      what.appendChild(quoted);
      body.appendChild(what);
    }
    body.appendChild(
      element(
        'p',
        'assist-consent-muted',
        'Nothing else is sent: not your name, not your account. You can change your mind later.'
      )
    );

    const actions = element('div', 'assist-consent-actions');
    const allow = makeButton('Allow', true);
    const notNow = makeButton('Not now', false);
    actions.append(allow, notNow);

    dialog.append(title, body, actions);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);

    let finished = false;
    const cleanups = [];

    async function finish(granted) {
      if (finished) {
        return;
      }
      finished = true;
      cleanups.forEach(cleanup => cleanup());
      release();
      backdrop.remove();
      // The request this panel gated usually belongs to a feature dialog that is still open (the
      // dictionary's "Looking up" box, the translation dialog) and goes on to show its answer
      // there. If going back to what had focus did not work (it was disabled, or gone), focus
      // belongs in that dialog, not out on the page behind it; the selection is only the place
      // to go when nothing is left open.
      returnFocusAfterDialog(openDialogBeneath());
      returnFocusAfterDialog(returnFocus);
      pending.delete(destination);
      try {
        await recordConsent(destination, granted);
      } catch (error) {
        console.error('[AssisT] Could not record the answer:', error);
      }
      resolve(granted ? 'granted' : 'declined');
    }

    cleanups.push(
      attachAccessibleHandler(allow, `Consent Allow (${destination})`, event => {
        if (acceptsEvent(event)) {
          finish(true);
        }
      }),
      attachAccessibleHandler(notNow, `Consent Not Now (${destination})`, () => finish(false))
    );

    const release = trapFocus(dialog, {
      onEscape: () => finish(false),
      initialFocus: notNow,
    });
  });

  pending.set(destination, answer);
  return answer;
}

/**
 * The message a feature shows after a "not now": what did not happen, why, and a way to allow it
 * without going anywhere else.
 *
 * @param {string} destination - a key of DESTINATIONS
 * @param {Object} options
 * @param {Function} options.onAllowed - runs after the yes is recorded; the feature retries here
 * @param {(event: Event) => boolean} [options.acceptsEvent] - as for askForConsent
 * @returns {HTMLElement}
 */
export function createDeclinedNotice(destination, { onAllowed, acceptsEvent = isGenuineEvent }) {
  ensureStyles();
  const description = DESTINATIONS[destination];
  const notice = element('div', 'assist-consent-notice');
  notice.setAttribute('data-assist-consent-notice', destination);
  notice.appendChild(
    element(
      'p',
      '',
      `Nothing was sent. You chose not to use ${description.service} to ${description.action}.`
    )
  );
  const actions = element('div', 'assist-consent-actions');
  const allow = makeButton(`Allow ${description.service}`, true);
  actions.appendChild(allow);
  notice.appendChild(actions);

  let busy = false;
  attachAccessibleHandler(allow, `Consent Allow From Notice (${destination})`, async event => {
    if (busy || !acceptsEvent(event)) {
      return;
    }
    busy = true;
    try {
      await recordConsent(destination, true);
    } catch (error) {
      console.error('[AssisT] Could not record the answer:', error);
      busy = false;
      return;
    }
    onAllowed();
  });

  return notice;
}
