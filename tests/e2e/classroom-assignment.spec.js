/**
 * "This assignment" on a mocked Google Classroom assignment page, in real Chrome.
 *
 * The page is built from the structure measured on Classroom's teacher view (2026-11-19, en-GB):
 * the stream item's data-stream-item-id is the URL's workId decoded from base64, the instructions
 * are the item's next sibling, and the class comments block follows. A student account showed the
 * same structure (2026-11-20), with the due line in the points row; every name and sentence here
 * is invented. Classroom is read
 * from the page alone: the card must show the title, the brief and the plan, work from the
 * keyboard, say plainly that feedback is not read there, ask nothing of any origin beyond the page
 * itself, and follow Classroom's in-place navigation to another assignment. As measured, that
 * navigation leaves the old main in the document hidden by CSS, and here the URL changes before
 * the new page is drawn.
 */

import {
  test,
  expect,
  openReadyPopup,
  openLmsCard,
  LMS_HOME_TOGGLE,
} from './extension-fixture.js';

const ORIGIN = 'https://classroom.google.com';
const COURSE = 'NzY1NDMyMTA5ODc2';
/** The stream item ids, and the URL's workIds: their base64 with the padding left off. */
const ITEM_A = '876543210987';
const ITEM_B = '987654321098';
const workIdFor = digits => Buffer.from(digits).toString('base64').replace(/=+$/, '');
const WORK_A = workIdFor(ITEM_A);
const WORK_B = workIdFor(ITEM_B);
const PAGE_URL = `${ORIGIN}/u/0/c/${COURSE}/a/${WORK_A}/details`;
const PATH_B = `/u/0/c/${COURSE}/a/${WORK_B}/details`;
const DAY = 24 * 60 * 60 * 1000;
const FEEDBACK_LINE =
  "AssisT can't read feedback, private comments or a returned mark on Google Classroom yet. " +
  'They are on this assignment page in Classroom.';

/** "Due 24 Nov, 23:59", five days from now, as Classroom is expected to write it. */
function dueLine(days) {
  const due = new Date(Date.now() + days * DAY);
  return `Due ${due.getDate()} ${due.toLocaleString('en-GB', { month: 'short' })}, 23:59`;
}

/** One assignment's [role="main"], as measured, with the due line in the points row. */
function mainHtml({ id, title, teacher, due, instructions }) {
  return `<div role="main">
    <div>
      <div data-stream-item-id="${id}">
        <div>
          <div><i aria-hidden="true">assignment</i></div>
          <h1><span>${title}</span></h1>
          <div></div>
          <div data-stream-item-id="${id}" data-user-id="1029384756"><i aria-hidden="true">more_vert</i></div>
        </div>
        <div><div>${teacher}</div><div aria-hidden="true">•</div><div>18 May<!-- -->(Edited 18 May)</div></div>
        <div><div><div>100 points</div></div><div><div>${due}</div></div></div>
      </div>
      <div><span>${instructions}</span></div>
    </div>
    <div></div>
    <div></div>
    <div data-is-edit-mode="false" data-filter="all" data-material-parent-id="${id}"></div>
    <div id="c${id}" data-type="1" data-visibility="1">
      <h2>No class comments</h2><h2>Class comments</h2>
      <div><span>Niamh Doyle</span><span>Is the reflection one page or two?</span></div>
    </div>
  </div>`;
}

const PAGE_A = {
  id: ITEM_A,
  title: 'Reflection on a public building',
  teacher: 'Orla Kinsella',
  due: dueLine(5),
  instructions:
    'Write a 1500 word reflection on one public building in your town.' +
    '<br>Use Harvard referencing.<br><br>Hand in a PDF.',
};

const PAGE_B = {
  id: ITEM_B,
  title: 'Clay tile series',
  teacher: 'Sean Prendergast',
  due: dueLine(9),
  instructions: 'Make six glazed tiles and photograph each one.',
};

const PAGE_HTML = `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><title>${PAGE_A.title} - Classroom</title>
<style>.route.gone { display: none; }</style></head>
<body><div aria-label="Google Classroom">
  <nav aria-label="Main menu"><a href="/u/0/h">Home</a><a href="/u/0/a/not-turned-in/all">To-do</a></nav>
  <div id="routes"><div class="route">${mainHtml(PAGE_A)}</div></div>
</div></body></html>`;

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

/** Serve the one page; anything else on the origin is a 404 and is recorded. */
async function routeClassroom(context) {
  const other = [];
  await context.route(`${ORIGIN}/**`, route => {
    const url = new URL(route.request().url());
    if (url.pathname === new URL(PAGE_URL).pathname) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: PAGE_HTML });
    }
    // The browser's own favicon request is not ours.
    if (url.pathname !== '/favicon.ico') {
      other.push(url.href);
    }
    return route.fulfill({ status: 404, body: '' });
  });
  return other;
}

