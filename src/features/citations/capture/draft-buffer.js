/**
 * Capture draft buffer.
 *
 * A capture (highlight or voice) produces a *draft* citation, not a saved one — the user reviews
 * and confirms it via the step-rail later. Drafts live in `chrome.storage.session` (in-memory,
 * cleared on browser restart): a mid-reading flurry of captures never blocks, and half-finished
 * drafts don't linger across sessions. The save tray drains them.
 *
 * One-way module: producers push, the UI flushes. No dependency on the store or UI.
 */

/** chrome.storage.session key holding the append-only draft array. */
export const DRAFTS_KEY = 'citationDrafts';

function sessionArea() {
  // chrome.storage.session is MV3-only; guard so non-extension contexts (and tests without it)
  // degrade to a no-op rather than throwing.
  return (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.session) || null;
}

function genId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Read all pending drafts (oldest first).
 * @returns {Promise<Array>}
 */
export async function getDrafts() {
  const area = sessionArea();
  if (!area) {
    return [];
  }
  const result = await area.get(DRAFTS_KEY);
  return (result && result[DRAFTS_KEY]) || [];
}

/**
 * Append a draft. Stamps it with an `id` and `ts`; returns the stored entry.
 * @param {Object} draft
 * @returns {Promise<Object>} the stored entry (with id + ts)
 */
export async function pushDraft(draft) {
  const entry = { id: genId(), ts: Date.now(), ...draft };
  const area = sessionArea();
  if (!area) {
    return entry;
  }
  const drafts = await getDrafts();
  drafts.push(entry);
  await area.set({ [DRAFTS_KEY]: drafts });
  return entry;
}

/**
 * Return all drafts AND clear the buffer (atomic from the caller's view).
 * @returns {Promise<Array>}
 */
export async function flushDrafts() {
  const drafts = await getDrafts();
  await clearDrafts();
  return drafts;
}

/** Empty the draft buffer. */
export async function clearDrafts() {
  const area = sessionArea();
  if (area) {
    await area.set({ [DRAFTS_KEY]: [] });
  }
}

export default { DRAFTS_KEY, getDrafts, pushDraft, flushDrafts, clearDrafts };
