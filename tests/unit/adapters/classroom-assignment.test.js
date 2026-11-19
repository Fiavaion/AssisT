/**
 * Unit tests for classroom-assignment.js: one Google Classroom assignment page, read from the DOM
 * the student has open, as an AssignmentDetail. Fixtures are synthetic; see
 * classroom-assignment-fixtures.js for what was measured and what was not.
 */

import {
  classroomAssignmentPage,
  readClassroomAssignment,
  MAX_INSTRUCTION_CHARS,
} from '../../../src/adapters/classroom-assignment.js';
import {
  ORIGIN,
  COURSE_ID,
  WORK_ID,
  ASSIGNMENT_URL,
  assignmentDoc,
} from './classroom-assignment-fixtures.js';

// Thu 19 Nov 2026, 10:00 local
const NOW = new Date(2026, 10, 19, 10, 0).getTime();

const read = (options, url = ASSIGNMENT_URL) =>
  readClassroomAssignment(assignmentDoc(options), { url, now: NOW });

const docFrom = html => new DOMParser().parseFromString(html, 'text/html');

describe('classroomAssignmentPage', () => {
  test.each([
    [`${ORIGIN}/c/${COURSE_ID}/a/${WORK_ID}/details`, { courseId: COURSE_ID, workId: WORK_ID }],
    [`${ORIGIN}/u/0/c/${COURSE_ID}/a/${WORK_ID}/details`, { courseId: COURSE_ID, workId: WORK_ID }],
    [
      `${ORIGIN}/u/3/c/${COURSE_ID}/a/${WORK_ID}/details/`,
      { courseId: COURSE_ID, workId: WORK_ID },
    ],
    [
      `${ORIGIN}/c/${COURSE_ID}/a/${WORK_ID}/details?hl=en`,
      { courseId: COURSE_ID, workId: WORK_ID },
    ],
  ])('%s is an assignment page', (url, expected) => {
    expect(classroomAssignmentPage(url)).toEqual(expected);
  });

  test.each([
    `${ORIGIN}/c/${COURSE_ID}`,
    `${ORIGIN}/u/0/c/${COURSE_ID}`,
    `${ORIGIN}/w/${COURSE_ID}/t/all`,
    `${ORIGIN}/a/not-turned-in/all`,
    `${ORIGIN}/h`,
    `${ORIGIN}/c/${COURSE_ID}/m/${WORK_ID}/details`,
    `${ORIGIN}/c/${COURSE_ID}/sa/${WORK_ID}/details`,
    `${ORIGIN}/c/${COURSE_ID}/mc/${WORK_ID}/details`,
    `${ORIGIN}/c/${COURSE_ID}/a/${WORK_ID}/submissions/by-status/and-sort-last-name/all`,
    `${ORIGIN}/u/x/c/${COURSE_ID}/a/${WORK_ID}/details`,
    `http://classroom.google.com/c/${COURSE_ID}/a/${WORK_ID}/details`,
    `https://classroom.google.com.example.org/c/${COURSE_ID}/a/${WORK_ID}/details`,
    `https://example.org/c/${COURSE_ID}/a/${WORK_ID}/details`,
    'not a url',
    null,
  ])('%s is not', url => {
    expect(classroomAssignmentPage(url)).toBeNull();
  });
});

