/**
 * @jest-environment jsdom
 *
 * Which LMS a page belongs to. Hostnames are matched at the end of the name, never by substring,
 * so a look-alike host such as brightspace.com.example.test is not taken for the real thing.
 */

import {
  isBrightspacePage,
  isBlackboardUltraPage,
  isGoogleClassroomPage,
  detectLms,
  MARKER_SELECTORS,
  readMarkers,
  lmsFromMarkers,
} from '../../../src/adapters/lms-detect.js';

const at = url => new URL(url);

function docWith(html = '') {
  const doc = document.implementation.createHTMLDocument('page');
  doc.body.innerHTML = html;
  return doc;
}

describe('isBrightspacePage', () => {
  test.each([
    ['a brightspace.com tenant', 'https://uni.brightspace.com/', ''],
    ['a /d2l/ path on a self-hosted tenant', 'https://learn.uni.ac.uk/d2l/home', ''],
    ['a D2L navigation element', 'https://learn.uni.ac.uk/', '<d2l-navigation></d2l-navigation>'],
  ])('yes for %s', (_name, url, html) => {
    expect(isBrightspacePage(at(url), docWith(html))).toBe(true);
  });

  test.each([
    ['a look-alike host', 'https://brightspace.com.example.test/'],
    ['a host that only ends in the letters', 'https://notbrightspace.com/'],
    ['d2l further down a path', 'https://example.test/blog/d2l/post'],
    ['an ordinary page', 'https://example.test/'],
  ])('no for %s', (_name, url) => {
    expect(isBrightspacePage(at(url), docWith())).toBe(false);
  });
});

describe('isBlackboardUltraPage', () => {
  test('yes for an /ultra/ page on a blackboard.com host', () => {
    expect(isBlackboardUltraPage(at('https://uni.blackboard.com/ultra/stream'), docWith())).toBe(
      true
    );
  });

  test('yes for an /ultra/ page on a self-hosted Blackboard with its markers', () => {
    const doc = docWith('<bb-base-layout></bb-base-layout>');
    expect(isBlackboardUltraPage(at('https://learn.uni.ac.uk/ultra/course'), doc)).toBe(true);
  });

  test.each([
    ['/ultra/ alone on any host', 'https://example.test/ultra/stream'],
    ['a look-alike host', 'https://blackboard.com.example.test/ultra/stream'],
    ['Blackboard without Ultra', 'https://uni.blackboard.com/webapps/portal/frameset.jsp'],
  ])('no for %s', (_name, url) => {
    expect(isBlackboardUltraPage(at(url), docWith())).toBe(false);
  });
});

describe('detectLms', () => {
  test.each([
    ['canvas', 'https://uni.instructure.com/courses/7', ''],
    ['moodle', 'https://school.moodlecloud.com/my/', ''],
    ['brightspace', 'https://uni.brightspace.com/d2l/home', ''],
    ['blackboard', 'https://uni.blackboard.com/ultra/calendar', ''],
    ['classroom', 'https://classroom.google.com/a/not-turned-in/all', ''],
  ])('names %s', (expected, url, html) => {
    expect(detectLms(at(url), docWith(html))).toBe(expected);
  });

  test('a Brightspace page on a self-hosted name is Brightspace, whatever else it carries', () => {
    const doc = docWith('<div id="page-wrapper"></div>');
    expect(detectLms(at('https://learning.uni.ac.uk/d2l/home'), doc)).toBe('brightspace');
  });

  test('no LMS: null', () => {
    expect(detectLms(at('https://example.test/article'), docWith('<p>Hello</p>'))).toBeNull();
  });

  test('Google Docs is not an LMS', () => {
    expect(detectLms(at('https://docs.google.com/document/d/1/edit'), docWith())).toBeNull();
  });

  // My week makes requests on whatever detectLms names, so a guess is load on someone else's
  // server. A host is only an LMS by an anchored hostname, or for Moodle by its own markers together.
  test.each([
    ['a host with "learning." in it', 'https://learning.oreilly.com/library/', ''],
    ['an #application element', 'https://shop.example.com/', '<div id="application"></div>'],
    ['a #page-wrapper element', 'https://admin.example.com/', '<div id="page-wrapper"></div>'],
    ['a host with "canvas." in it', 'https://canvas.example.org/', ''],
    ['a host with "elearning." in it', 'https://elearning.example.com/', ''],
    ['a host with "moodle" in it but no Moodle markup', 'https://moodle.example.com/', ''],
    ['a look-alike Canvas host', 'https://uni.instructure.com.example.test/', ''],
    ['a look-alike Classroom host', 'https://classroom.google.com.example.test/', ''],
    [
      'a Classroom mock attribute on another host',
      'https://evil.example/',
      '<div data-assist-mock="google-classroom" aria-label="Classroom"></div>',
    ],
    [
      'Canvas body classes on another host',
      'https://shop.example.com/',
      '<div class="course-menu-expanded"></div>',
    ],
    [
      'one Moodle marker on its own',
      'https://admin.example.com/',
      '<input type="hidden" name="sesskey" value="abc123">',
    ],
  ])('no LMS for %s', (_name, url, html) => {
    expect(detectLms(at(url), docWith(html))).toBeNull();
  });

  test('canvas only on an instructure.com host', () => {
    expect(detectLms(at('https://instructure.com/'), docWith())).toBe('canvas');
    expect(
      detectLms(at('https://canvas.example.org/'), docWith('<div id="application"></div>'))
    ).toBeNull();
  });

  test('Moodle on moodle.org and moodlecloud.com hosts', () => {
    expect(detectLms(at('https://moodle.org/my/'), docWith())).toBe('moodle');
    expect(detectLms(at('https://school.moodlecloud.com/'), docWith())).toBe('moodle');
    expect(detectLms(at('https://moodlecloud.com.example.test/'), docWith())).toBeNull();
  });

  test('a self-hosted Moodle by its sesskey, path- body class and keywords meta together', () => {
    const moodle = () => {
      const doc = docWith('<input type="hidden" name="sesskey" value="abc123">');
      doc.body.className = 'path-my pagelayout-mydashboard';
      const meta = doc.createElement('meta');
      meta.name = 'keywords';
      meta.content = 'moodle, Dashboard';
      doc.head.appendChild(meta);
      return doc;
    };
    expect(detectLms(at('https://vle.uni.ac.uk/my/'), moodle())).toBe('moodle');

    const noMeta = moodle();
    noMeta.querySelector('meta[name="keywords"]').remove();
    expect(detectLms(at('https://vle.uni.ac.uk/my/'), noMeta)).toBeNull();

    const noKey = moodle();
    noKey.querySelector('input[name="sesskey"]').remove();
    expect(detectLms(at('https://vle.uni.ac.uk/my/'), noKey)).toBeNull();

    const noPath = moodle();
    noPath.body.className = 'pagelayout-mydashboard';
    expect(detectLms(at('https://vle.uni.ac.uk/my/'), noPath)).toBeNull();
  });

  test('a sesskey in the logout link counts as the sesskey marker', () => {
    const doc = docWith(
      '<a href="https://vle.uni.ac.uk/login/logout.php?sesskey=abc123">Log out</a>'
    );
    doc.body.className = 'path-course';
    doc.head.innerHTML = '<meta name="keywords" content="moodle, Course">';
    expect(detectLms(at('https://vle.uni.ac.uk/course/view.php?id=2'), doc)).toBe('moodle');
  });

  // A college's own Canvas (canvas.someuni.ie) is reached once the student grants that one site, and
  // its name proves nothing, so it is known by Canvas's own app shell and global navigation together.
  test('a self-hosted Canvas by its app shell and global navigation together', () => {
    const shell =
      '<header class="ic-app-header"></header><div id="application" class="ic-app"></div>';
    expect(detectLms(at('https://canvas.someuni.ie/courses/7'), docWith(shell))).toBe('canvas');
    expect(
      detectLms(at('https://canvas.someuni.ie/'), docWith('<div id="application" class="ic-app">'))
    ).toBeNull();
    expect(
      detectLms(
        at('https://canvas.someuni.ie/'),
        docWith('<header class="ic-app-header"></header>')
      )
    ).toBeNull();
  });

  test('no LMS for a URL that only mentions an LMS host', () => {
    expect(detectLms(at('https://example.com/?next=instructure.com'), docWith())).toBeNull();
    expect(detectLms(at('https://notmoodle.org.evil.test/'), docWith())).toBeNull();
  });
});

