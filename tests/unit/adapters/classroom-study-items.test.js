import {
  parseClassroomDue,
  classroomTodoView,
  parseClassroomTodo,
} from '../../../src/adapters/classroom-study-items.js';

// Wed 21 Oct 2026, 10:00 local
const NOW = new Date(2026, 9, 21, 10, 0).getTime();
const eod = (y, m, d) => new Date(y, m, d, 23, 59).getTime();

const TODO_URL = 'https://classroom.google.com/u/0/a/not-turned-in/all';
const MISSING_URL = 'https://classroom.google.com/a/missing/all';

function docFrom(html) {
  return new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
}

// Assumed markup: grouped lists, each item an anchor to /c/<course>/a/<work>/details with leaf text
// nodes for title, course and due text, and a sibling course link.
const TODO_HTML = `
<h2>This week</h2>
<ul>
  <li>
    <a href="/u/0/c/Q09VUlNF/a/QVNTSUdO/details"><span>Essay draft</span></a>
    <a href="/u/0/c/Q09VUlNF"><span>Art History</span></a>
    <span>Due Tomorrow</span><span>100 points</span>
  </li>
  <li>
    <a href="/c/Q09VUlNF/a/U0VDT05E/details"><div>Reading log</div><div>Art History</div><div>Due Fri, 11:59 PM</div></a>
  </li>
</ul>
<h2>Later</h2>
<ul>
  <li>
    <a href="https://classroom.google.com/c/RE9T/a/VEhJUkQ/details"><span>Studio plan</span></a>
    <span>Design Studio</span><span>No due date</span>
  </li>
</ul>`;

describe('parseClassroomDue', () => {
  test.each([
    ['Due Today', 'open', eod(2026, 9, 21)],
    ['Due Tomorrow', 'open', eod(2026, 9, 22)],
    ['Due Yesterday', 'missing', eod(2026, 9, 20)],
    ['Due Fri', 'open', eod(2026, 9, 23)],
    ['Due Mon', 'open', eod(2026, 9, 26)],
    ['Due Mon', 'missing', eod(2026, 9, 19)],
    ['Due 23 Oct', 'open', eod(2026, 9, 23)],
    ['Due Oct 23', 'open', eod(2026, 9, 23)],
    ['Due 5 Jan', 'open', eod(2027, 0, 5)],
    ['Due 5 Sep', 'missing', eod(2026, 8, 5)],
    ['Due 3 Dec 2025', 'missing', eod(2025, 11, 3)],
  ])('%s (%s)', (text, mode, expected) => {
    expect(parseClassroomDue(text, NOW, mode)).toBe(expected);
  });

  test('reads an explicit time', () => {
    expect(parseClassroomDue('Due Tomorrow, 11:59 PM', NOW)).toBe(eod(2026, 9, 22));
    expect(parseClassroomDue('Due 23 Oct, 9:30 AM', NOW)).toBe(new Date(2026, 9, 23, 9, 30).getTime());
    expect(parseClassroomDue('Due Fri, 14:05', NOW)).toBe(new Date(2026, 9, 23, 14, 5).getTime());
    expect(parseClassroomDue('Due Today, 12:00 AM', NOW)).toBe(new Date(2026, 9, 21, 0, 0).getTime());
  });

  test.each(['No due date', '', 'Due soonish', 'Due 31 Feb', null, undefined, 42])(
    '%p has no due time',
    text => {
      expect(parseClassroomDue(text, NOW)).toBeNull();
    }
  );
});

describe('classroomTodoView', () => {
  test('recognises the two To-do views, with or without the account prefix', () => {
    expect(classroomTodoView(TODO_URL)).toBe('not-turned-in');
    expect(classroomTodoView('https://classroom.google.com/a/not-turned-in/all')).toBe('not-turned-in');
    expect(classroomTodoView(MISSING_URL)).toBe('missing');
  });
  test('rejects other pages and other origins', () => {
    expect(classroomTodoView('https://classroom.google.com/u/0/h')).toBeNull();
    expect(classroomTodoView('https://classroom.google.com/c/abc/a/def/details')).toBeNull();
    expect(classroomTodoView('https://evil.example/a/missing/all')).toBeNull();
    expect(classroomTodoView('nonsense')).toBeNull();
    expect(classroomTodoView(undefined)).toBeNull();
  });
});