describe('readClassroomAssignment: the measured page', () => {
  test('reads the title, points, teacher and the instructions as paragraphs', () => {
    const result = read();
    expect(result.ok).toBe(true);
    expect(result.complete).toBe(true);
    expect(result.detail).toEqual({
      title: 'Reflection on a public building',
      brief: [
        'Write a 1500 word reflection on one public building in your town.\nUse Harvard referencing and at least three sources.',
        'Hand in a PDF by the due date.',
      ],
      dueAt: null,
      dueText: null,
      points: 100,
      criteria: [],
      fileTypes: [],
      submitted: null,
      lecturer: 'Orla Kinsella',
      feedback: { grade: null, comments: [], rubric: [] },
    });
  });

  test('never reads icon names, tooltips, buttons, the meta row or the class comments', () => {
    const brief = read().detail.brief.join(' ');
    for (const chrome of [
      'assignment',
      'more_vert',
      'More options',
      'Assignment options',
      'Orla Kinsella',
      '18 May',
      'Edited',
      '100 points',
      'Class comments',
      'Add comment',
      'Niamh Doyle',
      'one page or two',
    ]) {
      expect(brief).not.toContain(chrome);
    }
  });

  test('a due line with a time is read as a date, and the page words are kept', () => {
    const { detail } = read({ details: ['100 points', 'Due 25 Nov, 23:59'] });
    expect(detail.dueAt).toBe(new Date(2026, 10, 25, 23, 59).getTime());
    expect(detail.dueText).toBe('25 Nov, 23:59');
    expect(detail.points).toBe(100);
  });

  test('a due line that is not a real date gives no date, only the page words', () => {
    const { detail } = read({ details: ['Due 31 Feb'] });
    expect(detail.dueAt).toBeNull();
    expect(detail.dueText).toBe('31 Feb');
  });

  test('"No due date" is not a date', () => {
    const { detail } = read({ details: ['No due date', '20 points'] });
    expect(detail.dueAt).toBeNull();
    expect(detail.dueText).toBeNull();
    expect(detail.points).toBe(20);
  });

  test('ungraded work, and work with no points row, have no points', () => {
    expect(read({ details: ['Ungraded'] }).detail.points).toBeNull();
    expect(read({ details: [] }).detail.points).toBeNull();
    expect(read({ details: ['1 point'] }).detail.points).toBe(1);
  });
});

