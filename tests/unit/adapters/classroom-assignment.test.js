/**
 * Unit tests for classroom-assignment.js: one Google Classroom assignment page, read from the DOM
 * the student has open, as an AssignmentDetail. The reader accepts only what it has a measured
 * signal for; everything else comes back as "can't see it". Fixtures are synthetic; see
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
  ITEM_ID,
  WORK_ID,
  OTHER_ITEM_ID,
  OTHER_WORK_ID,
  ASSIGNMENT_URL,
  workIdFor,
  mainHtml,
  assignmentDoc,
} from './classroom-assignment-fixtures.js';

// Thu 19 Nov 2026, 10:00 local
const NOW = new Date(2026, 10, 19, 10, 0).getTime();

const read = (options, { url = ASSIGNMENT_URL, now = NOW } = {}) =>
  readClassroomAssignment(assignmentDoc(options), { url, now });

const docFrom = html => new DOMParser().parseFromString(html, 'text/html');

const MEASURED_BRIEF = [
  'Write a 1500 word reflection on one public building in your town.\nUse Harvard referencing and at least three sources.',
  'Hand in a PDF by the due date.',
];
const NOT_READY = { ok: false, reason: 'not-ready' };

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
  test('reads the title, teacher, points and the instructions as paragraphs, complete', () => {
    expect(read()).toEqual({
      ok: true,
      complete: true,
      detail: {
        title: 'Reflection on a public building',
        brief: MEASURED_BRIEF,
        dueAt: null,
        dueText: null,
        points: 100,
        criteria: [],
        fileTypes: [],
        submitted: null,
        lecturer: 'Orla Kinsella',
        feedback: { grade: null, comments: [], rubric: [] },
      },
    });
  });

  test('never reads icon names, the options menu, the meta row or the class comments', () => {
    const brief = read().detail.brief.join(' ');
    for (const text of [
      'assignment',
      'more_vert',
      'Orla Kinsella',
      '18 May',
      'Edited',
      '100 points',
      'Class comments',
      'Niamh Doyle',
      'one page or two',
    ]) {
      expect(brief).not.toContain(text);
    }
  });

  test('a work id with its base64 padding left off still ties the item to the URL', () => {
    const itemId = '12345'; // base64 "MTIzNDU=", written in the URL without the "="
    const url = `${ORIGIN}/c/${COURSE_ID}/a/${workIdFor(itemId)}/details`;
    expect(workIdFor(itemId)).toBe('MTIzNDU');
    expect(read({ itemId }, { url }).detail.title).toBe('Reflection on a public building');
  });

  test('"No due date" and "Ungraded" are neither a date nor points', () => {
    const { detail } = read({ details: ['No due date', 'Ungraded'] });
    expect(detail.dueAt).toBeNull();
    expect(detail.dueText).toBeNull();
    expect(detail.points).toBeNull();
    expect(read({ details: [] }).detail.points).toBeNull();
    expect(read({ details: ['1 point'] }).detail.points).toBe(1);
  });

  test('once a mark is returned, the points possible are read and the mark is not', () => {
    // Measured as a student on 2026-11-20: the row shows "72 /100" (aria-hidden) and says
    // "72 points out of a possible 100" to a screen reader.
    const { detail } = read({ details: ['72 points out of a possible 100', 'Due 30 Nov'] });
    expect(detail.points).toBe(100);
    expect(detail.feedback.grade).toBeNull();
    expect(detail.dueText).toBe('30 Nov');
  });
});

describe('readClassroomAssignment: which page, and which assignment', () => {
  test('a stale main hidden by an ancestor before the live one is not read', () => {
    const before = `<div style="display:none">${mainHtml({
      title: 'Old assignment',
      teacher: 'Sean Prendergast',
      instructions: 'Old brief.',
    })}</div>`;
    const result = read({ before });
    expect(result.detail.title).toBe('Reflection on a public building');
    expect(result.detail.brief).toEqual(MEASURED_BRIEF);
    expect(result.detail.lecturer).toBe('Orla Kinsella');
  });

  test('a main the browser says is not visible is not read, with no attribute to say so', () => {
    const doc = assignmentDoc({
      before: mainHtml({ title: 'Old assignment', instructions: 'Old brief.' }),
    });
    const [stale, live] = doc.querySelectorAll('[role="main"]');
    stale.checkVisibility = () => false;
    live.checkVisibility = () => true;
    const { detail } = readClassroomAssignment(doc, { url: ASSIGNMENT_URL, now: NOW });
    expect(detail.title).toBe('Reflection on a public building');
    expect(detail.brief).toEqual(MEASURED_BRIEF);
  });

  test('only a hidden main: not ready', () => {
    const doc = assignmentDoc();
    doc.querySelector('[role="main"]').checkVisibility = () => false;
    expect(readClassroomAssignment(doc, { url: ASSIGNMENT_URL, now: NOW })).toEqual(NOT_READY);
  });

  test('an item whose id is not the one in the URL: not ready, nothing of it read', () => {
    expect(read({ itemId: OTHER_ITEM_ID })).toEqual(NOT_READY);
    const urlB = `${ORIGIN}/u/0/c/${COURSE_ID}/a/${OTHER_WORK_ID}/details`;
    expect(read({}, { url: urlB })).toEqual(NOT_READY);
  });

  test('a work id that does not decode to digits ties to nothing', () => {
    const url = `${ORIGIN}/c/${COURSE_ID}/a/${workIdFor('12ab')}/details`;
    expect(read({ itemId: '12ab' }, { url })).toEqual(NOT_READY);
    expect(read({}, { url: `${ORIGIN}/c/${COURSE_ID}/a/not-base64!/details` })).toEqual(NOT_READY);
  });

  test('an h1 with no stream item: not ready, nothing read from main', () => {
    const doc = docFrom(`<html lang="en"><body><div role="main"><div>
      <div><h1>Clay tiles</h1></div>
      <div><span>Make six tiles.</span></div>
    </div><h2>Class comments</h2></div></body></html>`);
    expect(readClassroomAssignment(doc, { url: ASSIGNMENT_URL, now: NOW })).toEqual(NOT_READY);
  });

  test('a main with no h1, or no main at all: not ready', () => {
    expect(read({ title: null })).toEqual(NOT_READY);
    const doc = docFrom('<body><div>Loading…</div></body>');
    expect(readClassroomAssignment(doc, { url: ASSIGNMENT_URL, now: NOW })).toEqual(NOT_READY);
  });

  test('an h1 in a hidden branch is not the title', () => {
    const doc = assignmentDoc();
    doc
      .querySelector('[role="main"]')
      .insertAdjacentHTML('afterbegin', '<div aria-hidden="true"><h1>Old assignment</h1></div>');
    const { detail } = readClassroomAssignment(doc, { url: ASSIGNMENT_URL, now: NOW });
    expect(detail.title).toBe('Reflection on a public building');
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
});

describe('readClassroomAssignment: text in the item that is not a detail', () => {
  test.each([
    ['a mark', '<div><div>85/100</div></div>'],
    ['a status', '<div>Missing</div>'],
    ['another status', '<div><span>Turned in</span></div>'],
    [
      'a second name • text row',
      '<div><div>Ciaran Burke</div><div aria-hidden="true">•</div><div>Can I use photos?</div></div>',
    ],
  ])('%s is never the brief and changes nothing', (_name, rows) => {
    const { detail } = read({ rows });
    expect(detail.brief).toEqual(MEASURED_BRIEF);
    expect(detail.points).toBe(100);
    expect(detail.dueAt).toBeNull();
    expect(detail.dueText).toBeNull();
    expect(detail.lecturer).toBe('Orla Kinsella');
  });

  test('with no instructions block, rows in the item never become the brief', () => {
    const { detail } = read({
      instructions: null,
      rows: '<div><div>85/100</div></div><div>Missing</div><div>Private comments</div>',
    });
    expect(detail.brief).toEqual([]);
  });

  test('"100 points" beside a status word still gives 100 points', () => {
    const { detail } = read({ details: ['100 points', 'Missing'] });
    expect(detail.points).toBe(100);
    expect(detail.brief).toEqual(MEASURED_BRIEF);
  });

  test('a title that looks like a due line stays a title and gives no due date', () => {
    for (const title of ['Due process essay', 'Due Friday']) {
      const { detail } = read({ title, details: ['50 points'] });
      expect(detail.title).toBe(title);
      expect(detail.dueAt).toBeNull();
      expect(detail.dueText).toBeNull();
    }
  });

  test('an h1 that is itself a child of the item is still never read as a due line', () => {
    const doc = docFrom(`<html lang="en"><body><div role="main"><div>
      <div data-stream-item-id="${ITEM_ID}"><h1>Due Friday</h1></div>
      <div><span>Bring your sketches.</span></div>
    </div><h2>Class comments</h2></div></body></html>`);
    const { detail } = readClassroomAssignment(doc, { url: ASSIGNMENT_URL, now: NOW });
    expect(detail.title).toBe('Due Friday');
    expect(detail.dueAt).toBeNull();
    expect(detail.brief).toEqual(['Bring your sketches.']);
  });

  test('a 500-character teacher name is not taken', () => {
    expect(read({ teacher: 'A'.repeat(500) }).detail.lecturer).toBeNull();
  });
});

describe('readClassroomAssignment: the instructions', () => {
  test.each([
    ['a "Your work" panel', '<div><h2>Your work</h2><span>Assigned</span></div>'],
    ['a button', '<div><span>Hand in your work.</span><button type="button">Add</button></div>'],
    [
      'a private comment line',
      '<div><span>Private comments</span><div data-comment-id="5"><span>See me about the draft.</span></div></div>',
    ],
    [
      'a labelled panel',
      '<div aria-label="Private comments"><span>Orla Kinsella</span><span>Well done.</span></div>',
    ],
    [
      'an attachments block',
      '<div><a href="https://drive.google.com/file/d/1"><img src="x.png" alt=""><span>sketch.pdf</span></a></div>',
    ],
    ['links only', '<div><a href="https://drive.google.com/file/d/1">sketch.pdf</a></div>'],
    ['an empty block', '<div><span></span></div>'],
    ['a script', '<div><span>Use three glazes.<script>window.x = 1</script></span></div>'],
    [
      'an icon',
      '<div><span><i aria-hidden="true">attach_file</i>Bring your sketchbook.</span></div>',
    ],
  ])('the next sibling being %s gives no brief', (_name, sibling) => {
    const { detail } = read({ sibling });
    expect(detail.brief).toEqual([]);
    expect(detail.title).toBe('Reflection on a public building');
  });

  test('no next sibling gives no brief', () => {
    expect(read({ instructions: null }).detail.brief).toEqual([]);
  });

  test('formatted instructions (bold, a list, a link in a sentence) are read as text', () => {
    const { detail } = read({
      instructions:
        '<b>Read</b> the brief.<br><ul><li>Visit the building</li><li>Take <em>notes</em></li></ul>' +
        'See <a href="https://example.org/guide">the guide</a> for help.',
    });
    expect(detail.brief).toEqual([
      'Read the brief.\nVisit the building\nTake notes\nSee the guide for help.',
    ]);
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

  test('instructions there but no comments yet: complete', () => {
    expect(read({ comments: false }).complete).toBe(true);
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

  test('page text never comes back as markup', () => {
    const { detail } = read({
      title: 'Tiles &lt;b&gt;bold&lt;/b&gt;',
      instructions: 'Use <b>three</b> glazes.',
    });
    expect(detail.title).toBe('Tiles <b>bold</b>');
    expect(detail.brief).toEqual(['Use three glazes.']);
  });
});

describe('readClassroomAssignment: language', () => {
  test.each([
    ['another language', 'es'],
    ['no lang at all', null],
  ])('%s: the brief is read, no date and no points', (_name, lang) => {
    const { detail } = read({
      lang,
      teacher: 'Lucía Romero',
      details: ['100 points', 'Due 25 Nov, 23:59', 'Fecha de entrega: 25 nov'],
      instructions: 'Escribe una reflexión sobre un edificio.',
    });
    expect(detail.dueAt).toBeNull();
    expect(detail.points).toBeNull();
    expect(detail.dueText).toBe('shown on the assignment page');
    expect(detail.brief).toEqual(['Escribe una reflexión sobre un edificio.']);
    expect(detail.lecturer).toBe('Lucía Romero');
  });

  test('"en" on its own is English', () => {
    expect(read({ lang: 'en' }).detail.points).toBe(100);
  });
});

describe('readClassroomAssignment: due dates', () => {
  const due = (line, now = NOW) => {
    const { dueAt, dueText } = read({ details: ['100 points', line] }, { now }).detail;
    return { dueAt, dueText };
  };

  test('a date this year, with a time', () => {
    expect(due('Due 25 Nov, 23:59')).toEqual({
      dueAt: new Date(2026, 10, 25, 23, 59).getTime(),
      dueText: '25 Nov, 23:59',
    });
  });

  test('a date with no year, months away in another year: no date, only the words', () => {
    expect(due('Due 10 Feb', new Date(2026, 8, 20, 10, 0).getTime())).toEqual({
      dueAt: null,
      dueText: '10 Feb',
    });
  });

  test('across the new year, within 45 days either side', () => {
    expect(due('Due 5 Jan', new Date(2026, 11, 28, 10, 0).getTime()).dueAt).toBe(
      new Date(2027, 0, 5, 23, 59).getTime()
    );
    expect(due('Due 20 Dec', new Date(2027, 0, 10, 10, 0).getTime()).dueAt).toBe(
      new Date(2026, 11, 20, 23, 59).getTime()
    );
  });

  test('a date with its year is read as written', () => {
    expect(due('Due 10 Feb 2027').dueAt).toBe(new Date(2027, 1, 10, 23, 59).getTime());
  });

  test('a bare weekday does not say which week: no date, only the words', () => {
    expect(due('Due Thursday')).toEqual({ dueAt: null, dueText: 'Thursday' });
    expect(due('Due Fri, 23:59')).toEqual({ dueAt: null, dueText: 'Fri, 23:59' });
  });

  test('today, tomorrow and yesterday are read', () => {
    expect(due('Due tomorrow, 23:59').dueAt).toBe(new Date(2026, 10, 20, 23, 59).getTime());
    expect(due('Due Today').dueAt).toBe(new Date(2026, 10, 19, 23, 59).getTime());
    expect(due('Due Yesterday, 09:00').dueAt).toBe(new Date(2026, 10, 18, 9, 0).getTime());
  });

  test('work due today at a set time is given by the time alone', () => {
    expect(due('Due 08:55')).toEqual({
      dueAt: new Date(2026, 10, 19, 8, 55).getTime(),
      dueText: '08:55',
    });
  });

  test('an impossible date or time: no date, only the words', () => {
    expect(due('Due 31 Feb')).toEqual({ dueAt: null, dueText: '31 Feb' });
    expect(due('Due 25 Nov, 25:61')).toEqual({ dueAt: null, dueText: '25 Nov, 25:61' });
  });
});
