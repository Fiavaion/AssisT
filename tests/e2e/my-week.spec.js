/**
 * "My week" on mocked Canvas, Moodle, Google Classroom and Brightspace pages, in real Chrome.
 *
 * Canvas's API is served from fixture JSON on a mocked instructure origin: the planner items, the
 * missing submissions and the current user, with one response carrying Canvas's `while(1);`
 * prefix. With the switch off nothing may call the API; with it on, nothing is fetched until the
 * card is opened, the work lands in calm buckets, wording never shames, and the card is
 * operable from the keyboard alone.
 */

import {
  test,
  expect,
  openReadyPopup,
  openLmsCard,
  expectNoLmsCard,
  LMS_HOME_TOGGLE,
} from './extension-fixture.js';

const ORIGIN = 'https://myweek.instructure.com';
const PAGE_URL = `${ORIGIN}/courses/7`;
const DAY = 24 * 60 * 60 * 1000;
const SHAME = /overdue|\blate\b|missed|failed|\bfail\b/i;

const PAGE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Art History - Canvas</title></head>
<body><div id="application"><main><h1>Art History</h1><p>Welcome to the course.</p>
<button id="page-button" type="button">A page button</button></main></div></body></html>`;

// One fixed "now" per run, so a second load sees the same due dates, as Canvas would give.
const SPEC_NOW = Date.now();
const iso = offset => new Date(SPEC_NOW + offset).toISOString();
// Late today in local time, so the item stays in "Today" whatever hour the spec runs.
const lateToday = () => {
  const d = new Date();
  d.setHours(23, 59, 0, 0);
  return d.toISOString();
};

const plannerItems = () => [
  {
    plannable_id: 11,
    plannable_type: 'assignment',
    course_id: 7,
    context_name: 'Art History',
    html_url: '/courses/7/assignments/11',
    plannable: { title: 'Essay draft', due_at: lateToday() },
    submissions: false,
  },
  {
    plannable_id: 12,
    plannable_type: 'assignment',
    course_id: 7,
    context_name: 'Art History',
    html_url: '/courses/7/assignments/12',
    plannable: { title: 'Reading log', due_at: iso(10 * DAY) },
    submissions: { submitted: true },
  },
];

const missingItems = () => [
  {
    id: 21,
    name: 'Portfolio plan',
    course_id: 8,
    course: { name: 'Studio Practice' },
    due_at: iso(-3 * DAY),
    html_url: '/courses/8/assignments/21',
  },
];

async function setMyWeek(context, extensionId, enabled) {
  const popup = await openReadyPopup(context, extensionId);
  await popup.evaluate(
    value =>
      new Promise(resolve => {
        chrome.storage.local.get('companionFeatures', stored => {
          const features = { ...stored.companionFeatures, myWeek: value };
          chrome.storage.local.set({ companionFeatures: features }, () => resolve());
        });
      }),
    enabled
  );
  await popup.close();
}

/** Settings → Preferences → Debug mode, which is what shows the support tools. */
async function setDebugMode(context, extensionId, enabled) {
  const popup = await openReadyPopup(context, extensionId);
  await popup.evaluate(
    value =>
      new Promise(resolve => {
        chrome.storage.local.get('assist_settings', stored => {
          const settings = stored.assist_settings || {};
          settings.appearance = { ...settings.appearance, debug_mode: value };
          chrome.storage.local.set({ assist_settings: settings }, () => resolve());
        });
      }),
    enabled
  );
  await popup.close();
}

/** A long week: `count` assignments spread over the next two weeks. */
const manyPlannerItems = count =>
  Array.from({ length: count }, (_, i) => ({
    plannable_id: 100 + i,
    plannable_type: 'assignment',
    course_id: 7,
    context_name: 'Art History',
    html_url: `/courses/7/assignments/${100 + i}`,
    plannable: { title: `Task ${i + 1}`, due_at: iso(((i % 13) + 1) * DAY) },
    submissions: false,
  }));

/** Route the page and Canvas's API; returns the list of API paths requested. */
async function routeCanvas(context, { planner = plannerItems } = {}) {
  const apiCalls = [];
  await context.route(`${ORIGIN}/**`, route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/v1/')) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: PAGE_HTML });
    }
    apiCalls.push(url.pathname);
    const json = body => route.fulfill({ status: 200, contentType: 'application/json', body });
    if (url.pathname === '/api/v1/users/self') {
      return json(JSON.stringify({ id: 1, name: 'Sam' }));
    }
    if (url.pathname === '/api/v1/planner/items') {
      return json(JSON.stringify(planner()));
    }
    if (url.pathname === '/api/v1/users/self/missing_submissions') {
      return json(`while(1);${JSON.stringify(missingItems())}`);
    }
    return route.fulfill({ status: 404, body: '' });
  });
  return apiCalls;
}

test.describe('My week', () => {
  test('switched off: no card and no request to Canvas', async ({ context, extensionId }) => {
    const apiCalls = await routeCanvas(context);
    await setMyWeek(context, extensionId, false);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    await expectNoLmsCard(page, 'My week', 'assist-companion-my-week');
    expect(apiCalls).toEqual([]);
  });

  test('switched on: nothing loads until opened, then calm buckets, by keyboard', async ({
    context,
    extensionId,
  }) => {
    const apiCalls = await routeCanvas(context);
    await setMyWeek(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PAGE_URL);

    await expect(page.locator(LMS_HOME_TOGGLE)).toBeVisible({ timeout: 15000 });
    expect(apiCalls).toEqual([]);

    await openLmsCard(page, 'My week');

    const card = page.locator('#assist-companion-my-week');
    await expect(card).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Ready when you are' })).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Next week' })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Essay draft' })).toHaveAttribute(
      'href',
      `${ORIGIN}/courses/7/assignments/11`
    );
    await expect(card).toContainText('Portfolio plan');
    await expect(card).toContainText('Studio Practice');
    await expect(card).toContainText('Submitted');
    expect(await card.innerText()).not.toMatch(SHAME);
    expect(apiCalls).toContain('/api/v1/planner/items');
    expect(apiCalls).toContain('/api/v1/users/self/missing_submissions');

    // Focus is on the card's tab, and Refresh works from the keyboard.
    await expect(page.locator('#assist-lms-home-panel-tab-myWeek')).toBeFocused();
    const before = apiCalls.length;
    await card.getByRole('button', { name: /Refresh/ }).focus();
    await page.keyboard.press('Space');
    await expect.poll(() => apiCalls.length).toBeGreaterThan(before);

    // Closing the only card with the keyboard puts focus back on the AssisT button.
    await card.getByRole('button', { name: /Close/ }).focus();
    await page.keyboard.press('Enter');
    await expect(card).toHaveCount(0);
    await expect(page.locator(LMS_HOME_TOGGLE)).toBeFocused();
  });

  // Fails if: opened inside a course, another course's work leads the list.
  test('inside a course, that course comes first; on the Dashboard, one week', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    await setMyWeek(context, extensionId, true);
    const page = await context.newPage();
    const card = page.locator('#assist-companion-my-week');
    const parts = card.getByRole('heading', { level: 3 });

    await page.goto(`${ORIGIN}/courses/8/assignments`);
    await expect(page.locator(LMS_HOME_TOGGLE)).toBeVisible({ timeout: 15000 });
    await openLmsCard(page, 'My week');
    await expect(parts).toHaveText(['Studio Practice', 'Your other courses']);
    const here = card
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Studio Practice' }) });
    await expect(here).toContainText('Portfolio plan');
    await expect(here).not.toContainText('Essay draft');
    await expect(card.getByRole('heading', { level: 4, name: 'Today' })).toBeVisible();

    await page.goto(`${ORIGIN}/`);
    await expect(page.locator(LMS_HOME_TOGGLE)).toBeVisible({ timeout: 15000 });
    await openLmsCard(page, 'My week');
    await expect(card.getByRole('heading', { level: 3, name: 'Today' })).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Your other courses' })).toHaveCount(0);
  });

  test('stays readable with wide text spacing', async ({ context, extensionId }) => {
    await routeCanvas(context);
    await setMyWeek(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    await openLmsCard(page, 'My week');
    const card = page.locator('#assist-companion-my-week');
    await expect(card.getByRole('heading', { name: 'Today' })).toBeVisible();
    await page.addStyleTag({
      content: `#assist-companion-my-week, #assist-companion-my-week * {
        line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
        #assist-companion-my-week p { margin-bottom: 2em !important; }`,
    });
    const box = await card.boundingBox();
    const viewport = page.viewportSize();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    await expect(card.getByRole('button', { name: /Close/ })).toBeVisible();
  });

  test('a long week stays within the card cap, on screen, and scrolls inside', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context, { planner: () => manyPlannerItems(30) });
    await setMyWeek(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    await openLmsCard(page, 'My week');
    const card = page.locator('#assist-companion-my-week');
    await expect(card).toContainText('Task 30');
    // Let the resize observer's re-fit run after the list lands.
    await page.waitForTimeout(500);

    const box = await card.boundingBox();
    expect(box.height).toBeLessThanOrEqual(560);
    expect(box.y).toBeGreaterThanOrEqual(0);
    const body = card.locator('.assist-companion-card__body');
    const scrolls = await body.evaluate(el => el.scrollHeight > el.clientHeight);
    expect(scrolls).toBe(true);
    await expect(card.getByRole('button', { name: /Close/ })).toBeVisible();
  });

  test('a student never sees Copy test report', async ({ context, extensionId }) => {
    await routeCanvas(context);
    await setMyWeek(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    await openLmsCard(page, 'My week');
    const card = page.locator('#assist-companion-my-week');
    await expect(card).toContainText('Essay draft');
    await expect(card.getByRole('button', { name: 'Copy test report' })).toHaveCount(0);
  });

  test('with Debug mode on, Copy test report gives the LMS and statuses, and no course name', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    await setMyWeek(context, extensionId, true);
    await setDebugMode(context, extensionId, true);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    await openLmsCard(page, 'My week');
    const card = page.locator('#assist-companion-my-week');
    await expect(card).toContainText('Essay draft');

    await card.getByRole('button', { name: 'Copy test report' }).focus();
    await page.keyboard.press('Enter');

    // The clipboard when Chrome allows it; otherwise the labelled box the card falls back to.
    const box = card.getByRole('textbox', { name: /Test report/ });
    const copied = card.getByRole('status').filter({ hasText: 'Report copied' });
    await expect(copied.or(box)).toBeVisible();
    const report = (await box.count())
      ? await box.inputValue()
      : await page.evaluate(() => navigator.clipboard.readText());

    expect(report).toContain('LMS: Canvas (matched by host)');
    expect(report).toContain('GET /api/v1/planner/items | status 200 | ok');
    expect(report).toContain('GET /api/v1/users/self/missing_submissions | status 200 | ok');
    expect(report).toContain('while(1) prefix yes');
    for (const forbidden of ['Art History', 'Studio Practice', 'Essay draft', 'Portfolio plan']) {
      expect(report).not.toContain(forbidden);
    }
  });
});

/** Moodle on a mocked moodlecloud origin, which the manifest lists, so no extra permission. */
const MOODLE_ORIGIN = 'https://myweek.moodlecloud.com';
const MOODLE_PAGE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Dashboard | Moodle</title></head>
<body class="pagelayout-standard"><div id="page-wrapper"><main><h1>Dashboard</h1>
<input type="hidden" name="sesskey" value="abc123XYZ"></main></div></body></html>`;

const moodleEvents = () => [
  {
    id: 31,
    name: 'Lab report is due',
    activityname: 'Lab report',
    modulename: 'assign',
    course: { id: 3, fullname: 'Biology' },
    timesort: Math.floor(Date.parse(lateToday()) / 1000),
    action: { url: `${MOODLE_ORIGIN}/mod/assign/view.php?id=31` },
  },
  {
    id: 32,
    name: 'Reflection is due',
    activityname: 'Reflection',
    modulename: 'assign',
    course: { id: 3, fullname: 'Biology' },
    timesort: Math.floor((Date.now() - 2 * DAY) / 1000),
    overdue: true,
    action: { url: `${MOODLE_ORIGIN}/mod/assign/view.php?id=32` },
  },
];

/** Route the Moodle page and its AJAX endpoint; returns each AJAX call's method name and key. */
async function routeMoodle(context) {
  const calls = [];
  await context.route(`${MOODLE_ORIGIN}/**`, route => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/lib/ajax/service.php') {
      return route.fulfill({ status: 200, contentType: 'text/html', body: MOODLE_PAGE_HTML });
    }
    calls.push({ info: url.searchParams.get('info'), sesskey: url.searchParams.get('sesskey') });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ error: false, data: { events: moodleEvents(), lastid: 32 } }]),
    });
  });
  return calls;
}

test.describe('My week on Moodle', () => {
  test('reads the timeline only once opened, in calm buckets, by keyboard', async ({
    context,
    extensionId,
  }) => {
    const calls = await routeMoodle(context);
    await setMyWeek(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(`${MOODLE_ORIGIN}/my/`);

    await expect(page.locator(LMS_HOME_TOGGLE)).toBeVisible({ timeout: 15000 });
    expect(calls).toEqual([]);

    await openLmsCard(page, 'My week');
    const card = page.locator('#assist-companion-my-week');
    await expect(card.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Ready when you are' })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Lab report' })).toHaveAttribute(
      'href',
      `${MOODLE_ORIGIN}/mod/assign/view.php?id=31`
    );
    await expect(card).toContainText('Biology');
    expect(await card.innerText()).not.toMatch(SHAME);
    expect(calls[0]).toEqual({
      info: 'core_calendar_get_action_events_by_timesort',
      sesskey: 'abc123XYZ',
    });
    await expect(page.locator('#assist-lms-home-panel-tab-myWeek')).toBeFocused();

    await card.getByRole('button', { name: /Close/ }).focus();
    await page.keyboard.press('Enter');
    await expect(card).toHaveCount(0);
    await expect(page.locator(LMS_HOME_TOGGLE)).toBeFocused();
  });
});

/**
 * Google Classroom's To-do page, built row for row as a student account showed it on 2026-11-20
 * (en-GB): the work link wraps the title, the class name and the due line, which has no "Due" in
 * front; work with no due date says "Posted Yesterday" in two pieces of text; a closed group keeps
 * its rows undisplayed; and the page the student came from (here the Done tab) stays in the
 * document inside an aria-hidden block. My week reads the page and asks Classroom for nothing.
 */