describe('readClassroomAssignment: hostile pages', () => {
  test('a title that looks like a due line stays a title and gives no due date', () => {
    for (const title of ['Due process essay', 'Due Friday']) {
      const { detail } = read({ title, details: ['50 points'] });
      expect(detail.title).toBe(title);
      expect(detail.dueAt).toBeNull();
      expect(detail.dueText).toBeNull();
    }
  });

  test('an h1 that is itself the header block is still never read as a due line', () => {
    const doc = docFrom(`<html lang="en"><body><div role="main"><div data-stream-item-id="1">
      <h1>Due Friday</h1>
      <div><span>Bring your sketches.</span></div>
    </div><h2>Class comments</h2></div></body></html>`);
    const { detail } = readClassroomAssignment(doc, { url: ASSIGNMENT_URL, now: NOW });
    expect(detail.title).toBe('Due Friday');
    expect(detail.dueAt).toBeNull();
    expect(detail.brief).toEqual(['Bring your sketches.']);
  });

  test('an h1 in a hidden branch is not the title', () => {
    const doc = assignmentDoc();
    doc
      .querySelector('[role="main"]')
      .insertAdjacentHTML('afterbegin', '<div aria-hidden="true"><h1>Old assignment</h1></div>');
    const { detail } = readClassroomAssignment(doc, { url: ASSIGNMENT_URL, now: NOW });
    expect(detail.title).toBe('Reflection on a public building');
  });

  test('"100 points" in the instructions is prose, not the points', () => {
    const { detail } = read({
      details: ['50 points'],
      instructions: 'This task is worth 100 points of your final mark.<br>Start early.',
    });
    expect(detail.points).toBe(50);
    expect(detail.brief).toEqual([
      'This task is worth 100 points of your final mark.\nStart early.',
    ]);
  });

  test('an icon ligature next to text is not read', () => {
    const { detail } = read({
      instructions: '<i aria-hidden="true">attach_file</i>Bring your sketchbook.',
    });
    expect(detail.brief).toEqual(['Bring your sketchbook.']);
  });

  test('a main with no h1 is not ready yet', () => {
    expect(read({ title: null })).toEqual({ ok: false, reason: 'not-ready' });
  });

  test('a page with no main at all is not ready yet', () => {
    const doc = docFrom('<body><div>Loading…</div></body>');
    expect(readClassroomAssignment(doc, { url: ASSIGNMENT_URL, now: NOW })).toEqual({
      ok: false,
      reason: 'not-ready',
    });
  });

  test('the title without the instructions or the comments is read but not complete', () => {
    const result = read({ instructions: null, comments: false });
    expect(result.ok).toBe(true);
    expect(result.complete).toBe(false);
    expect(result.detail.title).toBe('Reflection on a public building');
  });

  test('no instructions but the comments heading there: complete, with no brief', () => {
    const result = read({ instructions: null });
    expect(result.complete).toBe(true);
    expect(result.detail.brief).toEqual([]);
  });

  test('a second h2 after the comments is never read', () => {
    const { detail } = read({
      extra: '<h2>Your work</h2><div><span>Assigned</span><span>Private comments</span></div>',
    });
    expect(detail.brief.join(' ')).not.toMatch(/Your work|Assigned|Private comments/);
  });

  test('an h2 inside the item ends the instructions', () => {
    const doc = docFrom(`<html lang="en"><body><div role="main"><div>
      <div><h1>Clay tiles</h1></div>
      <div><span>Make six tiles.</span></div>
      <div><h2>Class comments</h2></div>
      <div><span>Ciaran Burke: can we glaze them?</span></div>
    </div></div></body></html>`);
    const result = readClassroomAssignment(doc, { url: ASSIGNMENT_URL, now: NOW });
    expect(result.detail.brief).toEqual(['Make six tiles.']);
    expect(result.complete).toBe(true);
  });

  test('with no meta row, no teacher name is guessed', () => {
    const doc = docFrom(`<html lang="en"><body><div role="main"><div data-stream-item-id="1">
      <div><h1>Clay tiles</h1></div>
      <div><span>Make six tiles.</span></div>
    </div><h2>Class comments</h2></div></body></html>`);
    const { detail } = readClassroomAssignment(doc, { url: ASSIGNMENT_URL, now: NOW });
    expect(detail.lecturer).toBeNull();
    expect(detail.brief).toEqual(['Make six tiles.']);
  });

  test('a hidden main left over from the page before is not read', () => {
    const doc = assignmentDoc();
    const stale = doc.createElement('div');
    stale.setAttribute('role', 'main');
    stale.hidden = true;
    stale.innerHTML =
      '<div><div><h1>Old assignment</h1></div><div><span>Old brief.</span></div></div>';
    doc.body.prepend(stale);
    const { detail } = readClassroomAssignment(doc, { url: ASSIGNMENT_URL, now: NOW });
    expect(detail.title).toBe('Reflection on a public building');
    expect(detail.brief.join(' ')).not.toContain('Old brief');
  });

  test('a page from another origin, or another Classroom page, is not an assignment page', () => {
    for (const url of [
      `https://example.org/u/0/c/${COURSE_ID}/a/${WORK_ID}/details`,
      `${ORIGIN}/u/0/c/${COURSE_ID}`,
    ]) {
      expect(readClassroomAssignment(assignmentDoc(), { url, now: NOW })).toEqual({
        ok: false,
        reason: 'not-assignment-page',
      });
    }
  });

  test('very long instructions are capped', () => {
    const line = 'Look closely at the building and note one detail you had not seen before.';
    const instructions = Array.from({ length: 2000 }, () => line).join('<br>');
    const { detail } = read({ instructions });
    const total = detail.brief.reduce((sum, p) => sum + p.length, 0);
    expect(total).toBeLessThanOrEqual(MAX_INSTRUCTION_CHARS);
    expect(total).toBeGreaterThan(MAX_INSTRUCTION_CHARS / 2);
  });

  test('a long paragraph is broken at sentence ends, as the other readers do', () => {
    const sentence =
      'Visit the building at two different times of day and write down what changes. ';
    const { detail } = read({ instructions: sentence.repeat(8) });
    expect(detail.brief.length).toBeGreaterThan(1);
    for (const paragraph of detail.brief) {
      expect(paragraph.length).toBeLessThanOrEqual(240);
    }
  });

  test('in another language, no date or points are guessed and the brief is still the brief', () => {
    const { detail } = read({
      lang: 'es',
      teacher: 'Lucía Romero',
      details: ['100 puntos', 'Fecha de entrega: 25 nov, 23:59'],
      instructions: 'Escribe una reflexión sobre un edificio.',
    });
    expect(detail.dueAt).toBeNull();
    expect(detail.points).toBeNull();
    expect(detail.dueText).toBe('shown on the assignment page');
    expect(detail.brief).toEqual(['Escribe una reflexión sobre un edificio.']);
    expect(detail.lecturer).toBe('Lucía Romero');
  });

  test('page text never comes back as markup', () => {
    const { detail } = read({
      title: 'Tiles &lt;b&gt;bold&lt;/b&gt;',
      instructions: 'Use <b>three</b> glazes.<script>window.x = 1</script>',
    });
    expect(detail.title).toBe('Tiles <b>bold</b>');
    expect(detail.brief).toEqual(['Use three glazes.']);
  });
});
