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

import fs from 'fs';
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
    // The grade and the marks wait until they are asked for, and the button works from the keyboard.
    await expect(card).not.toContainText('72 out of 100');
    await expect(card).not.toContainText('20 of 40');
    await expect(card).not.toContainText('Developing');
    const showGrade = card.getByRole('button', { name: 'Show my grade' });
    await expect(showGrade).toHaveAttribute('aria-expanded', 'false');
    await showGrade.focus();
    await page.keyboard.press('Enter');
    await expect(card).toContainText('72 out of 100');
    await expect(card).toContainText('Developing, 20 of 40');
    const hideGrade = card.getByRole('button', { name: 'Hide my grade' });
    await expect(hideGrade).toBeFocused();
    await expect(hideGrade).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Enter');
    await expect(card).not.toContainText('72 out of 100');
    await expect(card).toContainText('Dr Aoife Byrne');
    await expect(card).toContainText('A thoughtful start.');
    await expect(card).toContainText('Hold your position.');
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

    await expect(card).not.toContainText('18.00 / 25.00');
    await card.getByRole('button', { name: 'Show my grade' }).click();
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

/**
 * Planning on a Canvas assignment: plan backwards with a calendar file, the "Before you submit"
 * list, an outline and a message to the lecturer. All of it is worked out on the page from the one
 * assignment read, the student's own submission and the course's name (its three reads), so
 * nothing beyond those three Canvas reads may be requested.
 */
const PLAN_URL = `${ORIGIN}/courses/7/assignments/23`;
const PLAN_TITLE = 'Research proposal';

/** Late on the day `days` from today, in local time, so "days left" is the same whatever the hour. */
const lateOnDay = days => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(23, 59, 0, 0);
  return d.toISOString();
};

const plannedAssignment = () => ({
  id: 23,
  name: PLAN_TITLE,
  description:
    '<p>Write 1,500 words on a designer you admire.</p>' +
    '<p>Use Harvard referencing and cite at least three sources.</p>',
  due_at: lateOnDay(6),
  points_possible: 100,
  submission_types: ['online_upload'],
  rubric: [
    {
      id: '_201',
      description: 'Argument',
      long_description: 'A clear position.',
      points: 40,
      ratings: [],
    },
    { id: '_202', description: 'Sources', long_description: '', points: 60, ratings: [] },
  ],
});

const PLAN_COURSE_NAME = 'Y2 T2 Moving Image Design';

/** Route the planning page and its three reads; returns every API path and every request URL seen. */
async function routePlanning(context) {
  const apiCalls = [];
  await context.route(`${ORIGIN}/**`, route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/v1/')) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: PAGE_HTML });
    }
    apiCalls.push(url.pathname);
    const json = body => route.fulfill({ status: 200, contentType: 'application/json', body });
    if (url.pathname === '/api/v1/courses/7/assignments/23') {
      return json(JSON.stringify(plannedAssignment()));
    }
    if (url.pathname === '/api/v1/courses/7/assignments/23/submissions/self') {
      return json(`while(1);${JSON.stringify(submission())}`);
    }
    if (url.pathname === '/api/v1/courses/7') {
      return json(JSON.stringify({ id: 7, name: PLAN_COURSE_NAME, course_code: 'Y2T2-MID' }));
    }
    return route.fulfill({ status: 404, body: '' });
  });
  return apiCalls;
}

/** Every URL the page asks for, so a request to anywhere else shows up. */
function watchRequests(page) {
  const urls = [];
  page.on('request', request => urls.push(request.url()));
  return urls;
}

async function openPlanningCard(page) {
  const chip = page.locator('#assist-companion-this-assignment-toggle');
  await expect(chip).toBeVisible({ timeout: 15000 });
  await chip.focus();
  await page.keyboard.press('Enter');
  const card = page.locator('#assist-companion-this-assignment');
  await expect(card).toBeVisible();
  await expect(card.getByRole('status')).toContainText('This assignment is ready.');
  return card;
}

async function pressByKeyboard(page, button) {
  await button.focus();
  await page.keyboard.press('Enter');
}

