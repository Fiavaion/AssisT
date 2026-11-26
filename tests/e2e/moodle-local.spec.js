/**
 * The Moodle cards against a real, seeded Moodle (Boost) running on this machine. Seen passing on
 * Moodle 4.5.4 and on Moodle 5.3.1.
 *
 * Off by default: it needs the local site (`moodle-assist-testbed`: `./setup.sh`, then its seed,
 * `specs/seed-assist-cards.php`, run in the container as the web user) and runs only with
 * MOODLE_LOCAL=1 and MOODLE_LOCAL_PASSWORD (the seeded student's, set at the top of that seed).
 * Optional: MOODLE_LOCAL_URL (default http://localhost:8080) and MOODLE_LOCAL_USER (student1).
 *
 * The extension only runs on the hosts its manifest lists, and localhost is not one. So the page is
 * served under a host that is (school.moodlecloud.com): every request for it is fetched from the
 * real site with the student's session, and the site's own address is swapped for the mocked one in
 * text bodies (HTML, JSON, JavaScript) and in redirects, so the page, its scripts and the
 * extension's same-origin requests, including the POST to /lib/ajax/service.php, all stay on the
 * mocked address and reach the real Moodle. Nothing is hard-coded about the seed: every id is read
 * from a link on a page, because ids change on every re-seed.
 *
 * Run (the orchestrator, headed, nothing else running):
 *   MOODLE_LOCAL=1 MOODLE_LOCAL_PASSWORD=... npx playwright test tests/e2e/moodle-local.spec.js
 */

import { test, expect, openReadyPopup, openLmsCard } from './extension-fixture.js';

const LOCAL = (process.env.MOODLE_LOCAL_URL || 'http://localhost:8080').replace(/\/$/, '');
const MOCK = 'https://school.moodlecloud.com';
const USER = process.env.MOODLE_LOCAL_USER || 'student1';
// The seeded student's password, from the local site's own notes. Never a real account.
const PASSWORD = process.env.MOODLE_LOCAL_PASSWORD;

test.skip(
  process.env.MOODLE_LOCAL !== '1' || !PASSWORD,
  'Set MOODLE_LOCAL=1 and MOODLE_LOCAL_PASSWORD with the local Moodle running'
);
test.describe.configure({ timeout: 120000 });

/** The same text with the real site's address written as the mocked one, plain, JSON and URL-encoded. */
const asMock = text =>
  text
    .replaceAll(LOCAL, MOCK)
    .replaceAll(LOCAL.replaceAll('/', '\\/'), MOCK.replaceAll('/', '\\/'))
    .replaceAll(encodeURIComponent(LOCAL), encodeURIComponent(MOCK));

const asLocal = text =>
  text
    .replaceAll(MOCK, LOCAL)
    .replaceAll(MOCK.replaceAll('/', '\\/'), LOCAL.replaceAll('/', '\\/'))
    .replaceAll(encodeURIComponent(MOCK), encodeURIComponent(LOCAL));

/** Headers that no longer describe the body once its text has been rewritten, and cookies. */
const DROPPED_HEADERS = [
  'content-length',
  'content-encoding',
  'transfer-encoding',
  'set-cookie',
  'content-security-policy',
];

/**
 * Serve the real site under the mocked host. The student's session lives in the context's cookie
 * jar for the real address (see signIn), which route.fetch uses, so the page's own cookie header is
 * not forwarded.
 */
const unreached = [];

