/**
 * @jest-environment jsdom
 *
 * Unit tests for calm-mode.js: one stylesheet per LMS that hides side clutter and stops motion,
 * never the main content, the navigation or AssisT's own UI; and its on/off store.
 */

const {
  CALM_MODE_KEY,
  CALM_STYLE_ID,
  calmModeCss,
  calmModeLimited,
  applyCalmMode,
  removeCalmMode,
  isCalmModeApplied,
  getCalmMode,
  setCalmMode,
} = require('../../../src/features/companion/calm-mode.js');

const LMS_IDS = ['canvas', 'moodle', 'brightspace', 'classroom', 'blackboard'];
const shown = el => getComputedStyle(el).display !== 'none';

afterEach(() => {
  removeCalmMode();
  document.body.innerHTML = '';
});

describe('calmModeCss()', () => {
  test.each(LMS_IDS)('%s: stops animation and transition, sparing AssisT UI', lms => {
    const css = calmModeCss(lms);
    expect(css).toMatch(/animation:\s*none !important/);
    expect(css).toMatch(/transition:\s*none !important/);
    expect(css).toContain(':not([id^="assist-"])');
    expect(css).toContain(':not([class*="assist-"])');
  });

  test.each(LMS_IDS)('%s: hides nothing by a main-content or navigation selector', lms => {
    const css = calmModeCss(lms);
    for (const forbidden of [
      '#content{',
      '#content,',
      'main',
      '[role="main"]',
      '#region-main',
      '#header',
      '.ic-app-header',
      'nav',
      '.navbar',
      '#block-region-content',
      '.block-region',
      '#courseindex',
    ]) {
      // Only display:none rules matter; the motion rule names roots on purpose.
      const hideRules = css.split('}').filter(rule => rule.includes('display: none'));
      for (const rule of hideRules) {
        expect(rule.split('{')[0]).not.toContain(forbidden);
      }
    }
  });

  test('an unknown LMS has no stylesheet', () => {
    expect(calmModeCss(null)).toBe('');
    expect(calmModeCss('sakai')).toBe('');
  });
});

describe('calmModeLimited()', () => {
  test.each([
    ['canvas', '/courses/12/quizzes/34', true],
    ['canvas', '/courses/12/quizzes/34/take', true],
    ['canvas', '/courses/12/assignments/56', true],
    ['canvas', '/courses/12/assignments/56/submissions/7', true],
    ['canvas', '/courses/12/quizzes', false],
    ['canvas', '/courses/12/assignments', false],
    ['canvas', '/courses/12/pages/intro', false],
    ['canvas', '/', false],
    ['moodle', '/mod/quiz/attempt.php', true],
    ['moodle', '/mod/assign/view.php', true],
    ['moodle', '/mod/page/view.php', false],
    ['moodle', '/course/view.php', false],
    ['brightspace', '/d2l/lms/quizzing/user/quiz_attempt_page.d2l', false],
    [null, '/courses/12/quizzes/34', false],
  ])('%s %s -> %s', (lms, path, expected) => {
    expect(calmModeLimited(lms, path)).toBe(expected);
  });

  test('on a limited page the stylesheet only stops motion, and removes nothing from view', () => {
    const css = calmModeCss('canvas', '/courses/12/quizzes/34/take');
    expect(css).not.toContain('display: none');
    expect(css).toMatch(/animation:\s*none !important/);
    const moodle = calmModeCss('moodle', '/mod/quiz/attempt.php');
    expect(moodle).not.toContain('display: none');
    expect(moodle).not.toContain('margin-right');
  });

  test('applyCalmMode reads the current route by default', () => {
    window.history.pushState({}, '', '/courses/12/quizzes/34/take');
    document.body.innerHTML = '<div id="application"><aside class="coming_up">x</aside></div>';
    applyCalmMode('canvas');
    expect(shown(document.querySelector('.coming_up'))).toBe(true);
    window.history.pushState({}, '', '/');
    applyCalmMode('canvas');
    expect(shown(document.querySelector('.coming_up'))).toBe(false);
  });
});

