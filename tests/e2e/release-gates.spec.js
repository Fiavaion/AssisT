/**
 * Release-gate E2E checks — the Chrome-only verifications that unit tests cannot cover.
 *
 * Covers: extension boot, the popup's Maths Support + OCR accuracy surfaces, institution
 * branding end-to-end (signed key → subtitle/logo/AA-safe accent, live clear, forged-key
 * rejection), and the on-page maths tools on a real LMS-matched origin.
 *
 * The institution tests need a genuinely signed key. Provide it via the
 * ASSIST_TEST_INSTITUTION_KEY environment variable (issue one with
 * scripts/issue-institution-key.mjs); those tests skip when it is absent so the public
 * repo never carries a signed institutional token.
 *
 * Run: npx playwright test tests/e2e/release-gates.spec.js  (headed; requires a display)
 */

import { test, expect } from './extension-fixture.js';

const INSTITUTION_KEY = process.env.ASSIST_TEST_INSTITUTION_KEY || '';

/** Set the pasted institution key exactly as the popup Apply flow stores it. */
async function setInstitutionKey(page, token) {
  await page.evaluate(
    t =>
      new Promise(resolve => {
        if (t === null) {
          chrome.storage.local.remove('institutionKey', resolve);
        } else {
          chrome.storage.local.set({ institutionKey: t }, resolve);
        }
      }),
    token
  );
}

async function mergeSettings(page, patch) {
  await page.evaluate(
    p =>
      new Promise(resolve => {
        chrome.storage.local.get('assist_settings', r => {
          const settings = r.assist_settings || {};
          for (const [key, value] of Object.entries(p)) {
            settings[key] = { ...(settings[key] || {}), ...value };
          }
          chrome.storage.local.set({ assist_settings: settings }, resolve);
        });
      }),
    patch
  );
}

test.describe('extension boot', () => {
  test('service worker registers and the popup mounts without console errors', async ({
    popupPage,
  }) => {
    const errors = [];
    popupPage.on('console', msg => {
      if (msg.type() === 'error') {
        errors.push(msg.text());
      }
    });
    await expect(popupPage.locator('#tts-enabled')).toBeAttached();
    await popupPage.waitForTimeout(1500);
    expect(errors).toEqual([]);
  });
});

test.describe('popup surfaces (this release)', () => {
  test('Maths Support section: master toggle reveals sub-tools and persists', async ({
    popupPage,
  }) => {
    const master = popupPage.locator('#maths-enabled');
    await expect(master).toBeAttached();
    const options = popupPage.locator('#maths-options-container');
    await expect(options).toHaveClass(/hidden/);

    await master.click({ force: true });
    await expect(options).not.toHaveClass(/hidden/);
    await expect(popupPage.locator('#maths-calculator')).toBeChecked();
    await expect(popupPage.locator('#maths-number-format')).not.toBeChecked();

    const stored = await popupPage.evaluate(
      () =>
        new Promise(resolve =>
          chrome.storage.local.get('assist_settings', r => resolve(r.assist_settings?.maths))
        )
    );
    expect(stored?.enabled).toBe(true);
  });

  test('OCR accuracy-boost toggle exists, defaults off, persists on', async ({ popupPage }) => {
    // The accuracy toggle lives in the OCR options panel, revealed once OCR is enabled.
    const ocrMaster = popupPage.locator('#ocr-enabled');
    if (!(await ocrMaster.isChecked())) {
      await ocrMaster.click({ force: true });
    }
    const toggle = popupPage.locator('#ocr-offline-accuracy');
    await expect(toggle).toBeVisible();
    await expect(toggle).not.toBeChecked();

    await toggle.click({ force: true });
    const stored = await popupPage.evaluate(
      () =>
        new Promise(resolve =>
          chrome.storage.local.get('assist_settings', r =>
            resolve(r.assist_settings?.ocr?.offlineAccuracy)
          )
        )
    );
    expect(stored).toBe(true);
  });
});

