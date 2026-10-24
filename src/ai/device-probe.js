/**
 * What on-device AI this browser context offers, found without downloading anything.
 *
 * Chrome's built-in AI is a set of globals (LanguageModel, Summarizer, Translator,
 * LanguageDetector), each with an availability() that answers 'available', 'downloadable',
 * 'downloading' or 'unavailable'. Which extension contexts expose them is not documented, so the
 * same probe runs on an extension page and in the offscreen document and the two are compared.
 * None of them exist in a service worker.
 *
 * The probe only ever asks: it never calls create() or install(), which would start a download,
 * and never creates a WebGPU device. Every check feature-detects, has a time limit, and answers
 * with a value, so the probe as a whole cannot throw.
 *
 * @module ai/device-probe
 */

/**
 * Device memory, in GB, from which browser models (WebLLM) are offered. The smallest model
 * AssisT offers needs about 2.3 GB of GPU memory; the device-tier probe and the AI setup
 * recommendation both read this so they cannot disagree.
 */
export const WEBLLM_MIN_MEMORY_GB = 4;

/** Translation pairs worth knowing about for Irish students: English to Irish, French, Spanish. */
const TRANSLATION_TARGETS = ['ga', 'fr', 'es'];

/** On-device speech recognition languages: Irish, British and US English, and Irish. */
const SPEECH_LANGS = ['en-IE', 'en-GB', 'en-US', 'ga-IE'];

const MB = 2 ** 20;

/** Answers that mean Gemini Nano can be used, now or after a download. */
const NANO_USABLE = new Set(['available', 'downloadable', 'downloading']);

const errorValue = err => `error: ${err?.name || 'Error'}`;

/**
 * Run one check, holding it to a time limit and turning any throw into a value.
 * @param {() => Promise<*>} check
 * @param {number} timeoutMs
 * @param {(err: unknown) => *} onError - the value to report when the check throws
 */
async function guarded(check, timeoutMs, onError = errorValue) {
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });
  try {
    return await Promise.race([Promise.resolve().then(check), timeout]);
  } catch (err) {
    return onError(err);
  } finally {
    clearTimeout(timer);
  }
}

/** availability() of a built-in AI global, or 'no-api' when the global is not there. */
async function apiAvailability(api, options) {
  if (!api || typeof api.availability !== 'function') {
    return 'no-api';
  }
  return options === undefined ? api.availability() : api.availability(options);
}

async function webgpuAdapter(nav) {
  if (!nav?.gpu || typeof nav.gpu.requestAdapter !== 'function') {
    return { adapter: false, reason: 'no-api' };
  }
  // A laptop with two GPUs would run a model on the separate card, so ask for that one.
  const adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) {
    return { adapter: false, reason: 'no-adapter' };
  }
  const info = adapter.info || {};
  return {
    adapter: true,
    vendor: info.vendor || '',
    architecture: info.architecture || '',
    description: info.description || '',
    isFallbackAdapter: Boolean(info.isFallbackAdapter ?? adapter.isFallbackAdapter),
    maxBufferSize: adapter.limits?.maxBufferSize ?? null,
  };
}

async function storageEstimate(nav) {
  if (typeof nav?.storage?.estimate !== 'function') {
    return null;
  }
  const { quota, usage } = await nav.storage.estimate();
  return { quotaMB: Math.round((quota || 0) / MB), usageMB: Math.round((usage || 0) / MB) };
}

const numberOrNull = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/**
 * Probe this context.
 *
 * @param {Object} [options]
 * @param {string} [options.context] - a label for where the probe ran, e.g. 'offscreen'
 * @param {Object} [options.scope] - where to find the APIs; globalThis unless a test injects fakes
 * @param {number} [options.timeoutMs] - the most any single check may take
 * @returns {Promise<Object>} the probe result; never rejects
 */
