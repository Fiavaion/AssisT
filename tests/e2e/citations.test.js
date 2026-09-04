/**
 * The citation library, from a cold start.
 *
 * On a fresh profile the offscreen document that owns the citation database does not exist yet.
 * The library's first requests create it, and they must survive the gap between the document
 * existing and its listener being bound. Before the ready handshake, a fresh install saw
 * "Sorry — the citation library could not load" every time.
 */

import { test, expect } from './extension-fixture.js';

const LIBRARY = extensionId => `chrome-extension://${extensionId}/src/pages/citation-library/library.html`;

test.describe('citation library', () => {
  test('opens on a fresh profile and shows the empty library, not the failure notice', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => {
      if (m.type() === 'error') {
        errors.push(m.text());
      }
    });

    await page.goto(LIBRARY(extensionId));

    await expect(page.getByRole('button', { name: /new collection/i })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('could not load')).toHaveCount(0);
    expect(errors.filter(e => /Receiving end|failed to start/.test(e))).toEqual([]);
  });

  test('a second tab on the same library also loads', async ({ context, extensionId }) => {
    const first = await context.newPage();
    await first.goto(LIBRARY(extensionId));
    await expect(first.getByRole('button', { name: /new collection/i })).toBeVisible({ timeout: 15000 });

    const second = await context.newPage();
    await second.goto(LIBRARY(extensionId));
    await expect(second.getByRole('button', { name: /new collection/i })).toBeVisible({ timeout: 15000 });
  });
});