describe('applyCalmMode() and removeCalmMode()', () => {
  test('Canvas: hides the right sidebar and badges, keeps content, navigation and AssisT', () => {
    document.body.innerHTML = `
      <div id="application">
        <header id="header" class="ic-app-header">
          <a href="/conversations">Inbox <span class="menu-item__badge">3</span></a>
        </header>
        <div id="not_right_side"><div id="content"><p>Week one reading</p></div></div>
        <aside id="right-side-wrapper"><div id="right-side">
          <div id="submission-status">Submitted!</div>
          <div class="Sidebar__TodoListContainer">To Do</div>
          <h2 class="todo-list-header">To Do</h2>
          <ul class="right-side-list to-do-list"><li class="todo">Grade essay</li></ul>
          <div class="coming_up">Coming up</div>
          <div class="recent_feedback">Recent feedback</div>
          <ul class="events_list"><li>Event</li></ul>
        </div></aside>
        <span class="ic-unread-badge">2</span>
        <div id="assist-companion-x" class="assist-companion-card">AssisT</div>
      </div>`;
    expect(applyCalmMode('canvas')).toBe(true);
    expect(shown(document.getElementById('right-side-wrapper'))).toBe(true);
    expect(shown(document.getElementById('submission-status'))).toBe(true);
    expect(shown(document.querySelector('.Sidebar__TodoListContainer'))).toBe(false);
    expect(shown(document.querySelector('#right-side .todo-list-header'))).toBe(false);
    expect(shown(document.querySelector('#right-side .to-do-list'))).toBe(false);
    expect(shown(document.querySelector('.coming_up'))).toBe(false);
    expect(shown(document.querySelector('.recent_feedback'))).toBe(false);
    expect(shown(document.querySelector('#right-side .events_list'))).toBe(false);
    expect(shown(document.querySelector('.ic-unread-badge'))).toBe(false);
    expect(shown(document.querySelector('.menu-item__badge'))).toBe(false);
    expect(shown(document.getElementById('content'))).toBe(true);
    expect(shown(document.getElementById('header'))).toBe(true);
    expect(shown(document.getElementById('assist-companion-x'))).toBe(true);
  });

  test('Moodle: hides the block drawer and side regions, keeps the main region and dashboard blocks', () => {
    document.body.innerHTML = `
      <div id="page-wrapper">
        <nav class="navbar"><span class="count-container">4</span></nav>
        <div id="page" class="drawers show-drawer-right">
          <div id="region-main"><div role="main">Course content</div>
            <section id="block-region-content" class="block-region">Timeline</section>
          </div>
        </div>
        <div id="theme_boost-drawers-blocks" class="drawer drawer-right">Blocks</div>
        <button class="drawer-toggler drawer-right-toggle">Open block drawer</button>
        <section data-region="blocks-column">Old blocks</section>
        <aside id="block-region-side-pre" class="block-region">Side</aside>
      </div>`;
    applyCalmMode('moodle');
    expect(shown(document.getElementById('theme_boost-drawers-blocks'))).toBe(false);
    expect(shown(document.querySelector('.drawer-right-toggle'))).toBe(false);
    expect(shown(document.querySelector('[data-region="blocks-column"]'))).toBe(false);
    expect(shown(document.getElementById('block-region-side-pre'))).toBe(false);
    expect(shown(document.querySelector('.count-container'))).toBe(false);
    expect(shown(document.getElementById('region-main'))).toBe(true);
    expect(shown(document.getElementById('block-region-content'))).toBe(true);
    expect(shown(document.querySelector('.navbar'))).toBe(true);
  });

  test('Google Classroom: hides the tips banner on the class stream, and nothing a student needs', () => {
    // Shape measured on a class stream (teacher view, November 2026); names are invented.
    document.body.innerHTML = `
      <div aria-label="Google Classroom">
        <nav aria-label="Main menu"><a href="/h">Home</a></nav>
        <div role="main">
          <div role="region" aria-label="Education cards">
            <p>Try a new way to share work</p><button type="button">Dismiss banner</button>
          </div>
          <div role="region" aria-label="Class details">Studio Practice</div>
          <aside role="complementary"><div>Upcoming</div><a href="/u/0/a/not-turned-in/all">View all</a></aside>
          <div data-stream-item-id="1"><h2>New assignment: Clay tiles</h2></div>
        </div>
        <div id="assist-companion-x" class="assist-companion-card">AssisT</div>
      </div>`;
    applyCalmMode('classroom', '/u/0/c/NzY1');
    expect(shown(document.querySelector('[aria-label="Education cards"]'))).toBe(false);
    expect(shown(document.querySelector('[aria-label="Class details"]'))).toBe(true);
    expect(shown(document.querySelector('aside[role="complementary"]'))).toBe(true);
    expect(shown(document.querySelector('[data-stream-item-id]'))).toBe(true);
    expect(shown(document.querySelector('nav'))).toBe(true);
    expect(shown(document.querySelector('[role="main"]'))).toBe(true);
    expect(shown(document.getElementById('assist-companion-x'))).toBe(true);
  });

  test('one stylesheet, however often it is applied, and it follows the LMS asked for', () => {
    applyCalmMode('canvas');
    applyCalmMode('canvas');
    applyCalmMode('moodle');
    const styles = document.querySelectorAll(`#${CALM_STYLE_ID}`);
    expect(styles).toHaveLength(1);
    expect(styles[0].textContent).toBe(calmModeCss('moodle'));
    expect(isCalmModeApplied()).toBe(true);
  });

  test('no stylesheet for a page that belongs to no known LMS', () => {
    expect(applyCalmMode(null)).toBe(false);
    expect(document.getElementById(CALM_STYLE_ID)).toBeNull();
  });

  test('remove takes it away and is safe to call twice', () => {
    applyCalmMode('canvas');
    removeCalmMode();
    removeCalmMode();
    expect(document.getElementById(CALM_STYLE_ID)).toBeNull();
    expect(isCalmModeApplied()).toBe(false);
  });
});