const CLASSROOM_ORIGIN = 'https://classroom.google.com';
const CLASSROOM_TODO = `${CLASSROOM_ORIGIN}/u/0/a/not-turned-in/all`;
const CLASS_NAME = 'Typography &amp; Visual Communication';

function classroomRow({ work, title, when = '', parts = [], posted = '' }) {
  const postedLine = posted ? `<p>Posted <!---->${posted}</p>` : '';
  const split = parts.length
    ? `<div style="display:none">${parts.map(part => `<p>${part}</p>`).join('')}</div>`
    : '';
  const due = when ? `<div><p>${when}</p>${split}</div>` : '';
  return `<li><span style="display:none"></span><div><a href="/u/0/c/Q09VUlNF/a/${work}/details"><div>
    <div><i aria-hidden="true">assignment</i></div>
    <div><div><div><p>${title}</p><p>${CLASS_NAME}</p>${postedLine}</div><div></div>${due}</div></div>
  </div></a></div></li>`;
}

function classroomGroup(name, rows, open) {
  return `<div><div>
    <div><h2>${name}</h2><div><div>${rows.length}</div></div>
      <button type="button" aria-expanded="${open}" aria-label="${name} ${rows.length}"><i aria-hidden="true">keyboard_arrow_down</i></button></div>
    <div${open ? '' : ' style="display:none"'}><ol>${rows.join('')}</ol></div>
  </div></div>`;
}

