/**
 * @jest-environment jsdom
 *
 * assignment-detail.js: one assignment, as the "This assignment" card shows it, from Canvas's
 * assignment and own-submission JSON or from a Moodle assignment page's own markup. Everything
 * comes out as plain text: page HTML is parsed, never inserted.
 */

import {
  assignmentPage,
  htmlToParagraphs,
  canvasAssignmentDetail,
  moodleAssignmentDetail,
} from '../../../src/adapters/assignment-detail.js';

const loc = href => new URL(href);

describe('assignmentPage', () => {
  test.each([
    [
      'https://ncad.instructure.com/courses/7/assignments/22',
      { courseId: '7', assignmentId: '22' },
    ],
    [
      'https://ncad.instructure.com/courses/7/assignments/22/?module_item_id=3',
      { courseId: '7', assignmentId: '22' },
    ],
  ])('Canvas assignment page %s', (href, ids) => {
    expect(assignmentPage(loc(href), 'canvas')).toEqual(ids);
  });

  test.each([
    'https://ncad.instructure.com/courses/7/assignments',
    'https://ncad.instructure.com/courses/7/assignments/syllabus',
    'https://ncad.instructure.com/courses/7/assignments/22/submissions/9',
    'https://ncad.instructure.com/courses/7',
  ])('not a Canvas assignment page: %s', href => {
    expect(assignmentPage(loc(href), 'canvas')).toBeNull();
  });

  test('Moodle assignment page', () => {
    expect(
      assignmentPage(loc('https://x.moodlecloud.com/mod/assign/view.php?id=31'), 'moodle')
    ).toEqual({ cmid: '31' });
  });

  test.each([
    'https://x.moodlecloud.com/mod/assign/index.php?id=3',
    'https://x.moodlecloud.com/mod/assign/view.php',
    'https://x.moodlecloud.com/mod/assign/view.php?id=abc',
    'https://x.moodlecloud.com/mod/quiz/view.php?id=31',
  ])('not a Moodle assignment page: %s', href => {
    expect(assignmentPage(loc(href), 'moodle')).toBeNull();
  });

  test.each(['brightspace', 'classroom', 'blackboard', null])('no assignment page on %p', lms => {
    expect(
      assignmentPage(loc('https://ncad.instructure.com/courses/7/assignments/22'), lms)
    ).toBeNull();
  });
});

describe('htmlToParagraphs', () => {
  test('block elements become paragraphs, markup and scripts never survive', () => {
    const html =
      '<h2>Brief</h2><p>Write an essay on <strong>Irish design</strong>.</p>' +
      '<ul><li>1500 words</li><li>Harvard references</li></ul>' +
      '<script>alert(1)</script><img src=x onerror="alert(2)"><p>Line one<br>Line two</p>';
    expect(htmlToParagraphs(html)).toEqual([
      'Brief',
      'Write an essay on Irish design.',
      '1500 words',
      'Harvard references',
      'Line one',
      'Line two',
    ]);
  });

  test('a long paragraph is broken into short ones at sentence ends', () => {
    const sentence = 'This sentence is here to make the paragraph long enough to need breaking up.';
    const paragraphs = htmlToParagraphs(`<p>${Array(8).fill(sentence).join(' ')}</p>`);
    expect(paragraphs.length).toBeGreaterThan(1);
    for (const p of paragraphs) {
      expect(p.length).toBeLessThanOrEqual(240);
      expect(p.endsWith('.')).toBe(true);
    }
  });

  test('empty, null and whitespace-only input give no paragraphs', () => {
    expect(htmlToParagraphs('')).toEqual([]);
    expect(htmlToParagraphs(null)).toEqual([]);
    expect(htmlToParagraphs('<p>  </p><div>&nbsp;</div>')).toEqual([]);
  });
});

// ---- Canvas fixtures ----

