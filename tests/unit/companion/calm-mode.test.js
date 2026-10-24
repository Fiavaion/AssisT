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

describe('applyCalmMode() and removeCalmMode()', () => {
  test('Canvas: hides the right sidebar and badges, keeps content, navigation and AssisT', () => {
    document.body.innerHTML = `
      <div id="application">
        <header id="header" class="ic-app-header">
          <a href="/conversations">Inbox <span class="menu-item__badge">3</span></a>
        </header>
        <div id="not_right_side"><div id="content"><p>Week one reading</p></div></div>
        <aside id="right-side-wrapper"><div id="right-side">To Do</div></aside>
        <span class="ic-unread-badge">2</span>
        <div id="assist-companion-x" class="assist-companion-card">AssisT</div>
      </div>`;
    expect(applyCalmMode('canvas')).toBe(true);
    expect(shown(document.getElementById('right-side-wrapper'))).toBe(false);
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
