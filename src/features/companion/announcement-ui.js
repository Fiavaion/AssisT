/**
 * Announcement triage UI — tags Canvas announcement rows with a plain-language category chip
 * (deadline change / action needed / FYI) so a genuine deadline change can't get lost in a stream
 * of routine posts.
 *
 * DOM-only glue: the actual classification is the pure `classifyAnnouncement` from
 * `announcement-triage.js`; this module just finds rows defensively, builds a `companionChip` per
 * row, and keeps lazily-loaded rows (Canvas paginates/infinite-scrolls the announcements list)
 * tagged via a debounced MutationObserver.
 *
 * @module features/companion/announcement-ui
 */

import { isCanvasAnnouncementsPage, companionChip } from './companion-ui.js';
import { isCompanionEnabled } from './companion-settings.js';
import { classifyAnnouncement, CATEGORY_META } from './announcement-triage.js';

const ROW_SELECTOR =
  '.ic-announcement-row, [data-testid="announcement-row"], li.discussion-topic, .discussion-summary';
const TITLE_SELECTOR = 'h1, h2, h3, h4, a[href], .title, .ic-announcement-row__title';
const BODY_SELECTOR = '.ic-announcement-row__message, .discussion-summary, .summary, .message, p';
const MAX_BODY_LENGTH = 500;
const MAX_TITLE_FALLBACK_LENGTH = 200;
const OBSERVER_DEBOUNCE_MS = 500;

const TRIAGE_ATTR = 'data-assist-triaged';
const CHIP_CLASS = 'assist-announcement-triage-chip';

const TONE_BY_CATEGORY = {
  'deadline-change': 'attention',
  action: 'info',
  fyi: 'calm',
};

let observer = null;
let debounceTimer = null;

/**
 * Defensively pull a title out of an announcement row: prefer a heading/link, else fall back to a
 * capped slice of the row's own text so classification always has something to work with.
 * @param {Element} row
 * @returns {string}
 */
function extractTitle(row) {
  const el = row.querySelector(TITLE_SELECTOR);
  if (el) {
    return (el.textContent || '').trim();
  }
  return (row.textContent || '').trim().slice(0, MAX_TITLE_FALLBACK_LENGTH);
}

/**
 * Defensively pull a body/snippet out of an announcement row, capped at 500 characters.
 * @param {Element} row
 * @returns {string}
 */
function extractBody(row) {
  const el = row.querySelector(BODY_SELECTOR);
  const text = el ? (el.textContent || '').trim() : '';
  return text.slice(0, MAX_BODY_LENGTH);
}

/**
 * Classify one row and prepend a companion chip. Idempotent — a row already carrying
 * `data-assist-triaged` is left untouched.
 * @param {Element} row
 */
function tagRow(row) {
  if (!row || row.hasAttribute(TRIAGE_ATTR)) {
    return;
  }

  const title = extractTitle(row);
  const body = extractBody(row);
  const { category, reason } = classifyAnnouncement({ title, body });
  const meta = CATEGORY_META[category];
  const tone = TONE_BY_CATEGORY[category] || 'info';

  const chip = companionChip(`${meta.icon} ${meta.label}`, tone);
  chip.classList.add(CHIP_CLASS);
  chip.title = reason;

  row.setAttribute(TRIAGE_ATTR, category);
  row.insertBefore(chip, row.firstChild);
}

function triageAllRows() {
  document.querySelectorAll(ROW_SELECTOR).forEach(tagRow);
}

/**
 * Find a reasonable container to watch for lazily-loaded rows: the parent of an already-found row
 * if one exists (tightest scope), else a generic Canvas content region, else the whole document.
 * @returns {Element}
 */
function findObserveTarget() {
  const firstRow = document.querySelector(ROW_SELECTOR);
  if (firstRow && firstRow.parentElement) {
    return firstRow.parentElement;
  }
  return document.querySelector('#content') || document.body;
}

function scheduleTriage() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    triageAllRows();
  }, OBSERVER_DEBOUNCE_MS);
}

/**
 * Start announcement triage on a Canvas announcements page, when the feature is enabled.
 * Idempotent: safe to call repeatedly (already-tagged rows are skipped; the observer is started
 * only once).
 */
export async function init() {
  const enabled = await isCompanionEnabled('announcements');
  if (!enabled || !isCanvasAnnouncementsPage()) {
    return;
  }

  triageAllRows();

  if (observer) {
    return;
  }

  const target = findObserveTarget();
  if (!target) {
    return;
  }

  observer = new MutationObserver(scheduleTriage);
  observer.observe(target, { childList: true, subtree: true });
}

/**
 * Tear down the observer and remove every chip this module injected.
 */
export function cleanup() {
  if (observer) {
    observer.disconnect();
    observer = null;
  }
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }

  document.querySelectorAll(`[${TRIAGE_ATTR}]`).forEach(row => {
    row.querySelectorAll(`.${CHIP_CLASS}`).forEach(chip => chip.remove());
    row.removeAttribute(TRIAGE_ATTR);
  });
}