/** "Wednesday 25 Nov", as the page writes a date further off than tomorrow. */
function classroomDate(days) {
  const date = new Date(Date.now() + days * DAY);
  const weekday = date.toLocaleString('en-GB', { weekday: 'long' });
  const month = date.toLocaleString('en-GB', { month: 'short' });
  return {
    when: `${weekday} ${date.getDate()} ${month}`,
    parts: [weekday, `${date.getDate()} ${month}`],
  };
}

const classroomTodoHtml = () => `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><title>To do - Classroom</title></head>
<body>
  <c-wiz aria-hidden="true" style="display:none">${classroomGroup(
    'Done early',
    [classroomRow({ work: 'RE9ORQ', title: 'Handed in last week', ...classroomDate(-7) })],
    true
  )}</c-wiz>
  <c-wiz><h1>To do</h1><div>
    ${classroomGroup('No due date', [classroomRow({ work: 'TE9H', title: 'Reading log — week 1', posted: 'Yesterday' })], false)}
    ${classroomGroup(
      'This week',
      [
        classroomRow({
          work: 'U0tFVENI',
          title: 'Sketchbook check',
          when: 'Today, 23:59',
          parts: ['Today', '23:59'],
        }),
        classroomRow({
          work: 'U1BFQw',
          title: 'Type specimen sheet',
          when: 'Tomorrow, 17:00',
          parts: ['Tomorrow', '17:00'],
        }),
      ],
      true
    )}
    ${classroomGroup('Later', [classroomRow({ work: 'Q1JJVA', title: 'Crit preparation notes', ...classroomDate(9) })], false)}
  </div></c-wiz>
</body></html>`;

