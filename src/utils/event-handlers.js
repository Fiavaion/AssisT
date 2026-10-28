/**
 * Event Handler Utilities
 *
 * Provides robust event handling patterns to prevent race conditions
 * with document-level mousedown listeners.
 *
 * Activation is on the UP-event (`click`), as WCAG 2.2 SC 2.5.2 (Pointer Cancellation)
 * requires: a press that slides off the control before release fires no click on it, so the
 * student can abort. The `mousedown` is still bound, but only to swallow the press:
 * - preventDefault() so the press neither steals focus nor starts a text selection
 * - stopPropagation() so a document-level mousedown listener (an outside-press handler that
 *   hides a panel) never sees a press inside the control and cannot remove it before the
 *   click arrives. That race is the reason these helpers exist.
 * - Provide visual feedback for accessibility
 * - Include error handling and debug logging
 *
 * Inline text living in a host page (annotation highlights, for example) is the exception:
 * preventDefault() on mousedown cancels text selection, so a student can no longer select
 * or copy their own highlighted words. Those call sites pass `allowTextSelection: true`,
 * which leaves mousedown alone entirely — see attachInteractiveHandler below.
 *
 * @module utils/event-handlers
 */

// Configuration options
const DEFAULT_CONFIG = {
  enableVisualFeedback: true,
  feedbackScale: 1.05,
  enableLogging: true,
  logPrefix: '[EventHandler]',
  // Opt-out for inline text: activate on click, never preventDefault, and stand down
  // while the student has text selected. Default OFF — every other caller is unaffected.
  allowTextSelection: false,
};

/**
 * True when the user currently has a non-collapsed selection touching this element.
 *
 * A drag-select that ends inside the element still fires a click afterwards, and the
 * selection is still live at that moment (browsers only collapse it on the NEXT
 * mousedown). So reading the selection during the click is the authoritative way to
 * tell "finished selecting text" from "clicked the element".
 *
 * Exported so a feature that mirrors this guard in its own UI (the annotation delete cue)
 * asks the same question the activation path does, rather than keeping a second copy that
 * can drift and start promising a delete that will not happen.
 *
 * @param {HTMLElement} element - Element being activated
 * @returns {boolean} True if a selection intersects the element
 */
/**
 * Whether a keystroke is a particular letter, whatever the layout put on that key.
 *
 * `event.key` is the CHARACTER the layout produced, and with Alt held that is often not a letter at
 * all: on macOS Option+M produces µ, Option+R produces ® and Option+Shift+F produces Ï. Matching on
 * `event.key` alone, which is what every Alt shortcut here did, left them dead for every Mac student.
 * So the physical key is asked as well — `event.code` is the position, independent of the layout.
 *
 * One spelling, in one place, because three copies of it is three chances to fix two of them.
 *
 * @param {KeyboardEvent} event
 * @param {string} code - the physical key, e.g. 'KeyM'.
 * @param {string} letter - the lower-case letter it carries on a Latin layout, e.g. 'm'.
 * @returns {boolean}
 */
export function isChord(event, code, letter) {
  return event.key.toLowerCase() === letter || event.code === code;
}

export function hasSelectionOver(element) {
  try {
    const view = element.ownerDocument?.defaultView;
    const selection = view?.getSelection?.();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      return false;
    }

    for (let i = 0; i < selection.rangeCount; i++) {
      const range = selection.getRangeAt(i);
      if (range.collapsed) {
        continue;
      }
      if (typeof range.intersectsNode === 'function') {
        if (range.intersectsNode(element)) {
          return true;
        }
      } else if (element.contains(range.commonAncestorContainer)) {
        return true;
      }
    }
    return false;
  } catch {
    // A host page can hand us a detached or cross-document node; never block activation
    // because the selection could not be read.
    return false;
  }
}

