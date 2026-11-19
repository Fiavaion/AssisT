import {
  normaliseActionEvent,
  normaliseActionEvents,
} from '../../../src/adapters/moodle-study-items.js';

const ORIGIN = 'https://moodle.ncad.example';

// Shaped after the return structure of core_calendar_get_action_events_by_timesort
// (Moodle dev docs, Web service API functions; calendar/externallib.php). Times are epoch seconds.
const assignEvent = {
  id: 4821,
  name: 'Essay 1 is due',
  activityname: 'Essay 1',
  description: '<p>Hand in <b>by noon</b></p>',
  modulename: 'assign',
  instance: 17,
  eventtype: 'due',
  timestart: 1792000000,
  timesort: 1792000000,
  overdue: false,
  course: { id: 9, fullname: 'Drawing &amp; Print', shortname: 'DP1' },
  action: {
    name: 'Add submission',
    url: `${ORIGIN}/mod/assign/view.php?id=55&action=editsubmission`,
    itemcount: 1,
    actionable: true,
  },
  url: `${ORIGIN}/mod/assign/view.php?id=55`,
};

describe('moodle-study-items', () => {
  test('maps an assignment event to a study item', () => {
    expect(normaliseActionEvent(assignEvent, ORIGIN)).toEqual({
      id: 'moodle:event:4821',
      source: 'moodle',
      courseId: '9',
      courseName: 'Drawing & Print',
      title: 'Essay 1',
      kind: 'assignment',
      dueAt: 1792000000 * 1000,
      assignedAt: null,
      // The activity page, where the brief is, not the action's "Add submission" editor.
      url: `${ORIGIN}/mod/assign/view.php?id=55`,
      state: 'open',
      points: null,
    });
  });

  test('overdue maps to the missing state', () => {
    expect(normaliseActionEvent({ ...assignEvent, overdue: true }, ORIGIN).state).toBe('missing');
  });

  test('falls back to name, timestart and the action url', () => {
    const item = normaliseActionEvent(
      {
        ...assignEvent,
        activityname: undefined,
        timesort: undefined,
        url: undefined,
        action: { url: `${ORIGIN}/mod/quiz/view.php?id=55` },
        modulename: 'quiz',
      },
      ORIGIN
    );
    expect(item.title).toBe('Essay 1 is due');
    expect(item.dueAt).toBe(1792000000 * 1000);
    expect(item.url).toBe(`${ORIGIN}/mod/quiz/view.php?id=55`);
    expect(item.kind).toBe('quiz');
  });

  test('unknown module is an event; no course is an empty name', () => {
    const item = normaliseActionEvent(
      { ...assignEvent, modulename: 'lti', course: undefined },
      ORIGIN
    );
    expect(item.kind).toBe('event');
    expect(item.courseName).toBe('');
    expect(item.courseId).toBe('');
  });

  test('cross-origin and non-http urls are dropped', () => {
    const item = normaliseActionEvent(
      { ...assignEvent, action: { url: 'https://evil.example/x' }, url: 'javascript:alert(1)' },
      ORIGIN
    );
    expect(item.url).toBeNull();
  });

  test('text only: tags are stripped from the title and the description is never carried', () => {
    const item = normaliseActionEvent(
      { ...assignEvent, activityname: '<img src=x onerror=alert(1)>Essay <b>2</b>' },
      ORIGIN
    );
    expect(item.title).toBe('Essay 2');
    expect(JSON.stringify(item)).not.toMatch(/noon|<|onerror/);
  });

  test('drops entries without an id or a title', () => {
    expect(normaliseActionEvent(null, ORIGIN)).toBeNull();
    expect(normaliseActionEvent({ name: 'x' }, ORIGIN)).toBeNull();
    expect(normaliseActionEvent({ id: 1, name: ' ' }, ORIGIN)).toBeNull();
    expect(normaliseActionEvents([assignEvent, { id: 2 }], ORIGIN)).toHaveLength(1);
    expect(normaliseActionEvents(undefined, ORIGIN)).toEqual([]);
  });

  test('no due time is null', () => {
    expect(
      normaliseActionEvent({ ...assignEvent, timesort: 0, timestart: undefined }, ORIGIN).dueAt
    ).toBeNull();
  });
});
