/**
 * Every Tesseract worker is created with the extension's own files (ADR 0008).
 *
 * `createWorker` with no paths runs code fetched from cdn.jsdelivr.net, which the Chrome Web Store
 * rejects, and nothing at run time would say so: the CDN answers and OCR works. So every call site
 * in src/ must pass the options built by `ocrWorkerOptions`, whose paths the OCR unit suite pins to
 * chrome.runtime.getURL. A second call site written without them fails here.
 */

const fs = require('fs');
const path = require('path');

const SRC = path.resolve(__dirname, '../../../src');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (/\.(js|mjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** The text of each `createWorker(...)` call's argument list, matched to its closing paren. */
function createWorkerCalls(code) {
  const calls = [];
  const pattern = /\bcreateWorker\s*\(/g;
  while (pattern.exec(code) !== null) {
    let depth = 1;
    let i = pattern.lastIndex;
    while (i < code.length && depth > 0) {
      if (code[i] === '(') {
        depth++;
      } else if (code[i] === ')') {
        depth--;
      }
      i++;
    }
    calls.push(code.slice(pattern.lastIndex, i - 1));
  }
  return calls;
}

const callSites = walk(SRC).flatMap(file =>
  createWorkerCalls(fs.readFileSync(file, 'utf8')).map(args => ({
    file: path.relative(SRC, file).replace(/\\/g, '/'),
    args,
  }))
);

describe('Tesseract workers run only packaged code', () => {
  it('the scan finds the OCR call site, so the gate is not passing on nothing', () => {
    expect(callSites.map(site => site.file)).toContain('features/ocr/ocr.js');
  });

  it('every createWorker call is given the packaged paths', () => {
    const offenders = callSites
      .filter(site => !/\bocrWorkerOptions\s*\(/.test(site.args))
      .map(site => site.file);
    expect(offenders).toEqual([]);
  });

  it('no source file names the CDN tesseract.js falls back to', () => {
    const offenders = walk(SRC)
      .filter(file => fs.readFileSync(file, 'utf8').includes('cdn.jsdelivr.net'))
      .map(file => path.relative(SRC, file).replace(/\\/g, '/'));
    expect(offenders).toEqual([]);
  });
});
