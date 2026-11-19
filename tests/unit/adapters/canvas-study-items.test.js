import {
  normalisePlannerItem,
  normaliseMissingSubmission,
  normalisePlannerAnnouncement,
  recentAnnouncements,
} from '../../../src/adapters/canvas-study-items.js';
import { bucketTimeLeft } from '../../../src/features/companion/deadline-companion.js';

const ORIGIN = 'https://ncad.instructure.com';
const NOW = new Date('2026-10-21T10:00:00Z').getTime();

const plannerAssignment = {
  plannable_id: 4412,
  plannable_type: 'assignment',
  plannable_date: '2026-10-23T22:59:00Z',
  context_type: 'Course',
  course_id: 301,
  context_name: 'Drawing Studio 2',
  html_url: '/courses/301/assignments/4412',
  new_activity: false,
  submissions: { submitted: false, excused: false, graded: false, late: false, missing: false },
  plannable: {
    id: 4412,
    title: 'Sketchbook review',
    due_at: '2026-10-23T22:59:00Z',
    points_possible: 20,
    created_at: '2026-10-01T09:00:00Z',
  },
};

describe('normalisePlannerItem', () => {
  test('maps a planner assignment to the neutral study item', () => {
    expect(normalisePlannerItem(plannerAssignment, ORIGIN)).toEqual({
      id: 'canvas:assignment:4412',
      source: 'canvas',
      courseId: '301',
      courseName: 'Drawing Studio 2',
      title: 'Sketchbook review',
      kind: 'assignment',
      dueAt: Date.parse('2026-10-23T22:59:00Z'),
      assignedAt: Date.parse('2026-10-01T09:00:00Z'),
      url: `${ORIGIN}/courses/301/assignments/4412`,
      state: 'open',
      points: 20,
    });
  });

  test('maps kinds and states', () => {
    const withType = t => ({ ...plannerAssignment, plannable_type: t });
    expect(normalisePlannerItem(withType('quiz'), ORIGIN).kind).toBe('quiz');
    expect(normalisePlannerItem(withType('discussion_topic'), ORIGIN).kind).toBe('discussion');
    expect(normalisePlannerItem(withType('planner_note'), ORIGIN).kind).toBe('note');
    expect(normalisePlannerItem(withType('something_new'), ORIGIN).kind).toBe('other');

    const withSub = s => ({
      ...plannerAssignment,
      submissions: { ...plannerAssignment.submissions, ...s },
    });
    expect(normalisePlannerItem(withSub({ submitted: true }), ORIGIN).state).toBe('submitted');
    expect(normalisePlannerItem(withSub({ missing: true }), ORIGIN).state).toBe('missing');
    expect(normalisePlannerItem(withSub({ excused: true }), ORIGIN).state).toBe('excused');
    expect(normalisePlannerItem({ ...plannerAssignment, submissions: false }, ORIGIN).state).toBe(
      'open'
    );
  });

  test('rejects a url on another origin or a non-http scheme', () => {
    const off = { ...plannerAssignment, html_url: 'https://evil.example/phish' };
    expect(normalisePlannerItem(off, ORIGIN).url).toBeNull();
    const js = { ...plannerAssignment, html_url: 'javascript:alert(1)' };
    expect(normalisePlannerItem(js, ORIGIN).url).toBeNull();
  });

  test('missing due date gives dueAt null; junk input gives null', () => {
    const undated = {
      ...plannerAssignment,
      plannable: { ...plannerAssignment.plannable, due_at: null },
    };
    expect(normalisePlannerItem(undated, ORIGIN).dueAt).toBeNull();
    expect(normalisePlannerItem(null, ORIGIN)).toBeNull();
    expect(normalisePlannerItem({}, ORIGIN)).toBeNull();
  });

  test('output carries no Canvas field names', () => {
    const keys = Object.keys(normalisePlannerItem(plannerAssignment, ORIGIN));
    expect(keys.filter(k => /_|plannable|html_url|context/.test(k))).toEqual([]);
  });
});

