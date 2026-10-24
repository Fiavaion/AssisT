/**
 * Start in ten minutes: pick the one thing to begin, give it a first step small enough to start,
 * and run a ten-minute countdown the student can pause or stop. Pure apart from the timers, which
 * the caller can inject. Wording follows deadline-companion.js: no shame states.
 *
 * @module features/companion/start-small
 */

import { isOpenWork } from './workload.js';

export const START_MS = 10 * 60 * 1000;

const STEPS = {
  assignment: 'Open it and read the brief once through. That is all for now.',
  quiz: 'Open it and look at how it works. You do not have to begin yet.',
  discussion: 'Open it, read the prompt, and write down one thought.',
  page: 'Open it and skim the headings. Nothing more for now.',
  other: 'Open it and look at what it asks of you.',
};

/**
 * The open item to start with: the one due soonest from now, else the most recent one whose date
 * has passed, else undated work. Null when nothing is waiting.
 * @param {Object[]} items  StudyItems
 * @param {number} now  epoch ms
 * @returns {Object|null}
 */
export function pickStartItem(items, now) {
  const open = items.filter(isOpenWork);
  const upcoming = open.filter(i => i.dueAt !== null && i.dueAt >= now);
  if (upcoming.length > 0) {
    return upcoming.reduce((best, i) => (i.dueAt < best.dueAt ? i : best));
  }
  const past = open.filter(i => i.dueAt !== null);
  if (past.length > 0) {
    return past.reduce((best, i) => (i.dueAt > best.dueAt ? i : best));
  }
  return open[0] || null;
}

/**
 * One first step, small enough to begin, for this kind of work.
 * @param {{kind?: string}} item
 * @returns {string}
 */
export function firstSmallStep(item) {
  return STEPS[item.kind] || STEPS.other;
}

/**
 * m:ss for a countdown, rounding partial seconds up.
 * @param {number} ms
 * @returns {string}
 */
export function formatClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const seconds = String(total % 60).padStart(2, '0');
  return `${Math.floor(total / 60)}:${seconds}`;
}

/**
 * A pausable countdown. `onTick(remainingMs)` runs on start, resume, pause and every second;
 * `onEnd()` runs once when the time is up.
 * @param {Object} [opts]
 * @param {number} [opts.durationMs]
 * @param {() => number} [opts.now]
 * @param {Function} [opts.setIntervalFn]
 * @param {Function} [opts.clearIntervalFn]
 * @param {(remainingMs: number) => void} [opts.onTick]
 * @param {() => void} [opts.onEnd]
 * @returns {{start: Function, pause: Function, resume: Function, stop: Function,
 *   remainingMs: () => number, state: () => 'idle'|'running'|'paused'|'done'|'stopped'}}
 */
export function createCountdown({
  durationMs = START_MS,
  now = Date.now,
  setIntervalFn = (...args) => setInterval(...args),
  clearIntervalFn = id => clearInterval(id),
  onTick = () => {},
  onEnd = () => {},
} = {}) {
  let state = 'idle';
  let remaining = durationMs;
  let endAt = 0;
  let timerId = null;

  const clearTimer = () => {
    if (timerId !== null) {
      clearIntervalFn(timerId);
      timerId = null;
    }
  };

  const remainingMs = () => (state === 'running' ? Math.max(0, endAt - now()) : remaining);

  const tick = () => {
    const left = remainingMs();
    if (left <= 0) {
      clearTimer();
      remaining = 0;
      state = 'done';
      onTick(0);
      onEnd();
      return;
    }
    onTick(left);
  };

  const run = () => {
    clearTimer();
    endAt = now() + remaining;
    state = 'running';
    timerId = setIntervalFn(tick, 1000);
    onTick(remaining);
  };

  return {
    start() {
      remaining = durationMs;
      run();
    },
    pause() {
      if (state !== 'running') {
        return;
      }
      remaining = remainingMs();
      clearTimer();
      state = 'paused';
      onTick(remaining);
    },
    resume() {
      if (state === 'paused') {
        run();
      }
    },
    stop() {
      clearTimer();
      state = 'stopped';
    },
    remainingMs,
    state: () => state,
  };
}
