/**
 * Deadline companion UI — a calm floating "what do I do next?" card for the Canvas dashboard.
 *
 * Companion feature 11 ('deadlines'): defensively scans the Canvas dashboard DOM for upcoming
 * (and recently past) work, hands it to deadline-companion.js's pure triage/time-strip math, and
 * renders a floating card built on the shared companion-ui kit. Never shame language, never
 * colour alone — see deadline-companion.js's design rule.
 *
 * @module features/companion/deadline-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import {
  createCompanionCard,
  companionButton,
  companionChip,
  isCanvasDashboard,
  isCanvasHost,
} from './companion-ui.js';
import { bucketTimeLeft, timeStripModel, triageTasks } from './deadline-companion.js';

const CARD_ID = 'assist-companion-deadlines';
const CARD_TITLE = '🧭 What do I do next?';

// Containers that plausibly hold upcoming-work times on a Canvas dashboard/page.
const CONTAINER_HINTS = [
  '.ToDoSidebarItem',
  '.PlannerItem',
  '.todo-details',
  '.ic-DashboardCard',
  'tr.assignment',
  '.assignment-list-item',
];
const CONTAINER_SELECTOR = CONTAINER_HINTS.join(', ');
const TIME_SELECTOR = 'time[datetime], [data-datetime]';

const MAX_ITEMS = 15;
const TITLE_CAP = 120;
const DAY_MS = 24 * 60 * 60 * 1000;
const FUTURE_WINDOW_MS = 30 * DAY_MS;
const PAST_WINDOW_MS = 3 * DAY_MS;

function safeText(el) {
  try {
    return el && typeof el.textContent === 'string'
      ? el.textContent.replace(/\s+/g, ' ').trim()
      : '';
  } catch {
    return '';
  }
}

function deriveDueAt(timeEl) {
  try {
    const raw = timeEl.getAttribute?.('datetime') || timeEl.getAttribute?.('data-datetime');
    if (!raw) {
      return NaN;
    }
    return Date.parse(raw);
  } catch {
    return NaN;
  }
}

function deriveTitle(container, timeEl) {
  try {
    const candidate = container?.querySelector?.('a, h1, h2, h3, h4, h5, h6') || null;
    const text = safeText(candidate) || safeText(container) || safeText(timeEl);
    return text ? text.slice(0, TITLE_CAP) : 'Untitled item';
  } catch {
    return 'Untitled item';
  }
}

/**
 * Defensively scan visible todo/planner/assignment containers for upcoming (or recently past)
 * work. Never throws on weird/missing DOM — degrades to an empty list.
 * @returns {Array<{title: string, dueAt: number}>}
 */
