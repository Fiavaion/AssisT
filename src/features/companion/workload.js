/**
 * Busy stretches in a student's week: pure, no DOM, no clock (the caller passes `now`).
 *
 * A stretch is a run of open, dated work that would be hard to do all at once: three or more items
 * inside seven days, or two or more due on the same day. Only work that is still waiting counts.
 *
 * @module features/companion/workload
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const LOOKAHEAD_DAYS = 14;
const WEEK_DAYS = 7;
const WEEK_MIN_ITEMS = 3;
const DAY_MIN_ITEMS = 2;

/**
 * Work that is still waiting for the student: not an event or note, and not submitted, excused or
 * marked done.
 * @param {{kind?: string, state?: string}} item
 * @returns {boolean}
 */
export function isOpenWork(item) {
  return (
    item.kind !== 'event' &&
    item.kind !== 'note' &&
    item.state !== 'submitted' &&
    item.state !== 'excused' &&
    item.state !== 'complete'
  );
}

const dayKey = ms => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/**
 * @typedef {Object} BusyStretch
 * @property {'week'|'day'} type  three or more in seven days, or two or more on one day
 * @property {number} count
 * @property {number} startAt  epoch ms of the first item's due date
 * @property {number} endAt    epoch ms of the last item's due date
 * @property {string[]} ids
 */

/**
 * The busy stretches in the next fourteen days, earliest first. A busy day that falls inside a busy
 * week is part of that week and is not reported again.
 * @param {Object[]} items  StudyItems
 * @param {number} now  epoch ms
 * @returns {BusyStretch[]}
 */
export function findBusyStretches(items, now) {
  const seen = new Set();
  const upcoming = [];
  for (const item of items) {
    if (seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    if (
      isOpenWork(item) &&
      item.dueAt !== null &&
      item.dueAt >= now &&
      item.dueAt <= now + LOOKAHEAD_DAYS * DAY_MS
    ) {
      upcoming.push(item);
    }
  }
  upcoming.sort((a, b) => a.dueAt - b.dueAt);

  const stretches = [];
  const covered = new Set();
  let i = 0;
  while (i < upcoming.length) {
    let j = i;
    while (
      j + 1 < upcoming.length &&
      upcoming[j + 1].dueAt - upcoming[i].dueAt < WEEK_DAYS * DAY_MS
    ) {
      j += 1;
    }
    if (j - i + 1 >= WEEK_MIN_ITEMS) {
      const run = upcoming.slice(i, j + 1);
      run.forEach(item => covered.add(item.id));
      stretches.push(describe('week', run));
      i = j + 1;
    } else {
      i += 1;
    }
  }

  const byDay = new Map();
  for (const item of upcoming) {
    if (!covered.has(item.id)) {
      const key = dayKey(item.dueAt);
      byDay.set(key, [...(byDay.get(key) || []), item]);
    }
  }
  for (const run of byDay.values()) {
    if (run.length >= DAY_MIN_ITEMS) {
      stretches.push(describe('day', run));
    }
  }

  return stretches.sort((a, b) => a.startAt - b.startAt);
}

function describe(type, run) {
  return {
    type,
    count: run.length,
    startAt: run[0].dueAt,
    endAt: run[run.length - 1].dueAt,
    ids: run.map(item => item.id),
  };
}
