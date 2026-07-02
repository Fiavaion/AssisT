/**
 * Deterministic LMS announcement triage.
 *
 * Classifies an announcement into one of three categories so a genuine
 * deadline change can't get lost in a stream of routine posts. Pure,
 * synchronous, no AI, no network, no chrome.* — safe to unit test and to
 * run from any context (content script, popup, offscreen).
 */

/** @typedef {'deadline-change'|'action'|'fyi'} AnnouncementCategory */

/**
 * Word + icon per category so category is never conveyed by colour alone.
 * @type {Record<AnnouncementCategory, {label: string, icon: string}>}
 */
export const CATEGORY_META = {
  'deadline-change': { label: 'Deadline change', icon: '📅' },
  action: { label: 'Action needed', icon: '✅' },
  fyi: { label: 'FYI', icon: 'ℹ️' },
};

// Ordered most-specific-first; the first match wins within a category.
const DEADLINE_SIGNALS = [
  {
    re: /due date\b(?:(?!\.).){0,60}?\b(extend(?:ed)?|mov(?:ed)?|chang(?:ed)?|push(?:ed)?|shift(?:ed)?)\b/i,
    reason: 'mentions a changed due date',
  },
  {
    re: /deadline\b(?:(?!\.).){0,60}?\b(extend(?:ed)?|mov(?:ed)?|chang(?:ed)?|push(?:ed)?|shift(?:ed)?)\b/i,
    reason: 'mentions an extended deadline',
  },
  {
    re: /(?:extend(?:ed|ing|s)?|extension of|granting an extension)\b(?:(?!\.).){0,30}?\b(?:due date|deadline)/i,
    reason: 'mentions an extended due date',
  },
  { re: /now due/i, reason: 'mentions a new due date ("now due")' },
  { re: /pushed (?:back )?to/i, reason: 'mentions a date pushed back' },
  {
    re: /(exam|quiz|test)(?: date)?\b(?:(?!\.).){0,40}?\b(mov(?:ed)?|reschedul(?:ed)?|postpon(?:ed)?|chang(?:ed)?|push(?:ed)?|shift(?:ed)?)\b/i,
    reason: 'mentions a rescheduled exam/quiz',
  },
  { re: /new due date/i, reason: 'mentions a new due date' },
  { re: /new (exam|quiz|test) date/i, reason: 'mentions a new exam/quiz date' },
  { re: /reschedul(?:ed|ing|es)/i, reason: 'mentions a rescheduled date' },
  { re: /postpon(?:ed|ing|es)/i, reason: 'mentions a postponed date' },
  { re: /date (?:has (?:been|now been) )?change[ds]?/i, reason: 'mentions a date change' },
  { re: /cancel(?:led|ed|ling|s)?/i, reason: 'mentions a cancellation' },
];

const ACTION_SIGNALS = [
  { re: /don'?t forget to/i, reason: 'a "don\'t forget to" reminder' },
  { re: /\bsubmit(?:ted|ting|s)?\b/i, reason: 'asks you to submit something' },
  { re: /\bturn in\b/i, reason: 'asks you to turn something in' },
  { re: /\bcomplete[ds]?\b/i, reason: 'asks you to complete something' },
  { re: /\bbring\b/i, reason: 'asks you to bring something' },
  { re: /\bregister(?:ed|ing|s)?\b/i, reason: 'asks you to register' },
  { re: /sign[- ]?up/i, reason: 'asks you to sign up' },
  { re: /\brespond(?:ed|ing|s)?\b/i, reason: 'asks you to respond' },
  { re: /reply by/i, reason: 'asks you to reply by a certain time' },
  { re: /\brequired\b/i, reason: 'marks something as required' },
  { re: /\bmust\b/i, reason: 'states something you must do' },
  {
    re: /please (?:submit|complete|bring|register|respond|reply|return|fill|sign up|sign-up)/i,
    reason: 'a direct request for action',
  },
];

/**
 * Run a signal list against a text and return the first match, or null.
 * @param {{re: RegExp, reason: string}[]} signals
 * @param {string} text
 * @returns {string|null} reason of the first match, or null
 */
function firstMatch(signals, text) {
  if (!text) {
    return null;
  }
  for (const { re, reason } of signals) {
    if (re.test(text)) {
      return reason;
    }
  }
  return null;
}

/**
 * Classify a single LMS announcement.
 * Precedence: deadline-change > action > fyi. Title signals weigh over body
 * (checked first within each category).
 * @param {{title?: string, body?: string}} [announcement]
 * @returns {{category: AnnouncementCategory, reason: string}}
 */
export function classifyAnnouncement(announcement) {
  const title = announcement && typeof announcement.title === 'string' ? announcement.title : '';
  const body = announcement && typeof announcement.body === 'string' ? announcement.body : '';

  const deadlineReason = firstMatch(DEADLINE_SIGNALS, title) || firstMatch(DEADLINE_SIGNALS, body);
  if (deadlineReason) {
    return { category: 'deadline-change', reason: deadlineReason };
  }

  const actionReason = firstMatch(ACTION_SIGNALS, title) || firstMatch(ACTION_SIGNALS, body);
  if (actionReason) {
    return { category: 'action', reason: actionReason };
  }

  return { category: 'fyi', reason: 'no deadline or action signals found' };
}

/**
 * Classify a list of announcements, attaching a `triage` result to each.
 * Never throws — missing/malformed fields fall through to a safe default.
 * @param {Array<{title?: string, body?: string}>} [list]
 * @returns {Array<object>}
 */
export function triageAnnouncements(list) {
  if (!Array.isArray(list)) {
    return [];
  }
  return list.map(item => {
    const safeItem = item && typeof item === 'object' ? item : {};
    return { ...safeItem, triage: classifyAnnouncement(safeItem) };
  });
}