async function serveLocalMoodle(context) {
  await context.route(`${MOCK}/**`, async route => {
    const request = route.request();
    const headers = { ...request.headers() };
    delete headers.cookie;
    delete headers.host;
    for (const name of ['origin', 'referer']) {
      if (headers[name]) {
        headers[name] = asLocal(headers[name]);
      }
    }
    let response;
    let text = null;
    try {
      response = await route.fetch({
        url: asLocal(request.url()),
        headers,
        maxRedirects: 0,
      });
      if (/text|json|javascript|xml/i.test(response.headers()['content-type'] || '')) {
        text = await response.text();
      }
    } catch (error) {
      // A page that closes or moves on drops its requests in flight; that is not a failure. A site
      // that is down shows up as the AssisT button never appearing, and the message there says where to look.
      unreached.push(`${request.url()}: ${error.message}`);
      return route.abort().catch(() => {});
    }
    const out = { ...response.headers() };
    for (const name of DROPPED_HEADERS) {
      delete out[name];
    }
    if (out.location) {
      out.location = asMock(out.location);
    }
    if (text !== null) {
      return route.fulfill({ status: response.status(), headers: out, body: asMock(text) });
    }
    return route.fulfill({ response, headers: out });
  });
}

/** Log in as the seeded student on the real address, so route.fetch carries the session. */
async function signIn(context) {
  const form = await context.request.get(`${LOCAL}/login/index.php`);
  const token = (await form.text()).match(/name="logintoken" value="([^"]+)"/)?.[1];
  if (!token) {
    throw new Error(`No login form with a logintoken at ${LOCAL}/login/index.php. Is Moodle up?`);
  }
  const result = await context.request.post(`${LOCAL}/login/index.php`, {
    form: { logintoken: token, username: USER, password: PASSWORD, anchor: '' },
  });
  if (result.url().includes('/login/')) {
    throw new Error(
      `Moodle did not sign ${USER} in (ended on ${result.url()}). Check the password.`
    );
  }
}

async function enableFeatures(context, extensionId, names) {
  const popup = await openReadyPopup(context, extensionId);
  await popup.evaluate(
    wanted =>
      new Promise(resolve => {
        chrome.storage.local.get('companionFeatures', stored => {
          const features = { ...stored.companionFeatures };
          for (const name of wanted) {
            features[name] = true;
          }
          chrome.storage.local.set({ companionFeatures: features }, () => resolve());
        });
      }),
    names
  );
  await popup.close();
}

/** A signed-in student's page on the mocked host, with the named companion cards switched on. */
async function studentPage(context, extensionId, features) {
  await signIn(context);
  await serveLocalMoodle(context);
  await enableFeatures(context, extensionId, features);
  return context.newPage();
}

/** Open a card from the AssisT menu; `label` is its name there ('My week', 'This page'...). */
async function openCard(page, label, cardId) {
  await expect(
    page.locator('#assist-lms-home'),
    `the AssisT button never appeared on ${page.url()}; unreached: ${unreached.slice(-3).join(' | ') || 'none'}`
  ).toBeVisible({ timeout: 30000 });
  await openLmsCard(page, label);
  const card = page.locator(`#${cardId}`);
  await expect(card).toBeVisible();
  return card;
}

const openMyWeek = page =>
  openCard(page, 'My week', 'assist-companion-my-week');

/** The My week card on the dashboard, once its timeline has loaded. */
async function myWeekCard(page) {
  await page.goto(`${MOCK}/my/`);
  const card = await openMyWeek(page);
  await expect(
    card.getByRole('link').first(),
    'My week showed no links; did the timeline request fail (see the network log)?'
  ).toBeVisible({ timeout: 30000 });
  return card;
}

/** The heading of the group a My week link is listed under. */
const groupOf = async link => (await link.locator('xpath=preceding::h3[1]').innerText()).trim();

async function hrefOf(locator, what) {
  await expect(locator, `no link with the text ${what} on the page`).toBeVisible();
  // Some links are built in the page from data the route does not rewrite (the course index), and
  // keep the real address; the test stays on the mocked host either way.
  return asMock(await locator.getAttribute('href'));
}

