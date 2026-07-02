/**
 * Pre-submit check UI — a calm checklist mounted near the Submit affordance on a Canvas
 * assignment page, plus an optional in-text-citation ↔ reference-list mismatch check.
 *
 * This is a companion, not a gate: it never intercepts, disables, or delays the real Submit
 * control — it only reads the page to find where to mount its own card. The citation check
 * reuses the pure, deterministic `checkReferences` / `describeCheckResult` from
 * `reference-check.js` against the student's own saved citation library (the `citationIndex`
 * projection in chrome.storage.local); a missing/empty library degrades to a kind suggestion,
 * never an error.
 *
 * @module features/companion/submit-check-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import {
  createCompanionCard,
  companionButton,
  companionChip,
  companionStatusRegion,
  isCanvasAssignmentPage,
} from './companion-ui.js';
import { checkReferences, describeCheckResult } from '../citations/reference-check.js';

const CARD_ID = 'assist-companion-submit-check';
const CARD_TITLE = '🛫 Before you submit';
const RUBRIC_CARD_ID = 'assist-companion-rubric';
const CHECKLIST_CLASS = 'assist-submit-check-checklist';
const RESULTS_CLASS = 'assist-submit-check-results';
const CITATION_INDEX_KEY = 'citationIndex';

// Hints only — this module never blocks or wraps the real submit control.
const SUBMIT_HINT_SELECTOR = [
  '#submit_assignment_form',
  '.submit_assignment_link',
  '[data-testid="submit-button"]',
  'form.submission_form button[type="submit"]',
  'form#submit_assignment_form button[type="submit"]',
].join(', ');

const CHECKLIST_ITEMS = [
  { id: 'file-name', text: 'My file has a sensible name' },
  { id: 'reread', text: "I've re-read the first and last paragraph" },
  { id: 'rubric', text: 'The rubric items are covered', rubricLink: true },
  { id: 'refs', text: 'My references match my citations' },
];

/**
 * Find a plausible submit affordance defensively. Hints only — never a hard requirement, and
 * never wired to intercept the click.
 * @returns {Element|null}
 */
function findSubmitAffordance() {
  try {
    return document.querySelector(SUBMIT_HINT_SELECTOR);
  } catch {
    return null;
  }
}

/**
 * A small secondary button that scrolls to the rubric translator card, when one is mounted.
 * @returns {HTMLButtonElement}
 */
