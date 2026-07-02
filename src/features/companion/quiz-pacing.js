/**
 * Quiz calm-pacing core.
 *
 * Gentle, non-alarming in-quiz pacing support for students whose working
 * memory collapses under countdown-timer anxiety. Everything here is pure —
 * no chrome.*, no DOM, no Date.now() — callers inject `now`/`elapsedMs` so
 * behaviour is fully deterministic and testable.
 *
 * Design rule (non-negotiable): never panic language, no red-alert states,
 * no countdown emphasis. Messages read like a calm study buddy, not a timer.
 */

/** @typedef {'steady'|'gentle-nudge'} PaceTone */

const STEADY_LABEL = 'Steady pace';
const NUDGE_LABEL = 'Gentle nudge';

/** Percentage-point gap (time fraction vs progress fraction) that triggers a gentle nudge. */
const NUDGE_THRESHOLD_POINTS = 20;

/**
 * Coerce a value to a non-negative finite count, defaulting to 0.
 * @param {*} value
 * @returns {number}
 */
function toCount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Coerce a value to a positive finite duration in ms, or null if absent/invalid.
 * @param {*} value
 * @returns {number|null}
 */
function toPositiveDuration(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Calm, progress-based status for a quiz in progress.
 *
 * @param {object} [input]
 * @param {number} [input.questionCount] - Total number of questions.
 * @param {number} [input.answeredCount] - Number answered so far.
 * @param {number|null} [input.timeLimitMs] - Total time allowed, if any.
 * @param {number|null} [input.elapsedMs] - Time elapsed so far, if a limit exists.
 * @returns {{tone: PaceTone, label: string, message: string}}
 */
export function paceStatus(input) {
  const { questionCount, answeredCount, timeLimitMs = null, elapsedMs = null } = input || {};

  const total = toCount(questionCount);
  let answered = toCount(answeredCount);
  if (total > 0 && answered > total) {
    answered = total;
  }

  if (total === 0) {
    return {
      tone: 'steady',
      label: STEADY_LABEL,
      message: 'Take it one question at a time.',
    };
  }

  const progressFraction = answered / total;
  const timeLimit = toPositiveDuration(timeLimitMs);

  if (timeLimit === null) {
    return {
      tone: 'steady',
      label: STEADY_LABEL,
      message: `${answered} of ${total} answered — you're moving well`,
    };
  }

  const rawElapsed =
    typeof elapsedMs === 'number' && Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  const overrun = rawElapsed > timeLimit;
  const clampedElapsed = Math.min(rawElapsed, timeLimit);
  const timeFraction = clampedElapsed / timeLimit;

  if (overrun) {
    return {
      tone: 'gentle-nudge',
      label: NUDGE_LABEL,
      message: 'The clock has run its course — do what you can, partial answers count.',
    };
  }

  const gapPoints = (timeFraction - progressFraction) * 100;

  if (gapPoints > NUDGE_THRESHOLD_POINTS) {
    return {
      tone: 'gentle-nudge',
      label: NUDGE_LABEL,
      message: 'A little quicker on the next few keeps things comfortable.',
    };
  }

  return {
    tone: 'steady',
    label: STEADY_LABEL,
    message: `${answered} of ${total} answered — you're moving well`,
  };
}

/** Ordered box-breathing phases, 4 seconds each. */
const BREATH_PHASES = ['in', 'hold-in', 'out', 'hold-out'];
const PHASE_SECONDS = 4;
const CYCLE_SECONDS = PHASE_SECONDS * BREATH_PHASES.length;

/**
 * Create a pure box-breathing state machine (4s in / 4s hold / 4s out / 4s
 * hold, repeating indefinitely). Nothing here reads the clock itself —
 * `start`/`tick` take an injected `now` (any monotonically increasing number,
 * e.g. milliseconds) so the whole thing is deterministic.
 *
 * @returns {{start: (now: number) => void, tick: (now: number) => ({phase: string, secondsLeft: number, cycle: number}|null), stop: () => void}}
 */
export function breathBox() {
  let startTime = null;
  let running = false;

  return {
    start(now) {
      startTime = typeof now === 'number' && Number.isFinite(now) ? now : 0;
      running = true;
    },

    tick(now) {
      if (!running || startTime === null) {
        return null;
      }

      const t = typeof now === 'number' && Number.isFinite(now) ? now : startTime;
      const elapsedSeconds = Math.max(0, (t - startTime) / 1000);

      const cycle = Math.floor(elapsedSeconds / CYCLE_SECONDS);
      const posInCycle = elapsedSeconds - cycle * CYCLE_SECONDS;
      const phaseIndex = Math.min(BREATH_PHASES.length - 1, Math.floor(posInCycle / PHASE_SECONDS));
      const phase = BREATH_PHASES[phaseIndex];
      const secondsIntoPhase = posInCycle - phaseIndex * PHASE_SECONDS;
      const secondsLeft = Math.max(0, Math.ceil(PHASE_SECONDS - secondsIntoPhase));

      return { phase, secondsLeft, cycle };
    },

    stop() {
      running = false;
      startTime = null;
    },
  };
}

/**
 * Rotating calm micro-messages shown between questions. Never a countdown,
 * never urgency — just steady, reassuring nudges.
 * @type {string[]}
 */
export const CHECKPOINT_MESSAGES = [
  'One question at a time',
  'Re-read the question once before answering',
  'Unsure? Mark it and move on — coming back is allowed',
  'Take a breath if you need one',
  "You don't have to get every question right",
  'Skipping a hard question is a fine strategy',
  'Check your answer, then move on when ready',
  'Small steady steps get you through',
];

/**
 * Deterministically pick a checkpoint message by rotation index.
 * @param {number} index
 * @returns {string}
 */
export function pickCheckpointMessage(index) {
  const safeIndex =
    typeof index === 'number' && Number.isFinite(index) ? Math.floor(Math.abs(index)) : 0;
  return CHECKPOINT_MESSAGES[safeIndex % CHECKPOINT_MESSAGES.length];
}
