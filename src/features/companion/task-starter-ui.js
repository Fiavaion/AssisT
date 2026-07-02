/**
 * "Start here" task-initiation companion UI.
 *
 * Mounts a small in-flow card on a Canvas assignment page with three tiny,
 * deterministic first steps (from task-starter.js) as a checklist, plus an
 * optional 5-minute "just start" timer. Companion buttons never do anything
 * disruptive: the checklist works fully with AI off, and the AI "refine"
 * action is additive — a failure degrades to a friendly retry message, it
 * never throws and never blocks the deterministic checklist above it.
 *
 * @module features/companion/task-starter-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import {
  createCompanionCard,
  companionButton,
  companionStatusRegion,
  isCanvasAssignmentPage,
} from './companion-ui.js';
import {
  firstSteps,
  buildStepsPrompt,
  parseStepsResponse,
  STARTER_TIMER_MINUTES,
} from './task-starter.js';
import { getAIMode, generateWithAI } from '../shared/ai-feature-client.js';

const CARD_ID = 'assist-companion-task-starter';
const MAX_TEXT_CHARS = 4000;
const CHECKLIST_CLASS = 'assist-task-starter-checklist';

let timerIntervalId = null;

/**
 * Read an element's textContent (never innerHTML), trimmed and length-capped.
 * @param {string} selector
 * @returns {string}
 */
function readText(selector) {
  const el = document.querySelector(selector);
  if (!el) {
    return '';
  }
  return (el.textContent || '').trim().slice(0, MAX_TEXT_CHARS);
}

/**
 * @returns {{title: string, description: string}}
 */
function readAssignment() {
  return {
    title: readText('h1') || readText('.title'),
    description: readText('.description') || readText('#assignment_show'),
  };
}

/**
 * Build (or replace) the checklist inside `body` from a 3-step list.
 * @param {HTMLElement} body
 * @param {string[]} steps
 * @returns {HTMLElement} the checklist element
 */
function renderChecklist(body, steps) {
  body.querySelector(`.${CHECKLIST_CLASS}`)?.remove();

  const list = document.createElement('ul');
  list.className = CHECKLIST_CLASS;
  list.style.listStyle = 'none';
  list.style.margin = '0 0 10px 0';
  list.style.padding = '0';

  steps.forEach((step, index) => {
    const item = document.createElement('li');
    item.style.margin = '4px 0';

    const checkboxId = `assist-task-starter-step-${index}`;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.id = checkboxId;

    const label = document.createElement('label');
    label.setAttribute('for', checkboxId);
    label.textContent = step;
    label.style.marginLeft = '8px';

    // Checkboxes are exempt from attachAccessibleHandler — plain change listener.
    checkbox.addEventListener('change', () => {
      label.style.textDecoration = checkbox.checked ? 'line-through' : 'none';
    });

    item.appendChild(checkbox);
    item.appendChild(label);
    list.appendChild(item);
  });

  body.insertBefore(list, body.firstChild);
  return list;
}

function formatClock(totalSeconds) {
  const safe = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(safe / 60)
    .toString()
    .padStart(2, '0');
  const seconds = Math.floor(safe % 60)
    .toString()
    .padStart(2, '0');
  return `${minutes}:${seconds}`;
}

/**
 * Wire the "Start N minutes" timer button: counts down, announces
 * start/halfway/done in warm language, and can be stopped anytime.
 * @param {HTMLElement} statusRegion
 * @returns {HTMLButtonElement}
 */