test.describe('The Moodle cards on a real local Moodle', () => {
  test('My week lists the seeded work in groups and links to each assignment page', async ({
    context,
    extensionId,
  }) => {
    const page = await studentPage(context, extensionId, ['myWeek']);
    const card = await myWeekCard(page);

    const link = name => card.getByRole('link', { name });
    const overdue = link(/Source-reading log/);
    const guild = link(/Guild marks short essay/);
    const sketchbook = link(/Sketchbook review/);
    const harbour = link(/Harbour mural essay/);
    const outline = link(/Final presentation outline/);
    for (const [what, locator] of [
      ['Source-reading log', overdue],
      ['Guild marks short essay', guild],
      ['Sketchbook review', sketchbook],
      ['Harbour mural essay', harbour],
      ['Final presentation outline', outline],
      ['Vellmark murals check quiz', link(/Vellmark murals check quiz/)],
    ]) {
      await expect(locator, `${what} is not listed in My week`).toBeVisible();
    }

    // Past due is "Ready when you are", never a shaming word.
    expect(await groupOf(overdue)).toBe('Ready when you are');
    expect(await card.innerText()).not.toMatch(/overdue|\blate\b|missed|failed|\bfail\b/i);

    // The rest sit in the order they fall due (the seed gives 1, 3, 6 and 12 days).
    const order = ['Today', 'Tomorrow', 'Later this week', 'Next week', 'Further ahead'];
    const places = [];
    for (const locator of [guild, sketchbook, harbour, outline]) {
      const group = await groupOf(locator);
      expect(order, `unexpected group "${group}"`).toContain(group);
      places.push(order.indexOf(group));
    }
    expect(places, `groups in due order, got ${places}`).toEqual([...places].sort((a, b) => a - b));
    expect(['Today', 'Tomorrow']).toContain(await groupOf(guild));

    // The link opens the assignment page itself, not the page that edits a submission.
    for (const locator of [overdue, guild, sketchbook, harbour, outline]) {
      const href = await locator.getAttribute('href');
      expect(href).toMatch(new RegExp(`^${MOCK}/mod/assign/view\\.php\\?id=\\d+$`));
    }
  });

  test("the AssisT button and its panel keep clear of Moodle's own footer button", async ({
    context,
    extensionId,
  }) => {
    const page = await studentPage(context, extensionId, ['myWeek']);
    await myWeekCard(page);
    // Moodle's own fixed controls at the bottom right: small, pressable, not AssisT's.
    const moodleControls = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('body *')) {
        if (el.closest('[id^="assist-"]')) {
          continue;
        }
        const style = getComputedStyle(el);
        if (style.position !== 'fixed' || style.visibility === 'hidden') {
          continue;
        }
        const r = el.getBoundingClientRect();
        const small = r.width > 0 && r.height > 0 && r.width < 200 && r.height < 200;
        const bottomRight = r.bottom > innerHeight - 150 && r.left > innerWidth / 2;
        if (small && bottomRight && el.matches('button, a, [role="button"], :has(button)')) {
          out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, what: el.className });
        }
      }
      return out;
    });
    expect(moodleControls.length, "Moodle 5 shows its '?' footer button at the bottom right").toBeGreaterThan(0);
    for (const selector of ['#assist-lms-home', '#assist-lms-home-panel']) {
      const a = await page.locator(selector).boundingBox();
      for (const b of moodleControls) {
        const overlaps = a.x < b.right && a.x + a.width > b.left && a.y < b.bottom && a.y + a.height > b.top;
        expect(overlaps, `${selector} covers Moodle's ${b.what}`).toBe(false);
      }
    }
  });

  test('This assignment on the long brief shows the due date and the brief', async ({
    context,
    extensionId,
  }) => {
    const page = await studentPage(context, extensionId, ['myWeek', 'thisAssignment']);
    const week = await myWeekCard(page);
    const href = await hrefOf(
      week.getByRole('link', { name: /Harbour mural essay/ }),
      'Harbour mural essay'
    );

    await page.goto(href);
    const card = await openCard(
      page,
      'This assignment',
      'assist-companion-this-assignment'
    );
    await expect(card.getByRole('heading', { name: 'Steps' })).toBeVisible({ timeout: 15000 });
    await expect(card).toContainText('Harbour mural essay');
    // The due date, read from the page's own words, gives a plain count of the days left.
    await expect(card).toContainText(/Due .*\d+ days? left/);
    await expect(card.getByRole('heading', { name: 'The brief' })).toBeVisible();
    await expect(card).toContainText('1500 words');
    await expect(card).toContainText('Harvard');
  });

  test('This assignment on the graded one shows the feedback once, with the marker named', async ({
    context,
    extensionId,
  }) => {
    const page = await studentPage(context, extensionId, ['myWeek', 'thisAssignment']);
    const week = await myWeekCard(page);
    await page.goto(
      await hrefOf(week.getByRole('link', { name: /Harbour mural essay/ }), 'Harbour mural essay')
    );
    // The course, from the breadcrumb of an assignment page, then the graded assignment in it.
    const course = await hrefOf(
      page.locator('.breadcrumb a[href*="/course/view.php?id="]').first(),
      'Art History 101 (breadcrumb)'
    );
    await page.goto(course);
    const graded = await hrefOf(
      page
        .locator('a[href*="/mod/assign/view.php?id="]', { hasText: 'Salt-glass object analysis' })
        .first(),
      'Salt-glass object analysis'
    );

    await page.goto(graded);
    const card = await openCard(
      page,
      'This assignment',
      'assist-companion-this-assignment'
    );
    await expect(card.getByRole('heading', { name: 'Steps' })).toBeVisible({ timeout: 15000 });

    // One comment, not the summary and the full text; the marker's name without the avatar initials.
    await expect(card.getByText('tighten the referencing')).toHaveCount(1);
    await expect(card.getByText('Marguerite Okonkwo-Hale', { exact: true })).toHaveCount(1);
    expect(await card.innerText()).not.toContain('MOMarguerite');
    // The marking guide gives the checklist, and its remarks the results.
    for (const criterion of ['Argument', 'Evidence', 'Referencing']) {
      await expect(card.getByRole('checkbox', { name: new RegExp(criterion) })).toBeVisible();
    }
    await expect(card).toContainText('Two catalogue numbers are missing from the reference list.');
  });

  test('Listen to the course lists the course pages in order, and says what is not read aloud', async ({
    context,
    extensionId,
  }) => {
    const page = await studentPage(context, extensionId, ['myWeek', 'thisAssignment', 'thisPage']);
    const week = await myWeekCard(page);
    await page.goto(
      await hrefOf(week.getByRole('link', { name: /Harbour mural essay/ }), 'Harbour mural essay')
    );
    const course = await hrefOf(
      page.locator('.breadcrumb a[href*="/course/view.php?id="]').first(),
      'Art History 101 (breadcrumb)'
    );

    await page.goto(course);
    const card = await openCard(
      page,
      'This page',
      'assist-companion-this-page'
    );
    await expect(card.getByRole('heading', { name: 'Listen to the course' })).toBeVisible();
    await card.getByRole('button', { name: 'Start' }).click();

    // The list is drawn before anything is spoken. Playback itself is not asserted: the speech
    // engine of a test browser is not something to depend on.
    const items = card.getByRole('listitem');
    await expect(
      items.filter({ hasText: 'How to read a harbour mural' }),
      'first page'
    ).toHaveCount(1, { timeout: 30000 });
    await expect(items.filter({ hasText: 'The guild workshops and their marks' })).toHaveCount(1);
    await expect(items.filter({ hasText: 'Reading list' })).toContainText('not read aloud');
    const titles = await items.allInnerTexts();
    const at = name => titles.findIndex(t => t.includes(name));
    expect(at('How to read a harbour mural'), 'pages in course order').toBeLessThan(
      at('The guild workshops and their marks')
    );

    await card.getByRole('button', { name: 'Stop' }).click();
  });
});
