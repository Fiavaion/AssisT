/**
 * Canvas REST objects to LMS-neutral study items (see study-item.js).
 *
 * Pure functions: no network, no storage. Descriptions are never carried over, so no Canvas HTML
 * reaches the page through this module.
 *
 * @module adapters/canvas-study-items
 */

import { toEpochMs, toPoints, sameOriginUrl } from './study-item.js';

const isNil = value => value === undefined || value === null;

const KIND_BY_PLANNABLE_TYPE = {
  assignment: 'assignment',
  quiz: 'quiz',
  discussion_topic: 'discussion',
  wiki_page: 'page',
  calendar_event: 'event',
  planner_note: 'note',
};

function plannerState(submissions, override) {
  const subs = submissions && typeof submissions === 'object' ? submissions : {};
  if (subs.excused) {
    return 'excused';
  }
  if (subs.submitted) {
    return 'submitted';
  }
  if (override && typeof override === 'object' && override.marked_complete === true) {
    return 'complete';
  }
  if (subs.missing) {
    return 'missing';
  }
  return 'open';
}

/**
 * The id a planner entry shares with the same work in /users/self/missing_submissions, which lists
 * assignment objects. A classic quiz is keyed by its quiz id: the planner's plannable_id for a quiz
 * is the quiz id, and an assignment object carries the same value as `quiz_id`. Anything else whose
 * plannable carries an `assignment_id` (a graded discussion) is keyed by that assignment id.
 */
function plannerItemId(type, raw) {
  const assignmentId = raw.plannable.assignment_id;
  if (type !== 'quiz' && !isNil(assignmentId)) {
    return `canvas:assignment:${assignmentId}`;
  }
  return `canvas:${type}:${raw.plannable_id}`;
}

/**
 * One /api/v1/planner/items entry.
 * @returns {import('./study-item.js').StudyItem|null}
 */
export function normalisePlannerItem(raw, origin) {
  const plannable = raw && raw.plannable;
  if (!plannable || typeof plannable !== 'object' || isNil(raw.plannable_id)) {
    return null;
  }
  const type = String(raw.plannable_type || '');
  if (type === 'announcement') {
    // A notice, not work: it goes to normalisePlannerAnnouncement.
    return null;
  }
  const title = plannable.title || plannable.name;
  if (!title) {
    return null;
  }
  return {
    id: plannerItemId(type, raw),
    source: 'canvas',
    courseId: isNil(raw.course_id) ? '' : String(raw.course_id),
    courseName: typeof raw.context_name === 'string' ? raw.context_name : '',
    title: String(title),
    kind: KIND_BY_PLANNABLE_TYPE[type] || 'other',
    dueAt: toEpochMs(plannable.due_at ?? plannable.todo_date),
    assignedAt: toEpochMs(plannable.created_at),
    url: sameOriginUrl(raw.html_url, origin),
    state: plannerState(raw.submissions, raw.planner_override),
    points: toPoints(plannable.points_possible),
  };
}

const ANNOUNCEMENT_DAYS = 14;
const MAX_ANNOUNCEMENTS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * @typedef {Object} Announcement
 * @property {string} id
 * @property {string} courseId
 * @property {string} courseName  empty string when unknown
 * @property {string} title
 * @property {number|null} postedAt  epoch ms
 * @property {string|null} url  absolute same-origin URL, or null
 */

/**
 * One /api/v1/planner/items entry that is a course announcement. Title only: the message is never
 * carried over.
 * @returns {Announcement|null}
 */
export function normalisePlannerAnnouncement(raw, origin) {
  const plannable = raw && raw.plannable;
  if (!plannable || typeof plannable !== 'object' || raw.plannable_type !== 'announcement') {
    return null;
  }
  const title = typeof plannable.title === 'string' ? plannable.title.trim() : '';
  if (!title || isNil(raw.plannable_id)) {
    return null;
  }
  return {
    id: `canvas:announcement:${raw.plannable_id}`,
    courseId: isNil(raw.course_id) ? '' : String(raw.course_id),
    courseName: typeof raw.context_name === 'string' ? raw.context_name : '',
    title,
    postedAt:
      toEpochMs(plannable.posted_at) ??
      toEpochMs(raw.plannable_date) ??
      toEpochMs(plannable.created_at),
    url: sameOriginUrl(raw.html_url, origin),
  };
}

/**
 * The announcements worth showing: posted in the last 14 days and not yet in the future (a delayed
 * post is not out yet), newest first, at most five.
 * @param {Announcement[]} announcements
 * @param {number} now  epoch ms
 * @returns {Announcement[]}
 */
export function recentAnnouncements(announcements, now) {
  return announcements
    .filter(
      a =>
        a.postedAt !== null && a.postedAt <= now && a.postedAt >= now - ANNOUNCEMENT_DAYS * DAY_MS
    )
    .sort((x, y) => y.postedAt - x.postedAt)
    .slice(0, MAX_ANNOUNCEMENTS);
}

function assignmentToItem(raw, origin, courseName, state) {
  return {
    // Same key as the planner gives this work (see plannerItemId).
    id: isNil(raw.quiz_id) ? `canvas:assignment:${raw.id}` : `canvas:quiz:${raw.quiz_id}`,
    source: 'canvas',
    courseId: isNil(raw.course_id) ? '' : String(raw.course_id),
    courseName,
    title: String(raw.name),
    kind: 'assignment',
    dueAt: toEpochMs(raw.due_at),
    assignedAt: toEpochMs(raw.unlock_at) ?? toEpochMs(raw.created_at),
    url: sameOriginUrl(raw.html_url, origin),
    state,
    points: toPoints(raw.points_possible),
  };
}

/**
 * One /api/v1/users/self/missing_submissions entry (an assignment object).
 * @param {Object} raw
 * @param {string} origin
 * @param {Object<string,string>} [courseNames] fallback course id to name map
 * @returns {import('./study-item.js').StudyItem|null}
 */
export function normaliseMissingSubmission(raw, origin, courseNames = {}) {
  if (!raw || isNil(raw.id) || !raw.name) {
    return null;
  }
  const courseName = (raw.course && raw.course.name) || courseNames[raw.course_id] || '';
  return assignmentToItem(raw, origin, courseName, 'missing');
}
