/**
 * Focus sessions — a Focusmate/Forest-style timer that lives ON the assignment page.
 *
 * The point is proximity: starting a focus session where the task already is removes a
 * context-switch that a separate app/tab would add. Non-punitive by design — stopping early is
 * fine and still counts, streak language never shames a gap day ("Fresh start", never
 * "streak lost/broken"), and there are no red/failure states anywhere in this module.
 *
 * @module features/companion/focus-sessions-ui
 */

import {
  createCompanionCard,
  companionButton,
  companionStatusRegion,
  isCanvasAssignmentPage,
} from './companion-ui.js';
import { isCompanionEnabled } from './companion-settings.js';

export const CARD_ID = 'assist-companion-focus';
export const STATS_STORAGE_KEY = 'companionFocusStats';

/** Selectable session lengths, in minutes. */
export const SESSION_MINUTES = [25, 15, 10];

const TITLE_SELECTORS = [
  '#assignment_show h1.title',
  '.assignment-title',
  'h1.title',
  '#content h1',
  'h1',
];

// ---- Pure stats math (directly unit-testable) -----------------------------------------------

/**
 * Coerce a value to a non-negative integer, defaulting to 0 for anything else (NaN, negative,
 * missing, wrong type) — so corrupt/missing storage never produces NaN downstream.
 * @param {*} value
 * @returns {number}
 */
function toNonNegInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

/**
 * Local calendar day key 'YYYY-MM-DD' for an epoch-ms timestamp.
 * @param {number} ms
 * @returns {string}
 */
