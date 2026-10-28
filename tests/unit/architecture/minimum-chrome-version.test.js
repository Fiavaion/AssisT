/**
 * The Chrome floor is promised in public ("Chrome 109 or later") and enforced by the manifest, so
 * the two must not drift. 109 is the first Chrome with `chrome.offscreen`, which the OCR and
 * on-device AI engines run in; nothing else AssisT needs to start is newer than 105, and every API
 * above 109 (getContexts 116, PDF.js's Promise.withResolvers 119, openPopup 127, Ed25519 137) has a
 * fallback or fails closed.
 *
 * Raising the floor shuts students out of the whole extension, so it takes an owner decision, a
 * change to the website copy and a change to this test together.
 */

const fs = require('fs');
const path = require('path');

const manifest = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../manifest.json'), 'utf8')
);

describe('minimum_chrome_version', () => {
  test('is set, to the 109 the product promises', () => {
    expect(manifest.minimum_chrome_version).toBe('109');
  });

  test('is not below the offscreen API the extension requests', () => {
    expect(manifest.permissions).toContain('offscreen');
    expect(Number(manifest.minimum_chrome_version)).toBeGreaterThanOrEqual(109);
  });
});
