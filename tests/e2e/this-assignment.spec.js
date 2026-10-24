/**
 * "This assignment" on mocked Canvas and Moodle assignment pages, in real Chrome.
 *
 * Canvas's assignment and own-submission reads are served from fixture JSON on a mocked
 * instructure origin, one with Canvas's `while(1);` prefix. Moodle has nothing to fetch: the card
 * reads the assignment page itself, served on a mocked moodlecloud origin (which the manifest
 * lists). With the switch off there is no chip and no request; with it on, nothing is fetched
 * until the card opens, the rubric ticks by keyboard, feedback shows, and wide text spacing keeps
 * the card on screen.
 */

import { test, expect, openReadyPopup } from './extension-fixture.js';

const ORIGIN = 'https://assignment.instructure.com';
const PAGE_URL = `${ORIGIN}/courses/7/assignments/22`;
const DAY = 24 * 60 * 60 * 1000;
const SHAME = /overdue|\blate\b|missed|failed|\bfail\b/i;

const PAGE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Design history essay - Canvas</title></head>
<body><div id="application"><main><h1>Design history essay</h1><p>The assignment page.</p>
<button id="page-button" type="button">A page button</button></main></div></body></html>`;

const assignment = () => ({
  id: 22,
  name: 'Design history essay',
  description:
    '<p>Write <em>1500 words</em> on a designer you admire.</p><p>Use at least three sources.</p>',
  due_at: new Date(Date.now() + 5 * DAY).toISOString(),
  points_possible: 100,
  submission_types: ['online_upload'],
  rubric: [
    {
      id: '_101',
      description: 'Argument',
      long_description: 'A clear position.',
      points: 40,
      ratings: [
        { id: 'r1', description: 'Strong', points: 40 },
        { id: 'r2', description: 'Developing', points: 20 },
      ],
    },
    { id: '_102', description: 'Sources', long_description: '', points: 60, ratings: [] },
  ],
});

const submission = () => ({
  id: 900,
  user_id: 55,
  grade: '72',
  score: 72,
  posted_at: new Date().toISOString(),
  submission_comments: [
    { id: 1, author_id: 3, author_name: 'Dr Aoife Byrne', comment: 'A thoughtful start.' },
  ],
  rubric_assessment: { _101: { points: 20, rating_id: 'r2', comments: 'Hold your position.' } },
});

async function setThisAssignment(context, extensionId, enabled) {
  const popup = await openReadyPopup(context, extensionId);
  await popup.evaluate(
    value =>
      new Promise(resolve => {
        chrome.storage.local.get('companionFeatures', stored => {
          const features = { ...stored.companionFeatures, thisAssignment: value };
          chrome.storage.local.set({ companionFeatures: features }, () => resolve());
        });
      }),
    enabled
  );
  await popup.close();
}

/** Route the Canvas page and its API; returns the list of API paths requested. */
async function routeCanvas(context) {
  const apiCalls = [];
  await context.route(`${ORIGIN}/**`, route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/v1/')) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: PAGE_HTML });
    }
    apiCalls.push(url.pathname);
    const json = body => route.fulfill({ status: 200, contentType: 'application/json', body });
    if (url.pathname === '/api/v1/courses/7/assignments/22') {
      return json(JSON.stringify(assignment()));
    }
    if (url.pathname === '/api/v1/courses/7/assignments/22/submissions/self') {
      return json(`while(1);${JSON.stringify(submission())}`);
    }
    return route.fulfill({ status: 404, body: '' });
  });
  return apiCalls;
}

test.describe('This assignment on Canvas', () => {
  test('switched off: no chip and no request to Canvas', async ({ context, extensionId }) => {
    const apiCalls = await routeCanvas(context);
    await setThisAssignment(context, extensionId, false);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    await page.waitForTimeout(2500);
    await expect(page.locator('#assist-companion-this-assignment-toggle')).toHaveCount(0);
    expect(apiCalls).toEqual([]);
  });

  test('switched on: steps, rubric ticks by keyboard, feedback, all by keyboard', async ({
    context,
    extensionId,
  }) => {
    const apiCalls = await routeCanvas(context);
    await setThisAssignment(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PAGE_URL);

    const chip = page.locator('#assist-companion-this-assignment-toggle');
    await expect(chip).toBeVisible({ timeout: 15000 });
    expect(apiCalls).toEqual([]);

    await chip.focus();
    await page.keyboard.press('Enter');
    const card = page.locator('#assist-companion-this-assignment');
    await expect(card).toBeVisible();
    await expect(card.locator(':focus')).toHaveCount(1);

    await expect(card.getByRole('heading', { name: 'Steps' })).toBeVisible();
    await expect(card).toContainText('Write 1500 words on a designer you admire.');
    await expect(card).toContainText('5 days left');
    await expect(card).toContainText('First small step');
    expect(apiCalls).toContain('/api/v1/courses/7/assignments/22');
    expect(apiCalls).toContain('/api/v1/courses/7/assignments/22/submissions/self');

    // The rubric is a tick-list, operable from the keyboard.
    const argument = card.getByRole('checkbox', { name: /Argument/ });
    await expect(argument).not.toBeChecked();
    await argument.focus();
    await page.keyboard.press('Space');
    await expect(argument).toBeChecked();
    await expect(card.getByRole('status')).toContainText('1 of 2 ticked');

    await expect(card.getByRole('heading', { name: 'Feedback' })).toBeVisible();
    await expect(card).toContainText('72 out of 100');
    await expect(card).toContainText('Dr Aoife Byrne');
    await expect(card).toContainText('A thoughtful start.');
    await expect(card).toContainText('Developing');
    expect(await card.innerText()).not.toMatch(SHAME);
    expect(await card.innerText()).not.toContain('—');

    // Closing with the keyboard puts focus back on the chip.
    await card.getByRole('button', { name: /Close/ }).focus();
    await page.keyboard.press('Enter');
    await expect(card).toHaveCount(0);
    await expect(chip).toBeFocused();
  });

  test('stays on screen with wide text spacing', async ({ context, extensionId }) => {
    await routeCanvas(context);
    await setThisAssignment(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    await page.locator('#assist-companion-this-assignment-toggle').click();
    const card = page.locator('#assist-companion-this-assignment');
    await expect(card.getByRole('heading', { name: 'Feedback' })).toBeVisible();
    await page.addStyleTag({
      content: `#assist-companion-this-assignment, #assist-companion-this-assignment * {
        line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
        #assist-companion-this-assignment p { margin-bottom: 2em !important; }`,
    });
    // Let the resize observer's re-fit run.
    await page.waitForTimeout(500);
    const box = await card.boundingBox();
    const viewport = page.viewportSize();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    await expect(card.getByRole('button', { name: /Close/ })).toBeVisible();
  });
});

/** Moodle on a mocked moodlecloud origin: the assignment page as a student sees it after marking. */
const MOODLE_ORIGIN = 'https://assignment.moodlecloud.com';
const MOODLE_URL = `${MOODLE_ORIGIN}/mod/assign/view.php?id=31`;
const MOODLE_PAGE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>BIO101: Lab report | Moodle</title></head>
<body id="page-mod-assign-view" class="pagelayout-incourse path-mod-assign">
<div id="page-wrapper"><div id="page-header"><div class="page-header-headings"><h1>Lab report</h1></div></div>
<div id="region-main"><div role="main">
  <div class="activity-header">
    <div data-region="activity-dates" class="activity-dates">
      <div><strong>Due:</strong> Friday, 31 October 2036, 5:00 PM</div>
    </div>
    <div class="activity-description" id="intro"><div class="no-overflow">
      <p>Write up the titration lab.</p><p>Include a results table.</p></div></div>
  </div>
  <div class="gradingform_rubric"><table class="criteria"><tbody>
    <tr class="criterion"><td class="description">Method</td><td class="levels"><table><tr>
      <td class="level"><div class="definition">Clear</div><div class="score">10 points</div></td>
    </tr></table></td></tr>
    <tr class="criterion"><td class="description">Results</td><td class="levels"><table><tr>
      <td class="level"><div class="definition">Complete</div><div class="score">15 points</div></td>
    </tr></table></td></tr>
  </tbody></table></div>
  <div class="feedback"><h3>Feedback</h3><table class="generaltable"><tbody>
    <tr><td class="cell c0">Grade</td><td class="cell c1">18.00 / 25.00</td></tr>
    <tr><td class="cell c0">Graded by</td><td class="cell c1">Ciara Walsh</td></tr>
    <tr><td class="cell c0">Feedback comments</td><td class="cell c1"><p>Good method.</p></td></tr>
  </tbody></table></div>
  <input type="hidden" name="sesskey" value="abc123XYZ">
