/**
 * @jest-environment jsdom
 *
 * The 1.0 Google Classroom readers (Read Assignment, Read Stream, Read Classwork), against page
 * shapes measured on the student view of a real class on 2026-11-20.
 *
 * Why these tests were rewritten: the earlier ones built pages Classroom does not serve (app
 * markers, `#/tc/` hash routes, minified class names), so they passed while no reader ever started
 * on real Classroom. Every shape below is the measured one, with invented text and no class names.
 */

import {
  classroomPageType,
  detectGoogleClassroomPageType,
  extractAssignmentContent,
  extractStreamPosts,
  extractClassworkItems,
  GoogleClassroomPageType,
} from '../../../src/adapters/google-classroom-adapter.js';
import {
  ASSIGNMENT_URL,
  COURSE_ID,
  ORIGIN,
  assignmentDoc,
} from './classroom-assignment-fixtures.js';

const NOW = new Date(2026, 10, 20, 10, 0).getTime();
const STREAM_URL = `${ORIGIN}/c/${COURSE_ID}`;
const CLASSWORK_URL = `${ORIGIN}/w/${COURSE_ID}/t/all`;

const parse = html =>
  new DOMParser().parseFromString(
    `<!doctype html><html lang="en-GB"><body>${html}</body></html>`,
    'text/html'
  );

/** A stream post for coursework: the header alone, as measured. */
const assignmentPost = (id, heading) => `
  <div data-stream-item-id="${id}">
    <span></span>
    <div>
      <div role="link" aria-label="${heading.replace(/"/g, '&quot;')}"></div>
      <div><i aria-hidden="true">assignment</i></div>
      <div>
        <div>
          <h2><span>${heading}</span></h2>
          <div><span>Orla Kinsella posted a new assignment</span></div>
        </div>
        <span><span>Created 08:32</span><span aria-hidden="true">08:32</span><span>(Edited 09:10)</span></span>
      </div>
      <div></div>
      <div><span><button aria-label="Visibility"></button><div role="tooltip" aria-hidden="true">This assignment is visible to all teachers in this class</div></span></div>
      <div><div data-stream-item-id="${id}"><div><div><span><button>more_vert</button></span></div></div></div></div>
    </div>
  </div>`;

/**
 * An announcement, nested as measured: a wrapper holding the header (with the options menu) and
 * then the text the teacher wrote, which shares its block with an attachments item; the class
 * comments follow the wrapper, under their own heading.
 */
const announcementPost = (id, heading, body) => `
  <div data-stream-item-id="${id}">
    <div>
      <span></span>
      <div>
        <img aria-hidden="true" alt="">
        <div>
          <div><h2><span>${heading}</span></h2><div><span>Orla Kinsella</span></div></div>
          <span><span>Created 18 May</span><span aria-hidden="true">18 May</span></span>
        </div>
        <div></div>
        <div><span><button aria-label="Visibility"></button><div role="tooltip" aria-hidden="true">Visible to the class</div></span></div>
        <div><div data-stream-item-id="${id}"><div>More options</div></div></div>
      </div>
      <div>
        <div><span>${body}</span></div>
        <div data-stream-item-id="${id}"><div><div>Attached file.pdf</div></div></div>
      </div>
    </div>
    <div>
      <div data-stream-item-id="${id}">
        <h2><span>1 class comment</span></h2>
        <div><span>Niamh Doyle: is it the A3 sketchbook?</span></div>
      </div>
    </div>
  </div>`;

/** A classwork row as measured: type label, icon ligature, title, the due line twice, a menu. */
const classworkRow = (id, type, title, due) => `
  <li data-stream-item-id="${id}">
    <div role="button"><span></span></div>
    <div><div><div>${type}</div><i aria-hidden="true">assignment</i></div></div>
    <div>
      <div>
        <div><span>${title}</span><div data-stream-item-id="${id}"></div></div>
        ${due ? `<div>${due}</div>` : ''}
      </div>
      <span data-stream-item-id="${id}"><div></div></span>
      ${due ? `<div>${due}</div>` : ''}
    </div>
    <div><div data-stream-item-id="${id}"><div><div><span><button><span aria-hidden="true">more_vert</span></button><div role="tooltip" aria-hidden="true">More options</div></span></div></div></div></div>
  </li>`;

describe('the page type comes from the path Classroom serves today', () => {
  test.each([
    [STREAM_URL, GoogleClassroomPageType.STREAM],
    [`${ORIGIN}/u/1/c/${COURSE_ID}`, GoogleClassroomPageType.STREAM],
    [`${STREAM_URL}/`, GoogleClassroomPageType.STREAM],
    [ASSIGNMENT_URL, GoogleClassroomPageType.ASSIGNMENT],
    [`${ORIGIN}/c/${COURSE_ID}/a/ODY1MTQx/details`, GoogleClassroomPageType.ASSIGNMENT],
    [CLASSWORK_URL, GoogleClassroomPageType.CLASSWORK],
    [`${ORIGIN}/u/0/w/${COURSE_ID}/t/all`, GoogleClassroomPageType.CLASSWORK],
    [`${ORIGIN}/h`, GoogleClassroomPageType.OTHER],
    [`${ORIGIN}/a/not-turned-in/all`, GoogleClassroomPageType.OTHER],
    [`${ORIGIN}/r/${COURSE_ID}/people`, GoogleClassroomPageType.OTHER],
    [`${ORIGIN}/c/${COURSE_ID}/m/ODY1/details`, GoogleClassroomPageType.OTHER],
    [`${ORIGIN}/u/0/c/${COURSE_ID}#/tc/123`, GoogleClassroomPageType.STREAM],
  ])('%s is %s', (url, type) => {
    expect(classroomPageType(url)).toBe(type);
  });

  test('another host is never a Classroom page, whatever its path', () => {
    expect(classroomPageType(`https://classroom.google.com.example.test/c/${COURSE_ID}`)).toBe(
      GoogleClassroomPageType.UNKNOWN
    );
    expect(classroomPageType(`https://example.org/c/${COURSE_ID}`)).toBe(
      GoogleClassroomPageType.UNKNOWN
    );
    expect(classroomPageType('not a url')).toBe(GoogleClassroomPageType.UNKNOWN);
  });

  test('the live page needs no marker element: an empty Classroom document is still a stream', () => {
    Object.defineProperty(window, 'location', { configurable: true, value: new URL(STREAM_URL) });
    document.body.innerHTML = '';
    expect(detectGoogleClassroomPageType()).toBe(GoogleClassroomPageType.STREAM);
  });
});

