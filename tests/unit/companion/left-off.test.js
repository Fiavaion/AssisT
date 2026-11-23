/**
 * @jest-environment jsdom
 *
 * "Pick up where you left off": the last course page the student opened, per course, kept through
 * lms-data-store.js only on the student's own device. It makes no request and keeps no page content.
 */
import {
  STORE_NAME,
  MAX_COURSES,
  MAX_SITES,
  pageVisit,
  currentCourse,
  recordVisit,
  loadLastPages,
  forgetLastPages,
  startLeftOff,
  stopLeftOff,
} from '../../../src/features/companion/left-off.js';
import { setDeviceAnswer } from '../../../src/features/companion/lms-data-store.js';

const CANVAS = 'https://ncad.instructure.com';
const MOODLE = 'https://moodle.example.edu';
const CLASSROOM = 'https://classroom.google.com';

let stored;

beforeEach(() => {
  stored = {};
  chrome.storage.local.get.mockImplementation(async key => {
    const keys = Array.isArray(key) ? key : [key];
    return Object.fromEntries(keys.filter(k => k in stored).map(k => [k, stored[k]]));
  });
  chrome.storage.local.set.mockImplementation(async items => {
    Object.assign(stored, items);
  });
  chrome.storage.local.remove.mockImplementation(async key => {
    for (const k of Array.isArray(key) ? key : [key]) {
      delete stored[k];
    }
  });
  global.fetch = jest.fn();
  document.head.innerHTML = '';
  document.body.className = '';
  document.body.innerHTML = '';
});

afterEach(() => {
  stopLeftOff();
  delete global.fetch;
});

/** A document with a title and a body, standing in for the page. */
function pageDoc(title, bodyHtml = '', bodyClass = '') {
  const doc = document.implementation.createHTMLDocument(title);
  doc.title = title;
  doc.body.className = bodyClass;
  doc.body.innerHTML = bodyHtml;
  return doc;
}

const at = (origin, path) => new URL(path, origin);

describe('pageVisit: which pages count', () => {
  const crumbs =
    '<nav id="breadcrumbs"><ul><li><a href="/courses/7"><span>Art History</span></a></li></ul></nav>';

  test.each([
    ['a Canvas page', '/courses/7/pages/week-3-reading'],
    ['a Canvas module item', '/courses/7/modules/items/55'],
    ['a Canvas assignment', '/courses/7/assignments/12'],
  ])('%s', (_name, path) => {
    const visit = pageVisit(
      'canvas',
      at(CANVAS, `${path}?module_item_id=3#top`),
      pageDoc('Week 3 reading', crumbs)
    );
    expect(visit).toEqual({
      courseId: '7',
      courseName: 'Art History',
      title: 'Week 3 reading',
      url: `${CANVAS}${path}`,
    });
  });

  test.each([
    '/courses/7',
    '/courses/7/grades',
    '/courses/7/assignments',
    '/courses/7/assignments/syllabus',
    '/courses/7/discussion_topics/9',
    '/',
    '/dashboard',
  ])('Canvas %s is not a content page', path => {
    expect(pageVisit('canvas', at(CANVAS, path), pageDoc('Anything', crumbs))).toBeNull();
  });

  test('Moodle activity and resource pages, keeping only the id in the link', () => {
    const doc = pageDoc(
      'Week 3 reading',
      '<nav class="breadcrumb"><a href="https://moodle.example.edu/course/view.php?id=5">Studio Practice</a></nav>'
    );
    expect(
      pageVisit('moodle', at(MOODLE, '/mod/resource/view.php?id=88&forceview=1'), doc)
    ).toEqual({
      courseId: '5',
      courseName: 'Studio Practice',
      title: 'Week 3 reading',
      url: `${MOODLE}/mod/resource/view.php?id=88`,
    });
    expect(pageVisit('moodle', at(MOODLE, '/mod/assign/view.php?id=9'), doc).url).toBe(
      `${MOODLE}/mod/assign/view.php?id=9`
    );
  });

  test('Moodle falls back to the body class for the course, with no name', () => {
    const visit = pageVisit(
      'moodle',
      at(MOODLE, '/mod/page/view.php?id=4'),
      pageDoc('A page', '', 'path-mod course-12')
    );
    expect(visit.courseId).toBe('12');
    expect(visit.courseName).toBe('');
  });

  test.each([
    '/course/view.php?id=5',
    '/my/',
    '/mod/quiz/attempt.php?attempt=3',
    '/mod/page/view.php',
    '/mod/page/view.php?id=abc',
  ])('Moodle %s is not a content page', path => {
    expect(pageVisit('moodle', at(MOODLE, path), pageDoc('X', '', 'course-5'))).toBeNull();
  });

  test('a Moodle page whose course cannot be told is not noted', () => {
    expect(
      pageVisit('moodle', at(MOODLE, '/mod/page/view.php?id=4'), pageDoc('A page'))
    ).toBeNull();
  });

  test('Classroom assignments and materials, keeping the signed-in account in the link', () => {
    const doc = pageDoc('Reading list');
    expect(pageVisit('classroom', at(CLASSROOM, '/c/NjQ1/a/MTIz/details'), doc)).toEqual({
      courseId: 'NjQ1',
      courseName: '',
      title: 'Reading list',
      url: `${CLASSROOM}/c/NjQ1/a/MTIz`,
    });
    expect(pageVisit('classroom', at(CLASSROOM, '/u/1/c/NjQ1/m/YWJj'), doc).url).toBe(
      `${CLASSROOM}/u/1/c/NjQ1/m/YWJj`
    );
    expect(pageVisit('classroom', at(CLASSROOM, '/c/NjQ1'), doc)).toBeNull();
    expect(pageVisit('classroom', at(CLASSROOM, '/a/not-turned-in/all'), doc)).toBeNull();
  });

  test('Brightspace, Blackboard and unknown pages are not noted', () => {
    expect(pageVisit('brightspace', at(CANVAS, '/courses/7/pages/x'), pageDoc('X'))).toBeNull();
    expect(pageVisit('blackboard', at(CANVAS, '/courses/7/pages/x'), pageDoc('X'))).toBeNull();
    expect(pageVisit(null, at(CANVAS, '/courses/7/pages/x'), pageDoc('X'))).toBeNull();
  });

  test('a page with no title is not noted; a long or untidy one is tidied', () => {
    expect(pageVisit('canvas', at(CANVAS, '/courses/7/pages/x'), pageDoc('   '))).toBeNull();
    const visit = pageVisit(
      'canvas',
      at(CANVAS, '/courses/7/pages/x'),
      pageDoc(`Week\n  3\u0007 ${'x'.repeat(300)}`)
    );
    expect(visit.title.startsWith('Week 3 x')).toBe(true);
    expect(visit.title.length).toBeLessThanOrEqual(120);
    expect(visit.title).not.toMatch(/[\u0000-\u001f]/);
  });
});

