/**
 * E2E tests for the popup: that it loads, and that the controls a student relies on do what
 * they say and remember what was chosen. Each test drives the real popup and checks what the
 * student sees and what was stored in `assist_settings`.
 */

import { test, expect, getSettings } from './extension-fixture.js';

/** The popup sets this once start-up has finished and nothing will move under the pointer. */
const whenReady = page =>
  page.waitForFunction(() => document.documentElement.dataset.popupReady === 'true', null, {
    timeout: 20000,
  });

/**
 * An accordion reports itself open before its height transition has finished, and until it has,
 * the point at a switch's centre belongs to the section still growing over it.
 */
const settled = page =>
  page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));

/** Switch Read Aloud on and wait until the choice is stored. */
async function switchOnReadAloud(page) {
  await page.locator('#tts-enabled').check({ force: true });
  await expect.poll(async () => (await getSettings(page))?.tts?.enabled).toBe(true);
}

/** Mark the document, so a later check can tell whether the popup reloaded. */
const markDocument = page => page.evaluate(() => (window.__notReloaded = true));
const stillSameDocument = page => page.evaluate(() => window.__notReloaded === true);

test.describe('Popup UI - Core', () => {
  test('should load popup successfully', async ({ popupPage }) => {
    // Check that popup loaded
    await expect(popupPage).toHaveTitle(/AssisT/i);

    // Check the header title is there. One element, named: `h1, .header` matched two and tripped
    // strict mode, which read as a broken popup when nothing was wrong.
    const header = popupPage.locator('h1.header-title');
    await expect(header).toBeVisible();
    await expect(header).toHaveText('AssisT');
  });

  test('should display TTS controls when enabled', async ({ popupPage }) => {
    await popupPage.waitForLoadState('domcontentloaded');
    await popupPage.waitForTimeout(500);

    // Enable TTS
    const ttsToggle = popupPage.locator('[data-testid="tts-toggle"]');
    await ttsToggle.scrollIntoViewIfNeeded();
    await ttsToggle.check({ force: true });
    await popupPage.waitForTimeout(300);

    // Core controls should exist
    await expect(popupPage.locator('[data-testid="tts-voice-select"]')).toBeVisible();
    await expect(popupPage.locator('[data-testid="tts-speed-slider"]')).toBeVisible();
  });
});

