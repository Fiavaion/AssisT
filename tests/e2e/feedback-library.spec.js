/**
 * "My feedback library" on a mocked Canvas page, in real Chrome.
 *
 * Canvas's API is served from fixture JSON on a mocked instructure origin and every API path is
 * recorded. Opening the card asks for nothing; "Gather my feedback" reads the course list once and
 * each course's submissions once. Only the lecturers' words are shown, never the student's own
 * comments and never a grade or a score, and the library clears only after a second, explicit yes.
 */

import { test, expect, openReadyPopup, openLmsCard } from './extension-fixture.js';

const ORIGIN = 'https://feedback.instructure.com';
const PAGE_URL = `${ORIGIN}/courses/7`;

const PAGE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Art History - Canvas</title></head>
<body><div id="application"><main><h1>Art History</h1><p>Welcome to the course.</p></main></div></body></html>`;

const gradedAt = () => new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();

const courses = () => [
  { id: 7, name: 'Art History' },
  { id: 8, name: 'Studio Practice' },
];

const submissionsByCourse = () => ({
  7: [
    {
      assignment_id: 11,
      user_id: 55,
      grade: '88',
      score: 88,
      graded_at: gradedAt(),
      assignment: { id: 11, name: 'Essay one', html_url: `${ORIGIN}/courses/7/assignments/11` },
      submission_comments: [
        {
          id: 1,
          author_id: 3,
          author_name: 'Dr Aoife Byrne',
          comment: 'Your referencing needs more care.',
          created_at: gradedAt(),
        },
        {
          id: 2,
          author_id: 55,
          author_name: 'Sam',
          comment: 'I will do my best next time.',
          created_at: gradedAt(),
        },
      ],
    },
    {
      assignment_id: 12,
      user_id: 55,
      grade: '61',
      score: 61,
      assignment: { id: 12, name: 'Only mine', html_url: `${ORIGIN}/courses/7/assignments/12` },
      submission_comments: [
        { id: 3, author_id: 55, author_name: 'Sam', comment: 'A note to myself about this piece.' },
      ],
    },
  ],
  8: [
    {
      assignment_id: 21,
      user_id: 55,
      grade: '73',
      score: 73,
      graded_at: gradedAt(),
      assignment: {
        id: 21,
        name: 'Portfolio',
        html_url: `${ORIGIN}/courses/8/assignments/21`,
        rubric: [{ id: '_9', description: 'Process', points: 20 }],
      },
      submission_comments: [],
      rubric_assessment: { _9: { points: 14, comments: 'Show more of your process.' } },
    },
  ],
});

async function enableFeedbackLibrary(context, extensionId) {
  const popup = await openReadyPopup(context, extensionId);
  await popup.evaluate(
    () =>
      new Promise(resolve => {
        chrome.storage.local.get('companionFeatures', stored => {
          const features = { ...stored.companionFeatures, feedbackLibrary: true };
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
    if (url.pathname === '/api/v1/courses') {
      return json(`while(1);${JSON.stringify(courses())}`);
    }
    const courseId = url.pathname.match(/^\/api\/v1\/courses\/(\d+)\/students\/submissions$/)?.[1];
    if (courseId && submissionsByCourse()[courseId]) {
      return json(JSON.stringify(submissionsByCourse()[courseId]));
    }
    return route.fulfill({ status: 404, body: '' });
  });
  return apiCalls;
}

async function openLibrary(page) {
  await openLmsCard(page, 'Feedback library');
  const card = page.locator('#assist-companion-feedback-library');
  await expect(card).toBeVisible();
  return card;
}

async function pressByKeyboard(page, button) {
  await button.focus();
  await page.keyboard.press('Enter');
}

test.describe('My feedback library on Canvas', () => {
  test('opening the card asks Canvas for nothing and Escape closes it', async ({
    context,
    extensionId,
  }) => {
    const apiCalls = await routeCanvas(context);
    await enableFeedbackLibrary(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const card = await openLibrary(page);

    await expect(card.getByText(/Nothing here yet/)).toBeVisible();
    await expect(page.locator('#assist-lms-home-panel-tabpanel-feedbackLibrary > .assist-companion-card')).toBeFocused();
    await page.waitForTimeout(1000);
    expect(apiCalls).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await expect(page.locator('#assist-lms-home .assist-lms-home__toggle')).toBeFocused();
  });

  test('gathering reads the course list once and each course once, and shows only the lecturers', async ({
    context,
    extensionId,
  }) => {
    const apiCalls = await routeCanvas(context);
    await enableFeedbackLibrary(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const card = await openLibrary(page);

    await pressByKeyboard(page, card.getByRole('button', { name: 'Gather my feedback' }));
    await expect(card.getByRole('status')).toContainText(
      'Your feedback library has 2 pieces of work.'
    );

    expect(apiCalls.filter(p => p === '/api/v1/courses')).toHaveLength(1);
    expect(apiCalls.filter(p => p === '/api/v1/courses/7/students/submissions')).toHaveLength(1);
    expect(apiCalls.filter(p => p === '/api/v1/courses/8/students/submissions')).toHaveLength(1);
    expect(apiCalls).toHaveLength(3);

    await expect(card.getByRole('heading', { name: 'Art History' })).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Studio Practice' })).toBeVisible();
    await expect(card).toContainText('Essay one');
    await expect(card).toContainText('Dr Aoife Byrne: Your referencing needs more care.');
    await expect(card).toContainText('Process: Show more of your process.');

    // The student's own words and any grade stay out of the library.
    const shown = await card.innerText();
    expect(shown).not.toContain('I will do my best next time.');
    expect(shown).not.toContain('A note to myself');
    expect(shown).not.toContain('Only mine');
    expect(shown).not.toMatch(/\b(88|61|73)\b/);
    expect(shown).not.toMatch(/grade|score|mark/i);
  });

  test('Clear library clears only after Yes, clear it', async ({ context, extensionId }) => {
    await routeCanvas(context);
    await enableFeedbackLibrary(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const card = await openLibrary(page);

    await pressByKeyboard(page, card.getByRole('button', { name: 'Gather my feedback' }));
    await expect(card).toContainText('Your referencing needs more care.');
    const clear = card.getByRole('button', { name: 'Clear library' });

    // Asking changes nothing; Keep it leaves the library as it was.
    await pressByKeyboard(page, clear);
    await expect(card).toContainText('Clear the library?');
    await expect(card).toContainText('Your referencing needs more care.');
    await expect(card.getByRole('button', { name: 'Keep it' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(card).not.toContainText('Clear the library?');
    await expect(card).toContainText('Your referencing needs more care.');
    await expect(clear).toBeFocused();

    // Asking again and saying yes empties it.
    await page.keyboard.press('Enter');
    await expect(card).toContainText('Clear the library?');
    await pressByKeyboard(page, card.getByRole('button', { name: 'Yes, clear it' }));
    await expect(card.getByRole('status')).toContainText('Your feedback library is cleared.');
    await expect(card).not.toContainText('Your referencing needs more care.');
    await expect(card.getByText(/Nothing here yet/)).toBeVisible();
  });

  test('Stop takes the place of Read aloud, so Clear library never moves under the pointer', async ({
    context,
    extensionId,
  }) => {
    await routeCanvas(context);
    await enableFeedbackLibrary(context, extensionId);
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    const card = await openLibrary(page);

    await pressByKeyboard(page, card.getByRole('button', { name: 'Gather my feedback' }));
    await expect(card).toContainText('Your referencing needs more care.');
    const clear = card.getByRole('button', { name: 'Clear library' });
    // The card slides in over 160 ms. Measure once it is at rest, or the last fraction of a pixel
    // of that slide reads as the button moving.
    await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)));
    const before = await clear.boundingBox();

    await card.getByRole('button', { name: 'Read aloud' }).click();
    const stop = card.getByRole('button', { name: 'Stop' });
    await expect(stop).toBeVisible();
    await expect(card.getByRole('button', { name: 'Read aloud' })).toHaveCount(0);
    expect(await clear.boundingBox()).toEqual(before);

    await stop.click();
    await expect(card.getByRole('status')).toHaveText('Stopped.');
    await expect(card.getByRole('button', { name: 'Read aloud' })).toBeVisible();
    expect(await clear.boundingBox()).toEqual(before);
  });
});