export async function probeDevice({
  context = 'unknown',
  scope = globalThis,
  timeoutMs = 5000,
} = {}) {
  // A global whose very access throws is an error worth seeing, not a missing API.
  const global = name => {
    try {
      return { api: scope[name] };
    } catch (err) {
      return { failed: errorValue(err) };
    }
  };
  const read = name => global(name).api;
  const nav = read('navigator');
  const navRead = name => {
    try {
      return nav?.[name];
    } catch {
      return undefined;
    }
  };
  const ask = (api, options) => guarded(() => apiAvailability(api, options), timeoutMs);
  const askGlobal = (name, options) => {
    const found = global(name);
    return found.failed ? found.failed : ask(found.api, options);
  };

  const Translator = global('Translator');
  const recognition = read('SpeechRecognition') || read('webkitSpeechRecognition');
  const askSpeech = lang =>
    guarded(
      () =>
        typeof recognition?.available === 'function'
          ? recognition.available({ langs: [lang], processLocally: true })
          : 'no-api',
      timeoutMs
    );

  const [languageModel, summarizer, languageDetector, translations, speech, webgpu, storage] =
    await Promise.all([
      askGlobal('LanguageModel'),
      askGlobal('Summarizer'),
      askGlobal('LanguageDetector'),
      Promise.all(
        TRANSLATION_TARGETS.map(target =>
          Translator.failed
            ? Translator.failed
            : ask(Translator.api, { sourceLanguage: 'en', targetLanguage: target })
        )
      ),
      Promise.all(SPEECH_LANGS.map(askSpeech)),
      guarded(
        () => webgpuAdapter(nav),
        timeoutMs,
        err => ({
          adapter: false,
          reason: errorValue(err),
        })
      ),
      guarded(
        () => storageEstimate(nav),
        timeoutMs,
        () => null
      ),
    ]);

  const userAgent = navRead('userAgent');
  const chromeMatch = typeof userAgent === 'string' ? userAgent.match(/Chrome\/(\d+)/) : null;

  return {
    context,
    chromeVersion: chromeMatch ? Number(chromeMatch[1]) : null,
    languageModel,
    summarizer,
    languageDetector,
    translator: Object.fromEntries(
      TRANSLATION_TARGETS.map((target, i) => [`en-${target}`, translations[i]])
    ),
    speech: Object.fromEntries(SPEECH_LANGS.map((lang, i) => [lang, speech[i]])),
    webgpu: webgpu === 'timeout' ? { adapter: false, reason: 'timeout' } : webgpu,
    deviceMemory: numberOrNull(navRead('deviceMemory')),
    hardwareConcurrency: numberOrNull(navRead('hardwareConcurrency')),
    storage: storage === 'timeout' ? null : storage,
  };
}

/**
 * The on-device AI tier a probe puts this device in.
 *
 *   0 — no usable on-device AI (most Chromebooks): AI comes from the cloud or a school server.
 *   1 — Chrome's built-in AI: Gemini Nano is ready or can be downloaded.
 *   2 — a real WebGPU adapter and WEBLLM_MIN_MEMORY_GB or more of memory: browser models (WebLLM)
 *       can run.
 *   3 — Ollama answers on this computer.
 *
 * Chrome caps navigator.deviceMemory at 8, so 8 means "8 GB or more". A software (fallback)
 * adapter is not a GPU.
 *
 * @param {Object} [probe] - a probeDevice() result
 * @param {{ollamaAvailable?: boolean}} [inputs] - Ollama reachability, from the existing check
 * @returns {0|1|2|3}
 */
export function deviceTier(probe, { ollamaAvailable = false } = {}) {
  if (ollamaAvailable) {
    return 3;
  }
  const gpu = probe?.webgpu;
  if (gpu?.adapter && !gpu.isFallbackAdapter && (probe.deviceMemory ?? 0) >= WEBLLM_MIN_MEMORY_GB) {
    return 2;
  }
  if (NANO_USABLE.has(probe?.languageModel)) {
    return 1;
  }
  return 0;
}
