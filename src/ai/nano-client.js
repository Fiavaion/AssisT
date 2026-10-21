/**
 * Gemini Nano through Chrome's Prompt API (the global `LanguageModel`).
 *
 * This is Chrome's on-device model, not the Google Gemini REST API (see google-client.js).
 *
 * The Prompt API exists only in window contexts: never in a service worker. Generation therefore
 * runs in the offscreen document, which the service worker forwards GEMINI_LLM_CHECK and
 * GEMINI_LLM_REQUEST to. Checking and generating never start a download. The one call that does,
 * downloadNanoModel(), belongs on the AI setup page inside the student's click, because Chrome
 * only lets create() download a model with a user gesture, and it reports progress as it goes.
 *
 * Every function takes the `LanguageModel` object as its last argument so tests can inject a fake.
 *
 * @module ai/nano-client
 */

/** AssisT prompts and reads English; saying so up front lets Chrome check the model supports it. */
const SESSION_OPTIONS = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};

/** Chrome's availability answers, in the status words the popup and features already read. */
const STATUS = {
  available: { available: true, status: 'ready' },
  downloadable: { available: false, status: 'needs-download' },
  downloading: { available: false, status: 'downloading' },
  unavailable: { available: false, status: 'not-supported' },
};

const NO_API = {
  available: false,
  status: 'not-supported',
  error: 'This browser does not offer Gemini Nano (Chrome built-in AI) here.',
};

/**
 * Whether Gemini Nano can be used now. Never downloads.
 *
 * @param {Object} [api] - the LanguageModel global
 * @returns {Promise<{available: boolean, status: string, error?: string}>} never rejects
 */
export async function checkNanoAvailability(api = globalThis.LanguageModel) {
  if (typeof api?.availability !== 'function') {
    return { ...NO_API };
  }
  try {
    const value = await api.availability(SESSION_OPTIONS);
    return { ...(STATUS[value] || STATUS.unavailable) };
  } catch (error) {
    return { available: false, status: 'error', error: error?.message || String(error) };
  }
}

/**
 * Sampling options the caller asked for, held inside the limits this Chrome reports. Chrome takes
 * temperature and topK together or not at all, so without a temperature both are left to Chrome.
 */
async function samplingOptions(api, { temperature, topK }) {
  if (typeof temperature !== 'number' || typeof api.params !== 'function') {
    return {};
  }
  try {
    const limits = await api.params();
    return {
      temperature: Math.min(temperature, limits.maxTemperature),
      topK: Math.min(typeof topK === 'number' ? topK : limits.defaultTopK, limits.maxTopK),
    };
  } catch {
    return {};
  }
}

/**
 * Generate text with Gemini Nano. Refuses, rather than downloading, when the model is not on the
 * device yet.
 *
 * @param {string} prompt
 * @param {{temperature?: number, topK?: number}} [options]
 * @param {Object} [api] - the LanguageModel global
 * @returns {Promise<string>}
 */
export async function generateText(prompt, options = {}, api = globalThis.LanguageModel) {
  const availability = await checkNanoAvailability(api);
  if (!availability.available) {
    if (availability.status === 'needs-download' || availability.status === 'downloading') {
      throw new Error(
        'Gemini Nano is not on this device yet. Open AI setup and choose Download Gemini Nano.'
      );
    }
    throw new Error(availability.error || 'Gemini Nano is not available on this device.');
  }

  const session = await api.create({
    ...SESSION_OPTIONS,
    ...(await samplingOptions(api, options)),
  });
  try {
    return await session.prompt(prompt);
  } finally {
    session.destroy();
  }
}

/**
 * Download Gemini Nano, reporting progress. Call it straight from the student's click: create() is
 * called before anything is awaited, because Chrome only lets it download with a user gesture.
 *
 * @param {(fraction: number) => void} onProgress - 0 to 1 as the download goes
 * @param {Object} [api] - the LanguageModel global
 * @returns {Promise<{available: boolean, status: string, error?: string}>} never rejects
 */
export async function downloadNanoModel(onProgress, api = globalThis.LanguageModel) {
  if (typeof api?.create !== 'function') {
    return { ...NO_API };
  }
  try {
    const session = await api.create({
      ...SESSION_OPTIONS,
      monitor(monitor) {
        monitor.addEventListener('downloadprogress', event => onProgress(event.loaded));
      },
    });
    session.destroy();
    onProgress(1);
    return { ...STATUS.available };
  } catch (error) {
    return { available: false, status: 'error', error: error?.message || String(error) };
  }
}