function buildRubricJumpButton() {
  const btn = companionButton(
    '↳ Jump to rubric',
    () => {
      const rubricCard = document.getElementById(RUBRIC_CARD_ID);
      if (rubricCard && typeof rubricCard.scrollIntoView === 'function') {
        rubricCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    },
    { secondary: true }
  );
  btn.style.marginLeft = '8px';
  btn.style.padding = '1px 8px';
  btn.style.fontSize = '11px';
  return btn;
}

/**
 * Render the fixed 4-item checklist. Checkboxes are exempt from attachAccessibleHandler — plain
 * change listeners only.
 * @param {HTMLElement} body
 */
function buildChecklist(body) {
  const list = document.createElement('ul');
  list.className = CHECKLIST_CLASS;
  list.style.listStyle = 'none';
  list.style.margin = '0 0 10px 0';
  list.style.padding = '0';

  CHECKLIST_ITEMS.forEach((item, index) => {
    const li = document.createElement('li');
    li.style.margin = '6px 0';

    const checkboxId = `assist-submit-check-item-${index}`;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.id = checkboxId;

    const label = document.createElement('label');
    label.setAttribute('for', checkboxId);
    label.textContent = item.text;
    label.style.marginLeft = '8px';

    checkbox.addEventListener('change', () => {
      label.style.textDecoration = checkbox.checked ? 'line-through' : 'none';
    });

    li.appendChild(checkbox);
    li.appendChild(label);
    if (item.rubricLink) {
      li.appendChild(buildRubricJumpButton());
    }
    list.appendChild(li);
  });

  body.appendChild(list);
}

/**
 * Read the `citationIndex` projection and adapt each skeleton record into the shape
 * `checkReferences` expects (an author array + a plain year string it can normalise).
 * Defensive: any unexpected shape degrades to an empty list, never a throw.
 * @returns {Promise<Object[]>}
 */
async function loadCitationRecords() {
  try {
    const result = await chrome.storage.local.get(CITATION_INDEX_KEY);
    const raw = result && result[CITATION_INDEX_KEY];
    const list = Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object'
        ? Object.values(raw)
        : [];
    return list
      .filter(record => record && typeof record === 'object')
      .map(record => ({
        id: record.id,
        title: typeof record.title === 'string' ? record.title : '',
        authors: record.firstAuthor ? [record.firstAuthor] : [],
        year: record.year || undefined,
        type: record.assistType,
      }));
  } catch {
    return [];
  }
}

/**
 * Remove every child of `el` (own-generated content only — never used on untrusted markup).
 * @param {HTMLElement} el
 */
function clearChildren(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

/**
 * A word+icon chip for one finding category — colour is never the only signal.
 * @param {'matched'|'missing'|'unused'} kind
 * @returns {HTMLElement}
 */
function findingChip(kind) {
  if (kind === 'matched') {
    return companionChip('✅ Matched', 'calm');
  }
  if (kind === 'missing') {
    return companionChip('⚠ Cited but not in your list', 'attention');
  }
  return companionChip('📚 In your list but never cited', 'info');
}

function entryLabel(families, year) {
  const family = (families && families[0]) || 'Source';
  return year ? `${family} (${year})` : family;
}

/**
 * Render a checkReferences() result as a plain-language findings list.
 * @param {HTMLElement} resultsRegion
 * @param {Object} result
 */
function renderFindings(resultsRegion, result) {
  clearChildren(resultsRegion);

  const total =
    result.citedAndListed.length + result.citedNotListed.length + result.listedNotCited.length;
  if (total === 0) {
    const p = document.createElement('p');
    p.textContent = 'No citations found in that text yet — paste more of your essay to check it.';
    resultsRegion.appendChild(p);
    return;
  }

  const list = document.createElement('ul');
  list.style.listStyle = 'none';
  list.style.margin = '8px 0 0';
  list.style.padding = '0';

  result.citedAndListed.forEach(({ inText, citation }) => {
    const li = document.createElement('li');
    li.style.margin = '4px 0';
    const label = document.createElement('span');
    label.textContent = entryLabel(inText.families, inText.year) || citation.title || 'Source';
    li.appendChild(label);
    li.appendChild(document.createTextNode(' '));
    li.appendChild(findingChip('matched'));
    list.appendChild(li);
  });

  result.citedNotListed.forEach(entry => {
    const li = document.createElement('li');
    li.style.margin = '4px 0';
    const label = document.createElement('span');
    label.textContent = entryLabel(entry.families, entry.year);
    li.appendChild(label);
    li.appendChild(document.createTextNode(' '));
    li.appendChild(findingChip('missing'));
    list.appendChild(li);
  });

  result.listedNotCited.forEach(citation => {
    const li = document.createElement('li');
    li.style.margin = '4px 0';
    const label = document.createElement('span');
    label.textContent =
      (citation.authors && citation.authors[0]) || citation.title || 'Untitled source';
    li.appendChild(label);
    li.appendChild(document.createTextNode(' '));
    li.appendChild(findingChip('unused'));
    list.appendChild(li);
  });

  resultsRegion.appendChild(list);
}

/**
 * Run the citation check for the pasted essay text and render the outcome.
 * @param {string} essayText
 * @param {HTMLElement} resultsRegion
 * @param {HTMLElement} statusRegion
 */
async function runCitationCheck(essayText, resultsRegion, statusRegion) {
  clearChildren(resultsRegion);
  statusRegion.textContent = 'Checking your citations…';

  const records = await loadCitationRecords();
  if (records.length === 0) {
    const p = document.createElement('p');
    p.textContent =
      "You haven't saved any sources yet — save sources with the citation tool as you read, " +
      'then this check can compare them against what you cite in your essay.';
    resultsRegion.appendChild(p);
    statusRegion.textContent = 'No saved citations to check against yet.';
    return;
  }

  try {
    const text = typeof essayText === 'string' ? essayText : '';
    const result = checkReferences(text, records);
    renderFindings(resultsRegion, result);
    statusRegion.textContent = describeCheckResult(result).join(' ');
  } catch {
    statusRegion.textContent = "Couldn't check that text right now — try again in a moment.";
  }
}

/**
 * Reveal the "paste your essay" textarea + Run button in place of the trigger button.
 * @param {HTMLElement} container
 */
function revealCitationCheckForm(container) {
  clearChildren(container);

  const label = document.createElement('label');
  label.setAttribute('for', 'assist-submit-check-essay');
  label.textContent = 'Paste your essay text';
  label.style.display = 'block';
  label.style.marginBottom = '4px';

  const textarea = document.createElement('textarea');
  textarea.id = 'assist-submit-check-essay';
  textarea.rows = 6;
  textarea.style.width = '100%';
  textarea.style.boxSizing = 'border-box';

  const resultsRegion = document.createElement('div');
  resultsRegion.className = RESULTS_CLASS;

  container.appendChild(label);
  container.appendChild(textarea);
  container.appendChild(
    companionButton('▶ Run check', () => {
      runCitationCheck(textarea.value, resultsRegion, statusRegion);
    })
  );
  container.appendChild(resultsRegion);
  // Appended last so status reads alongside the findings, not above them.
  const statusRegion = companionStatusRegion(container);
}

/**
 * Add the "Check my citations" trigger button.
 * @param {HTMLElement} body
 */
function buildCitationCheckSection(body) {
  const section = document.createElement('div');
  section.style.marginTop = '10px';

  const revealBtn = companionButton(
    '🔎 Check my citations',
    () => revealCitationCheckForm(section),
    { secondary: true }
  );

  section.appendChild(revealBtn);
  body.appendChild(section);
}

/**
 * Mount the pre-submit check card near the Submit affordance on a Canvas assignment page, when
 * the 'preSubmit' companion feature is enabled. No-op otherwise. Idempotent — safe to call
 * repeatedly (e.g. on SPA navigation). Never touches the submit affordance itself.
 * @returns {Promise<void>}
 */
export async function init() {
  document.getElementById(CARD_ID)?.remove();

  let enabled = false;
  try {
    enabled = await isCompanionEnabled('preSubmit');
  } catch {
    return;
  }
  if (!enabled || !isCanvasAssignmentPage()) {
    return;
  }

  const affordance = findSubmitAffordance();
  if (!affordance) {
    return;
  }

  const { root, body } = createCompanionCard({ id: CARD_ID, title: CARD_TITLE });

  buildChecklist(body);
  buildCitationCheckSection(body);

  if (affordance.parentNode) {
    affordance.parentNode.insertBefore(root, affordance);
  } else {
    document.body.appendChild(root);
  }
}

/**
 * Remove the pre-submit check card, if present. Safe to call even when never mounted.
 */
export function cleanup() {
  document.getElementById(CARD_ID)?.remove();
}
