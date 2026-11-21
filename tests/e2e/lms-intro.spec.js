/**
 * The one-time introduction to the four learning-site cards, on a mocked Canvas page, in real
 * Chrome.
 *
 * A fresh profile has the cards on, so the first Canvas page shows the introduction without the
 * student having switched anything. It must not take focus, must read nothing from the course, and
 * both of its answers have to stick. It points to the AssisT button, where the cards are. Closing a
 * card opened with the mouse has to leave focus on the AssisT button.
 */

import { test, expect, openReadyPopup, LMS_HOME_TOGGLE } from './extension-fixture.js';

const ORIGIN = 'https://lmsintro.instructure.com';
const PAGE_URL = `${ORIGIN}/courses/7`;

const PAGE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Art History - Canvas</title></head>
<body><div id="application"><main><h1>Art History</h1><p>Welcome to the course.</p>
<button id="page-button" type="button">A page button</button></main></div></body></html>`;

const INTRO = '#assist-companion-lms-intro';
const STUDY_TIP = '#assist-companion-study-tip';

/** Route the page and record every request the extension makes to the course's API. */
async function routeCanvas(context) {
  const apiCalls = [];
  await context.route(`${ORIGIN}/**`, route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/v1/')) {
      apiCalls.push(url.pathname);
      return route.fulfill({ status: 404, body: '' });
    }
    return route.fulfill({ status: 200, contentType: 'text/html', body: PAGE_HTML });
  });
  return apiCalls;
}

/** What the extension has kept, read from an open extension page. */
const readLocal = (extensionPage, keys) =>
  extensionPage.evaluate(wanted => chrome.storage.local.get(wanted), keys);

test.describe('The learning-site introduction', () => {
  test('a fresh profile sees it once, with the cards on, and it asks for nothing', async ({
    context,
    extensionId,
  }) => {
    const apiCalls = await routeCanvas(context);
    const store = await openReadyPopup(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);

    const intro = page.locator(INTRO);
    await expect(intro).toBeVisible({ timeout: 15000 });
    await expect(page.locator(LMS_HOME_TOGGLE)).toBeVisible();

    // A named region that says what the cards do and what they do not read.
    await expect(page.getByRole('region', { name: /AssisT on this site/ })).toBeVisible();
    await expect(intro).toContainText('My week');
    await expect(intro).toContainText('This assignment');
    await expect(intro).toContainText('My feedback library');
    await expect(intro).toContainText('reads nothing from your course until you open a card');
    await expect(intro).toContainText('AssisT button at the bottom right');

    // It took no focus, and nothing was asked of the course.
    await expect(intro.locator(':focus')).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    expect(apiCalls).toEqual([]);
    expect((await readLocal(store, 'companionLmsIntroSeen')).companionLmsIntroSeen).toBeUndefined();
  });

  test('Got it closes it by keyboard, for good, and keeps the cards on', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    const store = await openReadyPopup(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const intro = page.locator(INTRO);
    await expect(intro).toBeVisible({ timeout: 15000 });

    const gotIt = intro.getByRole('button', { name: 'Got it' });
    await gotIt.focus();
    await page.keyboard.press('Enter');
    await expect(intro).toHaveCount(0);
    // Focus was inside it, so it moves to the AssisT button it spoke of rather than being lost.
    await expect(page.locator(LMS_HOME_TOGGLE)).toBeFocused();
    await expect
      .poll(async () => (await readLocal(store, 'companionLmsIntroSeen')).companionLmsIntroSeen)
      .toBe(true);

    await page.reload();
    await expect(page.locator(LMS_HOME_TOGGLE)).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(1500);
    await expect(page.locator(INTRO)).toHaveCount(0);
  });

  test('Escape inside it dismisses it', async ({ context, extensionId }) => {
    await routeCanvas(context);
    await openReadyPopup(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const intro = page.locator(INTRO);
    await expect(intro).toBeVisible({ timeout: 15000 });

    // Escape on the page leaves it alone; inside it, it closes.
    await page.locator('#page-button').focus();
    await page.keyboard.press('Escape');
    await expect(intro).toBeVisible();

    await intro.getByRole('button', { name: 'Got it' }).focus();
    await page.keyboard.press('Escape');
    await expect(intro).toHaveCount(0);
  });

  // Citation capture is on by default and is a tool of the AssisT home on a learning site, so the
  // AssisT button stays for it; the four cards the introduction is about are what go.
  test('Switch these off takes the four cards away, says where to turn them back on, and sticks', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    const store = await openReadyPopup(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const intro = page.locator(INTRO);
    await expect(intro).toBeVisible({ timeout: 15000 });
    await expect(page.locator(LMS_HOME_TOGGLE)).toBeVisible();

    const off = intro.getByRole('button', { name: 'Switch these off' });
    await off.focus();
    await page.keyboard.press('Space');

    const menu = page.locator('#assist-lms-home-menu');
    const fourCards = menu.getByRole('button', {
      name: /^(My week|This assignment|This page|My feedback library)$/,
    });
    const assertOnlyCitations = async () => {
      await page.locator(LMS_HOME_TOGGLE).click();
      await expect(menu.getByRole('button', { name: 'Citations' })).toBeVisible();
      await expect(fourCards).toHaveCount(0);
      await page.keyboard.press('Escape');
    };
    await expect(intro).toContainText('AssisT popup');
    await expect(intro.getByRole('button', { name: 'Got it' })).toBeFocused();
    await expect
      .poll(async () => (await readLocal(store, 'companionFeatures')).companionFeatures)
      .toMatchObject({
        myWeek: false,
        thisAssignment: false,
        thisPage: false,
        feedbackLibrary: false,
      });

    await page.keyboard.press('Enter');
    await expect(intro).toHaveCount(0);
    await assertOnlyCitations();

    await page.reload();
    await expect(page.locator(LMS_HOME_TOGGLE)).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(1000);
    await expect(page.locator(INTRO)).toHaveCount(0);
    await assertOnlyCitations();
  });

  test('it and the study tip step aside while a card the student opened is open', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    const store = await openReadyPopup(context, extensionId);
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(PAGE_URL);
    const intro = page.locator(INTRO);
    const tip = page.locator(STUDY_TIP);
    await expect(intro).toBeVisible({ timeout: 15000 });
    await expect(tip).toBeVisible();

    // The student opens a card: the two hints nobody asked for leave the lane to it.
    await page.locator(LMS_HOME_TOGGLE).click();
    await page.locator('#assist-lms-home-menu').getByRole('button', { name: 'My week', exact: true }).click();
    const card = page.locator('#assist-companion-my-week');
    const panel = page.locator('#assist-lms-home-panel');
    await expect(card).toBeVisible();
    await expect(intro).toBeHidden();
    await expect(tip).toBeHidden();
    await expect(page.getByRole('region', { name: /AssisT on this site/ })).toHaveCount(0);
    // The panel sits at the foot of the lane, where the tip was, not above the hints.
    await expect
      .poll(async () => {
        const box = await panel.boundingBox();
        return box.y + box.height;
      })
      .toBeGreaterThan(600);

    // Escape closes the panel and only the panel: the hints come back, unanswered.
    await page.locator('#assist-lms-home-panel-tab-myWeek').focus();
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await expect(intro).toBeVisible();
    await expect(tip).toBeVisible();
    await expect(page.locator(LMS_HOME_TOGGLE)).toBeFocused();
    const tipBox = await tip.boundingBox();
    const introBox = await intro.boundingBox();
    expect(introBox.y + introBox.height).toBeLessThanOrEqual(tipBox.y);
    expect(await readLocal(store, ['companionLmsIntroSeen', 'companionStudyTipSeen'])).toEqual({});
  });

  test('it and the study tip wait while the page has a dialog of its own up', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    const store = await openReadyPopup(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const intro = page.locator(INTRO);
    const tip = page.locator(STUDY_TIP);
    await expect(intro).toBeVisible({ timeout: 15000 });
    await expect(tip).toBeVisible();

    // What a page dialog that hides its siblings does (Moodle's first-visit tour): every other
    // child of the body is marked hidden from assistive technology until the dialog closes.
    const markSiblings = hidden =>
      page.evaluate(mark => {
        for (const el of document.body.children) {
          if (mark) {
            el.setAttribute('aria-hidden', 'true');
          } else {
            el.removeAttribute('aria-hidden');
          }
        }
      }, hidden);

    await markSiblings(true);
    await expect(intro).toBeHidden();
    await expect(tip).toBeHidden();

    await markSiblings(false);
    await expect(intro).toBeVisible();
    await expect(tip).toBeVisible();
    await expect(page.getByRole('region', { name: /AssisT on this site/ })).toBeVisible();
    expect(await readLocal(store, ['companionLmsIntroSeen', 'companionStudyTipSeen'])).toEqual({});
  });

  test('it does not appear on a page that is no learning site', async ({
    context,
    extensionId,
  }) => {
    await openReadyPopup(context, extensionId);
    await context.route('https://example.com/**', route =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html lang="en"><body><main><h1>Not a course</h1></main></body></html>',
      })
    );
    const page = await context.newPage();
    await page.goto('https://example.com/');
    await page.waitForTimeout(2500);
    await expect(page.locator(INTRO)).toHaveCount(0);
  });

  test('at 320px wide it stays on screen and the page does not scroll sideways', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    await openReadyPopup(context, extensionId);
    const page = await context.newPage();
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(PAGE_URL);
    const intro = page.locator(INTRO);
    await expect(intro).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(500);

    const box = await intro.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    await expect(intro.getByRole('button', { name: 'Got it' })).toBeVisible();
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(sideways).toBe(false);
  });
});

