/**
 * LMS-neutral "study item": the one shape every LMS data source normalises into, so the
 * what's-due logic never sees a Canvas, Moodle, Brightspace or Classroom field name.
 *
 * @typedef {Object} StudyItem
 * @property {string} id           stable id, prefixed with the source ("canvas:assignment:42")
 * @property {string} source       which LMS produced it ("canvas")
 * @property {string} courseId
 * @property {string} courseName   empty string when unknown
 * @property {string} title
 * @property {'assignment'|'quiz'|'discussion'|'page'|'event'|'note'|'other'} kind
 * @property {number|null} dueAt   epoch ms, null when undated
 * @property {number|null} assignedAt epoch ms the work opened, null when unknown
 * @property {string|null} url     absolute, same-origin http(s) URL, or null
 * @property {'open'|'submitted'|'missing'|'excused'} state
 * @property {number|null} points  points possible
 *
 * @typedef {Object} StudyCriterion
 * @property {string} title
 * @property {string} detail       plain text, no markup
 * @property {number|null} points
 * @property {Array<{title: string, points: number|null}>} levels
 *
 * @module adapters/study-item
 */

/** Epoch ms for an ISO string, or null. */
export function toEpochMs(value) {
  if (typeof value !== 'string' || !value) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** A finite number, or null. */
export function toPoints(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Resolve `href` against `origin`; return it only when it is http(s) on that same origin. */
export function sameOriginUrl(href, origin) {
  if (typeof href !== 'string' || !href) {
    return null;
  }
  try {
    const url = new URL(href, origin);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== origin) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

/** Text content of an HTML fragment, parsed into an inert document so nothing executes or loads. */
export function htmlToText(html) {
  if (typeof html !== 'string' || !html) {
    return '';
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}
