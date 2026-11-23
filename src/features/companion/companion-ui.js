/**
 * Companion UI kit — shared card/panel primitives and page detection for the companion features.
 *
 * Every companion surface builds on these so the WCAG behaviour (focus-visible, forced-colors,
 * reduced-motion, word+icon signalling, Z scale) is implemented once. Feature modules stay
 * presentation-thin and individually revertable.
 *
 * @module features/companion/companion-ui
 */

import { Z } from '../../utils/z-index.js';
import {
  CORNER,
  EDGE_INSET,
  SLOT_GAP,
  onRailChange,
  railExtent,
} from '../../utils/corner-slots.js';
import { attachAccessibleHandler } from '../../utils/event-handlers.js';
import { dockExtent } from './chip-dock.js';
import { isManifestHost } from '../../adapters/lms-registry.js';
import { detectLms } from '../../adapters/lms-detect.js';

const STYLE_ID = 'assist-companion-styles';

/**
 * Shortest a floating card is ever squeezed to, in px. Below this there is no room for a heading,
 * a sentence and the button that dismisses it, and a card too short to read is no better than one
 * off the edge of the screen.
 */
const MIN_FLOATING_CARD_HEIGHT = 120;

/** The stylesheet's cap on a floating card: min(70vh, 100vh - 2 insets, 560px). */
const FLOATING_CARD_MAX_VH = 70;
const FLOATING_CARD_MAX_PX = 560;
/** The stylesheet's cap on a compact card: max(120px, 25vh). */
const COMPACT_CARD_MAX_VH = 25;
/** Marks a card nobody asked for (the introduction, the study tip); see restackFloatingCards. */
const HINT_CLASS = 'assist-companion-card--hint';
/** Escape presses that have closed a card the student opened; a hint ignores those. */
const escapesAlreadyUsed = new WeakSet();

