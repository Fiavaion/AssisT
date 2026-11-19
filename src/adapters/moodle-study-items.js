/**
 * Moodle calendar action events to LMS-neutral study items (see study-item.js).
 *
 * Pure functions: no network, no storage. Moodle sends event names as formatted strings that can
 * hold HTML; only the name is used, with tags removed, and the description is never carried over,
 * so no Moodle HTML reaches the page through this module.
 *
 * Field names follow the return structure of `core_calendar_get_action_events_by_timesort` in the
 * Moodle dev docs (https://docs.moodle.org/dev/Web_service_API_functions, calendar external
 * library). Fields marked "unconfirmed" were not checked against a live response.
 *
 * @module adapters/moodle-study-items
 */

import { sameOriginUrl } from './study-item.js';

const isNil = value => value === undefined || value === null;

/** `modulename` to kind. Unconfirmed beyond the core activity names assign, quiz and forum. */
const KIND_BY_MODULE = {
  assign: 'assignment',
  workshop: 'assignment',
  quiz: 'quiz',
  forum: 'discussion',
  page: 'page',
};

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#039': "'", '#39': "'" };

/** Plain text from a Moodle formatted string: tags dropped, common entities decoded. */
function plainText(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#0?39);/g, (_match, name) => ENTITIES[name])
    .replace(/\s+/g, ' ')
    .trim();
}

/** Moodle times are epoch seconds. */
function secondsToMs(value) {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}

/**
 * One event from `data.events`.
 * @param {Object} raw
 * @param {string} origin
 * @returns {import('./study-item.js').StudyItem|null}
 */
export function normaliseActionEvent(raw, origin) {
  if (!raw || typeof raw !== 'object' || isNil(raw.id)) {
    return null;
  }
  // `activityname` (unconfirmed on older releases) is the bare activity title; `name` is the
  // event text, e.g. "Essay is due".
  const title = plainText(raw.activityname) || plainText(raw.name);
  if (!title) {
    return null;
  }
  const course = raw.course && typeof raw.course === 'object' ? raw.course : {};
  const action = raw.action && typeof raw.action === 'object' ? raw.action : {};
  return {
    id: `moodle:event:${raw.id}`,
    source: 'moodle',
    courseId: isNil(course.id) ? '' : String(course.id),
    courseName: plainText(course.fullname) || plainText(course.shortname),
    title,
    kind: KIND_BY_MODULE[raw.modulename] || 'event',
    dueAt: secondsToMs(raw.timesort) ?? secondsToMs(raw.timestart),
    assignedAt: null,
    // `url` is the activity page, where the brief is. `action.url` opens the action itself (for an
    // assignment, the "Add submission" editor), so it is only the fallback. Seen on Moodle 4.5.
    url: sameOriginUrl(raw.url, origin) || sameOriginUrl(action.url, origin),
    // `overdue` is Moodle's own flag. Submitted work drops out of the action-event list, so no
    // 'submitted' is inferred (action.actionable as a submitted signal is unconfirmed).
    state: raw.overdue === true ? 'missing' : 'open',
    points: null,
  };
}

/** @returns {import('./study-item.js').StudyItem[]} */
export function normaliseActionEvents(events, origin) {
  return (Array.isArray(events) ? events : [])
    .map(event => normaliseActionEvent(event, origin))
    .filter(Boolean);
}
