/**
 * @jest-environment jsdom
 *
 * Unit tests for course-playlist.js: a course's pages, in order, to be read aloud one after
 * another, and everything else in the course listed honestly as "not read aloud".
 */

const {
  playlistSource,
  buildCanvasPlaylist,
  loadCanvasPage,
  buildMoodlePlaylist,
  loadMoodlePage,
} = require('../../../src/features/companion/course-playlist.js');

const ORIGIN = window.location.origin;
const at = path => new URL(path, ORIGIN);

describe('playlistSource()', () => {
  test('a Canvas course page gives its course id', () => {
    expect(playlistSource(at('/courses/12/pages/intro'), 'canvas')).toEqual({
      lms: 'canvas',
      courseId: '12',
    });
    expect(playlistSource(at('/courses/12'), 'canvas')).toEqual({ lms: 'canvas', courseId: '12' });
  });

  test('a Canvas page outside a course has no playlist', () => {
    expect(playlistSource(at('/'), 'canvas')).toBeNull();
    expect(playlistSource(at('/calendar'), 'canvas')).toBeNull();
  });

  test('a Moodle course view gives its course id; other Moodle pages do not', () => {
    expect(playlistSource(at('/course/view.php?id=5'), 'moodle')).toEqual({
      lms: 'moodle',
      courseId: '5',
    });
    expect(playlistSource(at('/mod/page/view.php?id=9'), 'moodle')).toBeNull();
    expect(playlistSource(at('/course/view.php?id=abc'), 'moodle')).toBeNull();
  });

  test('other LMSs have no playlist', () => {
    for (const lms of ['brightspace', 'classroom', 'blackboard', null]) {
      expect(playlistSource(at('/courses/12'), lms)).toBeNull();
    }
  });
});

describe('buildCanvasPlaylist()', () => {
  const modules = [
    {
      id: 1,
      name: 'Week 1',
      items: [
        { type: 'SubHeader', title: 'Read these first' },
        {
          type: 'Page',
          title: 'Introduction',
          page_url: 'introduction',
          html_url: `${ORIGIN}/courses/12/pages/introduction`,
        },
        { type: 'File', title: 'Slides.pdf', html_url: `${ORIGIN}/courses/12/modules/items/3` },
        { type: 'ExternalUrl', title: 'Museum site', html_url: 'https://elsewhere.example/x' },
      ],
    },
    {
      id: 2,
      name: 'Week 2',
      items: [{ type: 'Page', title: 'Colour', page_url: 'colour' }],
    },
    { id: 3, name: 'Week 3' },
  ];

  test('lists modules and their items in course order', async () => {
    const client = { getCourseModules: jest.fn().mockResolvedValue({ ok: true, data: modules }) };
    const signal = new AbortController().signal;
    const result = await buildCanvasPlaylist({ client, courseId: '12', signal });

    expect(client.getCourseModules).toHaveBeenCalledWith({ courseId: '12', signal });
    expect(result.ok).toBe(true);
    expect(result.entries.map(e => [e.kind, e.title])).toEqual([
      ['section', 'Week 1'],
      ['section', 'Read these first'],
      ['page', 'Introduction'],
      ['other', 'Slides.pdf'],
      ['other', 'Museum site'],
      ['section', 'Week 2'],
      ['page', 'Colour'],
      ['section', 'Week 3'],
      ['other', 'Week 3'],
    ]);
    const intro = result.entries[2];
    expect(intro.pageUrl).toBe('introduction');
    expect(intro.url).toBe(`${ORIGIN}/courses/12/pages/introduction`);
    expect(result.entries[3].typeLabel).toBe('file');
    // A link that leaves the LMS is not offered as a link.
    expect(result.entries[4].url).toBeNull();
    // A module Canvas sent without its items points at the course's modules page.
    expect(result.entries[8].url).toBe(`${ORIGIN}/courses/12/modules#module_3`);
  });

  test('a failed read is passed on', async () => {
    const client = {
      getCourseModules: jest.fn().mockResolvedValue({ ok: false, reason: 'signed-out' }),
    };
    await expect(buildCanvasPlaylist({ client, courseId: '12' })).resolves.toEqual({
      ok: false,
      reason: 'signed-out',
    });
  });
});