const canvasAssignment = () => ({
  id: 22,
  name: 'Design history essay',
  description: '<p>Write <em>1500 words</em> on a designer.</p><p>Use at least three sources.</p>',
  due_at: '2026-10-31T17:00:00Z',
  points_possible: 100,
  submission_types: ['online_upload'],
  rubric: [
    {
      id: '_101',
      description: 'Argument',
      long_description: 'A clear position, held all the way through.',
      points: 40,
      ratings: [
        { id: 'r1', description: 'Strong', points: 40 },
        { id: 'r2', description: 'Developing', points: 20 },
      ],
    },
    {
      id: '_102',
      description: 'Sources',
      long_description: '',
      points: 60,
      ratings: [
        { id: 'r3', description: 'Well used', points: 60 },
        { id: 'r4', description: 'Some use', points: 30 },
      ],
    },
  ],
});

const canvasSubmission = () => ({
  id: 900,
  user_id: 55,
  grade: '72',
  score: 72,
  posted_at: '2026-11-05T10:00:00Z',
  workflow_state: 'graded',
  submission_comments: [
    { id: 1, author_id: 3, author_name: 'Dr Aoife Byrne', comment: 'A thoughtful start.' },
    { id: 2, author_id: 55, author_name: 'Sam Student', comment: 'Thank you!' },
    { id: 3, author_id: 4, author_name: '', comment: 'See the rubric notes.' },
  ],
  rubric_assessment: {
    _101: { points: 20, rating_id: 'r2', comments: 'Hold your position in the conclusion too.' },
    _102: { points: 60, rating_id: 'r3', comments: '' },
  },
});

describe('canvasAssignmentDetail', () => {
  test('steps: title, brief as text paragraphs, due date, points and rubric criteria', () => {
    const detail = canvasAssignmentDetail(canvasAssignment(), null);
    expect(detail.title).toBe('Design history essay');
    expect(detail.brief).toEqual([
      'Write 1500 words on a designer.',
      'Use at least three sources.',
    ]);
    expect(detail.dueAt).toBe(Date.parse('2026-10-31T17:00:00Z'));
    expect(detail.dueText).toBeNull();
    expect(detail.points).toBe(100);
    expect(detail.criteria).toEqual([
      {
        id: '_101',
        title: 'Argument',
        detail: 'A clear position, held all the way through.',
        points: 40,
      },
      { id: '_102', title: 'Sources', detail: '', points: 60 },
    ]);
  });

  test('feedback: comments by author, rubric results per criterion, released grade', () => {
    const { feedback } = canvasAssignmentDetail(canvasAssignment(), canvasSubmission());
    expect(feedback.grade).toBe('72 out of 100');
    expect(feedback.comments).toEqual([
      { author: 'Dr Aoife Byrne', text: 'A thoughtful start.' },
      { author: 'You', text: 'Thank you!' },
      { author: 'Your lecturer', text: 'See the rubric notes.' },
    ]);
    expect(feedback.rubric).toEqual([
      {
        title: 'Argument',
        rating: 'Developing',
        points: '20 of 40',
        comment: 'Hold your position in the conclusion too.',
      },
      { title: 'Sources', rating: 'Well used', points: '60 of 60', comment: '' },
    ]);
  });

  test('a null rubric row, a null comment or ratings that are not a list are passed over', () => {
    const assignment = canvasAssignment();
    assignment.rubric = [null, { ...assignment.rubric[0], ratings: 'not a list' }];
    const submission = canvasSubmission();
    submission.submission_comments = [null, 7, ...submission.submission_comments];
    let detail;
    expect(() => {
      detail = canvasAssignmentDetail(assignment, submission);
    }).not.toThrow();
    expect(detail.criteria.map(c => c.title)).toEqual(['Argument']);
    expect(detail.feedback.comments).toHaveLength(3);
    expect(detail.feedback.rubric[0]).toMatchObject({ title: 'Argument', rating: '' });
  });

  test('a letter or pass grade is shown as Canvas gives it', () => {
    const submission = { ...canvasSubmission(), grade: 'B+', score: 78 };
    expect(canvasAssignmentDetail(canvasAssignment(), submission).feedback.grade).toBe('B+');
  });

  test('nothing released yet: no grade, no rubric results, no comments', () => {
    const submission = {
      id: 900,
      user_id: 55,
      grade: null,
      score: null,
      posted_at: null,
      submission_comments: [],
    };
    const { feedback } = canvasAssignmentDetail(canvasAssignment(), submission);
    expect(feedback).toEqual({ grade: null, comments: [], rubric: [] });
  });

  test('missing fields do not throw', () => {
    const detail = canvasAssignmentDetail({ id: 1 }, {});
    expect(detail).toEqual({
      title: '',
      brief: [],
      dueAt: null,
      dueText: null,
      points: null,
      criteria: [],
      feedback: { grade: null, comments: [], rubric: [] },
      submitted: null,
      fileTypes: [],
    });
  });

  test.each([
    [
      ['jpg', 'PDF', ' .mp4 '],
      ['jpg', 'pdf', 'mp4'],
    ],
    [[], []],
    [undefined, []],
    ['pdf', []],
    [['', null, 'docx'], ['docx']],
  ])('fileTypes from allowed_extensions %p are %p', (allowed, expected) => {
    const detail = canvasAssignmentDetail(
      { ...canvasAssignment(), allowed_extensions: allowed },
      null
    );
    expect(detail.fileTypes).toEqual(expected);
  });

  test('comment text that looks like markup stays text', () => {
    const submission = {
      user_id: 55,
      submission_comments: [{ author_id: 3, author_name: 'A', comment: '<b>bold</b> & <i>x</i>' }],
    };
    expect(canvasAssignmentDetail({}, submission).feedback.comments[0].text).toBe(
      '<b>bold</b> & <i>x</i>'
    );
  });
});