</div></div></div></body></html>`;

async function routeMoodle(context) {
  const requests = [];
  await context.route(`${MOODLE_ORIGIN}/**`, route => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/mod/assign/view.php') {
      requests.push(url.pathname);
    }
    return route.fulfill({ status: 200, contentType: 'text/html', body: MOODLE_PAGE_HTML });
  });
  return requests;
}

test.describe('This assignment on Moodle', () => {
  test('switched off: no chip', async ({ context, extensionId }) => {
    await routeMoodle(context);
    await setThisAssignment(context, extensionId, false);
    const page = await context.newPage();
    await page.goto(MOODLE_URL);
    await page.waitForTimeout(2500);
    await expect(page.locator('#assist-companion-this-assignment-toggle')).toHaveCount(0);
  });

  test('reads the page it is on: steps, rubric ticks by keyboard, feedback', async ({
    context,
    extensionId,
  }) => {
    const requests = await routeMoodle(context);
    await setThisAssignment(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(MOODLE_URL);

    const chip = page.locator('#assist-companion-this-assignment-toggle');
    await expect(chip).toBeVisible({ timeout: 15000 });
    await chip.focus();
    await page.keyboard.press('Enter');
    const card = page.locator('#assist-companion-this-assignment');

    await expect(card.getByRole('heading', { name: 'Steps' })).toBeVisible();
    await expect(card).toContainText('Write up the titration lab.');
    await expect(card).toContainText('Lab report');

    const method = card.getByRole('checkbox', { name: /Method/ });
    await method.focus();
    await page.keyboard.press('Space');
    await expect(method).toBeChecked();

    await expect(card).toContainText('18.00 / 25.00');
    await expect(card).toContainText('Ciara Walsh');
    await expect(card).toContainText('Good method.');
    expect(await card.innerText()).not.toMatch(SHAME);
    // Moodle is read from the page: the card asked the server for nothing.
    expect(requests.filter(p => p.startsWith('/lib/ajax') || p.startsWith('/webservice'))).toEqual(
      []
    );
  });
});
