import {
  bucketTimeLeft,
  timeStripModel,
  scoreTask,
  triageTasks,
} from '../../../src/features/companion/deadline-companion.js';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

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

  test('fractionElapsed is always null (this function is never given an assignedAt)', () => {
    expect(bucketTimeLeft(NOW + DAY, NOW).fractionElapsed).toBeNull();
    expect(bucketTimeLeft(NOW - DAY, NOW).fractionElapsed).toBeNull();
    expect(bucketTimeLeft(NOW, NOW).fractionElapsed).toBeNull();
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

describe('timeStripModel', () => {
  test('defaults to a 7-day window ending at dueAt when assignedAt is omitted', () => {
    const dueAt = NOW + 3 * DAY;
    const result = timeStripModel(dueAt, NOW);
    expect(result.segments).toBe(5);
    expect(result.fraction).toBeCloseTo(4 / 7, 2);
    expect(result.filled).toBe(3);
  });

  test('uses assignedAt when provided to compute the elapsed fraction', () => {
    const assignedAt = NOW - 2 * DAY;
    const dueAt = NOW + 2 * DAY;
    const result = timeStripModel(dueAt, NOW, assignedAt);
    expect(result.fraction).toBeCloseTo(0.5, 5);
    expect(result.filled).toBe(3);
  });

  test('fraction clamps to 0 when now is before the working window starts', () => {
    const assignedAt = NOW + DAY;
    const dueAt = NOW + 5 * DAY;
    const result = timeStripModel(dueAt, NOW, assignedAt);
    expect(result.fraction).toBe(0);
    expect(result.filled).toBe(0);
  });

  test('fraction clamps to 1 once the due date has passed', () => {
    const assignedAt = NOW - 5 * DAY;
    const dueAt = NOW - DAY;
    const result = timeStripModel(dueAt, NOW, assignedAt);
    expect(result.fraction).toBe(1);
    expect(result.filled).toBe(5);
  });

  test('does not divide by zero when assignedAt equals dueAt', () => {
    const dueAt = NOW;
    expect(() => timeStripModel(dueAt, NOW, dueAt)).not.toThrow();
    const result = timeStripModel(dueAt, NOW, dueAt);
    expect(Number.isFinite(result.fraction)).toBe(true);
  });

  test('description reports segments filled plus a calm label', () => {
    const dueAt = NOW - 2 * DAY;
    const result = timeStripModel(dueAt, NOW);
    expect(result.description).toMatch(/^5 of 5 segments filled/);
  });

  test('description never uses shame language, even fully past-due', () => {
    const dueAt = NOW - 10 * DAY;
    const result = timeStripModel(dueAt, NOW);
    expect(result.description.toLowerCase()).not.toMatch(SHAME_WORDS);
  });

  test('filled never exceeds segments and never goes negative for extreme inputs', () => {
    const farFuture = timeStripModel(NOW + 400 * DAY, NOW);
    const farPast = timeStripModel(NOW - 400 * DAY, NOW - 500 * DAY, NOW - 500 * DAY);
    expect(farFuture.filled).toBeGreaterThanOrEqual(0);
    expect(farFuture.filled).toBeLessThanOrEqual(5);
    expect(farPast.filled).toBeGreaterThanOrEqual(0);
    expect(farPast.filled).toBeLessThanOrEqual(5);
  });
});

describe('scoreTask', () => {
  test('returns a finite, positive number for a normal upcoming task', () => {
    const score = scoreTask({ dueAt: NOW + 2 * DAY, effort: 2 }, NOW);
    expect(Number.isFinite(score)).toBe(true);
    expect(score).toBeGreaterThan(0);
  });

  test('a missing dueAt scores -Infinity and never throws', () => {
    expect(() => scoreTask({ effort: 2 }, NOW)).not.toThrow();
    expect(scoreTask({ effort: 2 }, NOW)).toBe(-Infinity);
    expect(scoreTask({}, NOW)).toBe(-Infinity);
  });

  test('a non-numeric dueAt scores -Infinity and never throws', () => {
    expect(() => scoreTask({ dueAt: 'tomorrow' }, NOW)).not.toThrow();
    expect(scoreTask({ dueAt: 'tomorrow' }, NOW)).toBe(-Infinity);
    expect(scoreTask({ dueAt: NaN }, NOW)).toBe(-Infinity);
  });

  test('higher effort scores higher for an identical due date', () => {
    const low = scoreTask({ dueAt: NOW + DAY, effort: 1 }, NOW);
    const mid = scoreTask({ dueAt: NOW + DAY, effort: 2 }, NOW);
    const high = scoreTask({ dueAt: NOW + DAY, effort: 3 }, NOW);
    expect(high).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(low);
  });

  test('effort defaults to 2 when omitted', () => {
    const explicit = scoreTask({ dueAt: NOW + DAY, effort: 2 }, NOW);
    const implicit = scoreTask({ dueAt: NOW + DAY }, NOW);
    expect(implicit).toBeCloseTo(explicit, 10);
  });

  test('effort is clamped into the 1-3 range', () => {
    const clampedHigh = scoreTask({ dueAt: NOW + DAY, effort: 99 }, NOW);
    const atThree = scoreTask({ dueAt: NOW + DAY, effort: 3 }, NOW);
    expect(clampedHigh).toBeCloseTo(atThree, 10);

    const clampedLow = scoreTask({ dueAt: NOW + DAY, effort: -5 }, NOW);
    const atOne = scoreTask({ dueAt: NOW + DAY, effort: 1 }, NOW);
    expect(clampedLow).toBeCloseTo(atOne, 10);
  });

  test('a higher grade weight scores higher for the same due date and effort', () => {
    const noWeight = scoreTask({ dueAt: NOW + DAY, effort: 2 }, NOW);
    const lightlyWeighted = scoreTask({ dueAt: NOW + DAY, effort: 2, weight: 10 }, NOW);
    const heavilyWeighted = scoreTask({ dueAt: NOW + DAY, effort: 2, weight: 80 }, NOW);
    expect(lightlyWeighted).toBeGreaterThan(noWeight);
    expect(heavilyWeighted).toBeGreaterThan(lightlyWeighted);
  });

  test('weight is a mild multiplier, not a dominant factor', () => {
    const noWeight = scoreTask({ dueAt: NOW + DAY, effort: 2 }, NOW);
    const maxWeight = scoreTask({ dueAt: NOW + DAY, effort: 2, weight: 100 }, NOW);
    expect(maxWeight / noWeight).toBeLessThan(2);
  });

  test('a null weight behaves the same as no weight at all', () => {
    const nullWeight = scoreTask({ dueAt: NOW + DAY, effort: 2, weight: null }, NOW);
    const noWeight = scoreTask({ dueAt: NOW + DAY, effort: 2 }, NOW);
    expect(nullWeight).toBeCloseTo(noWeight, 10);
  });

  test('past-due tasks still score positively rather than dropping to zero', () => {
    const score = scoreTask({ dueAt: NOW - DAY, effort: 2 }, NOW);
    expect(score).toBeGreaterThan(0);
  });

  test('monotonic: a strictly closer deadline never scores lower, all else equal', () => {
    let prevScore = -Infinity;
    for (let hoursLeft = 240; hoursLeft >= -240; hoursLeft -= 6) {
      const dueAt = NOW + hoursLeft * HOUR;
      const score = scoreTask({ dueAt, effort: 2, weight: 50 }, NOW);
      expect(score).toBeGreaterThanOrEqual(prevScore);
      prevScore = score;
    }
  });

  test('monotonic property also holds with no weight and default effort', () => {
    let prevScore = -Infinity;
    for (let hoursLeft = 168; hoursLeft >= 0; hoursLeft -= 12) {
      const dueAt = NOW + hoursLeft * HOUR;
      const score = scoreTask({ dueAt }, NOW);
      expect(score).toBeGreaterThanOrEqual(prevScore);
      prevScore = score;
    }
  });
});

describe('triageTasks', () => {
  test('orders tasks by descending priority score', () => {
    const tasks = [
      { id: 'a', dueAt: NOW + 10 * DAY, effort: 1 },
      { id: 'b', dueAt: NOW + DAY, effort: 3 },
      { id: 'c', dueAt: NOW + 3 * DAY, effort: 2 },
    ];
    const { ordered } = triageTasks(tasks, NOW);
    expect(ordered.map((t) => t.id)).toEqual(['b', 'c', 'a']);
  });

  test('top is the highest-scoring task', () => {
    const tasks = [
      { id: 'a', dueAt: NOW + 10 * DAY, effort: 1 },
      { id: 'b', dueAt: NOW + DAY, effort: 3 },
    ];
    const { top } = triageTasks(tasks, NOW);
    expect(top.id).toBe('b');
  });

  test('topReason is a non-empty, calm sentence', () => {
    const tasks = [{ id: 'a', dueAt: NOW + DAY, effort: 3 }];
    const { topReason } = triageTasks(tasks, NOW);
    expect(typeof topReason).toBe('string');
    expect(topReason.length).toBeGreaterThan(0);
    expect(topReason.toLowerCase()).not.toMatch(SHAME_WORDS);
  });

  test('topReason names the biggest effort when it is the driver', () => {
    const tasks = [{ id: 'a', dueAt: NOW + 3 * DAY, effort: 3 }];
    const { topReason } = triageTasks(tasks, NOW);
    expect(topReason).toBe('Biggest effort due soonest');
  });

  test('topReason for a past-due top task is calm, not alarming', () => {
    const tasks = [{ id: 'a', dueAt: NOW - DAY, effort: 2 }];
    const { topReason } = triageTasks(tasks, NOW);
    expect(topReason.toLowerCase()).not.toMatch(SHAME_WORDS);
  });

  test('tasks with no dueAt sort last and never crash the triage', () => {
    const tasks = [
      { id: 'no-date', effort: 3 },
      { id: 'has-date', dueAt: NOW + DAY, effort: 1 },
    ];
    expect(() => triageTasks(tasks, NOW)).not.toThrow();
    const { ordered } = triageTasks(tasks, NOW);
    expect(ordered[ordered.length - 1].id).toBe('no-date');
    expect(ordered[0].id).toBe('has-date');
  });

  test('an empty task list returns an empty order, null top, and no crash', () => {
    const { ordered, top, topReason } = triageTasks([], NOW);
    expect(ordered).toEqual([]);
    expect(top).toBeNull();
    expect(typeof topReason).toBe('string');
  });

  test('a task list where every task lacks a dueAt yields a null top', () => {
    const tasks = [{ id: 'a', effort: 1 }, { id: 'b', effort: 2 }];
    const { top, ordered } = triageTasks(tasks, NOW);
    expect(top).toBeNull();
    expect(ordered).toHaveLength(2);
  });

  test('handles a null or undefined tasks argument without crashing', () => {
    expect(() => triageTasks(null, NOW)).not.toThrow();
    expect(() => triageTasks(undefined, NOW)).not.toThrow();
    expect(triageTasks(null, NOW).ordered).toEqual([]);
    expect(triageTasks(undefined, NOW).top).toBeNull();
  });
});