describe('loadCanvasPage()', () => {
  test('reads the page body as paragraphs', async () => {
    const client = {
      getCoursePage: jest.fn().mockResolvedValue({
        ok: true,
        data: { title: 'Introduction', body: '<h2>Welcome</h2><p>Start here. Then read on.</p>' },
      }),
    };
    const signal = new AbortController().signal;
    const result = await loadCanvasPage({
      client,
      courseId: '12',
      pageUrl: 'introduction',
      signal,
    });
    expect(client.getCoursePage).toHaveBeenCalledWith({
      courseId: '12',
      pageUrl: 'introduction',
      signal,
    });
    expect(result.ok).toBe(true);
    expect(result.paragraphs.join(' ')).toContain('Welcome');
    expect(result.paragraphs.join(' ')).toContain('Start here. Then read on.');
  });

  test('a page with no body has nothing to read', async () => {
    const client = { getCoursePage: jest.fn().mockResolvedValue({ ok: true, data: {} }) };
    await expect(loadCanvasPage({ client, courseId: '12', pageUrl: 'x' })).resolves.toEqual({
      ok: true,
      paragraphs: [],
    });
  });

  test('a failed read is passed on', async () => {
    const client = {
      getCoursePage: jest.fn().mockResolvedValue({ ok: false, reason: 'forbidden' }),
    };
    await expect(loadCanvasPage({ client, courseId: '12', pageUrl: 'x' })).resolves.toEqual({
      ok: false,
      reason: 'forbidden',
    });
  });
});

describe('buildMoodlePlaylist()', () => {
  function coursePage() {
    const doc = document.implementation.createHTMLDocument('');
    doc.body.innerHTML = `
      <nav id="courseindex"><a href="${ORIGIN}/mod/page/view.php?id=99">Index link</a></nav>
      <div id="region-main"><div role="main">
        <ul class="topics">
          <li class="section"><h3 class="sectionname">Week 1</h3>
            <ul>
              <li data-activityname="Welcome"><a href="${ORIGIN}/mod/page/view.php?id=11">
                <span class="instancename">Welcome<span class="accesshide"> Page</span></span></a></li>
              <li><a href="${ORIGIN}/mod/resource/view.php?id=12">
                <span class="instancename">Reading list<span class="accesshide"> File</span></span></a></li>
              <li><a href="${ORIGIN}/mod/page/view.php?id=11">Welcome again</a></li>
              <li><a href="https://elsewhere.example/mod/page/view.php?id=13">Elsewhere</a></li>
            </ul>
          </li>
          <li class="section"><h3 class="sectionname">Week 2</h3>
            <ul><li><a href="${ORIGIN}/mod/page/view.php?id=14">Colour theory</a></li>
                <li><a href="${ORIGIN}/mod/url/view.php?id=15">Gallery</a></li></ul>
          </li>
        </ul>
        <div id="assist-companion-this-page"><a href="${ORIGIN}/mod/page/view.php?id=16">AssisT</a></div>
      </div></div>`;
    return doc;
  }

  test('lists sections and activities in course order from the course page itself', () => {
    const entries = buildMoodlePlaylist(coursePage(), ORIGIN);
    expect(entries.map(e => [e.kind, e.title])).toEqual([
      ['section', 'Week 1'],
      ['page', 'Welcome'],
      ['other', 'Reading list'],
      ['section', 'Week 2'],
      ['page', 'Colour theory'],
      ['other', 'Gallery'],
    ]);
    expect(entries[1].url).toBe(`${ORIGIN}/mod/page/view.php?id=11`);
    expect(entries[2].typeLabel).toBe('file');
    expect(entries[5].typeLabel).toBe('link');
  });

  test('a page with no main region has no entries', () => {
    const doc = document.implementation.createHTMLDocument('');
    expect(buildMoodlePlaylist(doc, ORIGIN)).toEqual([]);
  });

  test('Moodle 4.5 Boost course: section links and the course index are not activities', () => {
    // Shape from Moodle 4.5.4 (Boost): the section title is a link to course/section.php, each
    // activity card carries data-activityname, and the course index sits in a drawer outside
    // #region-main. Names are invented.
    const doc = document.implementation.createHTMLDocument('');
    doc.body.innerHTML = `
      <div id="theme_boost-drawers-courseindex"><a href="${ORIGIN}/mod/page/view.php?id=70">Drawer</a></div>
      <div id="region-main"><div role="main"><ul class="topics">
        <li class="section course-section" data-sectionname="Orientation">
          <h3 class="h4 sectionname course-content-item" data-for="section_title">
            <a href="${ORIGIN}/course/section.php?id=75">Orientation</a></h3>
          <ul><li class="activity page modtype_page">
            <div class="activity-item" data-activityname="Reading a mural" data-region="activity-card">
              <a href="${ORIGIN}/mod/page/view.php?id=93" class=" aalink stretched-link">
                <span class="instancename">Reading a mural <span class="accesshide "> Page</span></span></a>
            </div></li>
            <li class="activity forum modtype_forum"><div class="activity-item" data-activityname="Notices">
              <a href="${ORIGIN}/mod/forum/view.php?id=94" class="aalink">
                <span class="instancename">Notices <span class="accesshide "> Forum</span></span></a></div></li>
          </ul></li></ul></div></div>`;
    expect(buildMoodlePlaylist(doc, ORIGIN)).toEqual([
      { kind: 'section', title: 'Orientation' },
      { kind: 'page', title: 'Reading a mural', url: `${ORIGIN}/mod/page/view.php?id=93` },
      {
        kind: 'other',
        title: 'Notices',
        url: `${ORIGIN}/mod/forum/view.php?id=94`,
        typeLabel: 'forum',
      },
    ]);
  });
});