function dayKeyOf(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Whole calendar days between two 'YYYY-MM-DD' keys (to minus from). Returns null if either key
 * is missing/malformed so callers can treat it as "no prior data" rather than crashing.
 * @param {*} fromKey
 * @param {*} toKey
 * @returns {number|null}
 */
function daysBetweenKeys(fromKey, toKey) {
  const re = /^(\d{4})-(\d{2})-(\d{2})$/;
  const fromMatch = typeof fromKey === 'string' ? re.exec(fromKey) : null;
  const toMatch = typeof toKey === 'string' ? re.exec(toKey) : null;
  if (!fromMatch || !toMatch) {
    return null;
  }
  const from = Date.UTC(Number(fromMatch[1]), Number(fromMatch[2]) - 1, Number(fromMatch[3]));
  const to = Date.UTC(Number(toMatch[1]), Number(toMatch[2]) - 1, Number(toMatch[3]));
  return Math.round((to - from) / 86400000);
}

/**
 * Pure reducer: fold one completed (or honestly-stopped-early) focus session into the running
 * stats. Resilient to missing/corrupt input — never produces NaN, never throws.
 *
 * Same day as the last session -> sessionsToday+1, streak untouched.
 * Exactly one calendar day after the last session -> streak+1, sessionsToday resets to 1.
 * Any gap (or no prior session at all) -> a kind fresh start: streak=1, sessionsToday=1.
 * totalSessions always increments by 1.
 *
 * @param {{lastDayKey?: string, sessionsToday?: number, totalSessions?: number, streakDays?: number}} stats
 * @param {number|Date} completedAt
 * @returns {{lastDayKey: string, sessionsToday: number, totalSessions: number, streakDays: number}}
 */
export function updateFocusStats(stats, completedAt) {
  const prev = stats && typeof stats === 'object' ? stats : {};
  const prevDayKey = typeof prev.lastDayKey === 'string' ? prev.lastDayKey : null;
  const sessionsToday = toNonNegInt(prev.sessionsToday);
  const totalSessions = toNonNegInt(prev.totalSessions);
  const streakDays = toNonNegInt(prev.streakDays);

  const completedMs = completedAt instanceof Date ? completedAt.getTime() : Number(completedAt);
  const safeCompletedMs = Number.isFinite(completedMs) ? completedMs : Date.now();
  const todayKey = dayKeyOf(safeCompletedMs);

  const diffDays = daysBetweenKeys(prevDayKey, todayKey);

  let nextSessionsToday;
  let nextStreakDays;
  if (diffDays === 0) {
    nextSessionsToday = sessionsToday + 1;
    nextStreakDays = streakDays;
  } else if (diffDays === 1) {
    nextSessionsToday = 1;
    nextStreakDays = streakDays + 1;
  } else {
    // A gap of 2+ days, or no usable prior data — a kind fresh start, never a "broken streak".
    nextSessionsToday = 1;
    nextStreakDays = 1;
  }

  return {
    lastDayKey: todayKey,
    sessionsToday: nextSessionsToday,
    totalSessions: totalSessions + 1,
    streakDays: nextStreakDays,
  };
}

/**
 * Warm, non-shaming streak/session line for the card. Never mentions a broken/lost streak.
 * @param {{sessionsToday?: number, streakDays?: number}} stats
 * @returns {string}
 */
export function streakLabel(stats) {
  const sessionsToday = toNonNegInt(stats && stats.sessionsToday);
  const streakDays = toNonNegInt(stats && stats.streakDays);
  if (streakDays >= 2) {
    return `🔥 ${streakDays}-day rhythm`;
  }
  return `Today: ${sessionsToday} session${sessionsToday === 1 ? '' : 's'}`;
}

async function readStats() {
  try {
    const result = await chrome.storage.local.get(STATS_STORAGE_KEY);
    const raw = result && result[STATS_STORAGE_KEY];
    return raw && typeof raw === 'object'
      ? raw
      : { lastDayKey: null, sessionsToday: 0, totalSessions: 0, streakDays: 0 };
  } catch {
    return { lastDayKey: null, sessionsToday: 0, totalSessions: 0, streakDays: 0 };
  }
}

async function recordSession(completedAt) {
  const prev = await readStats();
  const next = updateFocusStats(prev, completedAt);
  try {
    await chrome.storage.local.set({ [STATS_STORAGE_KEY]: next });
  } catch {
    // A storage write failure must never break the running UI.
  }
  return next;
}

// ---- UI ---------------------------------------------------------------------------------------

function formatMMSS(totalSeconds) {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mm = String(Math.floor(safe / 60)).padStart(2, '0');
  const ss = String(safe % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function findTitleAnchor() {
  for (const selector of TITLE_SELECTORS) {
    const el = document.querySelector(selector);
    if (el) {
      return el;
    }
  }
  return null;
}

let card = null;
let intervalId = null;

/**
 * Build the card DOM and wire the duration-choice -> countdown -> stop/complete flow.
 * @param {HTMLElement} body
 * @param {HTMLElement} statusRegion
 */
function buildCard(body, statusRegion) {
  const chooser = document.createElement('div');
  chooser.className = 'assist-companion-focus-chooser';

  const countdown = document.createElement('p');
  countdown.className = 'assist-companion-focus-countdown';
  countdown.style.fontSize = '20px';
  countdown.style.fontWeight = '700';
  countdown.style.margin = '8px 0';
  countdown.hidden = true;

  const stats = document.createElement('p');
  stats.className = 'assist-companion-focus-stats';
  stats.style.margin = '4px 0 0';

  let stopBtn = null;

  const showChooser = () => {
    countdown.hidden = true;
    if (stopBtn) {
      stopBtn.remove();
      stopBtn = null;
    }
    chooser.hidden = false;
  };

  const finishSession = async (elapsedSeconds, { early }) => {
    clearInterval(intervalId);
    intervalId = null;
    countdown.hidden = true;
    if (stopBtn) {
      stopBtn.remove();
      stopBtn = null;
    }

    const givenMinutes = Math.max(1, Math.round(elapsedSeconds / 60));
    const nextStats = await recordSession(Date.now());
    const label = streakLabel(nextStats);

    statusRegion.textContent = early
      ? `You gave it ${givenMinutes} minute${givenMinutes === 1 ? '' : 's'} — that counts. ${label}`
      : `Nice work — you completed a ${givenMinutes}-minute focus session. ${label}`;

    showChooser();
  };

  const startSession = minutes => {
    chooser.hidden = true;
    countdown.hidden = false;

    const totalSeconds = minutes * 60;
    let remaining = totalSeconds;
    let halfwayAnnounced = false;

    countdown.textContent = formatMMSS(remaining);
    statusRegion.textContent = `Focus session started — ${minutes} minutes. You've got this.`;

    stopBtn = companionButton(
      'Stop early',
      () => {
        const elapsedSeconds = totalSeconds - remaining;
        finishSession(elapsedSeconds, { early: true });
      },
      { secondary: true }
    );
    body.insertBefore(stopBtn, stats);

    intervalId = setInterval(() => {
      remaining -= 1;
      countdown.textContent = formatMMSS(Math.max(0, remaining));

      const elapsedSeconds = totalSeconds - remaining;
      if (!halfwayAnnounced && elapsedSeconds >= totalSeconds / 2 && remaining > 0) {
        halfwayAnnounced = true;
        statusRegion.textContent = `Halfway there — ${formatMMSS(remaining)} left. Keep going at your own pace.`;
      }

      if (remaining <= 0) {
        finishSession(totalSeconds, { early: false });
      }
    }, 1000);
  };

  for (const minutes of SESSION_MINUTES) {
    chooser.appendChild(companionButton(`${minutes} min`, () => startSession(minutes)));
  }

  body.appendChild(chooser);
  body.appendChild(countdown);
  body.appendChild(stats);

  readStats().then(current => {
    stats.textContent = streakLabel(current);
  });
}

/**
 * Gate on the companion toggle + being on a Canvas assignment page, then mount the card.
 * Idempotent — a second call while already mounted is a no-op.
 * @returns {Promise<void>}
 */
export async function init() {
  if (card) {
    return;
  }
  const enabled = await isCompanionEnabled('focusSessions');
  if (!enabled || !isCanvasAssignmentPage()) {
    return;
  }
  if (document.getElementById(CARD_ID)) {
    return;
  }

  const anchor = findTitleAnchor();
  card = createCompanionCard({
    id: CARD_ID,
    title: '🍅 Focus on this',
    floating: !anchor,
    onClose: cleanup,
  });

  const statusRegion = companionStatusRegion(card.body);
  buildCard(card.body, statusRegion);

  if (anchor && anchor.parentNode) {
    anchor.insertAdjacentElement('afterend', card.root);
  } else {
    document.body.appendChild(card.root);
  }
}

/**
 * Tear down the running timer (if any) and remove the card. Idempotent.
 */
export function cleanup() {
  if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }
  document.getElementById(CARD_ID)?.remove();
  card = null;
}
