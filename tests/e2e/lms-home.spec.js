/**
 * The AssisT button on a learning site, in real Chrome, on a mocked Canvas assignment page.
 *
 * One cluster at the bottom right holds the page's reader as its main action and a disclosure
 * button that opens the menu of learning-site cards. Cards open as tabs of one panel. The level
 * (Quiet, Full, Away) is remembered per site. Below 480 px the menu is a modal dialog that holds
 * focus. Every step is taken by keyboard, the way a student who cannot use a mouse takes it.
 */

import { test, expect, openReadyPopup, openLmsCard, LMS_HOME_TOGGLE } from './extension-fixture.js';

const ORIGIN = 'https://lmshome.instructure.com';
const PAGE_URL = `${ORIGIN}/courses/7/assignments/22`;
const HOME = '#assist-lms-home';
const MENU = '#assist-lms-home-menu';
const PANEL = '#assist-lms-home-panel';
const MAIN = `${HOME} .assist-lms-home__main`;
const HANDLE = `${HOME} .assist-lms-home__handle`;

const PAGE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Design history essay - Canvas</title></head>
<body><div id="application"><main><div id="assignment_show">
<h1 class="title">Design history essay</h1>
<div class="description user_content"><p>Write 1500 words on a designer you admire.</p>
<p>Use at least three sources.</p></div></div></main></div></body></html>`;

const DAY = 24 * 60 * 60 * 1000;
const assignment = () => ({
  id: 22,
  name: 'Design history essay',
  description: '<p>Write 1500 words on a designer you admire.</p>',
  due_at: new Date(Date.now() + 5 * DAY).toISOString(),
  points_possible: 100,
  submission_types: ['online_upload'],
  rubric: [],
});

async function routeCanvas(context) {
  await context.route(`${ORIGIN}/**`, route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/v1/')) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: PAGE_HTML });
    }
    const json = body => route.fulfill({ status: 200, contentType: 'application/json', body });
    if (url.pathname === '/api/v1/courses/7/assignments/22') {
      return json(JSON.stringify(assignment()));
    }
    if (url.pathname === '/api/v1/courses/7/assignments/22/submissions/self') {
      return json(JSON.stringify({ id: 1, submission_comments: [] }));
    }
    // My week and the feedback library read lists; an empty list is a calm, valid answer.
    return json('[]');
  });
}

/** The introduction is its own spec's subject; here it is answered so it stays out of the way. */
async function seed(context, extensionId, values = {}) {
  const popup = await openReadyPopup(context, extensionId);
  await popup.evaluate(
    extra => new Promise(resolve => chrome.storage.local.set({ companionLmsIntroSeen: true, ...extra }, resolve)),
    values
  );
  return popup;
}

async function openPage(context, viewport) {
  const page = await context.newPage();
  if (viewport) {
    await page.setViewportSize(viewport);
  }
  await page.goto(PAGE_URL);
  await expect(page.locator(LMS_HOME_TOGGLE)).toBeVisible({ timeout: 15000 });
  return page;
}

async function press(page, locator, key = 'Enter') {
  await locator.focus();
  await page.keyboard.press(key);
}

const readLocal = (extensionPage, keys) =>
  extensionPage.evaluate(wanted => chrome.storage.local.get(wanted), keys);