describe('loadMoodlePage()', () => {
  const PAGE = `<html><body><div id="page-wrapper"><nav>Menu</nav>
    <div id="region-main"><div role="main">
      <div class="activity-header">Mark as done</div>
      <h2>Welcome</h2><div class="box generalbox"><p>Read this first.</p></div>
      <script>alert(1)</script>
    </div></div></div></body></html>`;

  function answer({ ok = true, html = PAGE, url, redirected = false } = {}) {
    return {
      ok,
      redirected,
      url: url || `${ORIGIN}/mod/page/view.php?id=11`,
      text: jest.fn().mockResolvedValue(html),
    };
  }

  test('fetches same origin with the session and reads the main region', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(answer());
    const signal = new AbortController().signal;
    const result = await loadMoodlePage({
      url: `${ORIGIN}/mod/page/view.php?id=11`,
      fetchImpl,
      signal,
    });
    expect(fetchImpl).toHaveBeenCalledWith(`${ORIGIN}/mod/page/view.php?id=11`, {
      method: 'GET',
      credentials: 'same-origin',
      signal,
    });
    expect(result.ok).toBe(true);
    const text = result.paragraphs.join(' ');
    expect(text).toContain('Welcome');
    expect(text).toContain('Read this first.');
    expect(text).not.toContain('Menu');
    expect(text).not.toContain('Mark as done');
    expect(text).not.toContain('alert');
  });

  test('Moodle 4.5 Boost page: the "Last modified" footer is not read aloud', async () => {
    // Shape from Moodle 4.5.4 (Boost): the page text and a div.modified sit inside [role="main"].
    const html = `<html><body><div id="region-main"><div role="main">
      <div class="box py-3 generalbox center clearfix"><div class="no-overflow">
        <p>Look at the ground first.</p><p>Then look at the scale.</p></div></div>
      <div class="modified">Last modified: Friday, 6 November 2026, 9:15 AM</div>
    </div></div></body></html>`;
    const result = await loadMoodlePage({
      url: `${ORIGIN}/mod/page/view.php?id=11`,
      fetchImpl: jest.fn().mockResolvedValue(answer({ html })),
    });
    expect(result.paragraphs).toEqual(['Look at the ground first.', 'Then look at the scale.']);
  });

  test('never fetches another origin', async () => {
    const fetchImpl = jest.fn();
    await expect(
      loadMoodlePage({ url: 'https://elsewhere.example/mod/page/view.php?id=1', fetchImpl })
    ).resolves.toEqual({ ok: false, reason: 'error' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('a redirect to the login page means signed out', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(answer({ redirected: true, url: `${ORIGIN}/login/index.php` }));
    await expect(
      loadMoodlePage({ url: `${ORIGIN}/mod/page/view.php?id=11`, fetchImpl })
    ).resolves.toEqual({ ok: false, reason: 'signed-out' });
  });

  test('an error answer, a network failure and a cancel each say so', async () => {
    const url = `${ORIGIN}/mod/page/view.php?id=11`;
    await expect(
      loadMoodlePage({ url, fetchImpl: jest.fn().mockResolvedValue(answer({ ok: false })) })
    ).resolves.toEqual({ ok: false, reason: 'error' });
    await expect(
      loadMoodlePage({ url, fetchImpl: jest.fn().mockRejectedValue(new TypeError('net')) })
    ).resolves.toEqual({ ok: false, reason: 'offline' });
    const controller = new AbortController();
    controller.abort();
    await expect(
      loadMoodlePage({
        url,
        signal: controller.signal,
        fetchImpl: jest.fn().mockRejectedValue(new DOMException('x', 'AbortError')),
      })
    ).resolves.toEqual({ ok: false, reason: 'aborted' });
  });

  test('a server that never answers counts as offline after the time limit', async () => {
    jest.useFakeTimers();
    try {
      const fetchImpl = jest.fn(
        (_url, { signal }) =>
          new Promise((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(signal.reason));
          })
      );
      let settled = null;
      loadMoodlePage({ url: `${ORIGIN}/mod/page/view.php?id=11`, fetchImpl }).then(result => {
        settled = result;
      });
      jest.advanceTimersByTime(20000);
      for (let i = 0; i < 5; i += 1) {
        await Promise.resolve();
      }
      expect(settled).toEqual({ ok: false, reason: 'offline' });
    } finally {
      jest.useRealTimers();
    }
  });
});