export function scanDashboard() {
  const now = Date.now();
  const items = [];
  const seen = new Set();

  let containers = [];
  try {
    containers = Array.from(document.querySelectorAll(CONTAINER_SELECTOR));
  } catch {
    return items;
  }

  for (const container of containers) {
    let timeEls = [];
    try {
      timeEls = Array.from(container.querySelectorAll(TIME_SELECTOR));
    } catch {
      continue;
    }

    for (const timeEl of timeEls) {
      try {
        const dueAt = deriveDueAt(timeEl);
        if (!Number.isFinite(dueAt)) {
          continue;
        }
        if (dueAt < now - PAST_WINDOW_MS || dueAt > now + FUTURE_WINDOW_MS) {
          continue;
        }

        const title = deriveTitle(container, timeEl);
        const key = `${title}::${dueAt}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);

        items.push({ title, dueAt });
        if (items.length >= MAX_ITEMS) {
          return items;
        }
      } catch {
        // A single malformed item never aborts the scan.
      }
    }
  }

  return items;
}

function buildTimeStrip(dueAt, now) {
  const model = timeStripModel(dueAt, now);
  const strip = document.createElement('span');
  strip.setAttribute('aria-label', model.description);
  strip.style.display = 'inline-flex';
  strip.style.gap = '3px';
  strip.style.verticalAlign = 'middle';

  for (let i = 0; i < model.segments; i += 1) {
    const segment = document.createElement('span');
    segment.setAttribute('aria-hidden', 'true');
    segment.style.width = '10px';
    segment.style.height = '10px';
    segment.style.borderRadius = '2px';
    segment.style.display = 'inline-block';
    segment.style.background = i < model.filled ? '#4e6f78' : '#dbe4e2';
    strip.appendChild(segment);
  }

  return strip;
}

function chipToneFor(bucket) {
  if (bucket === 'today') {
    return 'attention';
  }
  if (bucket === 'past') {
    return 'calm';
  }
  return 'info';
}

function buildEmptyMessage() {
  const empty = document.createElement('p');
  empty.textContent =
    'Nothing due that I can see on this page — open your Canvas dashboard for the full picture.';
  return empty;
}

function buildTopPick(top, topReason, now) {
  const wrap = document.createElement('div');
  wrap.className = 'assist-companion-deadlines__top';
  wrap.style.marginBottom = '10px';

  const title = document.createElement('p');
  title.style.fontWeight = '600';
  title.style.margin = '0 0 2px';
  title.textContent = top.title;
  wrap.appendChild(title);

  const reason = document.createElement('p');
  reason.style.margin = '0 0 6px';
  reason.style.fontSize = '13px';
  reason.textContent = topReason;
  wrap.appendChild(reason);

  wrap.appendChild(buildTimeStrip(top.dueAt, now));
  return wrap;
}

function buildRemainingList(tasks, now) {
  const list = document.createElement('ul');
  list.style.listStyle = 'none';
  list.style.margin = '8px 0 0';
  list.style.padding = '0';

  for (const task of tasks) {
    const item = document.createElement('li');
    item.style.display = 'flex';
    item.style.alignItems = 'center';
    item.style.gap = '8px';
    item.style.margin = '4px 0';

    const label = document.createElement('span');
    label.style.flex = '1';
    label.textContent = task.title;

    const { bucket, label: bucketLabel } = bucketTimeLeft(task.dueAt, now);
    item.appendChild(label);
    item.appendChild(companionChip(bucketLabel, chipToneFor(bucket)));
    list.appendChild(item);
  }

  return list;
}

function renderCard() {
  const tasks = scanDashboard();
  const now = Date.now();
  const { root, body } = createCompanionCard({
    id: CARD_ID,
    title: CARD_TITLE,
    floating: true,
  });

  if (tasks.length === 0) {
    body.appendChild(buildEmptyMessage());
  } else {
    const { ordered, top, topReason } = triageTasks(tasks, now);
    if (top) {
      body.appendChild(buildTopPick(top, topReason, now));
    }
    const rest = ordered.filter(task => task !== top);
    if (rest.length > 0) {
      body.appendChild(buildRemainingList(rest, now));
    }
  }

  const refresh = companionButton(
    '🔄 Refresh',
    () => {
      renderCard();
    },
    { secondary: true }
  );
  body.appendChild(refresh);

  document.body.appendChild(root);
  return root;
}

/**
 * Idempotent entry point: mounts the floating card only on the Canvas dashboard, when the
 * 'deadlines' companion feature is enabled. A repeat call safely rebuilds the same card (never
 * duplicates it — createCompanionCard replaces any existing element with the same id).
 * @returns {Promise<void>}
 */
export async function init() {
  let enabled = false;
  try {
    enabled = await isCompanionEnabled('deadlines');
  } catch {
    return;
  }
  if (!enabled) {
    return;
  }

  if (!isCanvasDashboard() && !isCanvasHost()) {
    return;
  }
  // The card is intentionally dashboard-only — no floating card on every Canvas page.
  if (!isCanvasDashboard()) {
    return;
  }

  try {
    renderCard();
  } catch {
    // A rendering failure must never break the host page.
  }
}

/**
 * Remove the floating card, if present. Safe to call even when never mounted.
 */
export function cleanup() {
  document.getElementById(CARD_ID)?.remove();
}
