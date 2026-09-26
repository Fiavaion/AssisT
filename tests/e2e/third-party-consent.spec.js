/**
 * Consent before anything leaves the device (ADR 0006), in real Chrome.
 *
 * The first time a student uses the dictionary or translation, a panel names the service and says
 * what would be sent. Allow completes the lookup; Not now (or Escape) sends nothing and the feature
 * says so, with Allow in place. jsdom cannot show any of this honestly: which element really has
 * focus, what paints, and above all that a click the PAGE manufactures cannot say yes, because
 * only real input is trusted by the browser.
 *
 * Every request leaves from the service worker. The services are answered with context.route, which
 * sees worker requests when PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS is set, and records each
 * call here. A fetch wrapped inside the worker would not do: Chrome stops an idle worker, and the
 * wrapper dies with it.
 */

import { test, expect } from './extension-fixture.js';

process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';

const LMS_ORIGIN = 'https://consent.instructure.com';
const PAGE_URL = `${LMS_ORIGIN}/courses/1/pages/reading`;

const PAGE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Reading - Canvas</title>
<style>body { margin: 0; padding: 24px; font: 16px/1.6 system-ui, sans-serif; }</style></head>
<body><main><h1>Reading</h1>
<div class="description user_content">
<p id="para">People with <span id="word">dyslexia</span> may read more slowly.</p>
<p id="sentence">Good morning to everyone in the class.</p>
</div></main></body></html>`;

const DEFINITION = [
  {
    word: 'dyslexia',
    phonetics: [],
    meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A test definition of dyslexia' }] }],
  },
];

/** Calls each context's third-party routes answered, in order. */
const callsByContext = new WeakMap();

/** Answer the four services from here, record every call, and keep the run off the network. */
async function routeThirdParty(context) {
  const calls = [];
  callsByContext.set(context, calls);
  await context.route(/dictionaryapi|mymemory|crossref|semanticscholar/, route => {
    const url = route.request().url();
    calls.push(url);
    const body = url.includes('dictionaryapi')
      ? DEFINITION
      : { responseStatus: 200, responseData: { translatedText: 'Bonjour à toute la classe.' } };
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
}

async function thirdPartyCalls(context) {
  return callsByContext.get(context) || [];
}

async function storedConsent(context, extensionId) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  const value = await page.evaluate(
    () => new Promise(resolve => chrome.storage.local.get('assist_consent', r => resolve(r.assist_consent)))
  );
  await page.close();
  return value;
}

async function openPage(context) {
  await context.route(`${LMS_ORIGIN}/**`, route =>
    route.fulfill({ status: 200, contentType: 'text/html', body: PAGE_HTML })
  );
  await routeThirdParty(context);
  const page = await context.newPage();
  await page.goto(PAGE_URL);
  await page.waitForSelector('#assist-annotation-sidebar', { state: 'attached', timeout: 30000 });
  await page.waitForTimeout(2500);
  return page;
}

async function define(page) {
  await page.locator('#word').dblclick();
  await page.locator('#assist-highlight-menu button[aria-label="Dictionary Lookup"]').click();
}

const panel = page => page.getByRole('dialog', { name: 'Use Free Dictionary?' });

test.describe('Consent before a lookup leaves the device', () => {
  test('first use shows the panel, names the service and the word, and sends nothing yet', async ({
    context,
  }) => {
    const page = await openPage(context);
    await define(page);

    await expect(panel(page)).toBeVisible();
    await expect(panel(page)).toContainText('Free Dictionary');
    await expect(panel(page)).toContainText('dyslexia');
    // Focus is in the panel, on the choice that sends nothing.
    await expect(panel(page).getByRole('button', { name: 'Not now' })).toBeFocused();
    expect(await thirdPartyCalls(context)).toEqual([]);
  });

  test('Allow completes the lookup the student asked for', async ({ context, extensionId }) => {
    const page = await openPage(context);
    await define(page);
    await panel(page).getByRole('button', { name: 'Allow' }).click();

    await expect(panel(page)).toHaveCount(0);
    await expect(page.locator('#assist-dictionary-modal')).toContainText(
      'A test definition of dyslexia'
    );
    // Focus came back into the dictionary, not to the top of the page.
    expect(
      await page.evaluate(() =>
        document.getElementById('assist-dictionary-modal').contains(document.activeElement)
      )
    ).toBe(true);
    const calls = await thirdPartyCalls(context);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/entries/en/dyslexia');
    expect((await storedConsent(context, extensionId)).dictionary.granted).toBe(true);
  });

  test('Not now sends nothing, says so with Allow in place, and does not ask again', async ({
    context,
    extensionId,
  }) => {
    const page = await openPage(context);
    await define(page);
    await panel(page).getByRole('button', { name: 'Not now' }).click();

    const modal = page.locator('#assist-dictionary-modal');
    await expect(modal).toContainText('Nothing was sent');
    const allow = modal.getByRole('button', { name: 'Allow Free Dictionary' });
    await expect(allow).toBeFocused();
    expect(await thirdPartyCalls(context)).toEqual([]);
    expect((await storedConsent(context, extensionId)).dictionary.granted).toBe(false);

    // Close and look the word up again: no panel this time, the same plain message.
    await page.keyboard.press('Escape');
    await define(page);
    await expect(modal).toContainText('Nothing was sent');
    await expect(panel(page)).toHaveCount(0);
    expect(await thirdPartyCalls(context)).toEqual([]);

    // Allow in the message completes the lookup.
    await modal.getByRole('button', { name: 'Allow Free Dictionary' }).click();
    await expect(modal).toContainText('A test definition of dyslexia');
    expect(await thirdPartyCalls(context)).toHaveLength(1);
  });

  test('Escape is "not now", and focus returns into the dictionary', async ({
    context,
    extensionId,
  }) => {
    const page = await openPage(context);
    await define(page);
    await expect(panel(page)).toBeVisible();

    await page.keyboard.press('Escape');

    await expect(panel(page)).toHaveCount(0);
    await expect(
      page.locator('#assist-dictionary-modal').getByRole('button', { name: 'Allow Free Dictionary' })
    ).toBeFocused();
    expect(await thirdPartyCalls(context)).toEqual([]);
    expect((await storedConsent(context, extensionId)).dictionary.granted).toBe(false);

    // Closing the dictionary gives focus back to the words the student selected.
    await page.keyboard.press('Escape');
    await expect(page.locator('#assist-dictionary-modal')).toHaveCount(0);
    expect(await page.evaluate(() => document.getElementById('para').contains(document.activeElement))).toBe(
      true
    );
  });

  test('Allow works from the keyboard', async ({ context }) => {
    const page = await openPage(context);
    await define(page);
    await expect(panel(page).getByRole('button', { name: 'Not now' })).toBeFocused();

    await page.keyboard.press('Shift+Tab');
    await expect(panel(page).getByRole('button', { name: 'Allow' })).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(page.locator('#assist-dictionary-modal')).toContainText(
      'A test definition of dyslexia'
    );
  });

  test('the page cannot say yes for the student', async ({ context, extensionId }) => {
    const page = await openPage(context);
    await define(page);
    await expect(panel(page)).toBeVisible();

    // The host page's own script, in the main world, "clicks" Allow.
    await page.evaluate(() => {
      const allow = [...document.querySelectorAll('[data-assist-consent-panel] button')].find(
        b => b.textContent.trim() === 'Allow'
      );
      allow.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      allow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      allow.click();
    });
    await page.waitForTimeout(500);

    await expect(panel(page)).toBeVisible();
    expect(await thirdPartyCalls(context)).toEqual([]);
    expect(await storedConsent(context, extensionId)).toBeUndefined();
  });

  test('the panel keeps its words readable with text spacing overridden (SC 1.4.12)', async ({
    context,
  }) => {
    const page = await openPage(context);
    await define(page);
    await expect(panel(page)).toBeVisible();

    await page.addStyleTag({
      content:
        '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; ' +
        'word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }',
    });

    const clipped = await page.evaluate(() => {
      const dialog = document.querySelector('[data-assist-consent-panel] [role="dialog"]');
      return [...dialog.querySelectorAll('h2, p, button')].filter(
        el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
      ).length;
    });
    expect(clipped).toBe(0);
    await expect(panel(page).getByRole('button', { name: 'Allow' })).toBeVisible();
  });

  test('translation asks about MyMemory, and Not now says nothing was sent', async ({ context }) => {
    const page = await openPage(context);
    await page.locator('#sentence').click({ clickCount: 3 });
    await page.locator('#assist-highlight-menu button[aria-label="Translate"]').click();
    const modal = page.locator('#assist-translation-modal');
    await expect(modal).toBeVisible();
    // The dialog translates on its own 100ms after opening, into the last language used (English
    // here, so nothing is sent). Choosing French before that settles would hand French to that
    // first pass instead of to the button.
    await expect(modal.locator('#assist-translation-message')).toContainText('already in English');
    await expect(modal.locator('#assist-translation-translate-btn')).toBeEnabled();
    await modal.locator('#assist-translation-target-lang').selectOption('fr');
    await modal.locator('#assist-translation-translate-btn').click();

    const ask = page.getByRole('dialog', { name: 'Use MyMemory?' });
    await expect(ask).toBeVisible();
    await expect(ask).toContainText('Good morning');
    await ask.getByRole('button', { name: 'Not now' }).click();

    await expect(modal.locator('[data-assist-consent-notice]')).toContainText('Nothing was sent');
    await expect(modal.getByRole('button', { name: 'Allow MyMemory' })).toBeVisible();
    expect(await thirdPartyCalls(context)).toEqual([]);

    await modal.getByRole('button', { name: 'Allow MyMemory' }).click();
    await expect(modal.locator('#assist-translation-translated-text')).toHaveText(
      'Bonjour à toute la classe.'
    );
    expect(await thirdPartyCalls(context)).toHaveLength(1);
  });
});
