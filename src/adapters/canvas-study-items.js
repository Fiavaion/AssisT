/**
 * Canvas REST objects to LMS-neutral study items (see study-item.js).
 *
 * Pure functions: no network, no storage. Descriptions are never carried over; rubric text is
 * reduced to plain text, so no Canvas HTML reaches the page through this module.
 *
 * @module adapters/canvas-study-items
 */

import { toEpochMs, toPoints, sameOriginUrl, htmlToText } from './study-item.js';

const isNil = value => value === undefined || value === null;

const KIND_BY_PLANNABLE_TYPE = {
  assignment: 'assignment',
  quiz: 'quiz',
  discussion_topic: 'discussion',
  wiki_page: 'page',
  calendar_event: 'event',
  planner_note: 'note',
};

function submissionState(submissions) {
  if (!submissions || typeof submissions !== 'object') {
    return 'open';
  }
  if (submissions.excused) {
    return 'excused';
  }
  if (submissions.submitted) {
    return 'submitted';
  }
  if (submissions.missing) {
    return 'missing';
  }
  return 'open';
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
  const title = plannable.title || plannable.name;
  if (!title) {
    return null;
  }
  return {
    id: `canvas:${type}:${raw.plannable_id}`,
    source: 'canvas',
    courseId: isNil(raw.course_id) ? '' : String(raw.course_id),
    courseName: typeof raw.context_name === 'string' ? raw.context_name : '',
    title: String(title),
    kind: KIND_BY_PLANNABLE_TYPE[type] || 'other',
    dueAt: toEpochMs(plannable.due_at ?? plannable.todo_date),
    assignedAt: toEpochMs(plannable.created_at),
    url: sameOriginUrl(raw.html_url, origin),
    state: submissionState(raw.submissions),
    points: toPoints(plannable.points_possible),
  };
}

function assignmentToItem(raw, origin, courseName, state) {
  return {
    id: `canvas:assignment:${raw.id}`,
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

/**
 * One assignment with its embedded rubric.
 * @returns {{item: import('./study-item.js').StudyItem, criteria: import('./study-item.js').StudyCriterion[]}|null}
 */
export function normaliseAssignmentDetail(raw, origin, courseName = '') {
  if (!raw || isNil(raw.id) || !raw.name) {
    return null;
  }
  const rubric = Array.isArray(raw.rubric) ? raw.rubric : [];
  return {
    item: assignmentToItem(raw, origin, courseName, 'open'),
    criteria: rubric.map(criterion => ({
      title: htmlToText(criterion.description),
      detail: htmlToText(criterion.long_description),
      points: toPoints(criterion.points),
      levels: (Array.isArray(criterion.ratings) ? criterion.ratings : []).map(rating => ({
        title: htmlToText(rating.description),
        points: toPoints(rating.points),
      })),
    })),
  };
}
