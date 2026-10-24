/**
 * My feedback library: the comments and rubric comments a student's lecturers have left, one entry
 * per piece of work, so they can be read together and the points that come up often can be seen.
 * Only the feedback text and enough to find the assignment again is kept. Never a grade or score.
 *
 * Saved through lms-data-store.js (newest 200 entries, on this device, clearable). When the student
 * has said the device is shared, or has not yet answered, nothing is written and the entries live in
 * memory for this page only.
 *
 * @module features/companion/feedback-library-store
 */

import { readLmsData, writeLmsData, clearLmsData } from './lms-data-store.js';

export const LIBRARY_NAME = 'feedbackLibrary';
export const MAX_ENTRIES = 200;

/** Entries saved this page that could not be written to the device. */
let session = new Map();

const hasContent = entry => (entry.comments || []).length > 0 || (entry.rubric || []).length > 0;

/** When the work was graded; when that is not known (Moodle), when it was last saved. */
const sortTime = entry => entry.gradedAt ?? entry.savedAt ?? 0;

const newestFirst = (a, b) => sortTime(b) - sortTime(a);

const isEmpty = value =>
  value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length);

/** The incoming entry over the known one, except that an empty incoming field never wins. */
function mergeEntry(known, incoming) {
  const merged = { ...known };
  for (const [field, value] of Object.entries(incoming)) {
    if (!isEmpty(value) || isEmpty(known?.[field])) {
      merged[field] = value;
    }
  }
  return merged;
}

async function readStored() {
  try {
    const list = await readLmsData(LIBRARY_NAME);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/**
 * Entries newest first: those on the device plus any held for this page only.
 * @returns {Promise<Object[]>}
 */
export async function listFeedback() {
  const byKey = new Map((await readStored()).map(entry => [entry.key, entry]));
  for (const [key, entry] of session) {
    byKey.set(key, entry);
  }
  return [...byKey.values()].sort(newestFirst);
}

/**
 * Add or update entries by key (a field the new entry leaves empty keeps its known value, and every
 * save is stamped savedAt); entries with no comments are skipped and only the newest 200 are kept.
 * @param {Object|Object[]} entryOrEntries
 * @returns {Promise<boolean>} true when written to the device, false when held for this page only
 */
export async function saveFeedback(entryOrEntries) {
  const incoming = (Array.isArray(entryOrEntries) ? entryOrEntries : [entryOrEntries]).filter(
    entry => entry && entry.key && hasContent(entry)
  );
  if (incoming.length === 0) {
    return true;
  }
  const byKey = new Map((await readStored()).map(entry => [entry.key, entry]));
  const savedAt = Date.now();
  const merged = incoming.map(entry => {
    const known = byKey.get(entry.key) ?? session.get(entry.key);
    return mergeEntry(known, { ...entry, savedAt });
  });
  for (const entry of merged) {
    byKey.set(entry.key, entry);
  }
  const kept = [...byKey.values()].sort(newestFirst).slice(0, MAX_ENTRIES);
  let saved = false;
  try {
    saved = (await writeLmsData(LIBRARY_NAME, kept)) === true;
  } catch {
    saved = false;
  }
  if (!saved) {
    for (const entry of merged) {
      session.set(entry.key, entry);
    }
  }
  return saved;
}

/** Forget the whole library, on the device and in memory. */
export async function clearFeedback() {
  session = new Map();
  await clearLmsData(LIBRARY_NAME);
}

/**
 * A library entry from This assignment's detail (canvasAssignmentDetail / moodleAssignmentDetail).
 * The student's own comments are left out, and so are grades, ratings and points: only the
 * lecturer's words are kept. Null when there is nothing worth keeping.
 * @param {Object|null} detail
 * @param {{origin: string, source: string, assignmentId: string|number, courseName?: string,
 *   url?: string, gradedAt?: number|null}} ctx
 * @returns {Object|null}
 */
export function entryFromDetail(detail, ctx) {
  const feedback = detail?.feedback;
  if (!feedback) {
    return null;
  }
  const entry = {
    key: `${ctx.origin}|${ctx.source}|${ctx.assignmentId}`,
    source: ctx.source,
    title: detail.title || '',
    courseName: ctx.courseName || '',
    url: ctx.url || '',
    gradedAt: ctx.gradedAt ?? null,
    comments: (feedback.comments || [])
      .filter(c => c.author !== 'You' && c.text)
      .map(c => ({ author: c.author, text: c.text })),
    rubric: (feedback.rubric || [])
      .filter(r => r.comment)
      .map(r => ({ title: r.title || '', comment: r.comment })),
  };
  return hasContent(entry) ? entry : null;
}