/** Serve the To-do page; anything else asked of Classroom is recorded. */
async function routeClassroomTodo(context) {
  const other = [];
  await context.route(`${CLASSROOM_ORIGIN}/**`, route => {
    const url = new URL(route.request().url());
    if (url.pathname === new URL(CLASSROOM_TODO).pathname) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: classroomTodoHtml() });
    }
    if (url.pathname !== '/favicon.ico') {
      other.push(url.href);
    }
    return route.fulfill({ status: 404, body: '' });
  });
  return other;
}

test.describe('My week on Google Classroom', () => {
  test('reads the To-do page as it stands: every group, the right class, no page put away', async ({
    context,
    extensionId,
  }) => {
    const other = await routeClassroomTodo(context);
    await setMyWeek(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(CLASSROOM_TODO);

    await openLmsCard(page, 'My week');
    const card = page.locator('#assist-companion-my-week');

    await expect(card.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Sketchbook check' })).toHaveAttribute(
      'href',
      `${CLASSROOM_ORIGIN}/u/0/c/Q09VUlNF/a/U0tFVENI/details`
    );
    await expect(card.getByRole('link', { name: 'Type specimen sheet' })).toBeVisible();
    // In a closed group on the page, and still the student's work.
    await expect(card.getByRole('link', { name: 'Crit preparation notes' })).toBeVisible();
    // "Posted Yesterday" is not a due date: the work sits under No due date, not under a day.
    await expect(card.getByRole('heading', { name: 'No due date' })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Reading log — week 1' })).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Ready when you are' })).toHaveCount(0);
    await expect(card.getByRole('link', { name: 'Handed in last week' })).toHaveCount(0);
    await expect(card).toContainText('Typography & Visual Communication');
    expect(await card.innerText()).not.toMatch(SHAME);
    expect(other).toEqual([]);
  });
});