test.describe('Popup UI - controls keep their word', () => {
  test('Reset asks first: No changes nothing, Yes puts settings back to their defaults', async ({
    popupPage,
  }) => {
    await whenReady(popupPage);
    await switchOnReadAloud(popupPage);
    await popupPage.locator('#rate-slider').fill('1.5');
    await expect.poll(async () => (await getSettings(popupPage))?.tts?.rate).toBe(1.5);

    const reset = popupPage.locator('#btn-reset');
    await expect(reset).toBeVisible();
    await expect(reset).toHaveAccessibleName('Reset settings');

    // Declined: the same popup, the same settings.
    await markDocument(popupPage);
    let asked = '';
    popupPage.once('dialog', dialog => {
      asked = dialog.message();
      dialog.dismiss();
    });
    await reset.click();
    await popupPage.waitForTimeout(800);
    expect(asked).toMatch(/reset all settings/i);
    expect(await stillSameDocument(popupPage)).toBe(true);
    expect((await getSettings(popupPage))?.tts?.rate).toBe(1.5);
    await expect(popupPage.locator('#tts-enabled')).toBeChecked();

    // Confirmed: the popup reloads on the defaults.
    popupPage.once('dialog', dialog => dialog.accept());
    const reloaded = popupPage.waitForEvent('load');
    await reset.click();
    await reloaded;
    await whenReady(popupPage);

    const settings = await getSettings(popupPage);
    expect(settings?.tts?.rate).toBe(1);
    expect(settings?.tts?.enabled).toBe(false);
    await expect(popupPage.locator('#tts-enabled')).not.toBeChecked();
    await expect(popupPage.locator('#rate-slider')).toBeHidden();
  });

  test('the gear opens Advanced Options from the keyboard', async ({ popupPage }) => {
    await whenReady(popupPage);
    const gear = popupPage.getByRole('button', { name: 'Open advanced options' });
    await expect(gear).toBeVisible();

    await gear.focus();
    await popupPage.keyboard.press('Enter');

    const dialog = popupPage.getByRole('dialog', { name: 'Advanced Options' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('tab', { name: 'Features', exact: true })).toBeFocused();

    await popupPage.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(gear).toBeFocused();
  });

  test('switching Text Highlighting off hides its colour options and is remembered', async ({
    popupPage,
  }) => {
    await whenReady(popupPage);
    await switchOnReadAloud(popupPage);
    const highlighting = popupPage.getByRole('switch', { name: 'Enable text highlighting' });
    const colour = popupPage.locator('#highlight-color');

    await expect(highlighting).toBeChecked();
    await expect(colour).toBeVisible();

    await highlighting.uncheck({ force: true });
    await expect(colour).toBeHidden();
    await expect
      .poll(async () => (await getSettings(popupPage))?.tts?.highlightEnabled)
      .toBe(false);

    await popupPage.reload();
    await whenReady(popupPage);
    await expect(highlighting).not.toBeChecked();
    await expect(colour).toBeHidden();

    await highlighting.check({ force: true });
    await expect(colour).toBeVisible();
    await expect
      .poll(async () => (await getSettings(popupPage))?.tts?.highlightEnabled)
      .toBe(true);
  });

  test('switching Text Customization on shows the font and spacing controls', async ({
    popupPage,
  }) => {
    await whenReady(popupPage);
    const header = popupPage.locator('[data-section="reading-aids"] .accordion-header');
    if ((await header.getAttribute('aria-expanded')) !== 'true') {
      await header.click();
    }
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await settled(popupPage);

    const textCustomization = popupPage.getByRole('switch', { name: 'Enable text customization' });
    const font = popupPage.locator('#text-font-family');
    const lineSpacing = popupPage.locator('#text-line-spacing');

    await expect(textCustomization).toBeVisible();
    await expect(textCustomization).not.toBeChecked();
    await expect(font).toBeHidden();

    await textCustomization.check({ force: true });
    await expect(font).toBeVisible();
    await expect(lineSpacing).toBeVisible();
    await expect(popupPage.locator('#text-customization-description')).toHaveText(
      'Adjust font and spacing'
    );

    await textCustomization.uncheck({ force: true });
    await expect(font).toBeHidden();
    await expect(lineSpacing).toBeHidden();
  });

  test('a chosen reading speed is stored and shown again after reopening', async ({
    popupPage,
  }) => {
    await whenReady(popupPage);
    await switchOnReadAloud(popupPage);

    await popupPage.locator('#rate-slider').fill('1.5');
    await expect(popupPage.locator('#rate-value')).toHaveText('1.5x');
    await expect.poll(async () => (await getSettings(popupPage))?.tts?.rate).toBe(1.5);

    await popupPage.reload();
    await whenReady(popupPage);

    // Read Aloud was remembered too, so the speed control is on screen without switching it on.
    await expect(popupPage.locator('#tts-enabled')).toBeChecked();
    await expect(popupPage.locator('#rate-slider')).toBeVisible();
    await expect(popupPage.locator('#rate-slider')).toHaveValue('1.5');
    await expect(popupPage.locator('#rate-value')).toHaveText('1.5x');
  });
});

test.describe('Popup UI - it holds still once it is ready', () => {
  // The permission banner used to be inserted a moment after the popup announced itself ready,
  // pushing every control down by about 160px, so a click aimed at a switch landed on whatever
  // slid into its place.
  test('no control moves after the popup says it is ready', async ({ popupPage }) => {
    await popupPage.waitForFunction(() => document.documentElement.dataset.popupReady === 'true');
    const tops = () =>
      popupPage.evaluate(() =>
        ['ocr-enabled', 'dyslexia-mode-enabled'].map(id =>
          Math.round(document.getElementById(id).getBoundingClientRect().top)
        )
      );

    const atReady = await tops();
    await popupPage.waitForTimeout(1500);

    expect(await tops()).toEqual(atReady);
  });
});
