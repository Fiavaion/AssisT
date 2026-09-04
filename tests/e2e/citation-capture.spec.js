/**
 * Capture from a page to the library, the way a student does it: the page carries academic
 * metadata, the student presses Alt+C, and the record is waiting in the library with the right
 * fields. Runs on a live page the content script already covers, with the metadata planted.
 */

import { test, expect } from './extension-fixture.js';

const PAGE = 'https://canvas.instructure.com/login/canvas';
const LIBRARY = id => `chrome-extension://${id}/src/pages/citation-library/library.html`;

const META = {
  citation_title: 'Array programming with NumPy',
  citation_author: 'Harris, Charles R.',
  citation_journal_title: 'Nature',
  citation_publication_date: '2020/09/16',
  citation_volume: '585',
  citation_issue: '7825',
  citation_firstpage: '357',
  citation_lastpage: '362',
  citation_doi: '10.1038/s41586-020-2649-2',
};

test('Alt+C on a page with academic metadata files a journal record in the library', async ({
  context,
  extensionId,
  popupPage,
}) => {
  await popupPage.waitForTimeout(300);

  const page = await context.newPage();
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
  await page.evaluate(meta => {
    for (const [name, content] of Object.entries(meta)) {
      const el = document.createElement('meta');
      el.name = name;
      el.content = content;
      document.head.appendChild(el);
    }
  }, META);
  await page.waitForTimeout(1500);

  await page.keyboard.press('Alt+C');
  await expect(page.locator('.assist-action-tray')).toContainText(/saved|added/i, { timeout: 15000 });

  const library = await context.newPage();
  await library.goto(LIBRARY(extensionId));
  const card = library.getByText('Array programming with NumPy').first();
  await expect(card).toBeVisible({ timeout: 15000 });
  await expect(library.getByText(/Harris/).first()).toBeVisible();
  await expect(library.getByText(/Nature/).first()).toBeVisible();

  await library.reload();
  await expect(library.getByText('Array programming with NumPy').first()).toBeVisible({ timeout: 15000 });
});
