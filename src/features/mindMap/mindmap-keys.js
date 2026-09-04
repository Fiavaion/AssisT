/**
 * The two identifiers the mind map feature shares across realms.
 *
 * They live apart from `mindmap-db.js` because the popup needs the strings but must not pull Dexie
 * — and everything the database module imports — into its bundle. `mindmap-db.js` re-exports both,
 * so storage callers still have one place to look.
 */

/** The map a highlight capture lands in until the student chooses a different target. */
export const INBOX_ID = 'inbox';

/** chrome.storage.local key holding the id of the student's chosen target map. */
export const TARGET_KEY = 'mindMapTarget';