/**
 * Brightspace on a mocked brightspace.com origin. The manifest does not list Brightspace, so the
 * content script only reaches it once the student has allowed all sites.
 */
const BRIGHTSPACE_ORIGIN = 'https://myweek.brightspace.com';
const BRIGHTSPACE_PAGE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Homepage - Brightspace</title></head>
<body><d2l-navigation></d2l-navigation><main><h1>My Home</h1></main></body></html>`;

/** Route the Brightspace page and the Valence calls; returns the API paths requested. */
async function routeBrightspace(context) {
  const apiCalls = [];
  await context.route(`${BRIGHTSPACE_ORIGIN}/**`, route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/d2l/api/')) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: BRIGHTSPACE_PAGE_HTML });
    }
    apiCalls.push(url.pathname);
    const json = body =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname === '/d2l/api/versions/') {
      return json([
        { ProductCode: 'lp', LatestVersion: '1.46' },
        { ProductCode: 'le', LatestVersion: '1.75' },
      ]);
    }
    if (url.pathname === '/d2l/api/lp/1.46/enrollments/myenrollments/') {
      return json({
        PagingInfo: { Bookmark: '', HasMoreItems: false },
        Items: [
          {
            OrgUnit: { Id: 101, Type: { Id: 3, Code: 'Course Offering' }, Name: 'Chemistry' },
            Access: { IsActive: true },
          },
        ],
      });
    }
    if (url.pathname === '/d2l/api/le/1.75/101/dropbox/folders/') {
      return json([
        { Id: 1, Name: 'Titration write-up', DueDate: lateToday() },
        { Id: 2, Name: 'Safety quiz', DueDate: iso(9 * DAY) },
        { Id: 3, Name: 'Last term essay', DueDate: iso(-90 * DAY) },
      ]);
    }
    return route.fulfill({ status: 404, body: '' });
  });
  return apiCalls;
}

test.describe('My week on Brightspace (all sites allowed)', () => {
  test.use({ allSites: true });

  test('lists dropbox folders once opened and says once that hand-ins are not known', async ({
    context,
    extensionId,
  }) => {
    const apiCalls = await routeBrightspace(context);
    await setMyWeek(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(`${BRIGHTSPACE_ORIGIN}/d2l/home`);

    await expect(page.locator(LMS_HOME_TOGGLE)).toBeVisible({ timeout: 15000 });
    expect(apiCalls).toEqual([]);

    await openLmsCard(page, 'My week');
    const card = page.locator('#assist-companion-my-week');
    await expect(card.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Titration write-up' })).toBeVisible();
    await expect(card).toContainText('Safety quiz');
    await expect(card).toContainText('Chemistry');
    await expect(card).not.toContainText('Last term essay');
    expect(await card.innerText()).not.toMatch(SHAME);
    expect(apiCalls).toContain('/d2l/api/le/1.75/101/dropbox/folders/');

    // Refresh by keyboard, and the hand-in note is still said exactly once.
    const before = apiCalls.length;
    await card.getByRole('button', { name: /Refresh/ }).focus();
    await page.keyboard.press('Space');
    await expect.poll(() => apiCalls.length).toBeGreaterThan(before);
    await expect(card.getByText(/handed in/)).toHaveCount(1);
  });
});

/** Late on the day `days` from today, in local time, so the item sits on that day whatever the hour. */
const lateOnDay = days => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(23, 59, 0, 0);
  return d.toISOString();
};

