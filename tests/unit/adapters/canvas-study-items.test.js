import {
  normalisePlannerItem,
  normaliseMissingSubmission,
  normaliseAssignmentDetail,
} from '../../../src/adapters/canvas-study-items.js';
import { bucketTimeLeft, triageTasks } from '../../../src/features/companion/deadline-companion.js';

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

describe('normaliseAssignmentDetail', () => {
  const detail = {
    id: 5100,
    name: 'Reflective essay',
    course_id: 301,
    due_at: '2026-10-28T22:59:00Z',
    points_possible: 40,
    html_url: '/courses/301/assignments/5100',
    description: '<p>Write <script>alert(1)</script>about your <b>process</b>.</p>',
    rubric: [
      {
        id: '_100',
        description: 'Evidence of process',
        long_description: 'Show <i>drafts</i>',
        points: 20,
        ratings: [
          { id: '_1', description: 'Full marks', points: 20 },
          { id: '_2', description: 'No marks', points: 0 },
        ],
      },
    ],
  };

  test('returns the item plus plain-text criteria, never raw html', () => {
    const out = normaliseAssignmentDetail(detail, ORIGIN);
    expect(out.item.title).toBe('Reflective essay');
    expect(out.criteria).toEqual([
      {
        title: 'Evidence of process',
        detail: 'Show drafts',
        points: 20,
        levels: [
          { title: 'Full marks', points: 20 },
          { title: 'No marks', points: 0 },
        ],
      },
    ]);
    expect(JSON.stringify(out)).not.toMatch(/<|script/);
  });

  test('an assignment without a rubric has no criteria', () => {
    const { rubric: _rubric, ...bare } = detail;
    expect(normaliseAssignmentDetail(bare, ORIGIN).criteria).toEqual([]);
  });
});

describe('normalised items feed the deadline logic', () => {
  test('bucketing and triage accept study items directly', () => {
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

    const { ordered, top } = triageTasks([missing, planner], NOW);
    expect(ordered).toHaveLength(2);
    expect(top).toBeTruthy();
    expect(ordered[0].dueAt).toBeLessThan(ordered[1].dueAt);
  });
});