// The popup asks the active tab for the same markers without loading this module into the page: it
// sends readMarkers itself, then judges the answer with lmsFromMarkers.
describe('readMarkers and lmsFromMarkers', () => {
  test('give the same answer detectLms gives from the markers', () => {
    const canvas = docWith(
      '<header class="ic-app-header"></header><div id="application" class="ic-app"></div>'
    );
    expect(lmsFromMarkers(readMarkers(MARKER_SELECTORS, canvas))).toBe('canvas');

    const moodle = docWith('<input type="hidden" name="sesskey" value="abc123">');
    moodle.body.className = 'path-my';
    moodle.head.innerHTML = '<meta name="keywords" content="moodle, Dashboard">';
    expect(lmsFromMarkers(readMarkers(MARKER_SELECTORS, moodle))).toBe('moodle');

    expect(lmsFromMarkers(readMarkers(MARKER_SELECTORS, docWith('<p>Hi</p>')))).toBeNull();
  });

  test('an answer that is missing or malformed names nothing', () => {
    expect(lmsFromMarkers(undefined)).toBeNull();
    expect(lmsFromMarkers({})).toBeNull();
  });

  // executeScript sends a function's source, not its closure: it may use only its arguments.
  // Coverage instrumentation adds counters from outside the function, so this runs without it.
  const instrumented = /\bcov_\w+/.test(readMarkers.toString());
  (instrumented ? test.skip : test)(
    'readMarkers is self-contained, so it can be sent into a page as it is',
    () => {
      const rebuilt = new Function(`return (${readMarkers.toString()})`)();
      const doc = docWith(
        '<header class="ic-app-header"></header><div id="application" class="ic-app">'
      );
      expect(lmsFromMarkers(rebuilt(MARKER_SELECTORS, doc))).toBe('canvas');
    }
  );
});

describe('isGoogleClassroomPage', () => {
  // Measured 2026-11-20: the live stream and assignment pages carry none of the app markers the
  // 1.0 check wanted, so the host is the whole test.
  test('yes on classroom.google.com, with nothing on the page yet', () => {
    expect(isGoogleClassroomPage(at('https://classroom.google.com/c/ODY1'))).toBe(true);
  });

  test('no on a host that only contains the name', () => {
    expect(isGoogleClassroomPage(at('https://classroom.google.com.example.test/'))).toBe(false);
  });

  test('no on another host, whatever markup the page carries', () => {
    const page = '<div data-assist-mock="google-classroom"><div data-id="app"></div></div>';
    expect(isGoogleClassroomPage(at('https://evil.example/'), docWith(page))).toBe(false);
  });
});