/** Every URL the page asks for on another origin (the extension's own files and blobs aside). */
function watchRequests(page) {
  const urls = [];
  page.on('request', request => {
    const url = request.url();
    if (
      !url.startsWith(`${ORIGIN}/`) &&
      !url.startsWith('chrome-extension:') &&
      !url.startsWith('blob:') &&
      !url.startsWith('data:')
    ) {
      urls.push(url);
    }
  });
  return urls;
}

async function openCardByKeyboard(page) {
  await openLmsCard(page, 'This assignment');
  const card = page.locator('#assist-companion-this-assignment');
  await expect(card).toBeVisible();
  await expect(card.getByRole('status')).toContainText('This assignment is ready.');
  return { home: page.locator(LMS_HOME_TOGGLE), card };
}

test.describe('This assignment on Google Classroom', () => {
  test('reads the page by keyboard: title, brief, plan, honest feedback, no requests', async ({
    context,
    extensionId,
  }) => {
    const other = await routeClassroom(context);
    await setThisAssignment(context, extensionId, true);
    const page = await context.newPage();
    const requests = watchRequests(page);
    await page.goto(PAGE_URL);

    const { home, card } = await openCardByKeyboard(page);
    await expect(page.locator('#assist-lms-home-panel-tabpanel-thisAssignment > .assist-companion-card')).toBeFocused();

    await expect(card.getByRole('heading', { name: 'Steps' })).toBeVisible();
    await expect(card).toContainText('Reflection on a public building');
    await expect(card).toContainText(
      'Write a 1500 word reflection on one public building in your town.'
    );
    await expect(card).toContainText('Worth 100 points.');
    await expect(card).toContainText('5 days left');
    await expect(card).not.toContainText('more_vert');
    await expect(card).not.toContainText('Class comments');

    const plan = card.locator('section', {
      has: page.getByRole('heading', { name: 'Plan backwards' }),
    });
    await expect(plan).toBeVisible();
    await expect(plan.locator('li').last()).toContainText(/hand it in/i);

    const submit = card.locator('section', {
      has: page.getByRole('heading', { name: 'Before you submit' }),
    });
    await expect(submit).toContainText('1,500 words');

    await expect(card.getByRole('heading', { name: 'Feedback' })).toBeVisible();
    await expect(card).toContainText(FEEDBACK_LINE);
    await expect(card.getByRole('button', { name: 'Show my grade' })).toHaveCount(0);

    // The message to the lecturer greets the teacher the page names.
    await expect(card.getByRole('textbox', { name: /Your message/ })).toHaveValue(
      /^Hello Orla Kinsella,/
    );

    // Closing the only card with the keyboard puts focus back on the AssisT button.
    await card.getByRole('button', { name: /Close/ }).focus();
    await page.keyboard.press('Enter');
    await expect(card).toHaveCount(0);
    await expect(home).toBeFocused();

    expect(other).toEqual([]);
    expect(requests).toEqual([]);
  });

  test('follows Classroom to another assignment without a reload', async ({
    context,
    extensionId,
  }) => {
    await routeClassroom(context);
    await setThisAssignment(context, extensionId, true);
    const page = await context.newPage();
    const requests = watchRequests(page);
    await page.goto(PAGE_URL);
    const { card } = await openCardByKeyboard(page);
    await expect(card).toContainText('Reflection on a public building');

    // What Classroom does: a new URL first, then, a moment later, the new page drawn after the
    // old main, which stays in the document hidden only by a stylesheet rule.
    await page.evaluate(
      ({ path, html }) => {
        history.pushState({}, '', path);
        setTimeout(() => {
          const routes = document.getElementById('routes');
          routes.querySelector('.route').classList.add('gone');
          routes.insertAdjacentHTML('beforeend', `<div class="route">${html}</div>`);
        }, 300);
      },
      { path: PATH_B, html: mainHtml(PAGE_B) }
    );
    await expect(page).toHaveURL(`${ORIGIN}${PATH_B}`);
    await expect(card).toHaveCount(0);

    const next = await openCardByKeyboard(page);
    await expect(next.card).toContainText('Clay tile series');
    await expect(next.card).toContainText('Make six glazed tiles and photograph each one.');
    await expect(next.card).toContainText('9 days left');
    await expect(next.card).not.toContainText('Reflection on a public building');
    await expect(next.card).not.toContainText('Orla Kinsella');
    expect(requests).toEqual([]);
  });
});