// ---- Moodle fixtures: mod/assign/view.php as a student sees it (Moodle 4.x markup) ----

const MOODLE_HEAD = '<!doctype html><html><head><title>BIO101: Lab report | Moodle</title></head>';

const moodleBeforeFeedback = `${MOODLE_HEAD}
<body id="page-mod-assign-view" class="path-mod-assign">
<div id="page-header"><div class="page-header-headings"><h1>Lab report</h1></div></div>
<div id="region-main">
  <div class="activity-header" data-for="page-activity-header">
    <div data-region="activity-dates" class="activity-dates">
      <div><strong>Opened:</strong> Monday, 20 October 2026, 9:00 AM</div>
      <div><strong>Due:</strong> Friday, 31 October 2026, 5:00 PM</div>
    </div>
    <div class="activity-description" id="intro">
      <div class="no-overflow"><p>Write up the titration lab.</p><p>Include a results table.</p>
      <script>window.bad = 1;</script></div>
    </div>
  </div>
  <div class="gradingform_rubric">
    <table class="criteria"><tbody>
      <tr class="criterion" id="advancedgrading-criteria-1">
        <td class="description">Method</td>
        <td class="levels"><table><tr>
          <td class="level"><div class="definition">Unclear</div><div class="score">0 points</div></td>
          <td class="level"><div class="definition">Clear</div><div class="score">10 points</div></td>
        </tr></table></td>
      </tr>
      <tr class="criterion" id="advancedgrading-criteria-2">
        <td class="description">Results</td>
        <td class="levels"><table><tr>
          <td class="level"><div class="definition">Partial</div><div class="score">5 points</div></td>
          <td class="level"><div class="definition">Complete</div><div class="score">15 points</div></td>
        </tr></table></td>
      </tr>
    </tbody></table>
  </div>
  <div class="submissionstatustable">
    <table class="generaltable"><tbody>
      <tr><th class="cell c0">Submission status</th><td class="cell c1">No submissions have been made yet</td></tr>
      <tr><th class="cell c0">Grading status</th><td class="cell c1">Not marked</td></tr>
    </tbody></table>
  </div>
</div></body></html>`;