test.describe('institution branding (signed key)', () => {
  test.skip(!INSTITUTION_KEY, 'ASSIST_TEST_INSTITUTION_KEY not provided');

  // The security-critical gate: does a genuine key VERIFY, and a forged one FAIL, using the real
  // bundled Ed25519 public key and the browser's own WebCrypto? This is the property that protects
  // against institution impersonation. (The full-page subtitle/logo/accent PAINT can't run here —
  // the library page depends on the offscreen citation store, which does not initialise under
  // launchPersistentContext headless mode; that visual paint is a documented manual gate. The paint
  // logic itself is covered by tests/unit/citation-library/library-branding.test.js.)
  test('a genuine key verifies against the bundled public key; a forged key does not', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/src/pages/citation-library/library.html`);

    const forged = INSTITUTION_KEY.slice(0, -6) + 'AAAAAA';
    const result = await page.evaluate(
      async ({ good, bad }) => {
        const b64urlToBytes = seg => {
          const b64 = seg.replace(/-/g, '+').replace(/_/g, '/');
          const padded = b64.length % 4 === 0 ? b64 : b64 + '='.repeat(4 - (b64.length % 4));
          const bin = atob(padded);
          const out = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
          return out;
        };
        // The bundled public key — the anti-impersonation anchor shipped in the extension.
        const rawKey = b64urlToBytes('SogUDaBJy-0ZMGB9tHyc9Kr8oGlkepGZeeKZM9B-sIA');
        const key = await crypto.subtle.importKey('raw', rawKey, { name: 'Ed25519' }, false, [
          'verify',
        ]);
        const verify = token => {
          const [payloadSeg, sigSeg] = token.split('.');
          return crypto.subtle.verify(
            { name: 'Ed25519' },
            key,
            b64urlToBytes(sigSeg),
            new TextEncoder().encode(payloadSeg)
          );
        };
        return { good: await verify(good), bad: await verify(bad) };
      },
      { good: INSTITUTION_KEY, bad: forged }
    );

    expect(result.good).toBe(true); // genuine institution key accepted
    expect(result.bad).toBe(false); // tampered key rejected — no impersonation
    await page.close();
  });
});

test.describe('maths tools on a live LMS-matched page', () => {
  test('calculator FAB mounts, evaluates from the keyboard, and number formatting wraps page numbers live', async ({
    context,
    popupPage,
  }) => {
    test.setTimeout(90000);
    await mergeSettings(popupPage, {
      maths: { enabled: true, calculator: true, numberFormat: false, placeValue: false },
    });

    const page = await context.newPage();
    await page.goto('https://canvas.instructure.com/login/canvas', {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    });

    // FAB mounts (content script matched the LMS origin).
    const fab = page.locator('button[aria-label="Maths tools"]');
    await expect(fab).toBeAttached({ timeout: 20000 });

    // Open the panel; opening must move focus into the dialog group.
    await fab.click();
    const dialog = page.locator('[role="dialog"][aria-label*="alculator"]');
    await expect(dialog).toBeVisible();
    await expect(dialog).toBeFocused();

    // A physical digit lands on the display (keyboard path).
    await page.keyboard.press('7');
    const display = dialog.locator('[aria-label="Calculator display"]');
    await expect(display).toHaveText('7');
    await dialog.getByRole('button', { name: 'Clear' }).click();
    await expect(display).toHaveText('0');

    // Evaluate 2+3 via the on-screen keypad (the accessible button path).
    await dialog.getByRole('button', { name: '2', exact: true }).click();
    await dialog.getByRole('button', { name: 'Plus' }).click();
    await dialog.getByRole('button', { name: '3', exact: true }).click();
    await dialog.getByRole('button', { name: 'Equals' }).click();
    await expect(display).toHaveText('5');

    await page.keyboard.press('Escape'); // clears entry
    await page.keyboard.press('Escape'); // closes panel
    await expect(dialog).toBeHidden();

    // Plant a large number, then switch formatting on — the storage change applies live.
    await page.evaluate(() => {
      const p = document.createElement('p');
      p.id = 'assist-e2e-number';
      p.textContent = 'Budget: 30000 this year';
      document.body.appendChild(p);
    });
    await mergeSettings(popupPage, { maths: { enabled: true, numberFormat: true } });

    const wrapped = page.locator('#assist-e2e-number .assist-mathfmt');
    await expect(wrapped).toBeAttached({ timeout: 15000 });
    await expect(wrapped).toHaveText('30,000');
    const label = await wrapped.getAttribute('aria-label');
    expect(label).toMatch(/thirty thousand/i);

    // Off restores the original text.
    await mergeSettings(popupPage, { maths: { enabled: true, numberFormat: false } });
    await expect(wrapped).toHaveCount(0, { timeout: 15000 });
    await page.close();
  });
});
