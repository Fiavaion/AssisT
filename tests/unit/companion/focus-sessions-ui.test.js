/**
 * @jest-environment jsdom
 *
 * Unit tests for focus-sessions-ui.js — the non-punitive on-page focus-session companion.
 *
 * `isCompanionEnabled` (companion-settings.js) and `isCanvasAssignmentPage` (companion-ui.js) are
 * mocked with a requireActual spread so gating is fully controllable while the real card/button/
 * status-region DOM helpers stay in play for realistic UI assertions.
 *
 * Buttons are wired via attachAccessibleHandler, which listens on 'mousedown' (not 'click') — see
 * citation-save-tray.test.js for the same pattern.
 */

jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-settings.js'),
  isCompanionEnabled: jest.fn(),
}));

jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isCanvasAssignmentPage: jest.fn(),
}));

import {
  init,
  cleanup,
  updateFocusStats,
  streakLabel,
  CARD_ID,
} from '../../../src/features/companion/focus-sessions-ui.js';
import { isCompanionEnabled } from '../../../src/features/companion/companion-settings.js';
import { isCanvasAssignmentPage } from '../../../src/features/companion/companion-ui.js';

const NOW = new Date(2026, 6, 2, 12, 0, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;
const FORBIDDEN_RE = /\bbroken\b|\blost\b|\bfailed\b/i;

function dayKeyOf(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fireMousedown(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

function findButton(text) {
  return Array.from(document.querySelectorAll('.assist-companion-btn')).find(
    (b) => b.textContent === text
  );
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  jest.useRealTimers();
});

// -------------------------------------------------------------------------------------------
// updateFocusStats — pure math
// -------------------------------------------------------------------------------------------

describe('updateFocusStats', () => {
  test('same day: sessionsToday increments, streak untouched', () => {
    const prev = { lastDayKey: dayKeyOf(NOW), sessionsToday: 3, totalSessions: 10, streakDays: 5 };
    const next = updateFocusStats(prev, NOW + 1000);
    expect(next).toEqual({
      lastDayKey: dayKeyOf(NOW),
      sessionsToday: 4,
      totalSessions: 11,
      streakDays: 5,
    });
  });

  test('next day (exactly one calendar day later): streak+1, sessionsToday resets to 1', () => {
    const prev = { lastDayKey: dayKeyOf(NOW), sessionsToday: 2, totalSessions: 8, streakDays: 3 };
    const next = updateFocusStats(prev, NOW + DAY);
    expect(next).toEqual({
      lastDayKey: dayKeyOf(NOW + DAY),
      sessionsToday: 1,
      totalSessions: 9,
      streakDays: 4,
    });
  });

  test('gap day (2+ days later): kind fresh start — streak resets to 1, not "broken"', () => {
    const prev = { lastDayKey: dayKeyOf(NOW), sessionsToday: 5, totalSessions: 20, streakDays: 7 };
    const next = updateFocusStats(prev, NOW + 3 * DAY);
    expect(next).toEqual({
      lastDayKey: dayKeyOf(NOW + 3 * DAY),
      sessionsToday: 1,
      totalSessions: 21,
      streakDays: 1,
    });
  });

  test('no prior data at all (undefined stats): first-ever session', () => {
    const next = updateFocusStats(undefined, NOW);
    expect(next).toEqual({
      lastDayKey: dayKeyOf(NOW),
      sessionsToday: 1,
      totalSessions: 1,
      streakDays: 1,
    });
  });

  test('corrupt input (null object, NaN/negative/wrong-type fields) never produces NaN', () => {
    const corrupt = { lastDayKey: 12345, sessionsToday: 'abc', totalSessions: NaN, streakDays: -5 };
    const next = updateFocusStats(corrupt, NOW);
    expect(next.sessionsToday).toBe(1);
    expect(next.totalSessions).toBe(1);
    expect(next.streakDays).toBe(1);
    expect(Number.isNaN(next.sessionsToday)).toBe(false);
    expect(Number.isNaN(next.totalSessions)).toBe(false);
    expect(Number.isNaN(next.streakDays)).toBe(false);
  });

  test('completely null stats and a garbage completedAt still returns valid numbers', () => {
    const next = updateFocusStats(null, 'not-a-date');
    expect(next.sessionsToday).toBe(1);
    expect(next.totalSessions).toBe(1);
    expect(next.streakDays).toBe(1);
    expect(typeof next.lastDayKey).toBe('string');
  });

  test('accepts a Date instance for completedAt', () => {
    const prev = { lastDayKey: dayKeyOf(NOW), sessionsToday: 1, totalSessions: 1, streakDays: 1 };
    const next = updateFocusStats(prev, new Date(NOW + 1000));
    expect(next.sessionsToday).toBe(2);
    expect(next.lastDayKey).toBe(dayKeyOf(NOW));
  });

  test('totalSessions always increments regardless of branch', () => {
    const sameDay = updateFocusStats({ lastDayKey: dayKeyOf(NOW), totalSessions: 4 }, NOW);
    const nextDay = updateFocusStats({ lastDayKey: dayKeyOf(NOW), totalSessions: 4 }, NOW + DAY);
    const gapDay = updateFocusStats({ lastDayKey: dayKeyOf(NOW), totalSessions: 4 }, NOW + 5 * DAY);
    expect(sameDay.totalSessions).toBe(5);
    expect(nextDay.totalSessions).toBe(5);
    expect(gapDay.totalSessions).toBe(5);
  });
});

// -------------------------------------------------------------------------------------------
// streakLabel — kind display text
// -------------------------------------------------------------------------------------------

describe('streakLabel', () => {
  test('streak of 0 or 1 shows the plain session count, not a streak', () => {
    expect(streakLabel({ sessionsToday: 0, streakDays: 0 })).toBe('Today: 0 sessions');
    expect(streakLabel({ sessionsToday: 1, streakDays: 1 })).toBe('Today: 1 session');
  });

  test('streak of 2+ shows the warm rhythm phrasing', () => {
    expect(streakLabel({ sessionsToday: 1, streakDays: 2 })).toBe('🔥 2-day rhythm');
    expect(streakLabel({ sessionsToday: 1, streakDays: 9 })).toBe('🔥 9-day rhythm');
  });

  test('never uses shame language, at any streak value', () => {
    for (const streakDays of [0, 1, 2, 5]) {
      expect(streakLabel({ sessionsToday: 1, streakDays })).not.toMatch(FORBIDDEN_RE);
    }
  });
});

// -------------------------------------------------------------------------------------------
// UI — gating, rendering, timer behaviour, cleanup
// -------------------------------------------------------------------------------------------

describe('init — gating', () => {
  test('disabled feature: nothing is rendered', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    isCanvasAssignmentPage.mockReturnValue(true);

    await init();

    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('enabled but not a Canvas assignment page: nothing is rendered', async () => {
    isCompanionEnabled.mockResolvedValue(true);
    isCanvasAssignmentPage.mockReturnValue(false);

    await init();

    expect(document.getElementById(CARD_ID)).toBeNull();
  });
});

describe('init — rendering', () => {
  beforeEach(() => {
    isCompanionEnabled.mockResolvedValue(true);
    isCanvasAssignmentPage.mockReturnValue(true);
    document.body.innerHTML = '<h1 class="title">My Essay</h1>';
  });

  test('renders the card with a warm title and 3 duration buttons', async () => {
    await init();

    const el = document.getElementById(CARD_ID);
    expect(el).not.toBeNull();
    expect(el.getAttribute('aria-label')).toBe('🍅 Focus on this');
    expect(findButton('25 min')).toBeDefined();
    expect(findButton('15 min')).toBeDefined();
    expect(findButton('10 min')).toBeDefined();
  });

  test('is idempotent — calling init() twice does not duplicate the card', async () => {
    await init();
    await init();

    expect(document.querySelectorAll(`#${CARD_ID}`)).toHaveLength(1);
  });
});

describe('countdown + completion', () => {
  beforeEach(() => {
    isCompanionEnabled.mockResolvedValue(true);
    isCanvasAssignmentPage.mockReturnValue(true);
    document.body.innerHTML = '<h1 class="title">My Essay</h1>';
  });

  test('countdown ticks down after starting a session', async () => {
    jest.useFakeTimers();
    await init();

    fireMousedown(findButton('10 min'));
    const countdown = document.querySelector('.assist-companion-focus-countdown');
    expect(countdown.hidden).toBe(false);
    expect(countdown.textContent).toBe('10:00');

    await jest.advanceTimersByTimeAsync(3000);
    expect(countdown.textContent).toBe('09:57');
  });

  test('a fully-completed session announces kind, non-punitive language', async () => {
    jest.useFakeTimers();
    await init();

    const statusRegion = document.querySelector(`#${CARD_ID} [role="status"]`);
    fireMousedown(findButton('10 min'));
    expect(statusRegion.textContent).toMatch(/started/i);

    // Advance synchronously (fast — no per-tick microtask flush), then flush once so the
    // completion handler's chrome.storage awaits resolve.
    jest.advanceTimersByTime(10 * 60 * 1000);
    await jest.advanceTimersByTimeAsync(0);

    expect(statusRegion.textContent).toMatch(/completed/i);
    expect(statusRegion.textContent).not.toMatch(FORBIDDEN_RE);
    expect(document.body.textContent).not.toMatch(FORBIDDEN_RE);
  }, 15000);

  test('halfway through a session, a calm mid-point message is announced', async () => {
    jest.useFakeTimers();
    await init();

    const statusRegion = document.querySelector(`#${CARD_ID} [role="status"]`);
    fireMousedown(findButton('10 min'));

    jest.advanceTimersByTime(5 * 60 * 1000);
    await jest.advanceTimersByTimeAsync(0);

    expect(statusRegion.textContent).toMatch(/halfway/i);
    expect(statusRegion.textContent).not.toMatch(FORBIDDEN_RE);
  }, 15000);

  test('stopping early is framed positively — "that counts", never a failure', async () => {
    jest.useFakeTimers();
    await init();

    const statusRegion = document.querySelector(`#${CARD_ID} [role="status"]`);
    fireMousedown(findButton('25 min'));

    jest.advanceTimersByTime(2 * 60 * 1000);
    await jest.advanceTimersByTimeAsync(0);
    fireMousedown(findButton('Stop early'));
    await jest.advanceTimersByTimeAsync(0);

    expect(statusRegion.textContent).toMatch(/that counts/i);
    expect(statusRegion.textContent).not.toMatch(FORBIDDEN_RE);
    // Timer must actually stop — no further ticking after stopping early.
    expect(jest.getTimerCount()).toBe(0);
  }, 15000);
});

describe('cleanup', () => {
  beforeEach(() => {
    isCompanionEnabled.mockResolvedValue(true);
    isCanvasAssignmentPage.mockReturnValue(true);
    document.body.innerHTML = '<h1 class="title">My Essay</h1>';
  });

  test('clears a running timer and removes the card', async () => {
    jest.useFakeTimers();
    await init();
    fireMousedown(findButton('10 min'));
    expect(jest.getTimerCount()).toBeGreaterThan(0);

    cleanup();

    expect(jest.getTimerCount()).toBe(0);
    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('cleanup is safe to call when nothing was ever mounted', () => {
    expect(() => cleanup()).not.toThrow();
  });
});
