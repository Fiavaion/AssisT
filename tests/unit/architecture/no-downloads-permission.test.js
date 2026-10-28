/**
 * The `downloads` permission is not in the manifest (FERPA least privilege), so any call to
 * `chrome.downloads` throws "Cannot read properties of undefined" the moment a student presses the
 * button. The annotation export did exactly that in 1.0.0. Files are handed over through
 * src/utils/download-file.js instead (a Blob and an `<a download>`), which needs no permission.
 *
 * Two halves, so neither can drift alone: the manifest does not ask for the permission, and nothing
 * in src uses the API.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../../..');

/** @param {string} dir @returns {string[]} every .js file under dir */
function scripts(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...scripts(full));
    } else if (entry.name.endsWith('.js')) {
      found.push(full);
    }
  }
  return found;
}

describe('the downloads permission', () => {
  test('is not requested, required or optional', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    expect(manifest.permissions || []).not.toContain('downloads');
    expect(manifest.optional_permissions || []).not.toContain('downloads');
  });

  test('is not used: nothing in src calls chrome.downloads', () => {
    const users = scripts(path.join(ROOT, 'src'))
      .filter(file => /\bchrome\.downloads\b/.test(fs.readFileSync(file, 'utf8')))
      .map(file => path.relative(ROOT, file));
    expect(users).toEqual([]);
  });
});
