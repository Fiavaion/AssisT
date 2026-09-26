/**
 * A panel fixed to a side of the page must fit a 320px screen (WCAG 2.2 SC 1.4.10).
 *
 * For a fixed box, 100vw includes the page's vertical scrollbar, while right: 20px is measured from
 * inside it. The citation analyser capped itself at calc(100vw - 32px) and still started 3px off the
 * left edge of a 320px screen in Chrome; its padding, outside a content-box cap, made it worse.
 * 100% of a fixed box is the viewport without the scrollbar, and border-box keeps padding and border
 * inside the cap.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../../../src');

/** Rail-anchored components size against their own rail, not the page edge; see each file. */
const EXCEPTIONS = new Set([
  'features/companion/chip-dock.js',
  'features/maths/math-calculator.js',
]);

function sourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      sourceFiles(full, out);
    } else if (/\.(js|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test('no side-anchored panel caps its width with 100vw', () => {
  const offenders = sourceFiles(ROOT)
    .map(file => path.relative(ROOT, file).split(path.sep).join('/'))
    .filter(rel => !EXCEPTIONS.has(rel))
    .filter(rel => /max-width:\s*calc\(100vw/.test(fs.readFileSync(path.join(ROOT, rel), 'utf8')));
  expect(offenders).toEqual([]);
});
