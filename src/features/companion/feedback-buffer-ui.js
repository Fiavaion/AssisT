/**
 * Feedback buffer — rejection-sensitivity-aware feedback viewing.
 *
 * Canvas shows instructor comments the instant a grades/submission page loads, which can feel
 * like an ambush to a student with rejection sensitivity. This module visually covers each
 * instructor comment on load; the student chooses WHEN to open one (or has it read aloud without
 * looking, since hearing feedback first feels easier for some students than seeing it). The cover/
 * reveal/listen behaviour is fully deterministic and works with AI off; the optional AI "gentle
 * summary" button is purely additive and degrades to a friendly message on failure.
 *
 * @module features/companion/feedback-buffer-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import {
  isCanvasGradesPage,
  createCompanionCard,
  companionButton,
  companionStatusRegion,
} from './companion-ui.js';
import { getAIMode, generateWithAI } from '../shared/ai-feature-client.js';

const CARD_ID = 'assist-companion-feedback';
const STYLE_ID = 'assist-feedback-buffer-styles';
const WRAPPER_CLASS = 'assist-feedback-wrapper';
const COVERED_CLASS = 'assist-feedback-covered';
const OVERLAY_CLASS = 'assist-feedback-overlay';

const COMMENT_SELECTORS = [
  '.submission_comment',
  '.comment_content',
  '[data-testid="comment"]',
  '.submission-details-comments .comment',
];

const MAX_COMMENTS = 20;
const MAX_SUMMARY_CHARS = 4000;

/** @type {{wrapper: HTMLElement, original: Element, overlay: HTMLElement, reveal: () => void}[]} */
let coveredComments = [];