describe('what is kept, and when', () => {
  const visit = (courseId, title, extra = {}) => ({
    courseId,
    courseName: `Course ${courseId}`,
    title,
    url: `${CANVAS}/courses/${courseId}/pages/${title.toLowerCase().replace(/\W+/g, '-')}`,
    ...extra,
  });

  test('before the device question is answered, nothing is written anywhere', async () => {
    expect(await recordVisit(CANVAS, visit('7', 'Week 3'))).toBe(false);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(stored).toEqual({});
    expect(await loadLastPages(CANVAS)).toEqual([]);
  });

  test('on a shared device nothing is written and nothing is shown', async () => {
    await setDeviceAnswer('shared');
    chrome.storage.local.set.mockClear();
    expect(await recordVisit(CANVAS, visit('7', 'Week 3'))).toBe(false);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(Object.keys(stored).filter(k => k.includes(STORE_NAME))).toEqual([]);
    expect(await loadLastPages(CANVAS)).toEqual([]);
  });

  test('on the own device it keeps one page per course, most recent first', async () => {
    await setDeviceAnswer('own');
    await recordVisit(CANVAS, visit('7', 'Week 3'));
    await recordVisit(CANVAS, visit('8', 'Studio brief'));
    await recordVisit(CANVAS, visit('7', 'Week 4'));
    const shown = await loadLastPages(CANVAS);
    expect(shown.map(p => p.title)).toEqual(['Week 4', 'Studio brief']);
    expect(Object.keys(shown[0]).sort()).toEqual(['courseId', 'courseName', 'title', 'url']);
    // The earlier page of a course is replaced, not kept beside the new one.
    expect(JSON.stringify(stored[`lmsData_${STORE_NAME}`])).not.toMatch(/Week 3/);
  });

  test('shows at most three courses and keeps at most ten', async () => {
    await setDeviceAnswer('own');
    for (let i = 1; i <= MAX_COURSES + 3; i += 1) {
      await recordVisit(CANVAS, visit(String(i), `Page ${i}`));
    }
    expect((await loadLastPages(CANVAS)).map(p => p.courseId)).toEqual(['13', '12', '11']);
    expect(stored[`lmsData_${STORE_NAME}`][CANVAS]).toHaveLength(MAX_COURSES);
  });

  test('another LMS origin is left alone', async () => {
    await setDeviceAnswer('own');
    await recordVisit(CANVAS, visit('7', 'Week 3'));
    await recordVisit(MOODLE, {
      ...visit('5', 'Moodle page'),
      url: `${MOODLE}/mod/page/view.php?id=1`,
    });
    expect((await loadLastPages(CANVAS)).map(p => p.title)).toEqual(['Week 3']);
    expect((await loadLastPages(MOODLE)).map(p => p.title)).toEqual(['Moodle page']);
  });

  test('keeps the most recently used learning sites only, oldest dropped first', async () => {
    await setDeviceAnswer('own');
    const site = i => `https://lms${i}.example.edu`;
    for (let i = 1; i <= MAX_SITES + 2; i += 1) {
      await recordVisit(site(i), { ...visit('7', 'Week 3'), url: `${site(i)}/courses/7/pages/x` });
    }
    // Going back to a site makes it the most recent again.
    await recordVisit(site(3), { ...visit('8', 'Brief'), url: `${site(3)}/courses/8/pages/y` });

    const kept = Object.keys(stored[`lmsData_${STORE_NAME}`]);
    expect(kept).toHaveLength(MAX_SITES);
    expect(kept[0]).toBe(site(3));
    expect(kept).not.toContain(site(1));
    expect(kept).not.toContain(site(2));
    expect((await loadLastPages(site(3))).map(p => p.title)).toEqual(['Brief', 'Week 3']);
  });

  test('the page the student is on is left out of the list', async () => {
    await setDeviceAnswer('own');
    const here = visit('7', 'Week 3');
    await recordVisit(CANVAS, here);
    await recordVisit(CANVAS, visit('8', 'Studio brief'));
    expect((await loadLastPages(CANVAS, here.url)).map(p => p.title)).toEqual(['Studio brief']);
  });

  test('a link on another origin or that is not http is refused, on the way in and out', async () => {
    await setDeviceAnswer('own');
    expect(await recordVisit(CANVAS, visit('7', 'Away', { url: 'https://evil.example/x' }))).toBe(
      false
    );
    expect(await recordVisit(CANVAS, visit('7', 'Away', { url: 'javascript:alert(1)' }))).toBe(
      false
    );
    expect(stored[`lmsData_${STORE_NAME}`]).toBeUndefined();

    stored[`lmsData_${STORE_NAME}`] = {
      [CANVAS]: [
        { courseId: '1', courseName: 'A', title: 'Elsewhere', url: 'https://evil.example/x' },
        { courseId: '2', courseName: 'B', title: 'Script', url: 'javascript:alert(1)' },
        { courseId: '3', courseName: 'C', title: 42, url: `${CANVAS}/courses/3/pages/x` },
        {
          courseId: '4',
          courseName: 'D',
          title: 'Fine',
          url: `${CANVAS}/courses/4/pages/fine`,
          extra: '<b>x</b>',
        },
        null,
        'junk',
      ],
    };
    expect(await loadLastPages(CANVAS)).toEqual([
      { courseId: '4', courseName: 'D', title: 'Fine', url: `${CANVAS}/courses/4/pages/fine` },
    ]);
  });

  test('a hostile title is kept as plain text, exactly as written', async () => {
    await setDeviceAnswer('own');
    const title = '<img src=x onerror=alert(1)>';
    await recordVisit(CANVAS, visit('7', 'x', { title }));
    expect((await loadLastPages(CANVAS))[0].title).toBe(title);
  });

  test('forgetLastPages clears the store', async () => {
    await setDeviceAnswer('own');
    await recordVisit(CANVAS, visit('7', 'Week 3'));
    await forgetLastPages();
    expect(stored[`lmsData_${STORE_NAME}`]).toBeUndefined();
    expect(await loadLastPages(CANVAS)).toEqual([]);
  });
});