describe('Read Assignment', () => {
  test('reads the title, the due line in the page’s words and the brief, and gives the item', () => {
    const doc = assignmentDoc({ details: ['100 points', 'Due 25 Nov'] });
    const content = extractAssignmentContent(doc, { url: ASSIGNMENT_URL, now: NOW });

    expect(content.title).toBe('Reflection on a public building');
    expect(content.text).toBe(
      'Due: 25 Nov. Write a 1500 word reflection on one public building in your town. ' +
        'Use Harvard referencing and at least three sources. Hand in a PDF by the due date.'
    );
    expect(content.element.getAttribute('data-stream-item-id')).toBe('876543210987');
  });

  test('no due line on the page: none is spoken', () => {
    const content = extractAssignmentContent(assignmentDoc(), { url: ASSIGNMENT_URL, now: NOW });
    expect(content.text.startsWith('Write a 1500 word reflection')).toBe(true);
  });

  test('a page not in English speaks the brief and no due line', () => {
    const doc = assignmentDoc({ lang: 'fr', details: ['100 points', 'Due 25 Nov'] });
    const content = extractAssignmentContent(doc, { url: ASSIGNMENT_URL, now: NOW });
    expect(content.text).not.toMatch(/Due/);
    expect(content.text).toMatch(/^Write a 1500 word reflection/);
  });

  test('the page has not rendered the assignment yet: nothing to read', () => {
    const doc = assignmentDoc({ title: null });
    expect(extractAssignmentContent(doc, { url: ASSIGNMENT_URL, now: NOW })).toBeNull();
  });

  test('a different page: nothing to read', () => {
    expect(extractAssignmentContent(assignmentDoc(), { url: STREAM_URL, now: NOW })).toBeNull();
  });
});

describe('Read Stream', () => {
  const stream = parse(`
    <div role="main" hidden>${announcementPost('900', 'Post by Someone', 'A stale post from another class.')}</div>
    <div role="main">
      ${assignmentPost('111', 'Assignment: "Crit preparation notes"')}
      ${announcementPost('222', 'Post by Orla Kinsella', 'Welcome to the module. Bring a sketchbook on Monday.')}
      <h2>No class comments</h2>
    </div>`);

  test('one entry per post, in page order, with the heading and an announcement’s text', () => {
    const posts = extractStreamPosts(stream);
    expect(posts.map(({ title, content }) => ({ title, content }))).toEqual([
      { title: 'Assignment: "Crit preparation notes"', content: '' },
      {
        title: 'Post by Orla Kinsella',
        content: 'Welcome to the module. Bring a sketchbook on Monday.',
      },
    ]);
  });

  test('never reads the created or edited line, a tooltip, a menu or a stale main', () => {
    const spoken = JSON.stringify(
      extractStreamPosts(stream).map(({ title, content }) => [title, content])
    );
    expect(spoken).not.toMatch(/Created|Edited|visible to all|more_vert|More options|stale/);
  });

  test('never reads an attachment item or the class comments under a post', () => {
    const spoken = JSON.stringify(
      extractStreamPosts(stream).map(({ title, content }) => [title, content])
    );
    expect(spoken).not.toMatch(/Attached file|class comment|Niamh/);
  });

  test('each post carries its own element, for read aloud to highlight', () => {
    const posts = extractStreamPosts(stream);
    expect(posts.map(post => post.element.getAttribute('data-stream-item-id'))).toEqual([
      '111',
      '222',
    ]);
  });

  test('a stream with no posts yet: nothing to read', () => {
    expect(extractStreamPosts(parse('<div role="main"><h2>No posts</h2></div>'))).toBeNull();
  });
});

describe('Read Classwork', () => {
  const classwork = parse(`
    <div role="main"><h2>No topic</h2><ol>
      ${classworkRow('333', 'Assignment', 'Crit preparation notes', 'Due 25 Nov')}
      ${classworkRow('444', 'Material', 'Module introduction', null)}
    </ol></div>`);

  test('one line per row: its type, title and due line, each said once', () => {
    expect(extractClassworkItems(classwork).map(item => item.text)).toEqual([
      'Assignment. Crit preparation notes. Due 25 Nov',
      'Material. Module introduction',
    ]);
  });

  test('each row carries its own element', () => {
    expect(
      extractClassworkItems(classwork).map(item => item.element.getAttribute('data-stream-item-id'))
    ).toEqual(['333', '444']);
  });

  test('no rows yet: nothing to read', () => {
    expect(extractClassworkItems(parse('<div role="main"><h2>No topic</h2></div>'))).toBeNull();
  });
});