describe('normaliseMissingSubmission', () => {
  const missing = {
    id: 5100,
    name: 'Reflective essay',
    due_at: '2026-10-14T22:59:00Z',
    points_possible: 40,
    course_id: 301,
    html_url: `${ORIGIN}/courses/301/assignments/5100`,
    submission_types: ['online_upload'],
    course: { id: 301, name: 'Critical Studies' },
  };

  test('maps to a missing-state assignment', () => {
    expect(normaliseMissingSubmission(missing, ORIGIN)).toMatchObject({
      id: 'canvas:assignment:5100',
      courseId: '301',
      courseName: 'Critical Studies',
      title: 'Reflective essay',
      kind: 'assignment',
      state: 'missing',
      points: 40,
      url: `${ORIGIN}/courses/301/assignments/5100`,
    });
  });

  test('falls back to a supplied course name map', () => {
    const { course: _course, ...bare } = missing;
    expect(normaliseMissingSubmission(bare, ORIGIN, { 301: 'From map' }).courseName).toBe(
      'From map'
    );
    expect(normaliseMissingSubmission(bare, ORIGIN).courseName).toBe('');
  });
});

describe('one piece of work has one id, whichever list it comes from', () => {
  const missingQuiz = {
    id: 9001,
    name: 'Colour theory quiz',
    quiz_id: 77,
    due_at: '2026-10-14T22:59:00Z',
    course_id: 301,
    html_url: `${ORIGIN}/courses/301/assignments/9001`,
    submission_types: ['online_quiz'],
  };

  test('a classic quiz in the planner and in missing work share an id', () => {
    const planned = normalisePlannerItem(
      {
        ...plannerAssignment,
        plannable_id: 77,
        plannable_type: 'quiz',
        html_url: '/courses/301/quizzes/77',
        plannable: { id: 77, title: 'Colour theory quiz', due_at: '2026-10-14T22:59:00Z' },
      },
      ORIGIN
    );
    expect(planned.id).toBe(normaliseMissingSubmission(missingQuiz, ORIGIN).id);
  });

  test('a classic quiz is keyed the same even when the planner also gives its assignment id', () => {
    const planned = normalisePlannerItem(
      {
        ...plannerAssignment,
        plannable_id: 77,
        plannable_type: 'quiz',
        plannable: { id: 77, assignment_id: 9001, title: 'Colour theory quiz' },
      },
      ORIGIN
    );
    expect(planned.id).toBe(normaliseMissingSubmission(missingQuiz, ORIGIN).id);
  });

  test('a graded discussion in the planner and in missing work share an id', () => {
    const planned = normalisePlannerItem(
      {
        ...plannerAssignment,
        plannable_id: 640,
        plannable_type: 'discussion_topic',
        html_url: '/courses/301/discussion_topics/640',
        plannable: { id: 640, assignment_id: 9002, title: 'Crit response', todo_date: null },
      },
      ORIGIN
    );
    const missing = normaliseMissingSubmission(
      { ...missingQuiz, id: 9002, quiz_id: undefined, name: 'Crit response' },
      ORIGIN
    );
    expect(planned.id).toBe(missing.id);
    expect(planned.kind).toBe('discussion');
  });

  test('an ungraded discussion keeps its own id', () => {
    const planned = normalisePlannerItem(
      {
        ...plannerAssignment,
        plannable_id: 641,
        plannable_type: 'discussion_topic',
        plannable: { id: 641, title: 'Introduce yourself' },
      },
      ORIGIN
    );
    expect(planned.id).toBe('canvas:discussion_topic:641');
  });
});

describe('work the student has marked as done', () => {
  test('a planner override marking it complete reads as complete', () => {
    const done = normalisePlannerItem(
      { ...plannerAssignment, planner_override: { id: 3, marked_complete: true } },
      ORIGIN
    );
    expect(done.state).toBe('complete');
    const notDone = normalisePlannerItem(
      { ...plannerAssignment, planner_override: { id: 3, marked_complete: false } },
      ORIGIN
    );
    expect(notDone.state).toBe('open');
  });

  test('submitted and excused still say so even when also marked complete', () => {
    const both = s => ({
      ...plannerAssignment,
      submissions: { ...plannerAssignment.submissions, ...s },
      planner_override: { marked_complete: true },
    });
    expect(normalisePlannerItem(both({ submitted: true }), ORIGIN).state).toBe('submitted');
    expect(normalisePlannerItem(both({ excused: true }), ORIGIN).state).toBe('excused');
  });
});

