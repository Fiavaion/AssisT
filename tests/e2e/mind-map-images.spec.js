/**
 * Pictures on mind map nodes, in the built extension (ADR 0015).
 *
 * jsdom has no image decoder, no canvas and no CSP, so the unit suite fakes all three at their
 * boundaries. This spec is where they are real: Chrome decodes and re-encodes the file, the page's
 * content security policy decides what an image may load from, and Dexie keeps the picture across
 * a reload. Everything a student does here is done from the keyboard, because the outline and the
 * Details panel are the editor and drop is only the mouse's convenience.
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { test, expect } from './extension-fixture.js';

const EDITOR = id => `chrome-extension://${id}/src/pages/mind-map/mindmap.html`;

/** The picture, the downloads and the import land here and are removed again; overridable for CI. */
const SCRATCH =
  process.env.ASSIST_E2E_SCRATCH || path.join(os.tmpdir(), 'assist-mind-map-images-e2e');

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

test.beforeAll(async () => {
  await mkdir(SCRATCH, { recursive: true });
});

test.afterAll(async () => {
  await rm(SCRATCH, { recursive: true, force: true });
});

/**
 * A real PNG, drawn by Chrome itself, so the file the student picks is one any decoder opens.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string>} the path of the file written.
 */
async function writeSmallPng(page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 40;
    canvas.height = 30;
    const context = canvas.getContext('2d');
    context.fillStyle = '#c0392b';
    context.fillRect(0, 0, 40, 30);
    context.fillStyle = '#ffffff';
    context.fillRect(10, 10, 20, 10);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const file = path.join(SCRATCH, 'red-square.png');
  await writeFile(file, Buffer.from(base64, 'base64'));
  return file;
}

/** Every console error and uncaught exception, with CSP refusals among them. */
function watchErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  page.on('pageerror', error => errors.push(String(error)));
  return errors;
}

const canvasPicture = page => page.locator('[data-testid="canvas-svg"] image.mm-node__picture');
const outlinePicture = page => page.locator('[role="tree"] .assist-mm-row__picture');
const rootRow = page => page.locator('[role="tree"] [role="treeitem"]').first();

/** Open a File menu export by its label, from the keyboard, and hand back the download. */
async function exportFrom(page, label) {
  const fileButton = page.getByTestId('file-button');
  await fileButton.focus();
  await page.keyboard.press('ArrowDown');
  const item = page.getByRole('menuitem', { name: label });
  for (let step = 0; step < 15; step += 1) {
    if (await item.evaluate(element => element === document.activeElement)) {
      break;
    }
    await page.keyboard.press('ArrowDown');
  }
  await expect(item, `the keyboard should reach the "${label}" item`).toBeFocused();
  const download = page.waitForEvent('download', { timeout: 15000 });
  await page.keyboard.press('Enter');
  return download;
}