const moodleWithFeedback = `${MOODLE_HEAD}
<body id="page-mod-assign-view" class="path-mod-assign">
<div id="region-main">
  <h2>Lab report</h2>
  <div class="box generalbox boxaligncenter" id="intro"><div class="no-overflow"><p>Write up the lab.</p></div></div>
  <div class="submissionstatustable"><table class="generaltable"><tbody>
    <tr><th class="cell c0">Due date</th><td class="cell c1">Friday, 31 October 2026, 5:00 PM</td></tr>
  </tbody></table></div>
  <div class="feedback">
    <h3>Feedback</h3>
    <table class="generaltable"><tbody>
      <tr><td class="cell c0">Grade</td><td class="cell c1">18.00 / 25.00</td></tr>
      <tr><td class="cell c0">Graded on</td><td class="cell c1">Monday, 3 November 2026, 2:00 PM</td></tr>
      <tr><td class="cell c0">Graded by</td><td class="cell c1"><a href="/user/view.php?id=4"><img alt="Picture of Ciara Walsh" src="x.png">Ciara Walsh</a></td></tr>
      <tr><td class="cell c0">Feedback comments</td><td class="cell c1"><div class="no-overflow"><p>Good method.</p><p>Label your axes next time.</p></div></td></tr>
    </tbody></table>
    <div class="gradingform_rubric">
      <table class="criteria"><tbody>
        <tr class="criterion">
          <td class="description">Method</td>
          <td class="levels"><table><tr>
            <td class="level"><div class="definition">Unclear</div><div class="score">0 points</div></td>
            <td class="level checked"><div class="definition">Clear</div><div class="score">10 points</div></td>
          </tr></table></td>
          <td class="remark">Well set out.</td>
        </tr>
        <tr class="criterion">
          <td class="description">Results</td>
          <td class="levels"><table><tr>
            <td class="level checked"><div class="definition">Partial</div><div class="score">5 points</div></td>
            <td class="level"><div class="definition">Complete</div><div class="score">15 points</div></td>
          </tr></table></td>
          <td class="remark"></td>
        </tr>
      </tbody></table>
    </div>
  </div>
</div></body></html>`;

const parse = html => new DOMParser().parseFromString(html, 'text/html');

describe('moodleAssignmentDetail', () => {
  test('steps: title, intro as text, due date, rubric criteria, no feedback yet', () => {
    const detail = moodleAssignmentDetail(parse(moodleBeforeFeedback));
    expect(detail.title).toBe('Lab report');
    expect(detail.brief).toEqual(['Write up the titration lab.', 'Include a results table.']);
    expect(detail.dueText).toBe('Friday, 31 October 2026, 5:00 PM');
    // Moodle's English date, read as the student's local time.
    expect(detail.dueAt).toBe(new Date(2026, 9, 31, 17, 0).getTime());
    expect(detail.points).toBeNull();
    expect(detail.criteria).toEqual([
      { id: 'moodle-criterion-0', title: 'Method', detail: '', points: 10 },
      { id: 'moodle-criterion-1', title: 'Results', detail: '', points: 15 },
    ]);
    expect(detail.feedback).toEqual({ grade: null, comments: [], rubric: [] });
  });

  test('feedback: grade, the grader as author, comments and rubric results', () => {
    const detail = moodleAssignmentDetail(parse(moodleWithFeedback));
    expect(detail.title).toBe('Lab report');
    expect(detail.brief).toEqual(['Write up the lab.']);
    expect(detail.dueText).toBe('Friday, 31 October 2026, 5:00 PM');
    expect(detail.feedback.grade).toBe('18.00 / 25.00');
    expect(detail.feedback.comments).toEqual([
      { author: 'Ciara Walsh', text: 'Good method.\nLabel your axes next time.' },
    ]);
    expect(detail.feedback.rubric).toEqual([
      { title: 'Method', rating: 'Clear', points: '10 points', comment: 'Well set out.' },
      { title: 'Results', rating: 'Partial', points: '5 points', comment: '' },
    ]);
    // The rubric shown only inside the feedback still gives the student the checklist.
    expect(detail.criteria.map(c => c.title)).toEqual(['Method', 'Results']);
  });

  test('comments without a "Graded by" row are from "Your lecturer"', () => {
    const doc = parse(moodleWithFeedback);
    [...doc.querySelectorAll('.feedback tr')]
      .find(tr => tr.textContent.includes('Graded by'))
      .remove();
    expect(moodleAssignmentDetail(doc).feedback.comments[0].author).toBe('Your lecturer');
  });

  test('a page with none of the expected parts gives an empty detail, not an error', () => {
    const detail = moodleAssignmentDetail(
      parse('<html><head><title>Lab | Moodle</title></head><body></body></html>')
    );
    expect(detail).toEqual({
      title: 'Lab',
      brief: [],
      dueAt: null,
      dueText: null,
      points: null,
      criteria: [],
      feedback: { grade: null, comments: [], rubric: [] },
      submitted: null,
      fileTypes: [],
    });
  });

  test('a date in a form it cannot read keeps the words and gives no time', () => {
    const doc = parse(moodleBeforeFeedback);
    doc.querySelector('.activity-dates div:last-child').innerHTML =
      '<strong>Due:</strong> vendredi 31 octobre 2026, 17:00';
    const detail = moodleAssignmentDetail(doc);
    expect(detail.dueText).toBe('vendredi 31 octobre 2026, 17:00');
    expect(detail.dueAt).toBeNull();
  });

  test('the script inside the intro is never read as text', () => {
    const detail = moodleAssignmentDetail(parse(moodleBeforeFeedback));
    expect(detail.brief.join(' ')).not.toMatch(/window\.bad/);
  });
});

