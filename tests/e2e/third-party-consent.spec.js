/**
 * Consent before anything leaves the device (ADR 0006), in real Chrome.
 *
 * The first time a student uses the dictionary or translation, a panel names the service and says
 * what would be sent. Allow completes the lookup; Not now (or Escape) sends nothing and the feature
 * says so, with Allow in place. The panel is in a closed shadow root, which Playwright locators do
 * not pierce, so it is read and pressed through fixtures/consent-panel.js (Chrome DevTools protocol,
 * real mouse and keyboard input). jsdom cannot show any of this honestly: which element really has
 * focus, what paints, and above all that a click the PAGE manufactures cannot say yes, because
 * only real input is trusted by the browser.
 *
 * Every request leaves from the service worker. The services are answered with context.route, which
 * sees worker requests when PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS is set, and records each
 * call here. A fetch wrapped inside the worker would not do: Chrome stops an idle worker, and the
 * wrapper dies with it.
 */

import { test, expect } from './extension-fixture.js';
import {
  inConsentPanel,
  consentPanelTitle,
  consentPanelText,
  focusedConsentButton,
  clickConsentButton,
  clippedInConsentPanel,
} from './fixtures/consent-panel.js';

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

/** The student's recorded answers, one storage key per service (utils/consent.js). */
async function storedConsent(context, extensionId) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  const all = await page.evaluate(() => chrome.storage.local.get(null));
  await page.close();
  const answers = {};
  Object.entries(all).forEach(([key, value]) => {
    if (key.startsWith('assist_consent_')) {
      answers[key.slice('assist_consent_'.length)] = value;
    }
  });
  return answers;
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

/** Wait until the consent panel with this title is open (or, with null, until none is). */
async function panelTitled(page, title) {
  await expect.poll(() => consentPanelTitle(page)).toBe(title);
}