describe('normalised items feed the deadline logic', () => {
  test('bucketing accepts study items directly', () => {
    const planner = normalisePlannerItem(plannerAssignment, ORIGIN);
    const missing = normaliseMissingSubmission(
      {
        id: 1,
        name: 'Old one',
        due_at: '2026-10-14T22:59:00Z',
        course_id: 3,
        points_possible: 10,
        html_url: '/courses/3/assignments/1',
      },
      ORIGIN
    );
    expect(bucketTimeLeft(planner.dueAt, NOW).bucket).toBe('this-week');
    expect(bucketTimeLeft(missing.dueAt, NOW).bucket).toBe('past');
  });
});

describe('announcements in the planner', () => {
  const plannerAnnouncement = {
    plannable_id: 902,
    plannable_type: 'announcement',
    plannable_date: '2026-10-20T08:30:00Z',
    context_type: 'Course',
    course_id: 301,
    context_name: 'Drawing Studio 2',
    html_url: '/courses/301/discussion_topics/902',
    plannable: {
      id: 902,
      title: 'Studio closed on Friday',
      created_at: '2026-10-20T08:30:00Z',
      updated_at: '2026-10-20T08:30:00Z',
      message: '<p>Do not carry this body over</p>',
    },
  };

  test('an announcement is not work, so it is not a planner study item', () => {
    expect(normalisePlannerItem(plannerAnnouncement, ORIGIN)).toBeNull();
  });

  test('maps an announcement to its course, title, posted time and same-origin link, no body', () => {
    const item = normalisePlannerAnnouncement(plannerAnnouncement, ORIGIN);
    expect(item).toEqual({
      id: 'canvas:announcement:902',
      courseId: '301',
      courseName: 'Drawing Studio 2',
      title: 'Studio closed on Friday',
      postedAt: Date.parse('2026-10-20T08:30:00Z'),
      url: `${ORIGIN}/courses/301/discussion_topics/902`,
    });
    expect(JSON.stringify(item)).not.toContain('Do not carry');
  });

  test('refuses anything that is not an announcement, has no title, or links off the origin', () => {
    expect(normalisePlannerAnnouncement(plannerAssignment, ORIGIN)).toBeNull();
    expect(
      normalisePlannerAnnouncement(
        { ...plannerAnnouncement, plannable: { ...plannerAnnouncement.plannable, title: '' } },
        ORIGIN
      )
    ).toBeNull();
    expect(normalisePlannerAnnouncement(null, ORIGIN)).toBeNull();
    const elsewhere = { ...plannerAnnouncement, html_url: 'https://evil.example/x' };
    expect(normalisePlannerAnnouncement(elsewhere, ORIGIN).url).toBeNull();
  });

  test('falls back to the planner date, then the created time, for when it was posted', () => {
    const noPosted = { ...plannerAnnouncement, plannable_date: undefined };
    expect(normalisePlannerAnnouncement(noPosted, ORIGIN).postedAt).toBe(
      Date.parse('2026-10-20T08:30:00Z')
    );
  });

  test('recentAnnouncements keeps the last 14 days, drops ones not yet posted, newest first, at most 5', () => {
    const at = days => NOW + days * 24 * 60 * 60 * 1000;
    const make = (id, days) => ({ id: `a${id}`, postedAt: at(days), title: `T${id}` });
    const picked = recentAnnouncements(
      [
        make(1, -20),
        make(2, -3),
        make(3, 2),
        make(4, -1),
        make(5, -13),
        make(6, -0.5),
        make(7, -2),
        make(8, -4),
        make(9, -5),
      ],
      NOW
    );
    expect(picked.map(a => a.id)).toEqual(['a6', 'a4', 'a7', 'a2', 'a8']);
    expect(recentAnnouncements([{ id: 'x', postedAt: null }], NOW)).toEqual([]);
  });
});
