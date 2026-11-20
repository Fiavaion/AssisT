import {
  parseClassroomDue,
  isClassroomDueLine,
  classroomTodoView,
  parseClassroomTodo,
} from '../../../src/adapters/classroom-study-items.js';

// Wed 21 Oct 2026, 10:00 local
const NOW = new Date(2026, 9, 21, 10, 0).getTime();
// Fri 20 Nov 2026, 08:33 local: when the student's To-do page below was measured
const MEASURED = new Date(2026, 10, 20, 8, 33).getTime();
const eod = (y, m, d) => new Date(y, m, d, 23, 59).getTime();
const at = (y, m, d, h, min) => new Date(y, m, d, h, min).getTime();

const TODO_URL = 'https://classroom.google.com/u/0/a/not-turned-in/all';
const MISSING_URL = 'https://classroom.google.com/a/missing/all';
const COURSE = 'Typography &amp; Visual Communication';

function docFrom(html) {
  return new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
}

/**
 * One row of the To-do page, element for element as a student account showed it on 2026-11-20
 * (class names left out: they are minified and change). The work link wraps everything: an icon,
 * the title and the class name, then the due line, then the same due line again in two parts for
 * narrow windows. Work with no due date has instead a third line beside the class name, "Posted
 * Yesterday", which the page holds as two pieces of text.
 */
function row({ href, title, course = COURSE, when = '', parts = [], posted = '' }) {
  const postedLine = posted ? `<p>Posted <!---->${posted}</p>` : '';
  const split = parts.length
    ? `<div style="display:none">${parts.map(p => `<p>${p}</p>`).join('')}</div>`
    : '';
  const due = when ? `<div><p>${when}</p>${split}</div>` : '';
  return `<li><span style="display:none"></span><div><a href="${href}"><div>
    <div><i aria-hidden="true">assignment</i></div>
    <div><div><div><p>${title}</p><p>${course}</p>${postedLine}</div><div></div>${due}</div></div>
  </div></a></div></li>`;
}

/** One group of the page. A closed group keeps its rows, in a block with display none. */
function section(name, rows, { open = false } = {}) {
  return `<div><div id="ucc-${name.length}">
    <div><h2>${name}</h2><div></div><div><div>${rows.length}</div></div>
      <div><span><button aria-expanded="${open}" aria-label="${name} ${rows.length}"><span aria-hidden="true"><i aria-hidden="true">keyboard_arrow_${open ? 'up' : 'down'}</i></span></button>
      <div role="tooltip" aria-hidden="true">${open ? 'Collapse' : 'Expand'}</div></span></div></div>
    <div${open ? '' : ' style="display:none"'}><ol>${rows.join('')}</ol></div>
  </div></div>`;
}

const READING_LOG = row({
  href: '/c/ODY1MTQzMjA2Nzc5/a/OTAwNTYzMzc2NzI3/details',
  title: 'Reading log — week 1',
  posted: 'Yesterday',
});
const SKETCHBOOK = row({
  href: '/c/ODY1MTQzMjA2Nzc5/a/OTAwNjE1NTIwMDcz/details',
  title: 'Sketchbook check',
  when: 'Today, 08:55',
  parts: ['Today', '08:55'],
});
const SPECIMEN = row({
  href: '/c/ODY1MTQzMjA2Nzc5/a/OTAwNjE1MjU3OTM5/details',
  title: 'Type specimen sheet',
  when: 'Tomorrow, 17:00',
  parts: ['Tomorrow', '17:00'],
});
const CRIT = row({
  href: '/c/ODY1MTQzMjA2Nzc5/a/OTAwNjEzNzkwOTk5/details',
  title: 'Crit preparation notes',
  when: 'Wednesday 25 Nov',
  parts: ['Wednesday', '25 Nov'],
});
const BRIEF = row({
  href: '/c/ODY1MTQzMjA2Nzc5/a/ODY1MTQxNjQ0Mjcz/details',
  title: 'Brief 01 — Typographic Hierarchy &amp; Editorial Systems',
  when: 'Monday 30 Nov',
  parts: ['Monday', '30 Nov'],
});

