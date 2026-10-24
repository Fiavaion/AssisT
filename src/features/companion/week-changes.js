/**
 * What changed since the student last looked at My week: a small snapshot per LMS origin (ids, due
 * dates and states only, never titles), kept through lms-data-store.js, and a pure comparison of the
 * snapshot with the week just loaded.
 *
 * @module features/companion/week-changes
 */

import { readLmsData, writeLmsData, clearLmsData } from './lms-data-store.js';
import { isOpenWork } from './workload.js';

export const STORE_NAME = 'weekSnapshot';
export const MAX_SNAPSHOT_ITEMS = 300;

/**
 * The part of the week worth remembering: id, due date and state, nearest dates first, undated
 * last, duplicates merged, at most 300.
 * @param {Object[]} items  StudyItems
 * @returns {{id: string, dueAt: number|null, state: string}[]}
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
 * @param {{id: string, dueAt: number|null, state: string}[]|null} previous
 * @param {Object[]} items  StudyItems
 * @param {number} now  epoch ms
 * @returns {{added: Object[], moved: Object[], submitted: Object[]}|null}
 */
export function diffAgainstSnapshot(previous, items, now) {
  if (!previous) {
    return null;
  }
  const before = new Map(previous.map(entry => [entry.id, entry]));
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
      if (isOpenWork(item) || item.dueAt === null || item.dueAt >= now) {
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
 * unreadable value).
 * @param {string} origin
 * @returns {Promise<{id: string, dueAt: number|null, state: string}[]|null>}
 */
export async function loadSnapshot(origin) {
  const all = await readLmsData(STORE_NAME);
  const items = all && typeof all === 'object' ? all[origin]?.items : null;
  return Array.isArray(items) ? items : null;
}

/**
 * Save this origin's snapshot, leaving other origins as they are.
 * @param {string} origin
 * @param {Object[]} items  StudyItems
 * @param {number} now  epoch ms
 * @returns {Promise<boolean>}  false when the store did not keep it
 */
export async function saveSnapshot(origin, items, now) {
  const all = await readLmsData(STORE_NAME);
  const next = all && typeof all === 'object' ? { ...all } : {};
  next[origin] = { at: now, items: snapshotOf(items) };
  return writeLmsData(STORE_NAME, next);
}

/** Forget every snapshot. */
export function forgetSnapshot() {
  return clearLmsData(STORE_NAME);
}
