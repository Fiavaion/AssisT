/**
 * Non-punitive visual deadline companion — the math + language layer.
 *
 * ADHD time blindness means "3 days left" doesn't *feel* real until it's
 * "0 days left." This module turns raw due dates into calm buckets, a
 * 5-segment visual time-strip, and an urgency-aware priority score, so a
 * dashboard can show "how much time is really left" without ever shaming a
 * student for running out of it.
 *
 * Design rule (non-negotiable): NO shame states. A past-due item is never
 * "OVERDUE", never red-alarm language — it is framed as "ready when you are."
 * Nothing here says overdue/late/missed/failed.
 *
 * Pure, synchronous, no AI, no network, no chrome.*, no DOM. Every function
 * takes `now` (ms epoch) explicitly — never reads the clock itself — so
 * callers and tests fully control time.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** @typedef {'past'|'today'|'tomorrow'|'this-week'|'next-week'|'later'} DeadlineBucket */

/**
 * Midnight (local time) for a given epoch ms timestamp, as an epoch ms value.
 * @param {number} ms
 * @returns {number}
 */
function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Whole calendar days between two epoch timestamps (dueAt minus now),
 * comparing local calendar dates rather than raw 24h rolling windows — so
 * 23:59 today and 00:01 tomorrow land on opposite sides of the boundary.
 * @param {number} dueAt
 * @param {number} now
 * @returns {number}
 */
function calendarDaysUntil(dueAt, now) {
  return Math.round((startOfDay(dueAt) - startOfDay(now)) / DAY_MS);
}

/**
 * Bucket a due date into calm, plain-language time-left categories. Never
 * uses shame language (no "overdue"/"late"/"missed"/"failed") — a past due
 * date reads as "ready when you are."
 * @param {number} dueAt
 * @param {number} now
 * @returns {{bucket: DeadlineBucket, label: string, fractionElapsed: number|null}}
 */
export function bucketTimeLeft(dueAt, now) {
  const diff = calendarDaysUntil(dueAt, now);

  /** @type {DeadlineBucket} */
  let bucket;
  if (diff < 0) {
    bucket = 'past';
  } else if (diff === 0) {
    bucket = 'today';
  } else if (diff === 1) {
    bucket = 'tomorrow';
  } else if (diff <= 7) {
    bucket = 'this-week';
  } else if (diff <= 14) {
    bucket = 'next-week';
  } else {
    bucket = 'later';
  }

  let label;
  switch (bucket) {
    case 'past':
      label = 'was due — ready when you are';
      break;
    case 'today':
      label = 'due today';
      break;
    case 'tomorrow':
      label = 'due tomorrow';
      break;
    default:
      label = `${diff} days left`;
  }

  // This function is never given an assignedAt, so the "elapsed of the
  // working window" fraction is always unknown here — see timeStripModel
  // for the version that computes a real fraction.
  return { bucket, label, fractionElapsed: null };
}

/**
 * Build a 5-segment visual time-strip model for a due date, with a calm
 * screen-reader-friendly description. Without an `assignedAt`, assumes a
 * 7-day working window ending at `dueAt`.
 * @param {number} dueAt
 * @param {number} now
 * @param {number} [assignedAt] when the task became available; defaults to dueAt - 7 days
 * @returns {{fraction: number, segments: number, filled: number, description: string}}
 */
export function timeStripModel(dueAt, now, assignedAt) {
  const segments = 5;
  const windowStart =
    typeof assignedAt === 'number' && Number.isFinite(assignedAt) ? assignedAt : dueAt - 7 * DAY_MS;
  const span = dueAt - windowStart;

  let fraction;
  if (span <= 0) {
    // Degenerate window (assignedAt at/after dueAt) — treat as "fully open"
    // once due, "not yet open" before.
    fraction = now >= dueAt ? 1 : 0;
  } else {
    fraction = (now - windowStart) / span;
  }
  fraction = Math.min(1, Math.max(0, fraction));

  const filled = Math.min(segments, Math.max(0, Math.round(fraction * segments)));
  const { label } = bucketTimeLeft(dueAt, now);
  const description = `${filled} of ${segments} segments filled — ${label}`;

  return { fraction, segments, filled, description };
}