test.describe('The AssisT button on a learning site', () => {
  test('Quiet: the reader is the main action, at the bottom right, and the old reader button is gone', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    const store = await seed(context, extensionId);
    // Read aloud is off in a fresh test profile; the reader would rightly say so.
    await store.evaluate(
      () =>
        new Promise(resolve =>
          chrome.storage.local.get('assist_settings', ({ assist_settings: s }) => {
            const settings = { ...s, tts: { ...s.tts, enabled: true } };
            chrome.storage.local.set({ assist_settings: settings }, resolve);
          })
        )
    );
    const page = await openPage(context);

    const main = page.locator(MAIN);
    await expect(main).toHaveText(/Read this assignment/);
    // The ▶ is decoration, not part of the name.
    await expect(main).toHaveAccessibleName('Read this assignment');
    await expect(page.locator(`${HOME} .assist-lms-home__card`)).toHaveCount(0);
    await expect(page.locator('.assist-canvas-fab, .assist-moodle-fab, .assist-google-classroom-fab')).toHaveCount(0);

    // Bottom right, inside the viewport, with targets of at least 44 px.
    const box = await page.locator(HOME).boundingBox();
    const viewport = page.viewportSize();
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.x).toBeGreaterThan(viewport.width / 2);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    for (const control of [main, page.locator(LMS_HOME_TOGGLE)]) {
      const b = await control.boundingBox();
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.width).toBeGreaterThanOrEqual(44);
    }

    // Pressing it reads the assignment and says so.
    await press(page, main);
    await expect(page.locator('#assist-toast')).toContainText('Reading: Design history essay');

    // Focus is still on the button that started the read, and Escape stops it.
    await expect(main).toBeFocused();
    await expect.poll(() => page.evaluate(() => speechSynthesis.speaking)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('#assist-toast')).toContainText('Stopped');
  });

  test('the menu: groups, a press on an item opens its card, Escape returns to the button', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    await seed(context, extensionId);
    const page = await openPage(context);
    const toggle = page.locator(LMS_HOME_TOGGLE);
    const menu = page.locator(MENU);

    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await press(page, toggle);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('group', { name: 'On this page' })).toContainText('Read this assignment');
    await expect(menu.getByRole('group', { name: 'On this page' })).toContainText('This page');
    const course = menu.getByRole('group', { name: 'Your course' });
    await expect(course).toContainText('My week');
    await expect(course).toContainText('This assignment');
    await expect(course).toContainText('Feedback library');
    const levels = menu.getByRole('group', { name: 'How much AssisT shows' });
    await expect(levels.getByRole('button', { name: 'Quiet' })).toHaveAttribute('aria-pressed', 'true');

    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');

    // A press outside closes it too.
    await press(page, toggle);
    await expect(menu).toBeVisible();
    await page.mouse.click(40, 40);
    await expect(menu).toBeHidden();
  });

  test('the panel: two cards are two tabs, arrows move between them, Escape closes it all', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    await seed(context, extensionId);
    const page = await openPage(context);
    const panel = page.locator(PANEL);

    await openLmsCard(page, 'This assignment');
    await expect(panel).toBeVisible();
    // One card: no tab strip, and one heading and one close, the card's own.
    const tabs = panel.getByRole('tab');
    await expect(tabs).toHaveCount(0);
    await expect(panel.getByRole('button', { name: /^Close/ })).toHaveCount(1);
    await expect(panel.getByText('AssisT', { exact: true })).toBeHidden();
    await expect(page.locator('#assist-companion-this-assignment')).toBeFocused();

    await openLmsCard(page, 'This page');
    await expect(tabs).toHaveCount(2);
    await expect(panel.getByText('AssisT', { exact: true })).toBeVisible();
    const thisPageTab = panel.getByRole('tab', { name: /This page/ });
    await expect(thisPageTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#assist-companion-this-page')).toBeVisible();

    await thisPageTab.focus();
    await page.keyboard.press('ArrowLeft');
    const assignmentTab = panel.getByRole('tab', { name: /This assignment/ });
    await expect(assignmentTab).toBeFocused();
    await expect(assignmentTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#assist-companion-this-assignment')).toBeVisible();
    await expect(page.locator('#assist-companion-this-page')).toBeHidden();
    await page.keyboard.press('End');
    await expect(thisPageTab).toBeFocused();

    // Opening an open card selects its tab rather than opening a second one.
    await openLmsCard(page, 'This assignment');
    await expect(tabs).toHaveCount(2);
    await expect(assignmentTab).toHaveAttribute('aria-selected', 'true');

    // The panel stays clear of the button it came from.
    const panelBox = await panel.boundingBox();
    const homeBox = await page.locator(HOME).boundingBox();
    expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(homeBox.y + 1);

    // With the panel open, the menu a mouse press opens is on top of it, not under it.
    await page.locator(LMS_HOME_TOGGLE).click();
    const item = page.locator(MENU).getByRole('button', { name: 'My week', exact: true });
    await expect(item).toBeVisible();
    const itemBox = await item.boundingBox();
    const onTop = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest('#assist-lms-home-menu') !== null,
      { x: itemBox.x + itemBox.width / 2, y: itemBox.y + itemBox.height / 2 }
    );
    expect(onTop).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator(MENU)).toBeHidden();

    await assignmentTab.focus();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(page.locator(LMS_HOME_TOGGLE)).toBeFocused();
  });

  test('Full and Away are remembered for this site across a reload', async ({ context, extensionId }) => {
    await routeCanvas(context);
    const store = await seed(context, extensionId);
    const page = await openPage(context);
    const toggle = page.locator(LMS_HOME_TOGGLE);

    await press(page, toggle);
    await press(page, page.locator(MENU).getByRole('button', { name: 'Full' }));
    await expect(page.locator(`${HOME} .assist-lms-home__card`).first()).toBeVisible();
    await expect(page.locator(HOME)).toContainText('My week');
    await expect
      .poll(async () => (await readLocal(store, 'lmsHomeLevelSites')).lmsHomeLevelSites?.[ORIGIN])
      .toBe('full');

    await page.reload();
    await expect(page.locator(`${HOME} .assist-lms-home__card`).first()).toBeVisible({ timeout: 15000 });

    await press(page, page.locator(LMS_HOME_TOGGLE));
    await press(page, page.locator(MENU).getByRole('button', { name: 'Away' }));
    const handle = page.locator(HANDLE);
    await expect(handle).toBeVisible();
    await expect(page.locator(MAIN)).toBeHidden();
    const b = await handle.boundingBox();
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.width).toBeLessThanOrEqual(60);

    // The handle opens the same menu, and Quiet forgets the site.
    await press(page, handle);
    await press(page, page.locator(MENU).getByRole('button', { name: 'Quiet' }));
    await expect(page.locator(MAIN)).toBeVisible();
    await expect
      .poll(async () => (await readLocal(store, 'lmsHomeLevelSites')).lmsHomeLevelSites?.[ORIGIN])
      .toBeUndefined();
  });

  test('on a narrow screen the menu is a dialog that holds focus and closes from its ✕', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    await seed(context, extensionId);
    const page = await openPage(context, { width: 400, height: 760 });
    const toggle = page.locator(LMS_HOME_TOGGLE);

    // Narrow: the short label.
    await expect(page.locator(MAIN)).toHaveAccessibleName('Read');

    await press(page, toggle);
    const menu = page.locator(MENU);
    await expect(menu).toHaveAttribute('role', 'dialog');
    await expect(menu).toHaveAttribute('aria-modal', 'true');
    const box = await menu.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(399);

    for (let i = 0; i < 14; i += 1) {
      await page.keyboard.press('Tab');
      expect(await menu.evaluate(el => el.contains(document.activeElement))).toBe(true);
    }

    await press(page, menu.getByRole('button', { name: 'Close the AssisT menu' }));
    await expect(menu).toBeHidden();
    await expect(toggle).toBeFocused();
  });

  test('wide text spacing (WCAG 1.4.12) keeps every label whole', async ({ context, extensionId }) => {
    await routeCanvas(context);
    await seed(context, extensionId);
    const page = await openPage(context);
    await page.addStyleTag({
      content:
        '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }',
    });
    await press(page, page.locator(LMS_HOME_TOGGLE));
    const clipped = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#assist-lms-home button, #assist-lms-home-menu button'))
        .filter(el => el.offsetParent)
        .filter(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
        .map(el => el.textContent)
    );
    expect(clipped).toEqual([]);
  });
});