/**
 * The control the pointer last activated through these helpers, until anything else happens.
 *
 * A mousedown that calls preventDefault() never moves the focus, so a dialog opened from a button
 * wired here finds <body> focused and has nothing to hand the focus back to when it closes
 * (SC 2.4.3). The focus trap asks for this element instead. The next pointer press, keystroke or
 * focus change anywhere in the document wipes it, so it only ever names the press that is
 * happening now, never an old one.
 * @type {HTMLElement|null}
 */
let pointerActivated = null;
const watchedDocuments = new WeakSet();

function forgetPointerActivation() {
  pointerActivated = null;
}

function rememberPointerActivation(element) {
  const doc = element.ownerDocument;
  if (doc && !watchedDocuments.has(doc)) {
    watchedDocuments.add(doc);
    // Capture phase, so a new press clears the old one before the pressed control records itself.
    for (const type of ['mousedown', 'keydown', 'focusin']) {
      doc.addEventListener(type, forgetPointerActivation, true);
    }
  }
  pointerActivated = element;
}

/**
 * The control being pressed with the pointer right now, if it is still on the page.
 * @returns {HTMLElement|null}
 */
export function pointerActivatedElement() {
  return pointerActivated && pointerActivated.isConnected ? pointerActivated : null;
}

/**
 * Attaches a robust interactive handler to an element.
 * Activates on `click` (the up-event, SC 2.5.2). A `mousedown` listener swallows the press
 * (preventDefault + stopPropagation) to win the race against document-level listeners, unless
 * the element is selectable text (see options.allowTextSelection).
 *
 * This helper binds no key listener of its own. A native <button> still activates from the
 * keyboard because the browser turns Enter and Space into a `click`; a non-button element
 * needs attachAccessibleHandler to be keyboard-operable.
 *
 * @param {HTMLElement} element - Target element
 * @param {string} label - Debug label for logging
 * @param {Function} handler - Handler function (receives event)
 * @param {Object} options - Configuration options
 * @param {boolean} [options.allowTextSelection=false] - For inline text in a host page.
 *   Leaves mousedown alone and never calls preventDefault(), so the student can still
 *   select and copy the text; a click that merely ends a drag-select is ignored so the
 *   selection survives.
 * @returns {Function} Cleanup function to remove handlers
 *
 * @example
 * import { attachInteractiveHandler } from '../utils/event-handlers.js';
 *
 * const cleanup = attachInteractiveHandler(
 *   button,
 *   'Play Button',
 *   () => togglePlayback()
 * );
 *
 * // Later, to remove handlers:
 * cleanup();
 */
export function attachInteractiveHandler(element, label, handler, options = {}) {
  const config = { ...DEFAULT_CONFIG, ...options };

  if (!element) {
    if (config.enableLogging) {
      console.warn(`${config.logPrefix} Element not found for: ${label}`);
    }
    return () => {};
  }

  const activationHandler = e => {
    // A click that merely finished a drag-select is not an activation.
    if (config.allowTextSelection && hasSelectionOver(element)) {
      return;
    }

    if (config.enableLogging) {
      console.log(`${config.logPrefix} ${label} triggered`);
    }

    e.stopPropagation();
    rememberPointerActivation(element);

    try {
      handler(e);
    } catch (error) {
      console.error(`${config.logPrefix} ${label} error:`, error);
    }
  };

  // Swallow the press so the control keeps its place until the click lands. preventDefault()
  // is what cancels text selection, so selectable text binds nothing here.
  const pressHandler = e => {
    e.preventDefault();
    e.stopPropagation();
  };

  // addEventListener rather than an on* property, so we don't clobber handlers set by
  // Canvas/Moodle on the same element.
  if (!config.allowTextSelection) {
    element.addEventListener('mousedown', pressHandler);
  }
  element.addEventListener('click', activationHandler);

  // Visual feedback for accessibility
  let mouseenterHandler = null;
  let mouseleaveHandler = null;
  if (config.enableVisualFeedback) {
    const originalTransform = element.style.transform || '';

    mouseenterHandler = () => {
      element.style.transform = `scale(${config.feedbackScale})`;
      element.style.cursor = 'pointer';
    };
    mouseleaveHandler = () => {
      element.style.transform = originalTransform;
    };

    element.addEventListener('mouseenter', mouseenterHandler);
    element.addEventListener('mouseleave', mouseleaveHandler);
  }

  // Return cleanup function
  return () => {
    element.removeEventListener('mousedown', pressHandler);
    element.removeEventListener('click', activationHandler);
    if (mouseenterHandler) {
      element.removeEventListener('mouseenter', mouseenterHandler);
    }
    if (mouseleaveHandler) {
      element.removeEventListener('mouseleave', mouseleaveHandler);
    }
  };
}

