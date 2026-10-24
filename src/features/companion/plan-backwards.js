/**
 * Plan backwards: a few small dated steps working back from a due date, so a big piece of work
 * is never one big thing. Pure: no DOM, no storage, no clock (the caller passes `now`).
 *
 * Steps are never dated before today. With little time left the plan collapses to a start today
 * and a hand-in on the due day; with no usable due date, or one that has passed, there is no plan.
 * Wording is short and calm: no shame words (see deadline-companion.js).
 *
 * @typedef {Object} PlanStep
 * @property {number} at - ms epoch of local midnight at the start of the step's day
 * @property {'understand'|'gather'|'draft'|'check'|'handin'|'start'} key
 * @property {string} text
 *
 * @module features/companion/plan-backwards
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Where each step falls between today (0) and the due day (1). */
const POSITION = { understand: 0, gather: 0.25, draft: 0.55, check: 0.85, handin: 1 };

const WORDING = {
  assignment: {
    start: 'Read the brief and make a start',
    startAndHandIn: 'Read the brief, make a start, and hand it in when it feels ready',
    understand: 'Read the brief once, slowly',
    gather: 'Gather your notes and sources',
    draft: 'Write a first rough draft',
    check: 'Read it over and fix what you notice',
    checkWithCriteria: 'Read it over against the marking points and fix what you notice',
    handin: 'Check it and hand it in',
  },
  quiz: {
    start: 'Read what the quiz covers and make a start',
    startAndHandIn: 'Read what the quiz covers, look over your notes, and take it when ready',
    understand: 'Read what the quiz covers',
    gather: 'Gather your notes and slides',
    draft: 'Try some practice questions',
    check: 'Go over the parts you were unsure of',
    checkWithCriteria: 'Go over the parts you were unsure of',
    handin: 'Take the quiz when you feel ready',
  },
  discussion: {
    start: 'Read the question and make a start',
    startAndHandIn: 'Read the question, jot down your thoughts, and post when ready',
    understand: 'Read the question and the replies so far',
    gather: 'Jot down your own ideas',
    draft: 'Write your first post',
    check: 'Read your post over',
    checkWithCriteria: 'Read your post over against the marking points',
    handin: 'Post it, and reply to a classmate',
  },
};

const startOfDay = ms => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** Calendar days from one local midnight to another, safe across daylight-saving changes. */
const daysBetween = (fromMidnight, toMidnight) => Math.round((toMidnight - fromMidnight) / DAY_MS);

/** The local midnight `days` calendar days after `midnight`. */
function addDays(midnight, days) {
  const d = new Date(midnight);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

function keysFor(daysLeft) {
  if (daysLeft >= 7) {
    return ['understand', 'gather', 'draft', 'check', 'handin'];
  }
  if (daysLeft >= 4) {
    return ['understand', 'draft', 'check', 'handin'];
  }
  return ['understand', 'draft', 'handin'];
}

/**
 * @param {Object} input
 * @param {number|null|undefined} input.dueAt - ms epoch
 * @param {number} input.now - ms epoch
 * @param {'assignment'|'quiz'|'discussion'} [input.kind]
 * @param {number} [input.criteriaCount] - marking points; the check step mentions them when there are some
 * @returns {PlanStep[]} dated steps in order; [] when undated or already past
 */
export function planBackwards({ dueAt, now, kind = 'assignment', criteriaCount = 0 } = {}) {
  if (!Number.isFinite(dueAt) || !Number.isFinite(now) || dueAt <= now) {
    return [];
  }
  const words = WORDING[kind] || WORDING.assignment;
  const today = startOfDay(now);
  const dueDay = startOfDay(dueAt);
  const daysLeft = daysBetween(today, dueDay);

  if (daysLeft === 0) {
    return [{ at: today, key: 'start', text: words.startAndHandIn }];
  }
  if (daysLeft === 1) {
    return [
      { at: today, key: 'start', text: words.start },
      { at: dueDay, key: 'handin', text: words.handin },
    ];
  }
  return keysFor(daysLeft).map(key => ({
    at: key === 'handin' ? dueDay : addDays(today, Math.round(daysLeft * POSITION[key])),
    key,
    text: key === 'check' && criteriaCount > 0 ? words.checkWithCriteria : words[key],
  }));
}
