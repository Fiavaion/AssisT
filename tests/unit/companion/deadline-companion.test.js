import { bucketTimeLeft } from '../../../src/features/companion/deadline-companion.js';

const DAY = 24 * 60 * 60 * 1000;

// A fixed local reference "now": Thursday 2 July 2026, 12:00 local time.
const NOW = new Date(2026, 6, 2, 12, 0, 0).getTime();

const SHAME_WORDS = /overdue|late|missed|failed/i;

describe('bucketTimeLeft', () => {
  test('a due date a day ago buckets as past', () => {
    const result = bucketTimeLeft(NOW - DAY, NOW);
    expect(result.bucket).toBe('past');
  });

  test('past label is calm, never "overdue"', () => {
    const result = bucketTimeLeft(NOW - DAY, NOW);
    expect(result.label).toBe('ready when you are');
    expect(result.label).not.toMatch(/[—–]/);
    expect(result.label.toLowerCase()).not.toMatch(SHAME_WORDS);
  });

  test('a due date weeks ago still buckets as past, not a special shame state', () => {
    const result = bucketTimeLeft(NOW - 30 * DAY, NOW);
    expect(result.bucket).toBe('past');
    expect(result.label.toLowerCase()).not.toMatch(SHAME_WORDS);
  });

  test('due later today (23:59) buckets as today', () => {
    const dueAt = new Date(2026, 6, 2, 23, 59, 0).getTime();
    const result = bucketTimeLeft(dueAt, NOW);
    expect(result.bucket).toBe('today');
    expect(result.label).toBe('due today');
  });

  test('due earlier today buckets as today too (already-passed time, same calendar day)', () => {
    const dueAt = new Date(2026, 6, 2, 8, 0, 0).getTime();
    const result = bucketTimeLeft(dueAt, NOW);
    expect(result.bucket).toBe('today');
  });

  test('due just after midnight tomorrow (00:01) buckets as tomorrow', () => {
    const dueAt = new Date(2026, 6, 3, 0, 1, 0).getTime();
    const result = bucketTimeLeft(dueAt, NOW);
    expect(result.bucket).toBe('tomorrow');
    expect(result.label).toBe('due tomorrow');
  });

  test('the today/tomorrow boundary is the calendar date, not a rolling 24h window', () => {
    const lateToday = new Date(2026, 6, 2, 23, 59, 0).getTime();
    const earlyTomorrow = new Date(2026, 6, 3, 0, 1, 0).getTime();
    expect(bucketTimeLeft(lateToday, NOW).bucket).toBe('today');
    expect(bucketTimeLeft(earlyTomorrow, NOW).bucket).toBe('tomorrow');
  });

  test('due in 4 days buckets as this-week with a "days left" label', () => {
    const result = bucketTimeLeft(NOW + 4 * DAY, NOW);
    expect(result.bucket).toBe('this-week');
    expect(result.label).toBe('4 days left');
  });

  test('due in 7 days is still this-week (boundary)', () => {
    expect(bucketTimeLeft(NOW + 7 * DAY, NOW).bucket).toBe('this-week');
  });

  test('due in 8 days rolls into next-week', () => {
    expect(bucketTimeLeft(NOW + 8 * DAY, NOW).bucket).toBe('next-week');
  });

  test('due in 14 days is still next-week (boundary)', () => {
    expect(bucketTimeLeft(NOW + 14 * DAY, NOW).bucket).toBe('next-week');
  });

  test('due in 15+ days buckets as later', () => {
    expect(bucketTimeLeft(NOW + 15 * DAY, NOW).bucket).toBe('later');
  });

  test('no label across the whole timeline ever uses shame language', () => {
    const dueAts = [
      NOW - 60 * DAY,
      NOW - DAY,
      NOW,
      NOW + DAY,
      NOW + 4 * DAY,
      NOW + 10 * DAY,
      NOW + 40 * DAY,
    ];
    dueAts.forEach((dueAt) => {
      const { label } = bucketTimeLeft(dueAt, NOW);
      expect(label.toLowerCase()).not.toMatch(SHAME_WORDS);
    });
  });
});