const openItem = (id, title, dueAt) => ({
  plannable_id: id,
  plannable_type: 'assignment',
  course_id: 7,
  context_name: 'Art History',
  html_url: `/courses/7/assignments/${id}`,
  plannable: { title, due_at: dueAt },
  submissions: false,
});

/** Three open pieces of work inside one week: a busy stretch. */
const busyWeek = () => [
  openItem(41, 'Busy essay', lateOnDay(0)),
  openItem(42, 'Busy quiz', lateOnDay(1)),
  openItem(43, 'Busy portfolio', lateOnDay(2)),
];

/** What the extension has kept, read from an open extension page. */
const readLocal = (extensionPage, keys) =>
  extensionPage.evaluate(wanted => chrome.storage.local.get(wanted), keys);

async function openMyWeekByKeyboard(page) {
  await openLmsCard(page, 'My week');
  const card = page.locator('#assist-companion-my-week');
  await expect(card).toBeVisible();
  return card;
}

async function closeByKeyboard(page, card) {
  await card.getByRole('button', { name: /Close/ }).focus();
  await page.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
}

test.describe('My week planning on Canvas', () => {
  test('a busy stretch gets one calm note', async ({ context, extensionId }) => {
    await routeCanvas(context, { planner: busyWeek });
    await setMyWeek(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const card = await openMyWeekByKeyboard(page);

    const note = card.getByText(/A busy stretch ahead/);
    await expect(note).toBeVisible();
    await expect(note).toContainText('3 things are due between');
    await expect(note).toContainText('Starting one early spreads it out.');
    expect(await note.innerText()).not.toMatch(SHAME);
  });

  test('a light week shows no busy note', async ({ context, extensionId }) => {
    await routeCanvas(context);
    await setMyWeek(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const card = await openMyWeekByKeyboard(page);
    await expect(card.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(card.getByText(/A busy stretch ahead/)).toHaveCount(0);
  });

  test('Start in ten minutes runs a timer that pauses, resumes and goes with the card', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context, { planner: busyWeek });
    await setMyWeek(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const card = await openMyWeekByKeyboard(page);
    const timer = card.getByRole('timer');
    await expect(timer).toHaveCount(0);

    const start = card.getByRole('button', { name: 'Start in ten minutes' });
    await expect(start).toBeVisible();
    await start.focus();
    await page.keyboard.press('Enter');

    await expect(card).toContainText('Start with: Busy essay');
    await expect(timer).toHaveText(/^(10:00|9:5\d)$/);
    await expect(card.getByRole('status')).toContainText('Ten minutes started. First small step:');

    // Focus moves to Pause, which works from the keyboard and holds the clock still.
    const pause = card.getByRole('button', { name: 'Pause' });
    await expect(pause).toBeFocused();
    await page.keyboard.press('Enter');
    const resume = card.getByRole('button', { name: 'Resume' });
    await expect(resume).toBeVisible();
    const held = await timer.innerText();
    await page.waitForTimeout(2200);
    await expect(timer).toHaveText(held);

    await resume.focus();
    await page.keyboard.press('Enter');
    await expect(card.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect.poll(() => timer.innerText(), { timeout: 5000 }).not.toBe(held);

    // Closing the card ends the timer: reopened, there is a Start button and no clock.
    await closeByKeyboard(page, card);
    await expect(page.getByRole('timer')).toHaveCount(0);
    await openLmsCard(page, 'My week');
    await expect(card.getByRole('button', { name: 'Start in ten minutes' })).toBeVisible();
    await expect(card.getByRole('timer')).toHaveCount(0);
  });

  test("answering 'No, it's shared' keeps nothing on the device", async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    await setMyWeek(context, extensionId, true);
    const store = await openReadyPopup(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const card = await openMyWeekByKeyboard(page);
    await expect(card.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(card.getByText(/Is this your own device/)).toBeVisible();

    const shared = card.getByRole('button', { name: "No, it's shared" });
    await shared.focus();
    await page.keyboard.press('Enter');
    await expect(card.getByRole('status')).toContainText("AssisT won't keep anything");
    await expect(card.getByText(/Is this your own device/)).toHaveCount(0);

    // Another load on a shared device neither asks again nor keeps a snapshot.
    await card.getByRole('button', { name: /Refresh/ }).focus();
    await page.keyboard.press('Space');
    await expect(card.getByRole('status')).toContainText('Your week is ready');
    await page.waitForTimeout(500);
    await expect(card.getByText(/Is this your own device/)).toHaveCount(0);
    await expect(card.getByText(/Since you last looked/)).toHaveCount(0);

    const kept = await readLocal(store, ['lmsDataDevice', 'lmsData_weekSnapshot']);
    expect(kept.lmsDataDevice).toBe('shared');
    expect(kept.lmsData_weekSnapshot).toBeUndefined();
  });

  test("answering 'Yes, it's mine' remembers ids, shows what is new next time, and can be forgotten", async ({
    context,
    extensionId,
  }) => {
    let extra = false;
    await routeCanvas(context, {
      planner: () => [
        ...plannerItems(),
        ...(extra ? [openItem(51, 'Extra reading', lateOnDay(3))] : []),
      ],
    });
    await setMyWeek(context, extensionId, true);
    const store = await openReadyPopup(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    let card = await openMyWeekByKeyboard(page);
    await expect(card.getByRole('heading', { name: 'Today' })).toBeVisible();

    // A first visit has nothing to compare with, so it says nothing about changes.
    await expect(card.getByText(/Since you last looked/)).toHaveCount(0);
    const own = card.getByRole('button', { name: "Yes, it's mine" });
    await own.focus();
    await page.keyboard.press('Enter');
    await expect(card.getByRole('status')).toContainText('remember things on this device only');

    await expect
      .poll(async () => (await readLocal(store, 'lmsData_weekSnapshot')).lmsData_weekSnapshot)
      .toBeTruthy();
    const snapshot = (await readLocal(store, 'lmsData_weekSnapshot')).lmsData_weekSnapshot;
    // Ids, dates and states only: no title reaches storage.
    const text = JSON.stringify(snapshot);
    for (const title of ['Essay draft', 'Reading log', 'Portfolio plan']) {
      expect(text).not.toContain(title);
    }

    // The next visit has one more piece of work.
    await closeByKeyboard(page, card);
    extra = true;
    await openLmsCard(page, 'My week');
    card = page.locator('#assist-companion-my-week');
    await expect(card).toContainText('Since you last looked: 1 new');
    await expect(card.getByText('Extra reading', { exact: true }).first()).toBeVisible();
    expect(await card.innerText()).not.toMatch(SHAME);

    // Forgetting removes the snapshot and the line.
    const forget = card.getByRole('button', { name: "Forget what I've seen" });
    await forget.focus();
    await page.keyboard.press('Enter');
    await expect(card.getByRole('status')).toContainText('Forgotten');
    await expect(card.getByText(/Since you last looked/)).toHaveCount(0);
    await expect
      .poll(async () => (await readLocal(store, 'lmsData_weekSnapshot')).lmsData_weekSnapshot)
      .toBeUndefined();
  });
});

test.describe('My week: announcements and where you left off', () => {
  const announcement = {
    plannable_id: 90,
    plannable_type: 'announcement',
    plannable_date: iso(-DAY),
    course_id: 7,
    context_name: 'Art History',
    html_url: '/courses/7/discussion_topics/90',
    plannable: { id: 90, title: 'Studio closed on Friday', created_at: iso(-DAY) },
  };

  test('recent announcements are listed from the planner answer, with no extra request', async ({
    context,
    extensionId,
  }) => {
    const apiCalls = await routeCanvas(context, {
      planner: () => [...plannerItems(), announcement],
    });
    await setMyWeek(context, extensionId, true);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const card = await openMyWeekByKeyboard(page);

    await expect(card.getByRole('heading', { name: 'From your lecturers' })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Studio closed on Friday' })).toHaveAttribute(
      'href',
      `${ORIGIN}/courses/7/discussion_topics/90`
    );
    // It is a notice, not work: it is not in the buckets.
    await expect(card.getByRole('heading', { name: 'No due date' })).toHaveCount(0);
    expect(await card.innerText()).not.toMatch(SHAME);
    expect(apiCalls.sort()).toEqual([
      '/api/v1/planner/items',
      '/api/v1/users/self/missing_submissions',
    ]);
  });

  test("a page is noted only after 'Yes, it's mine', and then offered from another page", async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    await setMyWeek(context, extensionId, true);
    const store = await openReadyPopup(context, extensionId);
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/courses/7/pages/week-3-reading`);
    let card = await openMyWeekByKeyboard(page);

    // Before the answer: nothing noted, no line.
    await expect(card.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(card.getByText('Pick up where you left off')).toHaveCount(0);
    expect((await readLocal(store, 'lmsData_lastPages')).lmsData_lastPages).toBeUndefined();

    const own = card.getByRole('button', { name: "Yes, it's mine" });
    await own.focus();
    await page.keyboard.press('Enter');
    await expect
      .poll(async () => (await readLocal(store, 'lmsData_lastPages')).lmsData_lastPages)
      .toBeTruthy();
    // Link and title only: no page content.
    const kept = JSON.stringify((await readLocal(store, 'lmsData_lastPages')).lmsData_lastPages);
    expect(kept).toContain('/courses/7/pages/week-3-reading');
    expect(kept).not.toContain('Welcome to the course');

    // From the course home, the card offers the page back.
    await closeByKeyboard(page, card);
    await page.goto(PAGE_URL);
    card = await openMyWeekByKeyboard(page);
    await expect(card.getByRole('heading', { name: 'Pick up where you left off' })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Art History - Canvas' }).first()).toHaveAttribute(
      'href',
      `${ORIGIN}/courses/7/pages/week-3-reading`
    );

    // Forgetting removes it.
    const forget = card.getByRole('button', { name: "Forget what I've seen" });
    await forget.focus();
    await page.keyboard.press('Enter');
    await expect(card.getByRole('status')).toContainText('Forgotten');
    await expect(card.getByText('Pick up where you left off')).toHaveCount(0);
    await expect
      .poll(async () => (await readLocal(store, 'lmsData_lastPages')).lmsData_lastPages)
      .toBeUndefined();
  });

  test("answering 'No, it's shared' notes no page", async ({ context, extensionId }) => {
    await routeCanvas(context);
    await setMyWeek(context, extensionId, true);
    const store = await openReadyPopup(context, extensionId);
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/courses/7/pages/week-3-reading`);
    const card = await openMyWeekByKeyboard(page);
    const shared = card.getByRole('button', { name: "No, it's shared" });
    await shared.focus();
    await page.keyboard.press('Enter');
    await expect(card.getByRole('status')).toContainText("won't keep anything");
    await page.goto(PAGE_URL);
    await openMyWeekByKeyboard(page);
    await expect(page.getByText('Pick up where you left off')).toHaveCount(0);
    expect((await readLocal(store, 'lmsData_lastPages')).lmsData_lastPages).toBeUndefined();
  });
});
