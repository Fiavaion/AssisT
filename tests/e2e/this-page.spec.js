/**
 * "This page" on a mocked Canvas course page, in real Chrome: reading time, Calm mode and Listen
 * to the course.
 *
 * Canvas's API is served from fixture JSON on a mocked instructure origin and every API path is
 * recorded. Opening the card must ask Canvas for nothing; Start asks for the course's modules once
 * and the first page once; Calm mode is a stylesheet on the page that survives a reload and comes
 * off again when the switch is unticked.
 */

import { test, expect, openReadyPopup } from './extension-fixture.js';

const ORIGIN = 'https://thispage.instructure.com';
const PAGE_URL = `${ORIGIN}/courses/7/pages/welcome`;

// About 350 words in the main content: two minutes at AssisT's gentle 200 words a minute.
const PAGE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Welcome - Canvas</title></head>
<body><div id="application">
<div id="content"><h1>Welcome to the course</h1><p>${'reading '.repeat(346).trim()}</p></div>
<div id="right-side-wrapper"><aside id="right-side"><div class="coming_up"><h2>Coming up</h2><p>Nothing in the next week.</p></div><p id="sidebar-status">Submitted!</p></aside></div>
</div></body></html>`;

// Long enough that the first page is still being read when the test looks.
const LONG_TEXT = Array.from(
  { length: 6 },
  () => `<p>${'Take your time with this idea. '.repeat(20)}</p>`
).join('');

const modules = () => [
  {
    id: 1,
    name: 'Week 1',
    items: [
      { id: 11, type: 'SubHeader', title: 'Start here' },
      {
        id: 12,
        type: 'Page',
        title: 'Welcome',
        page_url: 'welcome',
        html_url: `${ORIGIN}/courses/7/pages/welcome`,
      },
      { id: 13, type: 'File', title: 'Reading pack', html_url: `${ORIGIN}/courses/7/files/9` },
      {
        id: 14,
        type: 'Page',
        title: 'Week plan',
        page_url: 'week-plan',
        html_url: `${ORIGIN}/courses/7/pages/week-plan`,
      },
    ],
  },
];

const pageBodies = {
  welcome: { title: 'Welcome', body: LONG_TEXT },
  'week-plan': { title: 'Week plan', body: '<p>The plan for the week.</p>' },
};

async function enableThisPage(context, extensionId) {
  const popup = await openReadyPopup(context, extensionId);
  await popup.evaluate(
    () =>
      new Promise(resolve => {
        chrome.storage.local.get('companionFeatures', stored => {
          const features = { ...stored.companionFeatures, thisPage: true };
          chrome.storage.local.set({ companionFeatures: features }, () => resolve());
        });
      })
  );
  await popup.close();
}

/** Route the course page and Canvas's API; returns the list of API paths requested. */
async function routeCanvas(context) {
  const apiCalls = [];
  await context.route(`${ORIGIN}/**`, route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/v1/')) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: PAGE_HTML });
    }
    apiCalls.push(url.pathname);
    const json = body => route.fulfill({ status: 200, contentType: 'application/json', body });
    if (url.pathname === '/api/v1/courses/7/modules') {
      return json(JSON.stringify(modules()));
    }
    const slug = url.pathname.match(/^\/api\/v1\/courses\/7\/pages\/([\w-]+)$/)?.[1];
    if (slug && pageBodies[slug]) {
      return json(`while(1);${JSON.stringify(pageBodies[slug])}`);
    }
    return route.fulfill({ status: 404, body: '' });
  });
  return apiCalls;
}

async function openThisPage(page) {
  const chip = page.locator('#assist-companion-this-page-toggle');
  await expect(chip).toBeVisible({ timeout: 15000 });
  await chip.focus();
  await page.keyboard.press('Enter');
  const card = page.locator('#assist-companion-this-page');
  await expect(card).toBeVisible();
  return card;
}

const readLocal = (extensionPage, keys) =>
  extensionPage.evaluate(wanted => chrome.storage.local.get(wanted), keys);

test.describe('This page on Canvas', () => {
  test('opening the card asks Canvas for nothing and says how long the page takes to read', async ({
    context,
    extensionId,
  }) => {
    const apiCalls = await routeCanvas(context);
    await enableThisPage(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const card = await openThisPage(page);

    await expect(card.getByRole('heading', { name: 'Reading time' })).toBeVisible();
    await expect(card.getByText('About 2 minutes to read')).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Calm mode' })).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Listen to the course' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Start' })).toBeVisible();
    await expect(card.locator(':focus')).toHaveCount(1);

    await page.waitForTimeout(1000);
    expect(apiCalls).toEqual([]);
  });

  test('Calm mode hides the side panel, keeps the content, survives a reload and comes off', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    await enableThisPage(context, extensionId);
    const store = await openReadyPopup(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    let card = await openThisPage(page);

    // Calm mode hides named clutter in the sidebar, never the sidebar itself: it can hold the
    // submission status or a quiz timer.
    const side = page.locator('.coming_up');
    const sidebarStatus = page.locator('#sidebar-status');
    const content = page.locator('#content');
    const styles = page.locator('#assist-calm-mode-styles');
    await expect(side).toBeVisible();
    await expect(styles).toHaveCount(0);

    // The switch takes Space, and its first press makes the page calm at once.
    const calm = card.getByRole('switch', { name: /Calm mode/ });
    await expect(calm).not.toBeChecked();
    await calm.focus();
    await page.keyboard.press('Space');
    await expect(calm).toBeChecked();
    await expect(side).toBeHidden();
    await expect(sidebarStatus).toBeVisible();
    await expect(content).toBeVisible();
    await expect(styles).toHaveCount(1);
    await expect(card.getByRole('status')).toContainText('Calm mode on.');
    await expect
      .poll(async () => (await readLocal(store, 'companionCalmMode')).companionCalmMode)
      .toBe(true);

    // A reload comes back calm, before the card is opened.
    await page.reload();
    await expect(page.locator('#assist-companion-this-page-toggle')).toBeVisible({
      timeout: 15000,
    });
    await expect(styles).toHaveCount(1);
    await expect(side).toBeHidden();
    await expect(sidebarStatus).toBeVisible();
    await expect(content).toBeVisible();

    // The switch shows the true state, and unticking puts the page back.
    card = await openThisPage(page);
    const calmAgain = card.getByRole('switch', { name: /Calm mode/ });
    await expect(calmAgain).toBeChecked();
    await calmAgain.focus();
    await page.keyboard.press('Space');
    await expect(calmAgain).not.toBeChecked();
    await expect(styles).toHaveCount(0);
    await expect(side).toBeVisible();
    await expect(card.getByRole('status')).toContainText('Calm mode off.');
    await expect
      .poll(async () => (await readLocal(store, 'companionCalmMode')).companionCalmMode)
      .toBeUndefined();
  });

  test('Start reads the modules once and the first page once, and names what it is reading', async ({
    context,
    extensionId,
  }) => {
    const apiCalls = await routeCanvas(context);
    await enableThisPage(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const card = await openThisPage(page);
    expect(apiCalls).toEqual([]);

    const start = card.getByRole('button', { name: 'Start' });
    await start.focus();
    await page.keyboard.press('Enter');

    await expect(card.getByRole('status')).toContainText('Now reading: Welcome (1 of 2)');
    await expect
      .poll(() => apiCalls.filter(p => p === '/api/v1/courses/7/pages/welcome').length)
      .toBe(1);
    expect(apiCalls.filter(p => p === '/api/v1/courses/7/modules')).toHaveLength(1);

    // A file cannot be read aloud, and the list says so rather than skipping it quietly.
    const file = card.locator('li', { hasText: 'Reading pack' });
    await expect(file).toContainText('not read aloud');
    await expect(file.getByRole('link', { name: 'Reading pack' })).toHaveAttribute(
      'href',
      `${ORIGIN}/courses/7/files/9`
    );
    await expect(card.locator('li[aria-current="true"]')).toContainText('Welcome');

    // Stop ends the reading and asks for nothing more.
    const stop = card.getByRole('button', { name: 'Stop' });
    await stop.focus();
    await page.keyboard.press('Enter');
    await expect(card.getByRole('status')).toContainText('Stopped.');
    await expect(card.locator('li[aria-current]')).toHaveCount(0);
    await expect(card).not.toContainText('(now reading)');
    await page.waitForTimeout(800);
    expect(apiCalls.filter(p => p.startsWith('/api/v1/courses/7/pages/'))).toEqual([
      '/api/v1/courses/7/pages/welcome',
    ]);
    expect(apiCalls.filter(p => p === '/api/v1/courses/7/modules')).toHaveLength(1);
  });
});
