/**
 * What changed since the student last looked at My week: a small snapshot per LMS origin (ids, due
 * dates and states only, never titles, plus the date window it was loaded for), kept through
 * lms-data-store.js, and a pure comparison of the snapshot with the week just loaded.
 *
 * @module features/companion/week-changes
 */

import { readLmsData, writeLmsData, clearLmsData } from './lms-data-store.js';
import { isOpenWork } from './workload.js';

export const STORE_NAME = 'weekSnapshot';
export const MAX_SNAPSHOT_ITEMS = 300;
/**
 * My week loads this many days either side of now. A snapshot saved before windows were stored is
 * assumed to have used it, around the time it was saved.
 */
export const LEGACY_WINDOW_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

/** @typedef {{start: number, end: number}} LoadedWindow  epoch ms, both ends inclusive */
/** @typedef {{id: string, dueAt: number|null, state: string}} SnapshotItem */
/** @typedef {{items: SnapshotItem[], window: LoadedWindow|null}} Snapshot */

/**
 * The part of the week worth remembering: id, due date and state, nearest dates first, undated
 * last, duplicates merged, at most 300.
 * @param {Object[]} items  StudyItems
 * @returns {SnapshotItem[]}
 */
export function snapshotOf(items) {
  const byId = new Map();
  for (const item of items) {
    if (!byId.has(item.id)) {
      byId.set(item.id, { id: item.id, dueAt: item.dueAt, state: item.state });
    }
  }
  return [...byId.values()]
    .sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity))
    .slice(0, MAX_SNAPSHOT_ITEMS);
}

/**
 * Compare an earlier snapshot with the week just loaded. Returns the current items that are new,
 * whose due date moved, or that became submitted (or were marked done). Null on a first visit.
 *
 * "New" rule: an item missing from the snapshot counts only if the snapshot could have held it,
 * that is it is undated, or its due date lies inside the window the snapshot was loaded with. An
 * old item that merely slid into the rolling window is not news. A snapshot with no window at all
 * cannot say, so every unseen item counts.
 * @param {Snapshot|null} previous
 * @param {Object[]} items  StudyItems
 * @param {number} now  epoch ms
 * @returns {{added: Object[], moved: Object[], submitted: Object[]}|null}
 */
export function diffAgainstSnapshot(previous, items, now) {
  if (!previous) {
    return null;
  }
  const before = new Map(previous.items.map(entry => [entry.id, entry]));
  const { window } = previous;
  const couldHaveSeen = item =>
    !window || item.dueAt === null || (item.dueAt >= window.start && item.dueAt <= window.end);
  const diff = { added: [], moved: [], submitted: [] };
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    const old = before.get(item.id);
    if (!old) {
      // Work that is already finished and past is not news.
      if (couldHaveSeen(item) && (isOpenWork(item) || item.dueAt === null || item.dueAt >= now)) {
        diff.added.push(item);
      }
      continue;
    }
    if (old.dueAt !== item.dueAt) {
      diff.moved.push(item);
    }
    if (
      isOpenWork(old) &&
      !isOpenWork(item) &&
      (item.state === 'submitted' || item.state === 'complete')
    ) {
      diff.submitted.push(item);
    }
  }
  return diff;
}

/**
 * The stored snapshot for this origin, or null (first visit, nothing saved, shared device, or an
 * unreadable value). A snapshot saved without a window gets the legacy one around its save time,
 * or none if that is missing too.
 * @param {string} origin
 * @returns {Promise<Snapshot|null>}
 */
export async function loadSnapshot(origin) {
  const all = await readLmsData(STORE_NAME);
  const entry = all && typeof all === 'object' ? all[origin] : null;
  if (!Array.isArray(entry?.items)) {
    return null;
  }
  let window = null;
  if (Number.isFinite(entry.window?.start) && Number.isFinite(entry.window?.end)) {
    window = { start: entry.window.start, end: entry.window.end };
  } else if (Number.isFinite(entry.at)) {
    window = {
      start: entry.at - LEGACY_WINDOW_DAYS * DAY_MS,
      end: entry.at + LEGACY_WINDOW_DAYS * DAY_MS,
    };
  }
  return { items: entry.items, window };
}

/**
 * Save this origin's snapshot, leaving other origins as they are.
 * @param {string} origin
 * @param {Object[]} items  StudyItems
 * @param {number} now  epoch ms
 * @param {LoadedWindow|null} [window]  the date range these items were loaded for
 * @returns {Promise<boolean>}  false when the store did not keep it
 */
export async function saveSnapshot(origin, items, now, window = null) {
  const all = await readLmsData(STORE_NAME);
  const next = all && typeof all === 'object' ? { ...all } : {};
  next[origin] = { at: now, items: snapshotOf(items), ...(window && { window }) };
  return writeLmsData(STORE_NAME, next);
}

/** Forget every snapshot. */
export function forgetSnapshot() {
  return clearLmsData(STORE_NAME);
}