/**
 * Attaches handler without visual feedback (for subtle UI elements)
 *
 * @param {HTMLElement} element - Target element
 * @param {string} label - Debug label
 * @param {Function} handler - Handler function
 * @returns {Function} Cleanup function
 *
 * @example
 * // For elements where scale transform would look odd
 * attachQuietHandler(closeIcon, 'Close Icon', () => closeModal());
 */
export function attachQuietHandler(element, label, handler) {
  return attachInteractiveHandler(element, label, handler, {
    enableVisualFeedback: false,
  });
}

/**
 * Dismiss a modal when the student presses and releases on its backdrop.
 *
 * Closing on the press alone fails SC 2.5.2 (Pointer Cancellation): a student who presses on the
 * backdrop by mistake cannot slide off to cancel. Here the press and the release must both land on
 * the backdrop itself, so sliding into the dialog cancels, and a text selection dragged out of the
 * dialog onto the backdrop never closes it. Nothing is prevented, so text inside the dialog stays
 * selectable, and no key is bound: Escape belongs to the dialog's focus trap.
 *
 * @param {HTMLElement} backdrop - the element behind the dialog
 * @param {Function} onDismiss - runs once per completed press on the backdrop
 * @returns {Function} cleanup that removes the listeners
 *
 * @example
 * const stopDismiss = attachBackdropDismiss(overlay, close);
 */
export function attachBackdropDismiss(backdrop, onDismiss) {
  let pressedOnBackdrop = false;
  let releasedOnBackdrop = false;

  const onDown = event => {
    pressedOnBackdrop = event.target === backdrop;
    releasedOnBackdrop = false;
  };
  const onUp = event => {
    releasedOnBackdrop = event.target === backdrop;
  };
  const onClick = event => {
    const completed = pressedOnBackdrop && releasedOnBackdrop && event.target === backdrop;
    pressedOnBackdrop = false;
    releasedOnBackdrop = false;
    if (completed) {
      onDismiss(event);
    }
  };

  backdrop.addEventListener('mousedown', onDown);
  backdrop.addEventListener('mouseup', onUp);
  backdrop.addEventListener('click', onClick);

  return () => {
    backdrop.removeEventListener('mousedown', onDown);
    backdrop.removeEventListener('mouseup', onUp);
    backdrop.removeEventListener('click', onClick);
  };
}

/**
 * Batch attaches handlers to multiple elements
 *
 * @param {Array<{element: HTMLElement, label: string, handler: Function}>} handlers
 * @param {Object} options - Shared configuration, forwarded to every handler
 *   (including allowTextSelection)
 * @returns {Function} Cleanup function for all handlers
 *
 * @example
 * const cleanup = attachHandlerBatch([
 *   { element: playBtn, label: 'Play', handler: play },
 *   { element: pauseBtn, label: 'Pause', handler: pause },
 *   { element: stopBtn, label: 'Stop', handler: stop }
 * ]);
 */
export function attachHandlerBatch(handlers, options = {}) {
  const cleanups = handlers.map(({ element, label, handler }) =>
    attachInteractiveHandler(element, label, handler, options)
  );

  return () => cleanups.forEach(cleanup => cleanup());
}

