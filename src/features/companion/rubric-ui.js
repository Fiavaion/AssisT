/**
 * Rubric translator UI — turns a Canvas rubric table into a plain-language "am I done" checklist.
 *
 * DOM-only glue: parsing/formatting is the pure `parseRubric` / `toChecklist` /
 * `buildRephrasePrompt` / `parseRephraseResponse` from `rubric-checklist.js`. This module finds
 * the rubric table defensively, mounts an in-flow companion card directly after it, and — only
 * when an AI mode is configured and not off — offers an additive "Explain each row" gloss. The
 * checklist works fully with AI off; a failed AI call degrades to a friendly retry message and
 * never touches the checklist itself.
 *
 * @module features/companion/rubric-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import {
  createCompanionCard,
  companionButton,
  companionStatusRegion,
  isCanvasAssignmentPage,
} from './companion-ui.js';
import {
  parseRubric,
  toChecklist,
  buildRephrasePrompt,
  parseRephraseResponse,
} from './rubric-checklist.js';
import { getAIMode, generateWithAI } from '../shared/ai-feature-client.js';

const CARD_ID = 'assist-companion-rubric';
const CARD_TITLE = '📋 Rubric, in plain words';
const RUBRIC_SELECTOR = '.rubric_table, table.rubric, [data-testid="rubric"]';
const CHECKLIST_CLASS = 'assist-rubric-checklist';
const GLOSS_CLASS = 'assist-rubric-gloss';

/**
 * Find a rubric table on the page by its common Canvas hints, defensively — the hints are used
 * only as signals, never as a hard requirement (mirrors rubric-checklist.js's own stance).
 * @returns {Element|null}
 */
function findRubricTable() {
  try {
    return document.querySelector(RUBRIC_SELECTOR);
  } catch {
    return null;
  }
}

/**
 * Render the checklist into `body`. Each item is a checkbox + label; a plain `change` listener
 * (checkboxes are exempt from attachAccessibleHandler) keeps the live count in sync.
 * @param {HTMLElement} body
 * @param {Array<{id: string, text: string}>} items
 * @param {HTMLElement} statusRegion
 * @returns {HTMLUListElement}
 */
function renderChecklist(body, items, statusRegion) {
  const list = document.createElement('ul');
  list.className = CHECKLIST_CLASS;
  list.style.listStyle = 'none';
  list.style.margin = '0 0 10px 0';
  list.style.padding = '0';

  const checkboxEls = [];

  items.forEach((item, index) => {
    const li = document.createElement('li');
    li.style.margin = '6px 0';

    const checkboxId = `assist-rubric-item-${index}`;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.id = checkboxId;

    const label = document.createElement('label');
    label.setAttribute('for', checkboxId);
    label.textContent = item.text;
    label.style.marginLeft = '8px';

    // Checkboxes are exempt from attachAccessibleHandler — plain change listener.
    checkbox.addEventListener('change', () => {
      label.style.textDecoration = checkbox.checked ? 'line-through' : 'none';
      updateCount(checkboxEls, statusRegion);
    });

    checkboxEls.push(checkbox);
    li.appendChild(checkbox);
    li.appendChild(label);
    list.appendChild(li);
  });

  body.appendChild(list);
  updateCount(checkboxEls, statusRegion);
  return list;
}

/**
 * @param {HTMLInputElement[]} checkboxEls
 * @param {HTMLElement} statusRegion
 */
function updateCount(checkboxEls, statusRegion) {
  const checked = checkboxEls.filter(cb => cb.checked).length;
  statusRegion.textContent = `${checked} of ${checkboxEls.length} checked`;
}

/**
 * Append (or replace) a plain-language gloss under one checklist item.
 * @param {HTMLUListElement} list
 * @param {number} index
 * @param {string} gloss
 */
function appendGloss(list, index, gloss) {
  const li = list.children[index];
  if (!li) {
    return;
  }
  li.querySelector(`.${GLOSS_CLASS}`)?.remove();
  const p = document.createElement('p');
  p.className = GLOSS_CLASS;
  p.style.margin = '2px 0 0 26px';
  p.style.fontSize = '13px';
  p.textContent = gloss;
  li.appendChild(p);
}

/**
 * Add the optional "Explain each row" button when an AI mode is configured and not off.
 * @param {HTMLElement} body
 * @param {HTMLUListElement} list
 * @param {Array} criteria
 * @param {HTMLElement} statusRegion
 */
async function maybeAddExplainButton(body, list, criteria, statusRegion) {
  let modeInfo;
  try {
    modeInfo = await getAIMode('rubric');
  } catch {
    return;
  }
  if (!modeInfo || modeInfo.isOff) {
    return;
  }

  const explainBtn = companionButton(
    '✨ Explain each row',
    async () => {
      statusRegion.textContent = 'Asking AI to explain each row…';
      try {
        const prompt = buildRephrasePrompt(criteria);
        const { text } = await generateWithAI(prompt, modeInfo, {
          feature: 'rubric',
          maxTokens: 600,
        });
        const glosses = parseRephraseResponse(text, criteria.length);
        if (glosses) {
          glosses.forEach((gloss, index) => appendGloss(list, index, gloss));
          statusRegion.textContent = 'Explanations added below each item.';
        } else {
          statusRegion.textContent =
            "Couldn't quite explain those rows — the checklist above still works fine.";
        }
      } catch {
        statusRegion.textContent =
          "Couldn't reach AI right now — the checklist above still works fine.";
      }
    },
    { secondary: true }
  );
  body.appendChild(explainBtn);
}

/**
 * Mount the rubric translator card directly after a Canvas rubric table, when the 'rubric'
 * companion feature is enabled and a rubric is present. No-op otherwise. Idempotent — safe to
 * call repeatedly (e.g. on SPA navigation).
 * @returns {Promise<void>}
 */
export async function init() {
  document.getElementById(CARD_ID)?.remove();

  let enabled = false;
  try {
    enabled = await isCompanionEnabled('rubric');
  } catch {
    return;
  }
  if (!enabled || !isCanvasAssignmentPage()) {
    return;
  }

  const table = findRubricTable();
  if (!table) {
    return;
  }

  let items = [];
  let criteria = [];
  try {
    criteria = parseRubric(table);
    items = toChecklist(criteria);
  } catch {
    return;
  }
  if (items.length === 0) {
    return;
  }

  const { root, body } = createCompanionCard({ id: CARD_ID, title: CARD_TITLE });
  const statusRegion = companionStatusRegion(body);
  const list = renderChecklist(body, items, statusRegion);

  if (table.parentNode) {
    table.parentNode.insertBefore(root, table.nextSibling);
  } else {
    document.body.appendChild(root);
  }

  await maybeAddExplainButton(body, list, criteria, statusRegion);
}

/**
 * Remove the rubric translator card, if present. Safe to call even when never mounted.
 */
export function cleanup() {
  document.getElementById(CARD_ID)?.remove();
}