test('a picture is added, described, undone, kept, exported and removed from the keyboard', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  const errors = watchErrors(page);
  await page.goto(EDITOR(extensionId));
  await page.getByRole('button', { name: 'New map', exact: true }).click();
  await page.locator('#assist-mm-new-input').fill('Picture map');
  await page.locator('#assist-mm-template-blank').check();
  await page.getByRole('button', { name: 'Create map' }).click();
  await expect(rootRow(page)).toBeVisible({ timeout: 15000 });

  const pngPath = await writeSmallPng(page);

  // ---- add, through the native picker, from the keyboard -------------------------------------
  const addButton = page.getByRole('button', { name: 'Add picture' });
  await addButton.focus();
  const chooser = page.waitForEvent('filechooser', { timeout: 10000 });
  await page.keyboard.press('Enter');
  await (await chooser).setFiles(pngPath);

  const description = page.getByLabel('Picture description');
  await expect(description, 'after an add the keyboard should be in the description').toBeFocused({
    timeout: 10000,
  });
  await expect(canvasPicture(page), 'the canvas should draw the picture').toHaveCount(1);
  const href = await canvasPicture(page).getAttribute('href');
  expect(href, 'the stored picture should be a re-encoded data URL').toMatch(
    /^data:image\/(png|webp|jpeg);base64,/
  );
  await expect(outlinePicture(page)).toHaveAttribute('alt', 'Picture, no description');
  await expect(page.getByRole('button', { name: 'Change picture' })).toBeVisible();

  // ---- describe it, then go back to the node ---------------------------------------------------
  await page.keyboard.type('A red square');
  await page.keyboard.press('Escape');
  await expect(rootRow(page), 'Escape should put the keyboard back on the node').toBeFocused();
  await expect(outlinePicture(page)).toHaveAttribute('alt', 'Picture: A red square');

  // ---- undo and redo, each announced -------------------------------------------------------------
  const live = page.locator('#assist-mm-live');
  await page.keyboard.press('Control+z');
  await expect(live).toHaveText('Undone');
  await expect(outlinePicture(page), 'one undo should take the description back').toHaveAttribute(
    'alt',
    'Picture, no description'
  );
  await page.keyboard.press('Control+z');
  await expect(outlinePicture(page), 'a second undo should take the picture off').toHaveCount(0);
  await expect(canvasPicture(page)).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await page.keyboard.press('Control+y');
  await expect(live).toHaveText('Redone');
  await expect(outlinePicture(page), 'two redos should bring both back').toHaveAttribute(
    'alt',
    'Picture: A red square'
  );

  // ---- it survives a reload ------------------------------------------------------------------------
  // The autosave waits 600 ms after the last change, then the status reads "Saved" again. Waiting
  // past that quiet time first means a "Saved" left over from before the redo cannot pass for it.
  await page.waitForTimeout(1500);
  await expect(page.locator('#assist-mm-status')).toHaveText(/^Saved /, { timeout: 15000 });
  await page.reload();
  await expect(outlinePicture(page), 'the picture should be stored with the map').toHaveAttribute(
    'alt',
    'Picture: A red square',
    { timeout: 15000 }
  );
  await expect(canvasPicture(page)).toHaveCount(1);
  expect(await canvasPicture(page).getAttribute('href')).toBe(href);

  // ---- JSON out and back in ----------------------------------------------------------------------
  const jsonDownload = await exportFrom(page, 'JSON (.json)');
  const jsonPath = path.join(SCRATCH, 'picture-map.json');
  await jsonDownload.saveAs(jsonPath);
  const exported = JSON.parse(await readFile(jsonPath, 'utf8'));
  const pictured = Object.values(exported.nodes).filter(node => node.image);
  expect(pictured, 'the JSON export should keep the one picture').toHaveLength(1);
  expect(pictured[0].image.alt).toBe('A red square');
  expect(pictured[0].image.src).toBe(href);

  // ---- PNG, with the picture in it, and no CSP refusal ------------------------------------------
  const pngDownload = await exportFrom(page, 'PNG (.png)');
  const pngOut = path.join(SCRATCH, 'picture-map.png');
  await pngDownload.saveAs(pngOut);
  const bytes = [...(await readFile(pngOut)).subarray(0, 8)];
  expect(bytes, 'the PNG export should be a PNG file').toEqual(PNG_SIGNATURE);
  const refusals = errors.filter(text => /Content Security Policy|could not be/i.test(text));
  expect(refusals, 'the PNG export should load nothing the page CSP refuses').toEqual([]);

  // ---- the JSON comes back as a map of its own, picture and all ---------------------------------
  await page.getByTestId('file-import').setInputFiles(jsonPath);
  await expect(page.locator('#assist-mm-title-input')).toHaveValue('Picture map', {
    timeout: 15000,
  });
  await expect(outlinePicture(page), 'the re-imported map should hold the picture').toHaveAttribute(
    'alt',
    'Picture: A red square',
    { timeout: 15000 }
  );

  // ---- remove it, from the keyboard; the keyboard stays on the node -------------------------------
  const removeButton = page.getByRole('button', { name: 'Remove picture' });
  await removeButton.focus();
  await page.keyboard.press('Enter');
  await expect(outlinePicture(page), 'Remove should take the picture off').toHaveCount(0);
  await expect(canvasPicture(page)).toHaveCount(0);
  await expect(live).toHaveText(/^Picture removed from '.+'\.$/);
  await expect(rootRow(page), 'after Remove the keyboard should be on the node').toBeFocused();

  expect(
    errors.filter(text => /Content Security Policy/i.test(text)),
    'no part of this should be refused by the page CSP'
  ).toEqual([]);
  await page.close();
});

test('an SVG dropped on a node is refused in words, and the map is unchanged', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(EDITOR(extensionId));
  await page.getByRole('button', { name: 'New map', exact: true }).click();
  await page.locator('#assist-mm-new-input').fill('Drop check');
  await page.locator('#assist-mm-template-blank').check();
  await page.getByRole('button', { name: 'Create map' }).click();
  await expect(rootRow(page)).toBeVisible({ timeout: 15000 });

  // A real DataTransfer carrying a real File, dispatched on the outline row the way Chrome does.
  await rootRow(page).evaluate(row => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'x.svg', {
        type: 'image/svg+xml',
      })
    );
    const text = row.querySelector('.assist-mm-row__text');
    for (const type of ['dragenter', 'dragover', 'drop']) {
      text.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer })
      );
    }
  });

  await expect(page.locator('#assist-mm-toast')).toHaveText(
    'Problem: That kind of file cannot go on a node. Use a PNG, JPEG or WebP picture.'
  );
  await expect(outlinePicture(page)).toHaveCount(0);
  await page.close();
});
