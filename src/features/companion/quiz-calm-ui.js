/**
 * Quiz calm-mode UI — gentle in-quiz pacing support on a live Canvas quiz.
 *
 * Mounts a small floating card that reports progress ("2 of 4 answered") in
 * calm, non-urgent language (quiz-pacing.js), rotates a reassuring checkpoint
 * message, and offers a guided 30-second box-breathing pause. Nothing here
 * ever uses panic language or an exclamation mark — see quiz-pacing.js for
 * the non-negotiable calm-language rule this module inherits.
 *
 * Progress is read from the live quiz DOM defensively (question count +
 * answered count). A visible countdown (e.g. `.time_running`) is
 * deliberately NOT used to drive pacing: a countdown alone never reveals the
 * quiz's original total time, and guessing one would risk exactly the kind
 * of anxiety-inducing "time pressure" framing this feature exists to avoid.
 * Pacing here is always progress-only.
 *
 * @module features/companion/quiz-calm-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import {
  createCompanionCard,
  companionButton,
  companionStatusRegion,
  isCanvasQuizTakePage,
} from './companion-ui.js';
import { paceStatus, breathBox, pickCheckpointMessage } from './quiz-pacing.js';

const CARD_ID = 'assist-companion-quiz-calm';
const PACE_INTERVAL_MS = 15000;
const CHANGE_DEBOUNCE_MS = 1000;
const BREATH_TICK_MS = 1000;
const BREATHER_CYCLES = 2;

/** Calm phase text for the breathing pause — no urgency, just a steady cue. */
const PHASE_TEXT = {
  in: 'Breathe in…',
  'hold-in': 'Hold…',
  out: 'Breathe out…',
  'hold-out': 'Hold…',
};

let paceIntervalId = null;
let debounceTimerId = null;
let breathIntervalId = null;
let changeHandler = null;
let checkpointIndex = 0;

/**
 * Stop every running timer and detach the change listener. Safe to call any
 * number of times.
 */
function teardownTimers() {
  if (paceIntervalId) {
    clearInterval(paceIntervalId);
    paceIntervalId = null;
  }
  if (debounceTimerId) {
    clearTimeout(debounceTimerId);
    debounceTimerId = null;
  }
  if (breathIntervalId) {
    clearInterval(breathIntervalId);
    breathIntervalId = null;
  }
  if (changeHandler) {
    document.removeEventListener('change', changeHandler, true);
    changeHandler = null;
  }
}

/**
 * Find quiz question containers, defensively (Canvas has used both a bare
 * `.question` class and a more specific `.display_question` on the same
 * element across versions).
 * @returns {HTMLElement[]}
 */
function getQuestionElements() {
  return Array.from(document.querySelectorAll('.question, .display_question'));
}

/**
 * @param {HTMLElement} questionEl
 * @returns {boolean} true if the question has a selected/typed answer
 */
function isQuestionAnswered(questionEl) {
  if (questionEl.querySelector('input:checked')) {
    return true;
  }
  const textFields = questionEl.querySelectorAll('textarea, input[type="text"]');
  for (const field of textFields) {
    if (typeof field.value === 'string' && field.value.trim().length > 0) {
      return true;
    }
  }
  return false;
}

/**
 * @returns {{questionCount: number, answeredCount: number}}
 */
function detectQuizState() {
  const questions = getQuestionElements();
  return {
    questionCount: questions.length,
    answeredCount: questions.filter(isQuestionAnswered).length,
  };
}

/**
 * Recompute and render the pace status + advance the rotating checkpoint.
 * @param {HTMLElement} statusRegion
 * @param {HTMLElement} checkpointEl
 */
function recomputeStatus(statusRegion, checkpointEl) {
  const { questionCount, answeredCount } = detectQuizState();
  const status = paceStatus({ questionCount, answeredCount });
  statusRegion.textContent = status.message;
  checkpointEl.textContent = pickCheckpointMessage(checkpointIndex);
  checkpointIndex += 1;
}

/**
 * Debounce a recompute triggered by a quiz-form change event.
 * @param {HTMLElement} statusRegion
 * @param {HTMLElement} checkpointEl
 */
function scheduleDebouncedRecompute(statusRegion, checkpointEl) {
  if (debounceTimerId) {
    clearTimeout(debounceTimerId);
  }
  debounceTimerId = setTimeout(() => {
    debounceTimerId = null;
    recomputeStatus(statusRegion, checkpointEl);
  }, CHANGE_DEBOUNCE_MS);
}

/**
 * Run a 30-second (2-cycle) box-breathing pause, rendering phase text into
 * the shared status region, then a warm closing message. A no-op while a
 * breather is already running.
 * @param {HTMLElement} statusRegion
 */
function startBreather(statusRegion) {
  if (breathIntervalId) {
    return;
  }

  const box = breathBox();
  box.start(Date.now());

  const tick = () => {
    const state = box.tick(Date.now());
    if (!state || state.cycle >= BREATHER_CYCLES) {
      if (breathIntervalId) {
        clearInterval(breathIntervalId);
        breathIntervalId = null;
      }
      statusRegion.textContent = "Back when you're ready";
      return;
    }
    statusRegion.textContent = `${PHASE_TEXT[state.phase]} ${state.secondsLeft}`;
  };

  tick();
  breathIntervalId = setInterval(tick, BREATH_TICK_MS);
}

/**
 * Mount the quiz calm-mode card when the feature is enabled and the current
 * page is a live Canvas quiz-take page. No-op otherwise. Idempotent — safe
 * to call repeatedly (e.g. on SPA navigation).
 * @returns {Promise<void>}
 */
export async function init() {
  document.getElementById(CARD_ID)?.remove();
  teardownTimers();
  checkpointIndex = 0;

  const enabled = await isCompanionEnabled('quizCalm');
  if (!enabled || !isCanvasQuizTakePage()) {
    return;
  }

  const { root, body } = createCompanionCard({
    id: CARD_ID,
    title: '🌿 Steady pace',
    floating: true,
    onClose: teardownTimers,
  });

  const statusRegion = companionStatusRegion(body);

  const checkpointEl = document.createElement('p');
  checkpointEl.className = 'assist-quiz-calm-checkpoint';
  body.appendChild(checkpointEl);

  body.appendChild(
    companionButton('😮‍💨 30-second breather', () => startBreather(statusRegion), {
      secondary: true,
    })
  );

  document.body.appendChild(root);

  changeHandler = () => scheduleDebouncedRecompute(statusRegion, checkpointEl);
  document.addEventListener('change', changeHandler, true);

  recomputeStatus(statusRegion, checkpointEl);
  paceIntervalId = setInterval(() => recomputeStatus(statusRegion, checkpointEl), PACE_INTERVAL_MS);
}

/**
 * Stop all timers and remove the card. Idempotent.
 */
export function cleanup() {
  teardownTimers();
  document.getElementById(CARD_ID)?.remove();
}