function buildTimerButton(statusRegion) {
  const totalSeconds = STARTER_TIMER_MINUTES * 60;
  const startLabel = `⏱ Start ${STARTER_TIMER_MINUTES} minutes`;
  let remainingSeconds = totalSeconds;
  let halfwayAnnounced = false;

  const stopTimer = message => {
    if (timerIntervalId) {
      clearInterval(timerIntervalId);
      timerIntervalId = null;
    }
    remainingSeconds = totalSeconds;
    halfwayAnnounced = false;
    timerBtn.textContent = startLabel;
    if (message) {
      statusRegion.textContent = message;
    }
  };

  const tick = () => {
    remainingSeconds -= 1;
    if (remainingSeconds <= 0) {
      stopTimer("Time's up — however far you got, that's a real start. Nice work.");
      return;
    }
    if (!halfwayAnnounced && remainingSeconds <= totalSeconds / 2) {
      halfwayAnnounced = true;
      statusRegion.textContent = `Halfway there — ${formatClock(remainingSeconds)} left. Keep going at your own pace.`;
      return;
    }
    statusRegion.textContent = `${formatClock(remainingSeconds)} left — you're doing fine.`;
  };

  const startTimer = () => {
    remainingSeconds = totalSeconds;
    halfwayAnnounced = false;
    statusRegion.textContent = `Starting a gentle ${STARTER_TIMER_MINUTES}-minute timer — ${formatClock(remainingSeconds)} left. No pressure, just a nudge.`;
    timerBtn.textContent = '⏹ Stop timer';
    timerIntervalId = setInterval(tick, 1000);
  };

  const timerBtn = companionButton(startLabel, () => {
    if (timerIntervalId) {
      stopTimer("Timer stopped — that's okay, come back to it anytime.");
    } else {
      startTimer();
    }
  });

  return timerBtn;
}

/**
 * Add the optional "Refine steps with AI" button when an AI mode is configured and not off.
 * @param {HTMLElement} buttonsRow
 * @param {HTMLElement} body
 * @param {HTMLElement} statusRegion
 * @param {{title: string, description: string}} assignment
 */
async function maybeAddAiRefineButton(buttonsRow, body, statusRegion, assignment) {
  let modeInfo;
  try {
    modeInfo = await getAIMode('taskStarter');
  } catch {
    return;
  }
  if (!modeInfo || modeInfo.isOff) {
    return;
  }

  const aiBtn = companionButton(
    '✨ Refine steps with AI',
    async () => {
      statusRegion.textContent = 'Asking AI for steps tailored to this assignment…';
      try {
        const prompt = buildStepsPrompt(assignment);
        const { text } = await generateWithAI(prompt, modeInfo, {
          feature: 'taskStarter',
          maxTokens: 300,
        });
        const steps = parseStepsResponse(text);
        if (steps) {
          renderChecklist(body, steps);
          statusRegion.textContent = 'Steps refined for this assignment.';
        } else {
          statusRegion.textContent =
            "Couldn't quite refine those — the three steps above still work fine.";
        }
      } catch {
        statusRegion.textContent =
          "Couldn't reach AI right now — the three steps above still work fine.";
      }
    },
    { secondary: true }
  );
  buttonsRow.appendChild(aiBtn);
}

/**
 * Mount the "Start here" card on a Canvas assignment page, when the feature is enabled.
 * No-op otherwise. Idempotent — safe to call repeatedly (e.g. on SPA navigation).
 * @returns {Promise<void>}
 */
export async function init() {
  document.getElementById(CARD_ID)?.remove();
  if (timerIntervalId) {
    clearInterval(timerIntervalId);
    timerIntervalId = null;
  }

  const enabled = await isCompanionEnabled('taskStarter');
  if (!enabled || !isCanvasAssignmentPage()) {
    return;
  }

  const assignment = readAssignment();
  const descEl =
    document.querySelector('.description') || document.querySelector('#assignment_show');

  const { root, body } = createCompanionCard({
    id: CARD_ID,
    title: '▶ Start here',
    floating: !descEl,
    onClose: () => {
      if (timerIntervalId) {
        clearInterval(timerIntervalId);
        timerIntervalId = null;
      }
    },
  });

  renderChecklist(body, firstSteps(assignment));

  const buttonsRow = document.createElement('div');
  body.appendChild(buttonsRow);

  const statusRegion = companionStatusRegion(body);

  buttonsRow.appendChild(buildTimerButton(statusRegion));

  if (descEl && descEl.parentNode) {
    descEl.parentNode.insertBefore(root, descEl.nextSibling);
  } else {
    document.body.appendChild(root);
  }

  await maybeAddAiRefineButton(buttonsRow, body, statusRegion, assignment);
}

/**
 * Remove the card and stop any running timer. Idempotent.
 */
export function cleanup() {
  if (timerIntervalId) {
    clearInterval(timerIntervalId);
    timerIntervalId = null;
  }
  document.getElementById(CARD_ID)?.remove();
}
