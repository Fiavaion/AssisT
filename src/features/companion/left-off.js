/**
 * "Pick up where you left off": the last course page the student opened, per course, so My week can
 * link back to it.
 *
 * It makes no request to the LMS. It reads the page's own URL, its title and, for the course's
 * name, a breadcrumb link already on the page, and keeps `{courseId, courseName, title, url}` per
 * course through lms-data-store.js (the `lastPages` store, ADR 0014). Nothing is kept until the
 * student has said the device is their own, and this module never asks that question itself.
 *
 * Pages that count: a Canvas page, module item or assignment; a Moodle activity or resource page
 * (`/mod/<name>/view.php?id=`); a Classroom assignment or material.
 *
 * @module features/companion/left-off
 */

import { getDeviceAnswer, readLmsData, writeLmsData, clearLmsData } from './lms-data-store.js';
import { sameOriginUrl } from '../../adapters/study-item.js';

export const STORE_NAME = 'lastPages';
/** Courses kept per LMS origin. */
export const MAX_COURSES = 10;
/** Learning sites kept, most recently used first; a student has one or two. */
export const MAX_SITES = 5;
/** Courses My week shows. */
const SHOWN_COURSES = 3;
const MAX_TITLE = 120;
const MAX_COURSE_NAME = 80;

/** Plain text, one line, no control characters, at most `max` characters. */
function tidy(value, max) {
  if (typeof value !== 'string') {
    return '';
  }
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** The first link on the page, resolved against it, that `match` accepts: `{match, name}`. */
function findLink(location, doc, selector, match) {
  for (const link of doc.querySelectorAll(selector)) {
    let url;
    try {
      url = new URL(link.getAttribute('href') || '', location.href);
    } catch {
      continue;
    }
    const found = url.origin === location.origin ? match(url) : null;
    if (found) {
      return { match: found, name: tidy(link.textContent, MAX_COURSE_NAME) };
    }
  }
  return null;
}

function canvasVisit(location, doc) {
  const found = location.pathname.match(
    /^\/courses\/(\d+)\/(?:pages\/[\w-]+|modules\/items\/\d+|assignments\/\d+)(?=\/|$)/
  );
  if (!found) {
    return null;
  }
  const courseId = found[1];
  const crumb = findLink(location, doc, '#breadcrumbs a', url =>
    url.pathname.replace(/\/$/, '') === `/courses/${courseId}` ? courseId : null
  );
  return { courseId, courseName: crumb?.name || '', path: found[0] };
}

function moodleVisit(location, doc) {
  const id = new URLSearchParams(location.search).get('id');
  if (!/\/mod\/[a-z0-9_]+\/view\.php$/.test(location.pathname) || !/^\d+$/.test(id || '')) {
    return null;
  }
  const crumb = findLink(location, doc, '.breadcrumb a', url => {
    const courseId = url.searchParams.get('id') || '';
    return url.pathname.endsWith('/course/view.php') && /^\d+$/.test(courseId) ? courseId : null;
  });
  const courseId = crumb?.match || doc.body?.className.match(/(?:^|\s)course-(\d+)(?=\s|$)/)?.[1];
  if (!courseId) {
    return null;
  }
  return {
    courseId,
    courseName: crumb ? crumb.name : '',
    path: `${location.pathname}?id=${id}`,
  };
}

function classroomVisit(location) {
  const found = location.pathname.match(/^(?:\/u\/\d+)?\/c\/([\w-]+)\/[am]\/[\w-]+(?=\/|$)/);
  return found ? { courseId: found[1], courseName: '', path: found[0] } : null;
}

const MATCHERS = { canvas: canvasVisit, moodle: moodleVisit, classroom: classroomVisit };

/** The course id and name of any Canvas page under /courses/<id>. */
function canvasCourse(location, doc) {
  const courseId = location.pathname.match(/^\/courses\/(\d+)(?=\/|$)/)?.[1];
  if (!courseId) {
    return null;
  }
  const crumb = findLink(location, doc, '#breadcrumbs a', url =>
    url.pathname.replace(/\/$/, '') === `/courses/${courseId}` ? courseId : null
  );
  return { courseId, courseName: crumb?.name || '' };
}

/** A Moodle course page, or any page whose body names its course. Course 1 is the site home. */
function moodleCourse(location, doc) {
  const ownId = location.pathname.endsWith('/course/view.php')
    ? new URLSearchParams(location.search).get('id')
    : null;
  const courseId = ownId || doc.body?.className.match(/(?:^|\s)course-(\d+)(?=\s|$)/)?.[1];
  if (!/^\d+$/.test(courseId || '') || courseId === '1') {
    return null;
  }
  const crumb = findLink(location, doc, '.breadcrumb a', url =>
    url.pathname.endsWith('/course/view.php') && url.searchParams.get('id') === courseId
      ? courseId
      : null
  );
  return { courseId, courseName: crumb?.name || '' };
}

/** A Brightspace course home (/d2l/home/<ou>) or a course tool page (?ou=<ou>). */
function brightspaceCourse(location) {
  const courseId =
    location.pathname.match(/^\/d2l\/home\/(\d+)(?=\/|$)/)?.[1] ||
    new URLSearchParams(location.search).get('ou');
  return /^\d+$/.test(courseId || '') ? { courseId, courseName: '' } : null;
}

const COURSE_MATCHERS = {
  canvas: canvasCourse,
  moodle: moodleCourse,
  brightspace: brightspaceCourse,
};

/**
 * The course this page belongs to, any page of it, for My week to put first: `{courseId,
 * courseName}` (the name is '' when the page does not show it), or null. Classroom is left out: My
 * week reads only its To-do page, which belongs to no class.
 * @param {string|null} lms  from detectLms()
 * @param {Location|URL} location
 * @param {Document} doc
 * @returns {{courseId: string, courseName: string}|null}
 */
export function currentCourse(lms, location, doc) {
  const match = Object.hasOwn(COURSE_MATCHERS, lms ?? '') ? COURSE_MATCHERS[lms] : null;
  return match ? match(location, doc) : null;
}

/** Which course page this is, without its title: `{courseId, courseName, url}`, or null. */
function matchPage(lms, location, doc) {
  const match = Object.hasOwn(MATCHERS, lms ?? '') ? MATCHERS[lms] : null;
  const found = match?.(location, doc);
  const url = found && sameOriginUrl(location.origin + found.path, location.origin);
  return url ? { courseId: found.courseId, courseName: found.courseName, url } : null;
}

/**
 * The course page this is, or null when it is not one the card notes.
 * @param {string|null} lms  from detectLms()
 * @param {Location|URL} location
 * @param {Document} doc
 * @returns {{courseId: string, courseName: string, title: string, url: string}|null}
 */
export function pageVisit(lms, location, doc) {
  const page = matchPage(lms, location, doc);
  const title = tidy(doc.title, MAX_TITLE);
  return page && title ? { ...page, title } : null;
}

/** The link this page is kept under, or '' when it is not a course page the card notes. */
export function pageUrl(lms, location, doc) {
  return matchPage(lms, location, doc)?.url ?? '';
}

/** A stored entry, trimmed to the four fields and checked, or null. */
function cleanEntry(entry, origin) {
  if (!entry || typeof entry !== 'object') {
    return null;
  }
  const { courseId, courseName, title, url } = entry;
  const safeUrl = typeof url === 'string' ? sameOriginUrl(url, origin) : null;
  if (
    typeof courseId !== 'string' ||
    !courseId ||
    typeof title !== 'string' ||
    !title ||
    typeof courseName !== 'string' ||
    !safeUrl
  ) {
    return null;
  }
  return { courseId, courseName, title, url: safeUrl };
}

/** This origin's checked entries from the whole stored value. */
function entriesOf(all, origin) {
  const list = all && typeof all === 'object' ? all[origin] : null;
  return Array.isArray(list) ? list.map(entry => cleanEntry(entry, origin)).filter(Boolean) : [];
}

/**
 * Keep `visit` as its course's last page, most recent first. Other LMS origins are left alone,
 * except that only the MAX_SITES used most recently are kept.
 * @param {string} origin
 * @param {{courseId: string, courseName: string, title: string, url: string}} visit
 * @param {() => boolean} [isCurrent]  asked just before the write; false drops it
 * @returns {Promise<boolean>}  false when nothing was kept (not the student's own device, or a
 *   link that is not on this origin)
 */
export async function recordVisit(origin, visit, isCurrent = () => true) {
  const entry = cleanEntry(visit, origin);
  if (!entry || (await getDeviceAnswer()) !== 'own') {
    return false;
  }
  const all = await readLmsData(STORE_NAME);
  const others = entriesOf(all, origin).filter(e => e.courseId !== entry.courseId);
  // This origin goes first, so the object's key order is most recently used first.
  const next = { [origin]: [entry, ...others].slice(0, MAX_COURSES) };
  const otherSites = all && typeof all === 'object' ? Object.keys(all) : [];
  for (const site of otherSites.filter(key => key !== origin).slice(0, MAX_SITES - 1)) {
    next[site] = all[site];
  }
  return isCurrent() ? writeLmsData(STORE_NAME, next) : false;
}

/**
 * The last page of up to three courses, most recent first. Empty when nothing is kept (before the
 * device question is answered, or on a shared device).
 * @param {string} origin
 * @param {string} [exceptUrl]  the page the student is on, which is not worth linking back to
 */
export async function loadLastPages(origin, exceptUrl = '') {
  return entriesOf(await readLmsData(STORE_NAME), origin)
    .filter(e => e.url !== exceptUrl)
    .slice(0, SHOWN_COURSES);
}

/** Forget every noted page. */
export function forgetLastPages() {
  return clearLmsData(STORE_NAME);
}

let active = false;

/**
 * Note the page the student has open, if it is a course page. Writes nothing while stopped, so a
 * write that was waiting when My week was switched off does not land.
 * @param {string|null} lms  from detectLms()
 */
export async function startLeftOff(lms) {
  active = true;
  const visit = pageVisit(lms, window.location, document);
  if (visit) {
    await recordVisit(window.location.origin, visit, () => active);
  }
}

/** Stop noting pages. Idempotent. */
export function stopLeftOff() {
  active = false;
}