export function injectCompanionStyles() {
  if (document.getElementById(STYLE_ID)) {
    return;
  }
  // Follow the bottom rails: when a control below the cards appears or goes away, the cards move
  // with it instead of covering it or leaving a hole. A narrow viewport makes a card as wide as the
  // page, so the chip dock on the left counts as "below" too. Registering the same function twice
  // is a no-op, so this is safe on every re-injection.
  onRailChange(CORNER.BOTTOM_RIGHT, restackFloatingCards);
  onRailChange(CORNER.BOTTOM_LEFT, restackFloatingCards);
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .assist-companion-card {
      position: relative;
      box-sizing: border-box;
      margin: 12px 0;
      padding: 14px 16px;
      border: 1px solid #c9d4d2;
      border-radius: 10px;
      background: #f7faf9;
      color: #1f2933;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      font-size: 14px;
      line-height: 1.6;
      max-width: 720px;
    }
    /* A floating card scrolls inside its body, never as a whole: the header carries the close
       button, and a card whose own header scrolls out of reach is a card a student cannot shut. */
    .assist-companion-card--floating {
      position: fixed;
      right: ${EDGE_INSET}px;
      bottom: ${EDGE_INSET}px;
      width: min(360px, calc(100% - ${EDGE_INSET * 2}px));
      max-height: min(${FLOATING_CARD_MAX_VH}vh, calc(100vh - ${EDGE_INSET * 2}px), ${FLOATING_CARD_MAX_PX}px);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      margin: 0;
      box-shadow: 0 8px 28px rgba(31, 41, 51, 0.25);
      z-index: ${Z.CONTROLS};
    }
    /* The flex display above would otherwise outrank the browser's own rule for [hidden]. */
    .assist-companion-card[hidden] {
      display: none;
    }
    .assist-companion-card--floating .assist-companion-card__header {
      flex: 0 0 auto;
    }
    .assist-companion-card--floating .assist-companion-card__body {
      flex: 1 1 auto;
      min-height: 0;
      overflow: auto;
    }
    /* A first-run hint has to stay out of the way of the text it is talking about: short enough
       that it cannot cover the passage a student is reading, even on a 320px-wide screen. */
    .assist-companion-card--compact {
      width: min(300px, calc(100% - ${EDGE_INSET * 2}px));
      max-height: max(${MIN_FLOATING_CARD_HEIGHT}px, ${COMPACT_CARD_MAX_VH}vh);
      padding: 10px 12px;
      font-size: 13px;
      line-height: 1.5;
    }
    .assist-companion-card--compact .assist-companion-card__title {
      font-size: 14px;
    }
    /* Reading mode replaces the page, so a hint about the page has nothing to point at, and it
       would sit over the reading view's own Exit button at the top right. It returns, undismissed,
       when reading mode closes. AssisT's other tools stay on top of the reading view on purpose. */
    body:has(> #assist-reading-mode-overlay) .assist-companion-card--hint {
      display: none;
    }
    .assist-companion-card__header {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 8px;
    }
    .assist-companion-card__title {
      font-weight: 600;
      font-size: 15px;
      margin: 0;
      flex: 1;
    }
    .assist-companion-card__close {
      border: 1px solid #c9d4d2;
      background: #ffffff;
      color: #1f2933;
      border-radius: 6px;
      padding: 2px 9px;
      font-size: 14px;
      cursor: pointer;
    }
    .assist-companion-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border: 1px solid #4e6f78;
      background: #4e6f78;
      color: #ffffff;
      border-radius: 8px;
      padding: 6px 14px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      margin: 4px 8px 4px 0;
    }
    .assist-companion-btn--secondary {
      background: #ffffff;
      color: #33525b;
    }
    .assist-companion-btn:focus-visible,
    .assist-companion-card__close:focus-visible {
      outline: 3px solid #1f6feb;
      outline-offset: 2px;
    }
    .assist-companion-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      border-radius: 999px;
      padding: 2px 10px;
      font-size: 12px;
      font-weight: 600;
      border: 1px solid transparent;
    }
    .assist-companion-chip--calm { background: #e3efe6; color: #23513a; border-color: #b9d6c2; }
    .assist-companion-chip--info { background: #e4edf7; color: #234a72; border-color: #bcd2ea; }
    .assist-companion-chip--attention { background: #f7ecdc; color: #6b4a12; border-color: #e2cda4; }
    .assist-companion-status {
      margin-top: 8px;
      font-size: 13px;
    }
    @media (prefers-reduced-motion: no-preference) {
      .assist-companion-card--floating { animation: assist-companion-in 160ms ease-out; }
      @keyframes assist-companion-in {
        from { opacity: 0; transform: translateY(6px); }
        to { opacity: 1; transform: none; }
      }
    }
    @media (forced-colors: active) {
      .assist-companion-card, .assist-companion-btn, .assist-companion-chip,
      .assist-companion-card__close {
        border: 1px solid ButtonText;
        forced-color-adjust: auto;
      }
    }
  `;
  document.head.appendChild(style);
}

/**
 * Restack every floating companion card so simultaneously-open cards never cover each other
 * (SC 2.4.11 Focus Not Obscured): the first sits at the base offset, each further card above it.
 *
 * The cards are a lane rather than fixed slots - there can be any number of them, at any
 * height - but they use the same gap as every other floating control and start above
 * whatever else the bottom-right rail is carrying, which is the text statistics badge when
 * it is on screen (see src/utils/corner-slots.js).
 */
export function restackFloatingCards() {
  const floating = [...document.querySelectorAll('.assist-companion-card--floating')];
  // A first-run hint steps aside while a card the student opened is open, and returns when it
  // closes: the hints arrive first and would otherwise hold the lane, leaving the card that was
  // asked for the minimum height on top of them. Hidden is not dismissed - nothing is recorded.
  // It also waits while the page has a dialog of its own up. Such a dialog (Moodle's first-visit
  // tour) marks everything else in the body aria-hidden and takes the mark off when it closes; a
  // hint left on screen would sit over part of it, unheard.
  const isHint = card => card.classList.contains(HINT_CLASS);
  const askedFor = floating.filter(card => !isHint(card));
  for (const card of floating) {
    const hide =
      isHint(card) && (askedFor.length > 0 || card.getAttribute('aria-hidden') === 'true');
    if (card.hidden === hide) {
      continue;
    }
    if (hide && card.contains(document.activeElement)) {
      // Focus cannot stay in a card that is going: it goes to the newest card that was asked for.
      // Behind a page dialog there is none, and the page has taken focus into its dialog.
      askedFor[askedFor.length - 1]?.querySelector('.assist-companion-card__close')?.focus();
    }
    card.hidden = hide;
  }
  const cards = floating.filter(card => !card.hidden);
  // Clear both bottom corners: a card is a wide surface and on a narrow viewport it reaches the
  // left edge, where the chip dock is.
  let bottom = Math.max(railExtent(CORNER.BOTTOM_RIGHT), dockExtent());
  const viewportHeight = (typeof window !== 'undefined' && window.innerHeight) || 0;

  for (const card of cards) {
    const fit = fitFloatingCard(
      bottom,
      naturalCardHeight(card),
      viewportHeight,
      stylesheetCap(card, viewportHeight)
    );
    // Write only what changed: this runs from the card's own resize observer, and a write that
    // changes nothing would still be a style mutation for every other observer on the page.
    setStyleIfChanged(card, 'maxHeight', fit.maxHeight === null ? '' : `${fit.maxHeight}px`);
    setStyleIfChanged(card, 'bottom', `${fit.bottom}px`);
    // The stylesheet's own cap can make the card shorter than the fit allowed for.
    bottom = fit.bottom + Math.min(fit.height, card.offsetHeight || fit.height) + SLOT_GAP;
  }
}

/**
 * The height a card's content asks for, whether or not it is capped. Fitting on the capped height
 * would undo itself: a capped card always "fits", so the cap would come off, the card would grow
 * back, and the two would alternate. Only a body scrolls, so the hidden part of the content is
 * what each body holds beyond what it shows. A card can hold cards (the AssisT panel on a learning
 * site holds one per tab, and there the inner card's body is the one that scrolls), so every body
 * counts; a body that is not displayed measures zero.
 *
 * @param {HTMLElement} card
 * @returns {number} in px
 */
function naturalCardHeight(card) {
  let hidden = 0;
  for (const body of card.querySelectorAll('.assist-companion-card__body')) {
    hidden += Math.max(0, (body.scrollHeight || 0) - (body.clientHeight || 0));
  }
  return (card.offsetHeight || 0) + hidden;
}

/**
 * The max-height the stylesheet gives this card, in px. Computed from the same constants as the
 * stylesheet rather than read back, because the computed value would include our own inline cap.
 *
 * @param {HTMLElement} card
 * @param {number} viewportHeight
 * @returns {number}
 */
function stylesheetCap(card, viewportHeight) {
  if (card.classList.contains('assist-companion-card--compact')) {
    return Math.max(MIN_FLOATING_CARD_HEIGHT, (viewportHeight * COMPACT_CARD_MAX_VH) / 100);
  }
  return Math.min(
    (viewportHeight * FLOATING_CARD_MAX_VH) / 100,
    viewportHeight - EDGE_INSET * 2,
    FLOATING_CARD_MAX_PX
  );
}

function setStyleIfChanged(element, property, value) {
  if (element.style[property] !== value) {
    element.style[property] = value;
  }
}

/**
 * Where a floating card sits, and how tall it may be, so that all of it is on screen.
 *
 * A fixed card placed above the controls at the bottom of a small window runs off the TOP of the
 * screen, and nothing can scroll it back: overnight release testing at 640x400 found the first-run
 * study tip at y = -102 with its heading and its close button unreachable. So the card is capped to
 * the room actually left above whatever is below it - it scrolls inside its own body instead of
 * growing - and if it is still too tall for the room, it comes down the screen rather than off it.
 *
 * Pure, because the case that matters is the one jsdom cannot produce: real heights in a real
 * window.
 *
 * @param {number} base - offset from the bottom edge the card would like, in px
 * @param {number} cardHeight - the card's measured height, in px
 * @param {number} viewportHeight - in px; 0 when nothing can be measured
 * @param {number} [stylesheetMax=Infinity] - the stylesheet's own max-height for this card, in px.
 *   The fit never writes a cap above it: an inline max-height overrides the stylesheet, so a cap
 *   taken from the room alone would let a long card grow to nearly the whole window.
 * @returns {{bottom: number, height: number, maxHeight: number|null}} where to put it, the height
 *   it will end up with, and the cap to apply (null to leave the stylesheet's own cap alone)
 */
export function fitFloatingCard(base, cardHeight, viewportHeight, stylesheetMax = Infinity) {
  if (!viewportHeight) {
    return { bottom: base, height: Math.min(cardHeight, stylesheetMax), maxHeight: null };
  }
  const room = Math.max(MIN_FLOATING_CARD_HEIGHT, viewportHeight - base - EDGE_INSET);
  const height = Math.min(cardHeight, room, stylesheetMax);
  const highest = Math.max(EDGE_INSET, viewportHeight - height - EDGE_INSET);
  return {
    bottom: Math.min(base, highest),
    height,
    maxHeight: cardHeight > room && room < stylesheetMax ? room : null,
  };
}

/**
 * The control a press just activated, for the instant the press is being handled. The shared button
 * helper swallows mousedown, so a chip pressed with the mouse never takes focus and
 * document.activeElement cannot say what opened a card. The click that follows can, and it is
 * handled synchronously, so the control is kept for one task and then forgotten: a card opened
 * later by something else (a voice command, the popup) must not return focus to an old press.
 */
let recentActivator = null;
let activatorTimer = null;

if (typeof document !== 'undefined') {
  document.addEventListener(
    'click',
    event => {
      const control = event.target?.closest?.(
        'button, a[href], summary, [role="button"], input, select, textarea'
      );
      recentActivator = control || null;
      clearTimeout(activatorTimer);
      activatorTimer = setTimeout(() => {
        recentActivator = null;
      }, 0);
    },
    true
  );
}

const isUsableFocusTarget = el =>
  Boolean(el) && el.isConnected && el !== document.body && typeof el.focus === 'function';

/**
 * Each open card's listeners and observers, keyed by its root. A card replaced by one with the same
 * id is not closed (its onClose and focus return belong to a close the student made), but what it
 * was listening with goes with it.
 * @type {WeakMap<HTMLElement, () => void>}
 */
const cardReleases = new WeakMap();

/**
 * Build a companion card. Word+icon in the title (never colour alone); the close button is
 * keyboard-accessible and returns focus to the control that opened the card: the one just pressed,
 * or else the element focused before the card appeared.
 *
 * @param {Object} opts
 * @param {string} opts.id - Unique DOM id; an existing card with the same id is replaced
 * @param {string} opts.title - Visible title (include the icon in the string)
 * @param {boolean} [opts.floating=false] - Fixed-position bottom-right instead of in-flow
 * @param {boolean} [opts.compact=false] - Narrow, short card for a hint rather than a panel
 * @param {boolean} [opts.hint=false] - A floating card the student did not ask for: it is hidden
 *   while a floating card they opened is open, and comes back, unanswered, when that one closes
 * @param {boolean} [opts.escapeCloses=false] - Escape closes the card as well as the close button
 * @param {(state: {hadFocus: boolean}) => (HTMLElement|null|undefined)} [opts.focusOnClose] -
 *   Chooses where focus goes when the card closes, in place of the opener: given whether focus was
 *   inside the card, it returns an element to focus, or null to leave focus to the browser
 * @param {() => void} [opts.onClose]
 * @returns {{root: HTMLElement, body: HTMLElement, close: () => void}}
 */
export function createCompanionCard({
  id,
  title,
  floating = false,
  compact = false,
  hint = false,
  escapeCloses = false,
  focusOnClose,
  onClose,
}) {
  injectCompanionStyles();
  const replaced = document.getElementById(id);
  if (replaced) {
    cardReleases.get(replaced)?.();
    replaced.remove();
  }

  const previousFocus = document.activeElement;
  const opener = recentActivator;
  const root = document.createElement('section');
  root.id = id;
  root.className =
    'assist-companion-card' +
    (floating ? ' assist-companion-card--floating' : '') +
    (compact ? ' assist-companion-card--compact' : '') +
    (hint ? ` ${HINT_CLASS}` : '');
  root.setAttribute('aria-label', title);

  const header = document.createElement('div');
  header.className = 'assist-companion-card__header';

  const heading = document.createElement('p');
  heading.className = 'assist-companion-card__title';
  heading.textContent = title;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'assist-companion-card__close';
  closeBtn.textContent = '✕';
  closeBtn.setAttribute('aria-label', `Close ${title}`);

  const body = document.createElement('div');
  body.className = 'assist-companion-card__body';

  const onKeydown = event => {
    // An Escape that closes a card the student opened was meant for that card. A hint that had
    // stepped aside is not dismissed by it, whether it is still hidden when this runs or was
    // brought back a moment ago by that card closing.
    if (event.key !== 'Escape' || root.hidden || (hint && escapesAlreadyUsed.has(event))) {
      return;
    }
    if (!hint) {
      escapesAlreadyUsed.add(event);
    }
    close();
  };

  // A floating card is fitted when it opens, but its content can grow afterwards (a list loads, a
  // transcript runs on, the student widens the text spacing) and take it off the top of the screen.
  // Refit whenever its size changes; the fit settles because it reads the content's natural height
  // and writes nothing when that has not changed.
  const resizeObserver =
    floating && typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          if (!root.isConnected) {
            resizeObserver.disconnect();
            return;
          }
          // Next frame, so the writes do not land inside the observer's own delivery.
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(restackFloatingCards);
          } else {
            restackFloatingCards();
          }
        })
      : null;
  resizeObserver?.observe(root);

  // The page marks and unmarks a hint as hidden without telling anyone (see restackFloatingCards).
  const pageMarkObserver =
    hint && floating && typeof MutationObserver === 'function'
      ? new MutationObserver(restackFloatingCards)
      : null;
  pageMarkObserver?.observe(root, { attributes: true, attributeFilter: ['aria-hidden'] });

  const release = () => {
    if (escapeCloses) {
      document.removeEventListener('keydown', onKeydown);
    }
    resizeObserver?.disconnect();
    pageMarkObserver?.disconnect();
  };
  cardReleases.set(root, release);

  const close = () => {
    release();
    const hadFocus = root.contains(document.activeElement);
    root.remove();
    if (floating) {
      restackFloatingCards();
    }
    const target = focusOnClose
      ? focusOnClose({ hadFocus })
      : [opener, previousFocus].find(isUsableFocusTarget);
    target?.focus?.();
    if (onClose) {
      onClose();
    }
  };
  attachAccessibleHandler(closeBtn, `Close ${title}`, close);
  if (escapeCloses) {
    document.addEventListener('keydown', onKeydown);
  }

  header.appendChild(heading);
  header.appendChild(closeBtn);
  root.appendChild(header);
  root.appendChild(body);

  if (floating && typeof requestAnimationFrame === 'function') {
    // Callers append the card right after creating it; restack once it is in the DOM.
    requestAnimationFrame(restackFloatingCards);
  }

  return { root, body, close };
}

/**
 * A companion action button (accessible handler attached).
 * @param {string} label - Visible text (include icon in the string)
 * @param {() => void} handler
 * @param {{secondary?: boolean}} [opts]
 * @returns {HTMLButtonElement}
 */
export function companionButton(label, handler, opts = {}) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `assist-companion-btn${opts.secondary ? ' assist-companion-btn--secondary' : ''}`;
  btn.textContent = label;
  attachAccessibleHandler(btn, label, handler);
  return btn;
}

/**
 * Put one button where another is (Read aloud and Stop), at least as wide, so the buttons after
 * it never move under the pointer that just pressed it. Focus follows if the old one had it.
 * @param {HTMLElement|null} from - the button on the card now
 * @param {HTMLElement|null} to - the button to show in its place
 */
export function swapButton(from, to) {
  if (!from?.isConnected || !to || from === to) {
    return;
  }
  const hadFocus = from.contains(document.activeElement);
  to.style.minWidth = `${from.offsetWidth}px`;
  from.replaceWith(to);
  if (hadFocus) {
    to.focus();
  }
}

/**
 * A polite live region inside a card for status updates.
 * @param {HTMLElement} parent
 * @returns {HTMLElement}
 */
export function companionStatusRegion(parent) {
  const region = document.createElement('p');
  region.className = 'assist-companion-status';
  region.setAttribute('role', 'status');
  region.setAttribute('aria-live', 'polite');
  parent.appendChild(region);
  return region;
}

/** Run `callback` on the next frame, or on the next task where the page has no frames. */
export function nextFrame(callback) {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(callback);
  } else {
    setTimeout(callback, 0);
  }
}

// ---- Page detection ----

/**
 * A learning site: a host the manifest injects into by default (the LMS registry, Google Docs
 * included), or a college's own Canvas or Moodle, known by its page markers, that the student added
 * from the popup. The looser signs detectLms accepts for other platforms (a path, one element) are
 * enough to offer a card, not to start the study tools or a writing history on a page.
 */
export const isLmsHost = () =>
  isManifestHost(location.hostname) || ['canvas', 'moodle'].includes(detectLms());