function injectFeedbackStyles() {
  if (document.getElementById(STYLE_ID)) {
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .${WRAPPER_CLASS} {
      position: relative;
    }
    .${COVERED_CLASS} {
      filter: blur(6px);
      pointer-events: none;
    }
    .${OVERLAY_CLASS} {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 10px;
      text-align: center;
      background: rgba(247, 250, 249, 0.92);
      border: 1px dashed #c9d4d2;
      border-radius: 8px;
      font-size: 13px;
    }
    @media (forced-colors: active) {
      .${OVERLAY_CLASS} {
        border: 1px solid ButtonText;
        forced-color-adjust: auto;
      }
    }
  `;
  document.head.appendChild(style);
}

/**
 * Find instructor comment containers defensively (several Canvas skins use different markup),
 * deduplicated across overlapping selectors and capped so a huge feedback thread can't blur the
 * whole page into an unusable wall of overlays.
 * @returns {Element[]}
 */
function findCommentContainers() {
  const seen = new Set();
  const found = [];
  for (const selector of COMMENT_SELECTORS) {
    document.querySelectorAll(selector).forEach(el => {
      if (!seen.has(el)) {
        seen.add(el);
        found.push(el);
      }
    });
  }
  return found.slice(0, MAX_COMMENTS);
}

/**
 * Speak text aloud without visually revealing anything. Fails silently — Show feedback remains
 * available regardless of speechSynthesis support.
 * @param {string} text
 */
function speakComment(text) {
  try {
    if (!text || !window.speechSynthesis || typeof SpeechSynthesisUtterance !== 'function') {
      return;
    }
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  } catch {
    // speechSynthesis unavailable in this environment — visual reveal still works.
  }
}

/**
 * Wrap one comment container, blur + aria-hide the original, and place a reveal/listen overlay
 * notice inside the wrapper.
 * @param {Element} original
 * @returns {{wrapper: HTMLElement, original: Element, overlay: HTMLElement, reveal: () => void}}
 */
function coverComment(original) {
  const wrapper = document.createElement('div');
  wrapper.className = WRAPPER_CLASS;
  original.parentNode.insertBefore(wrapper, original);
  wrapper.appendChild(original);

  original.classList.add(COVERED_CLASS);
  original.setAttribute('aria-hidden', 'true');

  const overlay = document.createElement('div');
  overlay.className = OVERLAY_CLASS;

  const notice = document.createElement('p');
  notice.textContent = 'Feedback is here — open it when you feel ready.';
  overlay.appendChild(notice);

  const reveal = () => {
    original.classList.remove(COVERED_CLASS);
    original.removeAttribute('aria-hidden');
    overlay.remove();
  };

  const showBtn = companionButton('👀 Show feedback', reveal);
  const listenBtn = companionButton(
    '🔊 Listen instead',
    () => speakComment((original.textContent || '').trim()),
    { secondary: true }
  );

  overlay.appendChild(showBtn);
  overlay.appendChild(listenBtn);
  wrapper.appendChild(overlay);

  return { wrapper, original, overlay, reveal };
}

function revealAll() {
  coveredComments.forEach(entry => entry.reveal());
}

/**
 * Ask the current AI mode for a short, kind, plain-language summary of the combined feedback plus
 * one concrete next step. Additive only — a failure never touches the covered comments themselves.
 * @param {HTMLElement} statusRegion
 */
async function buildGentleSummary(statusRegion) {
  statusRegion.textContent = 'Working on a gentle summary…';
  try {
    const combined = coveredComments
      .map(entry => (entry.original.textContent || '').trim())
      .filter(Boolean)
      .join('\n\n')
      .slice(0, MAX_SUMMARY_CHARS);

    if (!combined) {
      statusRegion.textContent = "There's nothing to summarise yet.";
      return;
    }

    const modeInfo = await getAIMode('feedbackBuffer');
    const prompt = [
      'A student who feels anxious about criticism is about to read instructor feedback on their work.',
      'Summarise the feedback below in exactly two sentences, using a warm, kind, plain-language tone.',
      'Then give exactly one concrete next step the student could take.',
      '',
      'Feedback:',
      combined,
    ].join('\n');

    const { text } = await generateWithAI(prompt, modeInfo, {
      feature: 'feedbackBuffer',
      maxTokens: 300,
    });

    statusRegion.textContent =
      text.trim() || "Couldn't get a gentle summary right now — Show all still works.";
  } catch {
    statusRegion.textContent = "Couldn't get a gentle summary right now — Show all still works.";
  }
}

/**
 * Cover every instructor comment on a Canvas grades/submission page and mount the explainer card,
 * when the feature is enabled. No-op when disabled, off-page, or no comments are found. Idempotent
 * — safe to call repeatedly (e.g. on SPA navigation).
 * @returns {Promise<void>}
 */
export async function init() {
  if (document.getElementById(CARD_ID)) {
    return;
  }

  const enabled = await isCompanionEnabled('feedbackBuffer');
  if (!enabled || !isCanvasGradesPage()) {
    return;
  }

  const comments = findCommentContainers();
  if (comments.length === 0) {
    return;
  }

  injectFeedbackStyles();
  coveredComments = comments.map(coverComment);

  const { root, body } = createCompanionCard({ id: CARD_ID, title: '💛 Feedback buffer' });

  const explain = document.createElement('p');
  explain.textContent =
    "Your instructor left feedback below — it stays gently blurred until you're ready, and you can listen to it first if that feels easier.";
  body.appendChild(explain);

  const buttonsRow = document.createElement('div');
  buttonsRow.appendChild(companionButton('Show all', revealAll));
  body.appendChild(buttonsRow);

  const statusRegion = companionStatusRegion(body);

  const { aiMode } = await chrome.storage.local.get('aiMode');
  if (aiMode && aiMode !== 'off') {
    buttonsRow.appendChild(
      companionButton('✨ Gentle summary first', () => buildGentleSummary(statusRegion), {
        secondary: true,
      })
    );
  }

  document.body.insertBefore(root, document.body.firstChild);
}

/**
 * Unwrap and reveal every covered comment, remove the card, and cancel any ongoing speech.
 * Idempotent.
 */
export function cleanup() {
  coveredComments.forEach(entry => {
    entry.original.classList.remove(COVERED_CLASS);
    entry.original.removeAttribute('aria-hidden');
    entry.overlay?.remove();
    if (entry.wrapper.parentNode) {
      entry.wrapper.parentNode.insertBefore(entry.original, entry.wrapper);
      entry.wrapper.remove();
    }
  });
  coveredComments = [];

  document.getElementById(CARD_ID)?.remove();

  try {
    window.speechSynthesis?.cancel();
  } catch {
    // ignore
  }
}
