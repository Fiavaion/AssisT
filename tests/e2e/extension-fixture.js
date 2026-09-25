/**
 * Playwright Extension Test Fixtures
 * Helpers for testing Chrome Extension in E2E tests
 */

import { test as base, chromium } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Extension path - use .vite build output (Vite bundles extension here)
// ASSIST_EXT_DIR points a run at a frozen copy of the build, so a rebuild cannot change it mid-run.
const extensionPath = process.env.ASSIST_EXT_DIR || path.join(__dirname, '..', '..', '.vite');

/**
 * Extended test with extension context
 */
export const test = base.extend({
  // Extension context fixture
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      headless: false, // Extension testing requires headed mode
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
        '--no-sandbox'
      ]
    });

    await use(context);
    await context.close();
  },

  // Extension ID fixture
  extensionId: async ({ context }, use) => {
    // Get extension ID from chrome://extensions page
    let [background] = context.serviceWorkers();
    if (!background) {
      background = await context.waitForEvent('serviceworker');
    }

    const extensionId = background.url().split('/')[2];
    await use(extensionId);
  },

  // Popup page fixture. Hands the test a popup that has finished initialising, not merely one
  // whose DOM has parsed. Handlers bind at step 3 of eight, and step 5 then writes every control's
  // state back from settings, so a click that landed between the two was silently undone. That is
  // how the maths and OCR toggle gates each failed about one run in three.
  popupPage: async ({ context, extensionId }, use) => {
    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
    // The popup sets this once start-up has finished: settings painted, listeners attached, the
    // permission banner settled and a student's clicks no longer held. Anything earlier is a race.
    await popupPage.waitForFunction(() => document.documentElement.dataset.popupReady === 'true', null, {
      timeout: 20000,
    });

    await use(popupPage);
    await popupPage.close();
  }
});

export { expect } from '@playwright/test';

/**
 * Helper: Wait for storage to be initialized
 */
export async function waitForStorage(page, timeout = 5000) {
  await page.waitForFunction(
    () => {
      return new Promise((resolve) => {
        chrome.storage.local.get('assist_settings', (result) => {
          resolve(!!result.assist_settings);
        });
      });
    },
    { timeout }
  );
}

/**
 * Helper: Get current settings from storage
 */
export async function getSettings(page) {
  return await page.evaluate(() => {
    return new Promise((resolve) => {
      chrome.storage.local.get('assist_settings', (result) => {
        resolve(result.assist_settings);
      });
    });
  });
}

/**
 * Helper: Set settings in storage
 */
export async function setSettings(page, settings) {
  await page.evaluate((settings) => {
    return new Promise((resolve) => {
      chrome.storage.local.set({ assist_settings: settings }, () => {
        resolve();
      });
    });
  }, settings);
}

/**
 * Helper: Clear all extension storage
 */
export async function clearStorage(page) {
  await page.evaluate(() => {
    return new Promise((resolve) => {
      chrome.storage.local.clear(() => {
        resolve();
      });
    });
  });
}

/**
 * Helper: Take screenshot with timestamp
 */
export async function screenshotWithTimestamp(page, name) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  await page.screenshot({
    path: `screenshots/${name}-${timestamp}.png`,
    fullPage: true
  });
}