/**
 * Delegated handler for dynamically created elements, operable by keyboard (SC 2.1.1).
 *
 * Delegation here listens for `click` plus Enter/Space `keydown` on the container and
 * resolves the target with closest(). It binds no `mousedown` swallow, unlike the
 * single-element helpers above, so a document-level mousedown listener still sees presses
 * inside the container. Enter and Space on a native <button> fire `click`, and a
 * programmatic `.click()` fires `click` too, so a mousedown-only delegate was dead to every
 * keyboard-only student — which is exactly how the citation manager's Copy and Open buttons
 * shipped unreachable.
 *
 * The keydown path always calls preventDefault(), which is what stops the browser
 * synthesising the follow-up click on a native button — the handler runs once per
 * activation, whether it came from the mouse or the keyboard.
 *
 * Pass a selector list (`'.btn, .card'`) when nested targets overlap: closest() returns
 * the NEAREST match, so a hit on an inner button resolves to the button and not to the
 * card around it. Two separate delegates on one container would both fire instead.
 *
 * @param {HTMLElement} container - Parent container
 * @param {string} selector - CSS selector (or selector list) for target elements
 * @param {string} label - Debug label
 * @param {Function} handler - Handler function (receives event and matched element)
 * @returns {Function} Cleanup function
 *
 * @example
 * const cleanup = attachAccessibleDelegatedHandler(
 *   list,
 *   '.row-action, .row',
 *   'Result Row',
 *   (e, target) => activate(target)
 * );
 */
export function attachAccessibleDelegatedHandler(container, selector, label, handler) {
  if (!container) {
    console.warn(`[EventHandler] Container not found for delegated: ${label}`);
    return () => {};
  }

  const activate = (e, target) => {
    console.log(`[EventHandler] ${label} delegated to:`, target);
    e.preventDefault();
    e.stopPropagation();

    try {
      handler(e, target);
    } catch (error) {
      console.error(`[EventHandler] ${label} error:`, error);
    }
  };

  const matchedTarget = e => {
    const target = e.target?.closest?.(selector);
    return target && container.contains(target) ? target : null;
  };

  const clickHandler = e => {
    const target = matchedTarget(e);
    if (target) {
      activate(e, target);
    }
  };

  const keydownHandler = e => {
    if (e.key !== 'Enter' && e.key !== ' ') {
      return;
    }
    const target = matchedTarget(e);
    if (target) {
      activate(e, target);
    }
  };

  container.addEventListener('click', clickHandler);
  container.addEventListener('keydown', keydownHandler);

  return () => {
    container.removeEventListener('click', clickHandler);
    container.removeEventListener('keydown', keydownHandler);
  };
}

/**
 * Attaches handler with keyboard support for accessibility: pointer activation on `click`
 * (as attachInteractiveHandler) plus Enter and Space. The keydown calls preventDefault(), so
 * a native <button> does not also fire a click and the handler runs once per key press.
 *
 * @param {HTMLElement} element - Target element
 * @param {string} label - Debug label
 * @param {Function} handler - Handler function
 * @param {Object} options - Configuration options, forwarded to attachInteractiveHandler
 *   (including allowTextSelection). Enter/Space activation is never selection-gated, so
 *   keyboard operability (SC 2.1.1) holds either way.
 * @returns {Function} Cleanup function
 *
 * @example
 * // For buttons that should respond to Enter and Space
 * attachAccessibleHandler(button, 'Submit Button', () => submitForm());
 */
export function attachAccessibleHandler(element, label, handler, options = {}) {
  const cleanup = attachInteractiveHandler(element, label, handler, options);

  if (!element) {
    return cleanup;
  }

  // Keyboard handler for Enter and Space
  const keydownHandler = e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      console.log(`[EventHandler] ${label} triggered (keyboard)`);

      try {
        handler(e);
      } catch (error) {
        console.error(`[EventHandler] ${label} error:`, error);
      }
    }
  };

  element.addEventListener('keydown', keydownHandler);

  // Return combined cleanup
  return () => {
    cleanup();
    element.removeEventListener('keydown', keydownHandler);
  };
}

export default {
  attachInteractiveHandler,
  attachQuietHandler,
  attachHandlerBatch,
  attachAccessibleDelegatedHandler,
  attachAccessibleHandler,
};
