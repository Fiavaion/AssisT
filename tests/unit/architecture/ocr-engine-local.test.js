/**
 * Every Tesseract worker is created with the extension's own files (ADR 0008).
 *
 * `createWorker` with no paths runs code fetched from cdn.jsdelivr.net, which the Chrome Web Store
 * rejects, and nothing at run time would say so: the CDN answers and OCR works. So every call site
 * in src/ must pass the options built by `ocrWorkerOptions`, whose paths the OCR unit suite pins to
 * chrome.runtime.getURL. A second call site written without them fails here, and so does
 * tesseract.js's one-shot `recognize`, which builds a worker with its default CDN paths.
 */

const { callSites, sourceFiles } = require('./call-sites.js');

const workers = callSites(/\bcreateWorker\s*\(/);

describe('Tesseract workers run only packaged code', () => {
  it('the scan finds the OCR call site, so the gate is not passing on nothing', () => {
    expect(workers.map(site => site.file)).toContain('features/ocr/ocr.js');
  });

  it('every createWorker call is given the packaged paths', () => {
    const offenders = workers
      .filter(site => !/\bocrWorkerOptions\s*\(/.test(site.args))
      .map(site => site.file);
    expect(offenders).toEqual([]);
  });

  it('nothing uses the one-shot recognize, which makes a worker with CDN paths', () => {
    const offenders = sourceFiles()
      .filter(
        ({ code }) =>
          /\bTesseract\s*\.\s*recognize\s*\(/.test(code) ||
          /import\s*\{[^}]*\brecognize\b[^}]*\}\s*from\s*['"]tesseract\.js['"]/.test(code)
      )
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });

  // That no file but the worker's request module names cdn.jsdelivr.net is held by
  // third-party-hosts.test.js, with the other outside services.
});
