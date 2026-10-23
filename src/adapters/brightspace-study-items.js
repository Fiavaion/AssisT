/**
 * D2L Brightspace Valence objects to LMS-neutral study items (see study-item.js).
 * UNVERIFIED on a live tenant: field names follow the Valence dropbox docs
 * (https://docs.valence.desire2learn.com/res/dropbox.html), not a captured response.
 *
 * Pure functions: no network, no storage. Instructions and attachments are never carried over, so
 * no Brightspace HTML reaches the page through this module.
 *
 * @module adapters/brightspace-study-items
 */

import { toEpochMs, toPoints, sameOriginUrl } from './study-item.js';

const isNil = value => value === undefined || value === null;

/**
 * One dropbox folder of a course, as listed by dropbox/folders/.
 *
 * dueAt is DueDate, falling back to the submission end date (Availability.EndDate or EndDate) when
 * no due date is set. Submission state is not in the folder list (it needs one call per folder), so
 * state is always 'open'; hidden folders are dropped.
 *
 * @param {Object} raw a DropboxFolder
 * @param {{id: string, name: string}} course
 * @param {string} origin
 * @returns {import('./study-item.js').StudyItem|null}
 */
export function normaliseDropboxFolder(raw, course, origin) {
  if (!raw || typeof raw !== 'object' || isNil(raw.Id) || !raw.Name || !course || isNil(course.id)) {
    return null;
  }
  if (raw.IsHidden === true) {
    return null;
  }
  const availability =
    raw.Availability && typeof raw.Availability === 'object' ? raw.Availability : {};
  const assessment = raw.Assessment && typeof raw.Assessment === 'object' ? raw.Assessment : {};
  const query = new URLSearchParams({ ou: String(course.id), db: String(raw.Id) });
  return {
    id: `brightspace:assignment:${course.id}:${raw.Id}`,
    source: 'brightspace',
    courseId: String(course.id),
    courseName: typeof course.name === 'string' ? course.name : '',
    title: String(raw.Name),
    kind: 'assignment',
    dueAt: toEpochMs(raw.DueDate) ?? toEpochMs(availability.EndDate ?? raw.EndDate),
    assignedAt: toEpochMs(availability.StartDate ?? raw.StartDate),
    url: sameOriginUrl(`/d2l/lms/dropbox/user/folder_submit_files.d2l?${query}`, origin),
    state: 'open',
    points: toPoints(assessment.ScoreDenominator),
  };
}

/**
 * The `data` of getAssignmentFolders() as study items.
 * @param {Array<{course: Object, folder: Object}>} pairs
 * @param {string} origin
 * @returns {import('./study-item.js').StudyItem[]}
 */
export function normaliseDropboxFolders(pairs, origin) {
  const items = [];
  for (const pair of Array.isArray(pairs) ? pairs : []) {
    const item = normaliseDropboxFolder(pair && pair.folder, pair && pair.course, origin);
    if (item) {
      items.push(item);
    }
  }
  return items;
}
