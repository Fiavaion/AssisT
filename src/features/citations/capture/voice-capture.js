/**
 * Voice capture while reading.
 *
 * The AssisT-unique capture mode: the user, mid-reading (using the existing TTS/STT stack), says
 * a trigger phrase and the passage they are pointing at (selection, or the paragraph holding the
 * caret or focus) + page URL are snapshotted as a draft citation — no tab switching, no typing. This module is only the trigger grammar + draft snapshot; it consumes
 * the STT controller's `onResult(processedText, finalTranscript)` callback and does NOT touch the
 * STT engine. Wiring it to the live controller (and suppressing the command text from insertion)
 * is M6.
 */

import { pushDraft } from './draft-buffer.js';

/** Default trigger phrases. */
export const DEFAULT_TRIGGERS = Object.freeze([
  /\bcite this\b/i,
  /\bcapture source\b/i,
  /\bsave citation\b/i,
]);

/** Minimum gap between two voice captures, to swallow STT repeat-fires. */
const DEBOUNCE_MS = 1500;

/**
 * True when text contains a trigger phrase.
 * @param {string} text
 * @param {RegExp[]} [triggers]
 * @returns {boolean}
 */
export function matchesTrigger(text, triggers = DEFAULT_TRIGGERS) {
  const value = String(text || '');
  return triggers.some(re => re.test(value));
}

/**
 * Create a voice-capture handler.
 * @param {{triggers?: RegExp[], getContext?: () => (Promise<Object>|Object)}} [opts]
 *   getContext returns `{ url, title, paragraph }` for the current reading position. Without it,
 *   the page is read: the selection, else the caret's paragraph, else focused page content.
 *   Every draft carries `passageMissing: true` when no passage could be captured, so the
 *   wizard can say so rather than show an empty quote as if one had been taken.
 * @returns {{ handleResult: (processedText: string, finalTranscript?: string) => Promise<Object|null> }}
 */
export function createVoiceCapture(opts = {}) {
  const triggers = opts.triggers || DEFAULT_TRIGGERS;
  const resolveContext = typeof opts.getContext === 'function' ? opts.getContext : defaultContext;
  let lastFire = 0;

  return {
    /**
     * Consume one STT final result. Pushes a draft and returns it on a trigger match; otherwise
     * returns null. Debounced so a repeated final transcript fires once.
     */
    async handleResult(processedText) {
      if (!matchesTrigger(processedText, triggers)) {
        return null;
      }
      const now = Date.now();
      if (now - lastFire < DEBOUNCE_MS) {
        return null;
      }
      lastFire = now;

      const ctx = (await resolveContext()) || {};
      const paragraph = ctx.paragraph || '';
      return pushDraft({
        source: 'voice',
        url: ctx.url || '',
        title: ctx.title || '',
        paragraph,
        quotedText: paragraph,
        passageMissing: !paragraph,
        trigger: String(processedText || '').trim(),
      });
    },
  };
}

/** Elements that bound a "paragraph" when widening a caret or focus to its surrounding text. */
const BLOCK_SELECTOR =
  'p, li, blockquote, dd, dt, td, th, h1, h2, h3, h4, h5, h6, figcaption, caption, pre, ' +
  'summary, div, section, article, main, aside';

/** The field a student dictates into, which is their own writing, never the source. */
const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';

/** AssisT's own controls (capture bar, mic button, panels), whose labels are not page text. */
const OWN_UI_SELECTOR = '[id^="assist-"], [class^="assist-"], [class*=" assist-"]';

/** @param {Node|null} node @returns {Element|null} the node itself, or a text node's parent */
function elementOf(node) {
  if (!node) {
    return null;
  }
  return node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
}

/** True when the element is page content the student is reading, not a field or AssisT UI. */
function isReadablePageContent(el) {
  return Boolean(
    el &&
      el !== document.body &&
      el !== document.documentElement &&
      !el.closest(EDITABLE_SELECTOR) &&
      !el.closest(OWN_UI_SELECTOR)
  );
}

/** Text content only (never markup), with runs of whitespace collapsed. */
function plainText(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The text of the nearest paragraph-like block around `el`. */
function paragraphAround(el) {
  const block = el.closest(BLOCK_SELECTOR);
  const scope = block && block !== document.body ? block : el;
  return plainText(scope.textContent);
}

/**
 * The passage the student is pointing at: their selection, else the paragraph holding the caret,
 * else the paragraph around focused page content. Their own editable field and AssisT's controls
 * are never read. Returns '' when there is nothing to capture.
 * @returns {string}
 */
function readPassage() {
  const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
  if (selection && selection.rangeCount > 0) {
    const anchor = elementOf(selection.anchorNode);
    if (isReadablePageContent(anchor)) {
      const selected = plainText(selection.toString());
      if (selected) {
        return selected;
      }
      if (selection.isCollapsed) {
        return paragraphAround(anchor);
      }
    }
  }
  const focused = document.activeElement;
  return isReadablePageContent(focused) ? paragraphAround(focused) : '';
}

function defaultContext() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { url: '', title: '', paragraph: '' };
  }
  return {
    url: (window.location && window.location.href) || '',
    title: document.title || '',
    paragraph: readPassage(),
  };
}

export default { DEFAULT_TRIGGERS, matchesTrigger, createVoiceCapture };