const MAX_OVERDUE_HOURS_FOR_URGENCY = 24 * 30; // cap how far "past" keeps ramping urgency up

/**
 * Score a task's priority from urgency (time left), effort, and an optional
 * grade weight. Closer due dates dominate; higher effort (1-3) raises
 * priority earlier; weight (0-100, a grade %) is a mild multiplier. A
 * missing/invalid dueAt scores -Infinity (never throws) so it always sorts
 * last in triageTasks.
 *
 * Deterministic and monotonic: for two tasks identical except due date, the
 * one with the strictly closer deadline never scores lower.
 * @param {{dueAt?: number, effort?: number, weight?: number|null}} task
 * @param {number} now
 * @returns {number}
 */
export function scoreTask(task, now) {
  const { dueAt, effort = 2, weight = null } = task || {};

  if (typeof dueAt !== 'number' || !Number.isFinite(dueAt)) {
    return -Infinity;
  }

  const hoursLeft = (dueAt - now) / HOUR_MS;
  // Floor how negative hoursLeft can go for the urgency curve, so a task
  // due a year ago doesn't blow the score up toward Infinity — it just
  // plateaus at "as urgent as a month overdue," still non-decreasing.
  const flooredHoursLeft = Math.max(hoursLeft, -MAX_OVERDUE_HOURS_FOR_URGENCY);

  // Smooth, strictly-decreasing-in-hoursLeft urgency curve with a 1-day
  // half-life-ish scale: due now = 1, due in a day ≈ 0.37, a week away is
  // small but never zero.
  const urgency = Math.exp(-flooredHoursLeft / 24);

  const effortFactor = Math.min(3, Math.max(1, Number(effort) || 2));

  const weightFactor =
    typeof weight === 'number' && Number.isFinite(weight) && weight > 0
      ? 1 + (Math.min(100, Math.max(0, weight)) / 100) * 0.5
      : 1;

  return urgency * effortFactor * weightFactor;
}

/**
 * A calm, one-sentence explanation for why the top task is on top.
 * @param {{dueAt?: number, effort?: number}} task
 * @param {number} now
 * @returns {string}
 */
function buildTopReason(task, now) {
  const { bucket } = bucketTimeLeft(task.dueAt, now);
  const effort = Number(task.effort) || 2;

  if (bucket === 'past') {
    return "Ready when you are — this one's been waiting";
  }
  if (bucket === 'today') {
    return effort >= 3 ? 'Biggest effort due today' : 'Due today';
  }
  if (bucket === 'tomorrow') {
    return 'Due tomorrow — worth a look';
  }
  if (effort >= 3) {
    return 'Biggest effort due soonest';
  }
  return 'Closest deadline right now';
}

/**
 * Order tasks by priority (see scoreTask) and pick a calm top pick. Tasks
 * with no usable dueAt sort last and never crash the sort.
 * @param {Array<{dueAt?: number, effort?: number, weight?: number|null}>} tasks
 * @param {number} now
 * @returns {{ordered: Array, top: Object|null, topReason: string}}
 */
export function triageTasks(tasks, now) {
  const list = Array.isArray(tasks) ? tasks : [];

  const scored = list.map(task => ({ task, score: scoreTask(task, now) }));
  scored.sort((a, b) => b.score - a.score);

  const ordered = scored.map(entry => entry.task);
  const bestEntry = scored.find(entry => Number.isFinite(entry.score));
  const top = bestEntry ? bestEntry.task : null;
  const topReason = top ? buildTopReason(top, now) : 'Nothing on the horizon yet';

  return { ordered, top, topReason };
}
