/**
 * Non-punitive deadline language: turns a raw due date into a calm bucket and label.
 *
 * ADHD time blindness means "3 days left" doesn't *feel* real until it's
 * "0 days left", so the buckets say how much time is really left without ever
 * shaming a student for running out of it.
 *
 * Design rule (non-negotiable): NO shame states. A past-due item is never
 * "OVERDUE", never red-alarm language; it is framed as "ready when you are".
 * Nothing here says overdue/late/missed/failed.
 *
 * Pure, synchronous, no AI, no network, no chrome.*, no DOM. It takes `now`
 * (ms epoch) explicitly and never reads the clock itself, so callers and tests
 * fully control time.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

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
 * comparing local calendar dates rather than raw 24h rolling windows, so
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
 * uses shame language (no "overdue"/"late"/"missed"/"failed"); a past due
 * date reads as "ready when you are".
 * @param {number} dueAt
 * @param {number} now
 * @returns {{bucket: DeadlineBucket, label: string}}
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
      label = 'ready when you are';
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

  return { bucket, label };
}
