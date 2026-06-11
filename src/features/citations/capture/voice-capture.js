/**
 * Voice capture while reading.
 *
 * The AssisT-unique capture mode: the user, mid-reading (using the existing TTS/STT stack), says
 * a trigger phrase and the current paragraph + page URL are snapshotted as a draft citation — no
 * tab switching, no typing. This module is only the trigger grammar + draft snapshot; it consumes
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
 *   getContext returns `{ url, title, paragraph }` for the current reading position.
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
      return pushDraft({
        source: 'voice',
        url: ctx.url || '',
        title: ctx.title || '',
        paragraph: ctx.paragraph || '',
        quotedText: ctx.paragraph || '',
        trigger: String(processedText || '').trim(),
      });
    },
  };
}

function defaultContext() {
  const url = (typeof window !== 'undefined' && window.location && window.location.href) || '';
  const title = (typeof document !== 'undefined' && document.title) || '';
  return { url, title, paragraph: '' };
}

export default { DEFAULT_TRIGGERS, matchesTrigger, createVoiceCapture };