describe('parseClassroomTodo', () => {
  test('returns a typed not-a-todo-page result', () => {
    const r = parseClassroomTodo(docFrom(TODO_HTML), { url: 'https://classroom.google.com/u/0/h', now: NOW });
    expect(r).toEqual({ ok: false, reason: 'not-todo-page', items: [] });
  });

  test('parses the not-turned-in view into study items', () => {
    const r = parseClassroomTodo(docFrom(TODO_HTML), { url: TODO_URL, now: NOW });
    expect(r.ok).toBe(true);
    expect(r.view).toBe('not-turned-in');
    expect(r.items).toHaveLength(3);
    expect(r.items[0]).toEqual({
      id: 'classroom:assignment:QVNTSUdO',
      source: 'classroom',
      courseId: 'Q09VUlNF',
      courseName: 'Art History',
      title: 'Essay draft',
      kind: 'assignment',
      dueAt: eod(2026, 9, 22),
      assignedAt: null,
      url: 'https://classroom.google.com/u/0/c/Q09VUlNF/a/QVNTSUdO/details',
      state: 'open',
      points: 100,
    });
    // everything inside one anchor
    expect(r.items[1]).toMatchObject({
      title: 'Reading log',
      courseName: 'Art History',
      dueAt: eod(2026, 9, 23),
      url: 'https://classroom.google.com/c/Q09VUlNF/a/U0VDT05E/details',
    });
    // no course link: the leftover text is the course; undated; absolute same-origin href
    expect(r.items[2]).toMatchObject({
      title: 'Studio plan',
      courseName: 'Design Studio',
      courseId: 'RE9T',
      dueAt: null,
      state: 'open',
    });
  });

  test('marks everything in the missing view as missing, and resolves weekdays backwards', () => {
    const html = `<ul><li><a href="/c/A1/a/B1/details">Sketchbook</a><span>Drawing</span><span>Due Mon</span></li></ul>`;
    const r = parseClassroomTodo(docFrom(html), { url: MISSING_URL, now: NOW });
    expect(r.view).toBe('missing');
    expect(r.items[0]).toMatchObject({ state: 'missing', dueAt: eod(2026, 9, 19), title: 'Sketchbook' });
  });

  test('de-duplicates an assignment linked twice and skips links with no title', () => {
    const html = `<ul><li><a href="/c/A1/a/B1/details"><span>Poster</span></a><a href="/c/A1/a/B1/details" aria-label="Open Poster"></a><span>Studio</span></li>
      <li><a href="/c/A1/a/B2/details"></a></li></ul>`;
    const r = parseClassroomTodo(docFrom(html), { url: TODO_URL, now: NOW });
    expect(r.items.map(i => i.id)).toEqual(['classroom:assignment:B1']);
  });

  test('falls back to the anchor aria-label when it has no text', () => {
    const html = `<ul><li><a href="/c/A1/a/B1/details" aria-label="Poster brief"></a><span>Studio</span><span>Due Today</span></li></ul>`;
    const r = parseClassroomTodo(docFrom(html), { url: TODO_URL, now: NOW });
    expect(r.items[0]).toMatchObject({ title: 'Poster brief', courseName: 'Studio', dueAt: eod(2026, 9, 21) });
  });

  test('an empty To-do page is ok with no items', () => {
    const r = parseClassroomTodo(docFrom('<p>Woohoo, no work due soon!</p>'), { url: TODO_URL, now: NOW });
    expect(r).toEqual({ ok: true, view: 'not-turned-in', items: [] });
  });

  test('never returns a foreign-origin or script url, and returns text only', () => {
    const html = `<ul><li><a href="https://evil.example/c/A1/a/B1/details"><b>Poster</b><img src=x onerror=alert(1)></a><span>Studio</span></li>
      <li><a href="javascript:alert(1)//c/A1/a/B2">Bad</a></li></ul>`;
    const r = parseClassroomTodo(docFrom(html), { url: TODO_URL, now: NOW });
    expect(r.items).toEqual([]);
  });

  test('item fields are plain strings, numbers or null', () => {
    const r = parseClassroomTodo(docFrom(TODO_HTML), { url: TODO_URL, now: NOW });
    for (const item of r.items) {
      expect(Object.values(item).every(v => v === null || typeof v !== 'object')).toBe(true);
      expect(item.title).not.toMatch(/</);
    }
  });

  test('accepts an element root as well as a document', () => {
    const doc = docFrom(`<div id="r">${TODO_HTML}</div>`);
    const r = parseClassroomTodo(doc.getElementById('r'), { url: TODO_URL, now: NOW });
    expect(r.items).toHaveLength(3);
  });

  test('a title that starts like due or status text is still the title', () => {
    const html = `
      <ul>
        <li><a href="/c/C1/a/W1/details">Assigned reading: chapter 3</a><div>Biology</div><div>Due Tomorrow</div></li>
        <li><a href="/c/C1/a/W2/details">Due process essay</a><div>Civics</div><div>Due Fri, 11:59 PM</div></li>
        <li><a href="/c/C1/a/W3/details">Late Medieval sources</a><div>History</div><div>Due Tomorrow</div></li>
        <li><a href="/c/C1/a/W4/details">Done and dusted quiz</a><div>Maths</div><div>No due date</div></li>
      </ul>`;
    const r = parseClassroomTodo(docFrom(html), { url: TODO_URL, now: NOW });
    expect(r.items.map(i => [i.title, i.courseName, i.dueAt])).toEqual([
      ['Assigned reading: chapter 3', 'Biology', eod(2026, 9, 22)],
      ['Due process essay', 'Civics', new Date(2026, 9, 23, 23, 59).getTime()],
      ['Late Medieval sources', 'History', eod(2026, 9, 22)],
      ['Done and dusted quiz', 'Maths', null],
    ]);
  });

  test('a status word on its own inside the work link is not taken for the title', () => {
    const html = `<li><a href="/c/C1/a/W1/details"><span>Assigned</span><span>Lab report</span></a>
      <span>Physics</span><span>Due Tomorrow</span></li>`;
    const r = parseClassroomTodo(docFrom(html), { url: TODO_URL, now: NOW });
    expect(r.items[0].title).toBe('Lab report');
  });

  test('skips work links inside the excluded element, such as the My week card', () => {
    const doc = docFrom(`${TODO_HTML}
      <div id="card"><a href="/c/Q09VUlNF/a/T0xE/details">Old item still on the card</a></div>`);
    const r = parseClassroomTodo(doc, {
      url: TODO_URL,
      now: NOW,
      exclude: doc.getElementById('card'),
    });
    expect(r.items.map(i => i.title)).not.toContain('Old item still on the card');
    expect(r.items).toHaveLength(3);
  });
});
