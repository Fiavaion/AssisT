/**
 * Where the text-recognition engine lives inside the extension (ADR 0008).
 *
 * tesseract.js fetches its worker, its WebAssembly core and its language model from a CDN unless
 * told otherwise, and the store forbids running fetched code. Every worker is therefore created with
 * these options, which point at copies the build ships under their node_modules paths and
 * web_accessible_resources exposes to the page the worker runs in.
 *
 * @module features/ocr/ocr-engine-files
 */

const WORKER_FILE = 'node_modules/tesseract.js/dist/worker.min.js';
const CORE_DIR = 'node_modules/tesseract.js-core';

/**
 * The cores tesseract.js picks between for an LSTM-only worker: SIMD where the processor has it.
 * The legacy-engine cores are never loaded and are not shipped.
 */
const CORE_FILES = ['tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'];

/** Languages whose model ships in the package. Others need a consented route first (ADR 0008). */
export const OCR_LANGUAGES = ['eng'];

/** The directory holding a language's LSTM model, as tesseract.js names the file inside it. */
function languageDir(lang) {
  return `node_modules/@tesseract.js-data/${lang}/4.0.0_best_int`;
}

/** Every file the engine can load, relative to the extension root. */
export const OCR_ENGINE_FILES = [
  WORKER_FILE,
  ...CORE_FILES.map(file => `${CORE_DIR}/${file}`),
  ...OCR_LANGUAGES.map(lang => `${languageDir(lang)}/${lang}.traineddata.gz`),
];

/**
 * The language a worker is created for: the one asked for when its model ships, English otherwise.
 * A choice saved by an earlier version, which offered more languages, would otherwise be fetched.
 *
 * @param {string} lang - Tesseract language code
 * @returns {string}
 */
export function packagedLanguage(lang) {
  return OCR_LANGUAGES.includes(lang) ? lang : 'eng';
}

/**
 * createWorker options that keep every file the worker loads inside the extension.
 *
 * `corePath` is the directory, not a file, so tesseract.js still chooses the SIMD core or not.
 * Caching is off: the model is already on disk, and the cache is the visited site's IndexedDB.
 *
 * @param {string} lang - a language from OCR_LANGUAGES
 * @returns {{workerPath: string, corePath: string, langPath: string, cacheMethod: string}}
 */
export function ocrWorkerOptions(lang) {
  return {
    workerPath: chrome.runtime.getURL(WORKER_FILE),
    corePath: chrome.runtime.getURL(CORE_DIR),
    langPath: chrome.runtime.getURL(languageDir(lang)),
    cacheMethod: 'none',
  };
}