// The Assigned tab as measured: "This week" open, the other three groups closed.
const TODO_HTML = `<h1>To do</h1><div>
  ${section('No due date', [READING_LOG])}
  ${section('This week', [SKETCHBOOK, SPECIMEN], { open: true })}
  ${section('Next week', [CRIT])}
  ${section('Later', [BRIEF])}
</div>`;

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
    expect(parseClassroomDue('Due 23 Oct, 9:30 AM', NOW)).toBe(at(2026, 9, 23, 9, 30));
    expect(parseClassroomDue('Due Fri, 14:05', NOW)).toBe(at(2026, 9, 23, 14, 5));
    expect(parseClassroomDue('Due Today, 12:00 AM', NOW)).toBe(at(2026, 9, 21, 0, 0));
  });

  // The words a student account showed on 2026-11-20: To-do rows carry no "Due", an assignment
  // page does, and work due today at a set time is given by the time alone.
  test.each([
    ['Today, 08:55', at(2026, 10, 20, 8, 55)],
    ['Tomorrow, 17:00', at(2026, 10, 21, 17, 0)],
    ['Wednesday 25 Nov', eod(2026, 10, 25)],
    ['Monday 30 Nov', eod(2026, 10, 30)],
    ['Wednesday 25 Nov, 09:30', at(2026, 10, 25, 9, 30)],
    ['Due 08:55', at(2026, 10, 20, 8, 55)],
    ['Due Tomorrow, 17:00', at(2026, 10, 21, 17, 0)],
    ['Due 25 Nov', eod(2026, 10, 25)],
    ['Due 30 Nov', eod(2026, 10, 30)],
  ])('%s, as the page words it', (text, expected) => {
    expect(parseClassroomDue(text, MEASURED)).toBe(expected);
  });

  test('a weekday that does not belong to its date is not a date', () => {
    expect(parseClassroomDue('Tuesday 25 Nov', MEASURED)).toBeNull();
  });

  test.each([
    'No due date',
    '',
    'Due soonish',
    'Due 31 Feb',
    'Posted Yesterday',
    'Sketchbook check',
    'Due 25:61',
    null,
    undefined,
    42,
  ])('%p has no due time', text => {
    expect(parseClassroomDue(text, NOW)).toBeNull();
  });
});

describe('isClassroomDueLine', () => {
  test.each(['Due 08:55', 'Due Tomorrow, 17:00', 'Due 25 Nov', 'Due Wednesday 25 Nov'])(
    '%s is a due line',
    text => {
      expect(isClassroomDueLine(text)).toBe(true);
    }
  );

  test.each(['Due process essay', 'Today, 08:55', '08:55', 'Due'])('%s is not', text => {
    expect(isClassroomDueLine(text)).toBe(false);
  });
});

describe('classroomTodoView', () => {
  test('recognises the two To-do views, with or without the account prefix', () => {
    expect(classroomTodoView(TODO_URL)).toBe('not-turned-in');
    expect(classroomTodoView('https://classroom.google.com/a/not-turned-in/all')).toBe(
      'not-turned-in'
    );
    expect(classroomTodoView(MISSING_URL)).toBe('missing');
  });
  test('rejects other pages and other origins', () => {
    expect(classroomTodoView('https://classroom.google.com/u/0/h')).toBeNull();
    expect(classroomTodoView('https://classroom.google.com/c/abc/a/def/details')).toBeNull();
    expect(classroomTodoView('https://classroom.google.com/a/turned-in/all')).toBeNull();
    expect(classroomTodoView('https://evil.example/a/missing/all')).toBeNull();
    expect(classroomTodoView('nonsense')).toBeNull();
    expect(classroomTodoView(undefined)).toBeNull();
  });
});