describe('submitted state', () => {
  test.each(['submitted', 'pending_review'])('Canvas %s is submitted', state => {
    const submission = { ...canvasSubmission(), workflow_state: state, submitted_at: null };
    expect(canvasAssignmentDetail(canvasAssignment(), submission).submitted).toBe(true);
  });

  test('Canvas: graded with a submission type or an attempt is submitted', () => {
    const base = { ...canvasSubmission(), workflow_state: 'graded', submitted_at: null };
    expect(
      canvasAssignmentDetail(canvasAssignment(), { ...base, submission_type: 'online_upload' })
        .submitted
    ).toBe(true);
    expect(canvasAssignmentDetail(canvasAssignment(), { ...base, attempt: 1 }).submitted).toBe(
      true
    );
  });

  test('Canvas: graded with nothing handed in (on paper, missing) is not claimed as submitted', () => {
    const submission = { ...canvasSubmission(), workflow_state: 'graded', submitted_at: null };
    expect(canvasAssignmentDetail(canvasAssignment(), submission).submitted).toBeNull();
    expect(
      canvasAssignmentDetail(canvasAssignment(), { ...submission, attempt: 0 }).submitted
    ).toBeNull();
  });

  test('Canvas: a submitted_at time means submitted, whatever the state', () => {
    const submission = {
      ...canvasSubmission(),
      workflow_state: 'unsubmitted',
      submitted_at: '2026-10-30T09:12:00Z',
    };
    expect(canvasAssignmentDetail(canvasAssignment(), submission).submitted).toBe(true);
  });

  test('Canvas: an unsubmitted submission is false', () => {
    const submission = {
      id: 901,
      user_id: 55,
      grade: null,
      workflow_state: 'unsubmitted',
      submitted_at: null,
      submission_comments: [],
    };
    expect(canvasAssignmentDetail(canvasAssignment(), submission).submitted).toBe(false);
  });

  test('Canvas: no submission data is null', () => {
    expect(canvasAssignmentDetail(canvasAssignment(), null).submitted).toBeNull();
    expect(
      canvasAssignmentDetail(canvasAssignment(), { user_id: 55, submission_comments: [] }).submitted
    ).toBeNull();
  });

  const moodleStatus = text =>
    parse(`<html><body><div id="region-main"><h2>Lab</h2>
      <div class="submissionstatustable"><table class="generaltable"><tbody>
        <tr><th class="cell c0">Submission status</th><td class="cell c1">${text}</td></tr>
      </tbody></table></div></div></body></html>`);

  test('Moodle: "Submitted for grading" is submitted', () => {
    expect(moodleAssignmentDetail(moodleStatus('Submitted for grading')).submitted).toBe(true);
  });

  test.each(['No submissions have been made yet', 'Draft (not submitted)'])(
    'Moodle: %s is not clearly submitted, so null',
    text => {
      expect(moodleAssignmentDetail(moodleStatus(text)).submitted).toBeNull();
    }
  );

  test('Moodle: no status row is null', () => {
    expect(moodleAssignmentDetail(parse(moodleWithFeedback)).submitted).toBeNull();
  });
});