test.describe('Consent before a lookup leaves the device', () => {
  test('first use shows the panel, names the service and the word, and sends nothing yet', async ({
    context,
  }) => {
    const page = await openPage(context);
    await define(page);

    await panelTitled(page, 'Use Free Dictionary?');
    const text = await consentPanelText(page);
    expect(text).toContain('Free Dictionary');
    expect(text).toContain('dyslexia');
    // Focus is in the panel, on the choice that sends nothing.
    await expect.poll(() => focusedConsentButton(page)).toBe('Not now');
    expect(await thirdPartyCalls(context)).toEqual([]);
  });

  test('Allow completes the lookup the student asked for', async ({ context, extensionId }) => {
    const page = await openPage(context);
    await define(page);
    await panelTitled(page, 'Use Free Dictionary?');
    await clickConsentButton(page, 'Allow');

    await panelTitled(page, null);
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
    await panelTitled(page, 'Use Free Dictionary?');
    await clickConsentButton(page, 'Not now');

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
    await panelTitled(page, null);
    expect(await thirdPartyCalls(context)).toEqual([]);

    // Allow in the message opens the panel, where the yes is given; that completes the lookup.
    await modal.getByRole('button', { name: 'Allow Free Dictionary' }).click();
    await panelTitled(page, 'Use Free Dictionary?');
    expect(await thirdPartyCalls(context)).toEqual([]);
    await clickConsentButton(page, 'Allow');
    await expect(modal).toContainText('A test definition of dyslexia');
    expect(await thirdPartyCalls(context)).toHaveLength(1);
  });

  test('Escape is "not now", and focus returns into the dictionary', async ({
    context,
    extensionId,
  }) => {
    const page = await openPage(context);
    await define(page);
    await panelTitled(page, 'Use Free Dictionary?');

    await page.keyboard.press('Escape');

    await panelTitled(page, null);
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
    await panelTitled(page, 'Use Free Dictionary?');
    await expect.poll(() => focusedConsentButton(page)).toBe('Not now');

    await page.keyboard.press('Shift+Tab');
    expect(await focusedConsentButton(page)).toBe('Allow');
    // Until Chrome has reported Allow visible, the panel says it is getting ready and Enter does
    // nothing; a student waits for that to clear, so the test does too.
    await expect
      .poll(() =>
        inConsentPanel(page, root =>
          [...root.querySelectorAll('button')]
            .find(b => b.textContent.trim() === 'Allow')
            .getAttribute('aria-disabled')
        )
      )
      .toBeNull();
    await page.keyboard.press('Enter');

    await expect(page.locator('#assist-dictionary-modal')).toContainText(
      'A test definition of dyslexia'
    );
  });

  test('the page cannot reach the panel, and cannot say yes for the student', async ({
    context,
    extensionId,
  }) => {
    const page = await openPage(context);
    await define(page);
    await panelTitled(page, 'Use Free Dictionary?');

    // The host page's own script, in the main world, tries every route it has.
    const reached = await page.evaluate(() => {
      const host = document.querySelector('[data-assist-consent-panel]');
      const found = {
        shadowRoot: host.shadowRoot !== null,
        buttons: document.querySelectorAll('[data-assist-consent-panel] button').length,
      };
      // Pre-empting the panel's styles, restyling its host, and pressing on the host itself.
      const style = document.createElement('style');
      style.id = 'assist-consent-styles';
      style.textContent = '[data-assist-consent-panel] { opacity: 0 !important; }';
      document.head.appendChild(style);
      host.style.opacity = '0';
      host.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      host.click();
      return found;
    });
    await page.waitForTimeout(500);

    expect(reached).toEqual({ shadowRoot: false, buttons: 0 });
    // Still open, still visible, still unanswered.
    await panelTitled(page, 'Use Free Dictionary?');
    expect(
      await page.evaluate(
        () => getComputedStyle(document.querySelector('[data-assist-consent-panel]')).opacity
      )
    ).toBe('1');
    expect(await thirdPartyCalls(context)).toEqual([]);
    expect(await storedConsent(context, extensionId)).toEqual({});
  });

  test('a right-click on Allow is not a yes', async ({ context, extensionId }) => {
    const page = await openPage(context);
    await define(page);
    await panelTitled(page, 'Use Free Dictionary?');
    await page.waitForTimeout(300);

    const centre = await inConsentPanel(page, root => {
      const allow = [...root.querySelectorAll('button')].find(b => b.textContent.trim() === 'Allow');
      const box = allow.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
    await page.mouse.click(centre.x, centre.y, { button: 'right' });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    expect(await thirdPartyCalls(context)).toEqual([]);
    expect((await storedConsent(context, extensionId)).dictionary?.granted).not.toBe(true);
  });

  test('the panel keeps its words readable with text spacing overridden (SC 1.4.12)', async ({
    context,
  }) => {
    const page = await openPage(context);
    await define(page);
    await panelTitled(page, 'Use Free Dictionary?');

    await page.addStyleTag({
      content:
        '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; ' +
        'word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }',
    });

    expect(await clippedInConsentPanel(page)).toBe(0);
    expect(
      await inConsentPanel(page, root => {
        const allow = [...root.querySelectorAll('button')].find(b => b.textContent.trim() === 'Allow');
        const box = allow.getBoundingClientRect();
        return box.width > 0 && box.height >= 44;
      })
    ).toBe(true);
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

    await panelTitled(page, 'Use MyMemory?');
    expect(await consentPanelText(page)).toContain('Good morning');
    expect(await consentPanelText(page)).not.toContain('whole page');
    await clickConsentButton(page, 'Not now');

    await expect(modal.locator('[data-assist-consent-notice]')).toContainText('Nothing was sent');
    await expect(modal.getByRole('button', { name: 'Allow MyMemory' })).toBeVisible();
    expect(await thirdPartyCalls(context)).toEqual([]);

    await modal.getByRole('button', { name: 'Allow MyMemory' }).click();
    await panelTitled(page, 'Use MyMemory?');
    await clickConsentButton(page, 'Allow');
    await expect(modal.locator('#assist-translation-translated-text')).toHaveText(
      'Bonjour à toute la classe.'
    );
    expect(await thirdPartyCalls(context)).toHaveLength(1);
  });
});