test.describe('With Learning sites switched off', () => {
  test('the AssisT button never reaches the page, not even for a moment while the page loads', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    const store = await seed(context, extensionId, { companionFeatures: { learningSites: false } });
    // With Read aloud on, the reader would be the first thing to put the AssisT button up.
    await store.evaluate(
      () =>
        new Promise(resolve =>
          chrome.storage.local.get('assist_settings', ({ assist_settings: s }) => {
            const settings = { ...s, tts: { ...s.tts, enabled: true } };
            chrome.storage.local.set({ assist_settings: settings }, resolve);
          })
        )
    );
    const page = await context.newPage();
    // Watches the page from before the content script runs, so a home added and taken away again
    // within one frame is still seen.
    await page.addInitScript(() => {
      window.__assistHomeSeen = false;
      new MutationObserver(records => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (node.id === 'assist-lms-home') {
              window.__assistHomeSeen = true;
            }
          }
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await page.goto(PAGE_URL);

    // Citations goes to the tray while Learning sites is off: the content script has run.
    await expect(page.locator('#assist-companion-dock .assist-cite-capture-bar')).toHaveCount(1, {
      timeout: 15000,
    });
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => window.__assistHomeSeen)).toBe(false);
    await expect(page.locator(HOME)).toHaveCount(0);
  });
});

test.describe('The introduction points to the AssisT button', () => {
  test('it names the button and hands focus to it when answered', async ({ context, extensionId }) => {
    await routeCanvas(context);
    await openReadyPopup(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const intro = page.locator('#assist-companion-lms-intro');
    await expect(intro).toBeVisible({ timeout: 15000 });
    await expect(intro).toContainText('AssisT button');

    await press(page, intro.getByRole('button', { name: 'Got it' }));
    await expect(intro).toHaveCount(0);
    await expect(page.locator(LMS_HOME_TOGGLE)).toBeFocused();
  });
});