test.describe('This assignment planning on Canvas', () => {
  test('plan backwards lists dated steps and downloads them as a calendar file', async ({
    context,
    extensionId,
  }) => {
    await routePlanning(context);
    await setThisAssignment(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PLAN_URL);
    const card = await openPlanningCard(page);

    await expect(card.getByRole('heading', { name: 'Plan backwards' })).toBeVisible();
    const steps = card.locator('ol > li');
    expect(await steps.count()).toBeGreaterThanOrEqual(3);
    expect(await steps.first().innerText()).toMatch(/^Today:/);
    expect(await card.locator('ol').innerText()).not.toMatch(SHAME);
    const stepCount = await steps.count();

    const button = card.getByRole('button', { name: 'Download a calendar file (.ics)' });
    await button.focus();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.keyboard.press('Enter'),
    ]);
    expect(download.suggestedFilename()).toMatch(/-plan\.ics$/);
    const ics = fs.readFileSync(await download.path(), 'utf8');
    expect(ics.startsWith('BEGIN:VCALENDAR')).toBe(true);
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics.split('BEGIN:VEVENT').length - 1).toBe(stepCount);
    expect(ics).toContain(PLAN_TITLE);
    await expect(card.getByRole('status')).toContainText(
      `Calendar file downloaded with ${stepCount} steps`
    );
  });

  test('before you submit turns the brief into a checklist the student ticks', async ({
    context,
    extensionId,
  }) => {
    await routePlanning(context);
    await setThisAssignment(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PLAN_URL);
    const card = await openPlanningCard(page);

    await expect(card.getByRole('heading', { name: 'Before you submit' })).toBeVisible();
    const words = card.getByRole('checkbox', { name: /1,500 words/ });
    const harvard = card.getByRole('checkbox', { name: /Harvard/ });
    const sources = card.getByRole('checkbox', { name: /at least 3 sources/ });
    for (const box of [words, harvard, sources]) {
      await expect(box).toBeVisible();
      await expect(box).not.toBeChecked();
    }
    await expect(card).toContainText('0 of 2 marking points ticked.');

    await words.focus();
    await page.keyboard.press('Space');
    await expect(words).toBeChecked();
    await expect(card.getByRole('status')).toContainText('1 of 3 checked.');
  });

  test('make an outline fills the box from the marking points, with AI off', async ({
    context,
    extensionId,
  }) => {
    await routePlanning(context);
    await setThisAssignment(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PLAN_URL);
    const card = await openPlanningCard(page);

    const box = card.getByRole('textbox', { name: 'Your outline' });
    await expect(box).toHaveValue('');
    await pressByKeyboard(page, card.getByRole('button', { name: 'Make an outline', exact: true }));
    await expect(box).toHaveValue(/Introduction[\s\S]*Argument[\s\S]*Sources[\s\S]*Conclusion/);
    await expect(card.getByRole('status')).toContainText('Outline ready');
  });

  test('ask your lecturer drafts a message that follows the reason picked', async ({
    context,
    extensionId,
  }) => {
    await routePlanning(context);
    await setThisAssignment(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PLAN_URL);
    const card = await openPlanningCard(page);

    const reason = card.getByLabel('What would you like to ask about?');
    const subject = card.getByLabel('Subject', { exact: true });
    const message = card.getByLabel('Your message (you can change anything)');

    await reason.selectOption('extension');
    await expect(message).toHaveValue(new RegExp(`"${PLAN_TITLE}"`));
    await expect(message).toHaveValue(/extension/);
    await expect(subject).toHaveValue(new RegExp(PLAN_TITLE));
    // The course is named as Canvas names it, not by the breadcrumb's course code.
    await expect(message).toHaveValue(new RegExp(PLAN_COURSE_NAME));
    const extensionDraft = await message.inputValue();

    await reason.selectOption('feedback');
    await expect(message).toHaveValue(/feedback/);
    await expect(message).toHaveValue(new RegExp(PLAN_TITLE));
    expect(await message.inputValue()).not.toBe(extensionDraft);
    await expect(card.getByRole('status')).toContainText('A new draft is ready below.');

    // The draft is only ever copied: the card links to the inbox and sends nothing.
    await expect(card.getByRole('link', { name: /Open your inbox/ })).toHaveAttribute(
      'href',
      `${ORIGIN}/conversations`
    );
  });

  test('the first draft to the lecturer already names the assignment', async ({
    context,
    extensionId,
  }) => {
    await routePlanning(context);
    await setThisAssignment(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PLAN_URL);
    const card = await openPlanningCard(page);

    // No reason picked yet: the draft the student sees first must already carry the title.
    await expect(card.getByLabel('Your message (you can change anything)')).toHaveValue(
      new RegExp(PLAN_TITLE)
    );
    await expect(card.getByLabel('Subject', { exact: true })).toHaveValue(new RegExp(PLAN_TITLE));
  });

  test('using every planning section makes no request beyond the three Canvas reads (assignment, own submission, course)', async ({
    context,
    extensionId,
  }) => {
    const apiCalls = await routePlanning(context);
    await setThisAssignment(context, extensionId, true);
    const page = await context.newPage();
    const urls = watchRequests(page);
    await page.goto(PLAN_URL);
    const card = await openPlanningCard(page);

    await card.getByRole('checkbox', { name: /Harvard/ }).check();
    await pressByKeyboard(page, card.getByRole('button', { name: 'Make an outline', exact: true }));
    await expect(card.getByRole('textbox', { name: 'Your outline' })).not.toHaveValue('');
    await card.getByLabel('What would you like to ask about?').selectOption('brief');
    await page.waitForTimeout(500);

    expect([...apiCalls].sort()).toEqual([
      '/api/v1/courses/7',
      '/api/v1/courses/7/assignments/23',
      '/api/v1/courses/7/assignments/23/submissions/self',
    ]);
    const elsewhere = urls.filter(
      url =>
        !url.startsWith(ORIGIN) &&
        !url.startsWith('blob:') &&
        !url.startsWith('data:') &&
        !url.startsWith('chrome-extension:')
    );
    expect(elsewhere).toEqual([]);
  });
});