describe('parseClassroomTodo', () => {
  test('returns a typed not-a-todo-page result', () => {
    const r = parseClassroomTodo(docFrom(TODO_HTML), {
      url: 'https://classroom.google.com/u/0/h',
      now: MEASURED,
    });
    expect(r).toEqual({ ok: false, reason: 'not-todo-page', items: [] });
  });

  test('reads the measured Assigned tab, open and closed groups alike', () => {
    const r = parseClassroomTodo(docFrom(TODO_HTML), { url: TODO_URL, now: MEASURED });
    expect(r.ok).toBe(true);
    expect(r.view).toBe('not-turned-in');
    expect(r.items.map(i => [i.title, i.dueAt])).toEqual([
      ['Reading log — week 1', null],
      ['Sketchbook check', at(2026, 10, 20, 8, 55)],
      ['Type specimen sheet', at(2026, 10, 21, 17, 0)],
      ['Crit preparation notes', eod(2026, 10, 25)],
      ['Brief 01 — Typographic Hierarchy & Editorial Systems', eod(2026, 10, 30)],
    ]);
    expect(r.items[1]).toEqual({
      id: 'classroom:assignment:OTAwNjE1NTIwMDcz',
      source: 'classroom',
      courseId: 'ODY1MTQzMjA2Nzc5',
      courseName: 'Typography & Visual Communication',
      title: 'Sketchbook check',
      kind: 'assignment',
      dueAt: at(2026, 10, 20, 8, 55),
      assignedAt: null,
      url: 'https://classroom.google.com/c/ODY1MTQzMjA2Nzc5/a/OTAwNjE1NTIwMDcz/details',
      state: 'open',
      points: null,
    });
  });

  test('"Posted Yesterday" on work with no due date is not a due date', () => {
    const html = section('No due date', [READING_LOG], { open: true });
    const r = parseClassroomTodo(docFrom(html), { url: TODO_URL, now: MEASURED });
    expect(r.items[0]).toMatchObject({ title: 'Reading log — week 1', dueAt: null });
  });

  test('the class name is the row’s own, never the count or name of the group around it', () => {
    const r = parseClassroomTodo(docFrom(TODO_HTML), { url: TODO_URL, now: MEASURED });
    expect(new Set(r.items.map(i => i.courseName))).toEqual(
      new Set(['Typography & Visual Communication'])
    );
  });

  test('leaves out work links on a page Classroom has put away', () => {
    // Classroom keeps the page the student came from in the document, hidden: here the Done tab.
    const done = row({
      href: '/c/C1/a/RE9ORQ/details',
      title: 'Handed in last week',
      when: 'Friday 13 Nov',
    });
    const doc =
      docFrom(`<c-wiz aria-hidden="true" style="display:none">${section('Done early', [done], { open: true })}</c-wiz>
      <c-wiz>${TODO_HTML}</c-wiz>`);
    const r = parseClassroomTodo(doc, { url: TODO_URL, now: MEASURED });
    expect(r.items).toHaveLength(5);
    expect(r.items.map(i => i.title)).not.toContain('Handed in last week');
  });

  test('marks everything in the missing view as missing', () => {
    const html = section('This week', [SKETCHBOOK], { open: true });
    const r = parseClassroomTodo(docFrom(html), { url: MISSING_URL, now: at(2026, 10, 20, 9, 30) });
    expect(r.view).toBe('missing');
    expect(r.items[0]).toMatchObject({
      state: 'missing',
      title: 'Sketchbook check',
      dueAt: at(2026, 10, 20, 8, 55),
    });
  });

  test('a title or class name that reads like a day is still a title or a class name', () => {
    const html = section(
      'This week',
      [
        row({
          href: '/c/C1/a/W1/details',
          title: 'Tomorrow',
          course: 'Friday',
          when: 'Today, 08:55',
          parts: ['Today', '08:55'],
        }),
        row({
          href: '/c/C1/a/W2/details',
          title: 'Due process essay',
          course: 'Civics',
          posted: 'Yesterday',
        }),
      ],
      { open: true }
    );
    const r = parseClassroomTodo(docFrom(html), { url: TODO_URL, now: MEASURED });
    expect(r.items.map(i => [i.title, i.courseName, i.dueAt])).toEqual([
      ['Tomorrow', 'Friday', at(2026, 10, 20, 8, 55)],
      ['Due process essay', 'Civics', null],
    ]);
  });

  test('a due line it cannot read gives no date, never a guessed one', () => {
    // Classroom in French: the line is not understood, and the time in its second copy must not
    // then be read on its own, as work due today.
    const html = section('Later', [
      row({
        href: '/c/C1/a/W1/details',
        title: 'Poster',
        when: 'Demain, 17:00',
        parts: ['Demain', '17:00'],
      }),
    ]);
    const r = parseClassroomTodo(docFrom(html), { url: TODO_URL, now: MEASURED });
    expect(r.items[0]).toMatchObject({ title: 'Poster', dueAt: null });
  });

  test('de-duplicates an assignment linked twice and skips links with no text', () => {
    const html = `<ol>${SKETCHBOOK}${SKETCHBOOK}<li><div><a href="/c/A1/a/B2/details"></a></div></li></ol>`;
    const r = parseClassroomTodo(docFrom(html), { url: TODO_URL, now: MEASURED });
    expect(r.items.map(i => i.id)).toEqual(['classroom:assignment:OTAwNjE1NTIwMDcz']);
  });

  test('an empty To-do page is ok with no items', () => {
    const r = parseClassroomTodo(docFrom('<p>Woohoo, no work due soon!</p>'), {
      url: TODO_URL,
      now: NOW,
    });
    expect(r).toEqual({ ok: true, view: 'not-turned-in', items: [] });
  });

  test('never returns a foreign-origin or script url', () => {
    const html = `<ol>${row({ href: 'https://evil.example/c/A1/a/B1/details', title: 'Poster', when: 'Today, 08:55' })}
      ${row({ href: 'javascript:alert(1)//c/A1/a/B2', title: 'Bad', when: 'Today, 08:55' })}</ol>`;
    const r = parseClassroomTodo(docFrom(html), { url: TODO_URL, now: MEASURED });
    expect(r.items).toEqual([]);
  });

  test('item fields are plain strings, numbers or null', () => {
    const html = `<ol>${row({ href: '/c/A1/a/B1/details', title: '<b>Poster</b><img src=x onerror=alert(1)>', when: 'Today, 08:55' })}</ol>`;
    const r = parseClassroomTodo(docFrom(`${TODO_HTML}${html}`), { url: TODO_URL, now: MEASURED });
    expect(r.items).toHaveLength(6);
    for (const item of r.items) {
      expect(Object.values(item).every(v => v === null || typeof v !== 'object')).toBe(true);
      expect(item.title).not.toMatch(/</);
    }
  });

  test('accepts an element root as well as a document', () => {
    const doc = docFrom(`<div id="r">${TODO_HTML}</div>`);
    const r = parseClassroomTodo(doc.getElementById('r'), { url: TODO_URL, now: MEASURED });
    expect(r.items).toHaveLength(5);
  });

  test('skips work links inside the excluded element, such as the My week card', () => {
    const doc = docFrom(`${TODO_HTML}
      <div id="card"><a href="/c/Q09VUlNF/a/T0xE/details">Old item still on the card</a></div>`);
    const r = parseClassroomTodo(doc, {
      url: TODO_URL,
      now: MEASURED,
      exclude: doc.getElementById('card'),
    });
    expect(r.items.map(i => i.title)).not.toContain('Old item still on the card');
    expect(r.items).toHaveLength(5);
  });
});
