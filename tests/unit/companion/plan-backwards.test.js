import { planBackwards } from '../../../src/features/companion/plan-backwards.js';

const SHAME = /overdue|\blate\b|missed|failed|\bfail\b|urgent|penalt|behind|too little/i;
const at = (dayOffset, hour = 10) => new Date(2026, 9, 24 + dayOffset, hour, 0).getTime();
const startOfDay = ms => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
const now = at(0);

describe('planBackwards', () => {
  test.each([
    ['no due date', null],
    ['an undefined due date', undefined],
    ['a due date that has passed', at(-1)],
    ['a due time earlier today', at(0, 9)],
    ['not a number', 'soon'],
  ])('gives no steps for %s', (_name, dueAt) => {
    expect(planBackwards({ dueAt, now })).toEqual([]);
  });

  test.each([
    [2, 3],
    [3, 3],
    [4, 4],
    [6, 4],
    [7, 5],
    [30, 5],
  ])('%i days left gives %i steps', (days, count) => {
    expect(planBackwards({ dueAt: at(days, 17), now })).toHaveLength(count);
  });

  test.each([2, 3, 4, 6, 7, 14, 30])(
    'with %i days left: first step today, last on the due day, dates rise, none in the past',
    days => {
      const steps = planBackwards({ dueAt: at(days, 17), now });
      expect(steps[0].at).toBe(startOfDay(now));
      expect(steps[steps.length - 1].at).toBe(startOfDay(at(days, 17)));
      for (let i = 1; i < steps.length; i += 1) {
        expect(steps[i].at).toBeGreaterThan(steps[i - 1].at);
      }
      for (const step of steps) {
        expect(step.at).toBeGreaterThanOrEqual(startOfDay(now));
      }
    }
  );

  test('a longer plan walks through understand, gather, draft, check, hand in', () => {
    const steps = planBackwards({ dueAt: at(14, 17), now });
    expect(steps.map(s => s.key)).toEqual(['understand', 'gather', 'draft', 'check', 'handin']);
  });

  test('with one day left it collapses to a start today and a hand in on the due day', () => {
    const steps = planBackwards({ dueAt: at(1, 17), now });
    expect(steps.map(s => s.key)).toEqual(['start', 'handin']);
    expect(steps[0].at).toBe(startOfDay(now));
    expect(steps[1].at).toBe(startOfDay(at(1)));
    expect(steps[0].text).toMatch(/read the brief/i);
    expect(steps[1].text).toMatch(/check/i);
  });

  test('due later today gives one step today', () => {
    const steps = planBackwards({ dueAt: at(0, 23), now });
    expect(steps).toHaveLength(1);
    expect(steps[0].at).toBe(startOfDay(now));
    expect(steps[0].text).toMatch(/read the brief/i);
    expect(steps[0].text).toMatch(/hand/i);
  });

  test('a quiz and a discussion are worded for what they are', () => {
    const quiz = planBackwards({ dueAt: at(14, 17), now, kind: 'quiz' });
    const discussion = planBackwards({ dueAt: at(14, 17), now, kind: 'discussion' });
    const work = planBackwards({ dueAt: at(14, 17), now, kind: 'assignment' });
    expect(quiz.map(s => s.text)).not.toEqual(work.map(s => s.text));
    expect(discussion.map(s => s.text)).not.toEqual(work.map(s => s.text));
    expect(quiz.find(s => s.key === 'handin').text).toMatch(/quiz/i);
    expect(discussion.find(s => s.key === 'draft').text).toMatch(/post/i);
  });

  test('an unknown kind is treated as an assignment', () => {
    expect(planBackwards({ dueAt: at(14, 17), now, kind: 'banana' })).toEqual(
      planBackwards({ dueAt: at(14, 17), now, kind: 'assignment' })
    );
  });

  test('the check step mentions the marking points when there are some', () => {
    const withCriteria = planBackwards({ dueAt: at(14, 17), now, criteriaCount: 4 });
    const without = planBackwards({ dueAt: at(14, 17), now, criteriaCount: 0 });
    expect(withCriteria.find(s => s.key === 'check').text).toMatch(/marking|checklist/i);
    expect(without.find(s => s.key === 'check').text).not.toMatch(/marking|checklist/i);
  });

  test.each(['assignment', 'quiz', 'discussion'])('wording for %s is calm and short', kind => {
    for (const days of [0, 1, 3, 14]) {
      for (const step of planBackwards({ dueAt: at(days, 17), now, kind, criteriaCount: 3 })) {
        expect(step.text).not.toMatch(SHAME);
        expect(step.text.length).toBeLessThan(100);
      }
    }
  });
});