test.describe('Closing a card returns focus to the AssisT button', () => {
  test('opened with the mouse, closed with the keyboard', async ({ context, extensionId }) => {
    await routeCanvas(context);
    const store = await openReadyPopup(context, extensionId);
    // The introduction has been answered, so it is not in the way.
    await store.evaluate(
      () =>
        new Promise(resolve => chrome.storage.local.set({ companionLmsIntroSeen: true }, resolve))
    );
    const page = await context.newPage();
    await page.goto(PAGE_URL);

    const home = page.locator(LMS_HOME_TOGGLE);
    await expect(home).toBeVisible({ timeout: 15000 });
    await home.click();
    await page.locator('#assist-lms-home-menu').getByRole('button', { name: 'My week', exact: true }).click();
    const card = page.locator('#assist-companion-my-week');
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: /Close/ }).focus();
    await page.keyboard.press('Enter');
    await expect(card).toHaveCount(0);
    await expect(home).toBeFocused();
  });

  test('opened and closed with the mouse', async ({ context, extensionId }) => {
    await routeCanvas(context);
    const store = await openReadyPopup(context, extensionId);
    await store.evaluate(
      () =>
        new Promise(resolve => chrome.storage.local.set({ companionLmsIntroSeen: true }, resolve))
    );
    const page = await context.newPage();
    await page.goto(PAGE_URL);

    const home = page.locator(LMS_HOME_TOGGLE);
    await expect(home).toBeVisible({ timeout: 15000 });
    await home.click();
    await page.locator('#assist-lms-home-menu').getByRole('button', { name: 'My week', exact: true }).click();
    const card = page.locator('#assist-companion-my-week');
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: /Close/ }).click();
    await expect(card).toHaveCount(0);
    await expect(home).toBeFocused();
  });
});
