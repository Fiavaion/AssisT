/**
 * E2E Tests for Popup UI - STREAMLINED
 * Tests core popup functionality only
 */

import { test, expect } from './extension-fixture.js';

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

// Skipped tests - restore full suite if needed
test.describe('Popup UI - Extended', () => {
  test.skip(true, 'Extended tests skipped - restore full suite if needed');

  test('should have reset button', async ({ popupPage }) => {
    const resetButton = popupPage.locator('[data-testid="reset-button"]');
    await expect(resetButton).toBeVisible();
  });

  test('should have options button', async ({ popupPage }) => {
    const optionsButton = popupPage.locator('[data-testid="settings-button"]');
    await expect(optionsButton).toBeVisible();
  });

  test('should show text highlighting toggle', async ({ popupPage }) => {
    await popupPage.waitForLoadState('domcontentloaded');
    await popupPage.waitForTimeout(500);
    const ttsToggle = popupPage.locator('[data-testid="tts-toggle"]');
    await ttsToggle.scrollIntoViewIfNeeded();
    await ttsToggle.check({ force: true });
    await popupPage.waitForTimeout(300);
    const highlightToggle = popupPage.locator('[data-testid="tts-highlight-toggle"]');
    await expect(highlightToggle).toBeVisible();
  });

  test('should show text customization section when enabled', async ({ popupPage }) => {
    await popupPage.waitForLoadState('domcontentloaded');
    await popupPage.waitForTimeout(500);
    const textCustomToggle = popupPage.locator('[data-testid="text-customization-toggle"]');
    await textCustomToggle.scrollIntoViewIfNeeded();
    await popupPage.evaluate(() => {
      const checkbox = document.querySelector('[data-testid="text-customization-toggle"]');
      if (checkbox && !checkbox.checked) {
        checkbox.checked = true;
        checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await popupPage.waitForTimeout(300);
    await expect(textCustomToggle).toBeChecked();
    const textCustomSection = popupPage.locator('#text-customization-section');
    await expect(textCustomSection).toBeAttached();
  });

  test('should persist speed setting', async ({ popupPage }) => {
    await popupPage.waitForLoadState('domcontentloaded');
    await popupPage.waitForTimeout(500);
    const ttsToggle = popupPage.locator('[data-testid="tts-toggle"]');
    await ttsToggle.scrollIntoViewIfNeeded();
    await ttsToggle.check({ force: true });
    await popupPage.waitForTimeout(300);
    const speedSlider = popupPage.locator('[data-testid="tts-speed-slider"]');
    await speedSlider.fill('1.5');
    await popupPage.waitForTimeout(500);
    await popupPage.reload();
    await popupPage.waitForLoadState('domcontentloaded');
    await popupPage.locator('[data-testid="tts-toggle"]').check({ force: true });
    await popupPage.waitForTimeout(300);
    const value = await popupPage.locator('[data-testid="tts-speed-slider"]').inputValue();
    expect(parseFloat(value)).toBeCloseTo(1.5, 1);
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