describe('the on/off store', () => {
  test('off until the student turns it on', async () => {
    chrome.storage.local.get.mockResolvedValue({});
    await expect(getCalmMode()).resolves.toBe(false);
  });

  test('on when stored true, and only then', async () => {
    chrome.storage.local.get.mockResolvedValue({ [CALM_MODE_KEY]: true });
    await expect(getCalmMode()).resolves.toBe(true);
    chrome.storage.local.get.mockResolvedValue({ [CALM_MODE_KEY]: 'yes' });
    await expect(getCalmMode()).resolves.toBe(false);
  });

  test('unreadable storage reads as off', async () => {
    chrome.storage.local.get.mockRejectedValue(new Error('gone'));
    await expect(getCalmMode()).resolves.toBe(false);
  });

  test('on stores true; off clears the key', async () => {
    await setCalmMode(true);
    expect(chrome.storage.local.set).toHaveBeenCalledWith({ [CALM_MODE_KEY]: true });
    await setCalmMode(false);
    expect(chrome.storage.local.remove).toHaveBeenCalledWith(CALM_MODE_KEY);
  });
});

describe('Moodle 4.5 Boost dashboard', () => {
  // Shape from Moodle 4.5.4 (Boost) as a student sees /my/, cut down; names are invented. The
  // block drawer and its toggler are what Calm mode hides; the course-index drawer, the top bar,
  // the main region and the Timeline in it are what it must leave.
  const DASHBOARD = `
    <div id="page-wrapper">
      <nav class="navbar fixed-top">
        <a id="home-link" href="/">Home</a>
        <div id="usernavigation"><div id="count-notes" class="count-container">4</div></div>
      </nav>
      <div id="theme_boost-drawers-primary" class="drawer drawer-left drawer-primary">
        <nav id="primary-nav"><a href="/my/">Dashboard</a></nav></div>
      <div id="page" class="drawers">
        <div class="drawer-toggles"><div id="blocks-toggle" class="drawer-toggler drawer-right-toggle">
          <button type="button">Open block drawer</button></div></div>
        <div id="page-content">
          <div id="region-main"><div role="main">
            <section id="block-region-content" class="block-region">
              <section id="timeline" class="block_timeline block card"><h3>Timeline</h3>
                <a id="timeline-task" href="/mod/assign/view.php?id=7">Essay due</a></section>
            </section></div></div>
        </div>
      </div>
      <div id="theme_boost-drawers-blocks" class="drawer drawer-right">
        <aside id="block-region-side-pre" class="block-region">
          <section id="recent" class="block_recentlyaccesseditems block"><h3>Recently accessed items</h3></section>
        </aside>
      </div>
    </div>`;

  test('hides the block drawer, its toggle and the notification count, nothing else', () => {
    document.body.innerHTML = DASHBOARD;
    applyCalmMode('moodle', '/my/');
    // The drawer and the region inside it are each matched; the block is hidden with them.
    for (const id of ['theme_boost-drawers-blocks', 'block-region-side-pre']) {
      expect(shown(document.getElementById(id))).toBe(false);
    }
    expect(shown(document.getElementById('blocks-toggle'))).toBe(false);
    expect(shown(document.getElementById('count-notes'))).toBe(false);

    for (const id of [
      'page-wrapper',
      'page',
      'page-content',
      'region-main',
      'block-region-content',
      'timeline',
      'timeline-task',
      'theme_boost-drawers-primary',
      'primary-nav',
      'home-link',
      'usernavigation',
    ]) {
      expect(shown(document.getElementById(id))).toBe(true);
    }
  });

  test('an open block drawer gives its room back to the content', () => {
    document.body.innerHTML = DASHBOARD;
    document.getElementById('page').classList.add('show-drawer-right');
    applyCalmMode('moodle', '/my/');
    expect(document.getElementById('page').style.marginRight).toBe('');
    expect(calmModeCss('moodle', '/my/')).toContain(
      '#page.drawers.show-drawer-right { margin-right: 0 !important; }'
    );
  });
});