describe('startLeftOff / stopLeftOff', () => {
  function onCanvasPage(path, title) {
    window.history.pushState({}, '', path);
    document.title = title;
    document.body.innerHTML =
      '<nav id="breadcrumbs"><ul><li><a href="/courses/7">Art History</a></li></ul></nav>';
  }

  test('notes the open course page, with no request to the LMS', async () => {
    await setDeviceAnswer('own');
    onCanvasPage('/courses/7/pages/week-3-reading', 'Week 3 reading');
    await startLeftOff('canvas');
    const [kept] = await loadLastPages(window.location.origin);
    expect(kept).toMatchObject({
      courseId: '7',
      title: 'Week 3 reading',
      courseName: 'Art History',
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('notes nothing before the question is answered, and never asks it', async () => {
    onCanvasPage('/courses/7/pages/week-3-reading', 'Week 3 reading');
    await startLeftOff('canvas');
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/own device/i);
  });

  test('stopping before the write lands means nothing is written', async () => {
    await setDeviceAnswer('own');
    chrome.storage.local.set.mockClear();
    onCanvasPage('/courses/7/pages/week-3-reading', 'Week 3 reading');
    const pending = startLeftOff('canvas');
    stopLeftOff();
    await pending;
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  test('a page that is not course content is not noted', async () => {
    await setDeviceAnswer('own');
    onCanvasPage('/courses/7', 'Art History');
    await startLeftOff('canvas');
    expect(await loadLastPages(window.location.origin)).toEqual([]);
  });
});

// My week puts the course a page belongs to at the top; any page of the course counts, not only
// the pages "Pick up where you left off" keeps.
describe('currentCourse', () => {
  const BRIGHTSPACE = 'https://learn.example.edu';

  test('Canvas: any page under /courses/<id>, named by the breadcrumb', () => {
    const doc = pageDoc(
      'Assignments',
      '<nav id="breadcrumbs"><a href="/courses/9">MID Y+ 2027</a><a href="/courses/9/assignments">Assignments</a></nav>'
    );
    expect(currentCourse('canvas', at(CANVAS, '/courses/9/assignments'), doc)).toEqual({
      courseId: '9',
      courseName: 'MID Y+ 2027',
    });
    expect(currentCourse('canvas', at(CANVAS, '/courses/9'), pageDoc('Home'))).toEqual({
      courseId: '9',
      courseName: '',
    });
  });

  test('Canvas: the Dashboard and the planner belong to no course', () => {
    expect(currentCourse('canvas', at(CANVAS, '/'), pageDoc('Dashboard'))).toBeNull();
    expect(currentCourse('canvas', at(CANVAS, '/courses'), pageDoc('Courses'))).toBeNull();
    expect(currentCourse('canvas', at(CANVAS, '/calendar'), pageDoc('Calendar'))).toBeNull();
  });

  test('Moodle: the course page by its id, and an activity by the body class', () => {
    expect(currentCourse('moodle', at(MOODLE, '/course/view.php?id=5'), pageDoc('Course'))).toEqual(
      { courseId: '5', courseName: '' }
    );
    const activity = pageDoc(
      'Essay',
      '<ol class="breadcrumb"><a href="/course/view.php?id=5">Studio Practice</a></ol>',
      'path-mod-assign course-5'
    );
    expect(currentCourse('moodle', at(MOODLE, '/mod/assign/view.php?id=40'), activity)).toEqual({
      courseId: '5',
      courseName: 'Studio Practice',
    });
  });

  test('Moodle: the site home (course 1) and the dashboard belong to no course', () => {
    expect(
      currentCourse('moodle', at(MOODLE, '/'), pageDoc('Home', '', 'pagelayout-frontpage course-1'))
    ).toBeNull();
    expect(
      currentCourse(
        'moodle',
        at(MOODLE, '/my/'),
        pageDoc('Dashboard', '', 'pagelayout-mydashboard')
      )
    ).toBeNull();
  });

  test('Brightspace: the course home and a tool page with ?ou=', () => {
    expect(
      currentCourse('brightspace', at(BRIGHTSPACE, '/d2l/home/6606'), pageDoc('Home'))
    ).toEqual({ courseId: '6606', courseName: '' });
    expect(
      currentCourse(
        'brightspace',
        at(BRIGHTSPACE, '/d2l/lms/dropbox/user/folders_list.d2l?ou=6606'),
        pageDoc('Assignments')
      )
    ).toEqual({ courseId: '6606', courseName: '' });
    expect(currentCourse('brightspace', at(BRIGHTSPACE, '/d2l/home'), pageDoc('Home'))).toBeNull();
  });

  test('Classroom and anything unknown belong to no course', () => {
    expect(currentCourse('classroom', at(CLASSROOM, '/c/MTIz'), pageDoc('Class'))).toBeNull();
    expect(currentCourse(null, at(CANVAS, '/courses/9'), pageDoc('x'))).toBeNull();
  });
});
