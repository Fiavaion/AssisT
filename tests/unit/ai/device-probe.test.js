/**
 * The device probe reports what on-device AI a browser context offers, without downloading anything.
 *
 * It runs on an extension page and in the offscreen document, where which of Chrome's built-in AI
 * globals exist is not documented, so every check feature-detects, answers with a value instead of
 * throwing, and never calls create() or install(). Every API here is injected as a fake.
 */

import { probeDevice, deviceTier, WEBLLM_MIN_MEMORY_GB } from '../../../src/ai/device-probe.js';

/** A built-in AI global whose availability() answers with `value`, and whose create() must not run. */
function aiGlobal(value) {
  return {
    availability: jest.fn(() => Promise.resolve(value)),
    create: jest.fn(() => {
      throw new Error('the probe must never create a session');
    }),
  };
}

const AVAILABILITY_VALUES = ['available', 'downloadable', 'downloading', 'unavailable'];

function scopeWith(overrides = {}) {
  return {
    navigator: { userAgent: 'Mozilla/5.0 Chrome/155.0.0.0 Safari/537.36' },
    ...overrides,
  };
}

describe('probeDevice — built-in AI availability', () => {
  test.each(AVAILABILITY_VALUES)('reports %s for every built-in AI API as given', async value => {
    const scope = scopeWith({
      LanguageModel: aiGlobal(value),
      Summarizer: aiGlobal(value),
      Translator: aiGlobal(value),
      LanguageDetector: aiGlobal(value),
    });
    const probe = await probeDevice({ scope });
    expect(probe.languageModel).toBe(value);
    expect(probe.summarizer).toBe(value);
    expect(probe.languageDetector).toBe(value);
    expect(probe.translator).toEqual({ 'en-ga': value, 'en-fr': value, 'en-es': value });
    for (const api of ['LanguageModel', 'Summarizer', 'Translator', 'LanguageDetector']) {
      expect(scope[api].create).not.toHaveBeenCalled();
    }
  });

  test('every API absent reads as no-api, not an error', async () => {
    const probe = await probeDevice({ scope: scopeWith() });
    expect(probe.languageModel).toBe('no-api');
    expect(probe.summarizer).toBe('no-api');
    expect(probe.languageDetector).toBe('no-api');
    expect(probe.translator).toEqual({ 'en-ga': 'no-api', 'en-fr': 'no-api', 'en-es': 'no-api' });
  });

  test('asks the translator about each language pair', async () => {
    const Translator = aiGlobal('available');
    await probeDevice({ scope: scopeWith({ Translator }) });
    expect(Translator.availability).toHaveBeenCalledWith({
      sourceLanguage: 'en',
      targetLanguage: 'ga',
    });
    expect(Translator.availability).toHaveBeenCalledWith({
      sourceLanguage: 'en',
      targetLanguage: 'fr',
    });
    expect(Translator.availability).toHaveBeenCalledWith({
      sourceLanguage: 'en',
      targetLanguage: 'es',
    });
  });

  test('an availability() that throws or rejects is recorded with the error name', async () => {
    const LanguageModel = {
      availability: () => {
        throw new DOMException('no', 'NotSupportedError');
      },
    };
    const Summarizer = { availability: () => Promise.reject(new TypeError('bad')) };
    const probe = await probeDevice({ scope: scopeWith({ LanguageModel, Summarizer }) });
    expect(probe.languageModel).toBe('error: NotSupportedError');
    expect(probe.summarizer).toBe('error: TypeError');
  });

  test('an availability() that never answers times out instead of hanging the probe', async () => {
    const LanguageModel = { availability: () => new Promise(() => {}) };
    const probe = await probeDevice({ scope: scopeWith({ LanguageModel }), timeoutMs: 10 });
    expect(probe.languageModel).toBe('timeout');
  });

  test('a global that is not an API object reads as no-api', async () => {
    const probe = await probeDevice({ scope: scopeWith({ LanguageModel: {}, Summarizer: 42 }) });
    expect(probe.languageModel).toBe('no-api');
    expect(probe.summarizer).toBe('no-api');
  });
});

describe('probeDevice — on-device speech recognition', () => {
  test.each(AVAILABILITY_VALUES)('reports %s for each language', async value => {
    const SpeechRecognition = { available: jest.fn(() => Promise.resolve(value)) };
    const probe = await probeDevice({ scope: scopeWith({ SpeechRecognition }) });
    expect(probe.speech).toEqual({
      'en-IE': value,
      'en-GB': value,
      'en-US': value,
      'ga-IE': value,
    });
    expect(SpeechRecognition.available).toHaveBeenCalledWith({
      langs: ['ga-IE'],
      processLocally: true,
    });
  });

  test('uses the prefixed constructor when only that exists', async () => {
    const webkitSpeechRecognition = { available: () => Promise.resolve('downloadable') };
    const probe = await probeDevice({ scope: scopeWith({ webkitSpeechRecognition }) });
    expect(probe.speech['en-IE']).toBe('downloadable');
  });

  test('speech recognition without available() reads as no-api', async () => {
    const probe = await probeDevice({ scope: scopeWith({ SpeechRecognition: function SR() {} }) });
    expect(probe.speech).toEqual({
      'en-IE': 'no-api',
      'en-GB': 'no-api',
      'en-US': 'no-api',
      'ga-IE': 'no-api',
    });
  });

  test('never calls install()', async () => {
    const SpeechRecognition = {
      available: () => Promise.resolve('downloadable'),
      install: jest.fn(),
    };
    await probeDevice({ scope: scopeWith({ SpeechRecognition }) });
    expect(SpeechRecognition.install).not.toHaveBeenCalled();
  });
});

describe('probeDevice — WebGPU and hardware', () => {
  test('reports the adapter without creating a device', async () => {
    const adapter = {
      info: {
        vendor: 'intel',
        architecture: 'gen-12lp',
        description: '',
        isFallbackAdapter: false,
      },
      limits: { maxBufferSize: 2 ** 31 },
      requestDevice: jest.fn(),
    };
    const gpu = { requestAdapter: jest.fn(() => Promise.resolve(adapter)) };
    const probe = await probeDevice({
      scope: scopeWith({ navigator: { gpu, deviceMemory: 8, hardwareConcurrency: 12 } }),
    });
    expect(probe.webgpu).toEqual({
      adapter: true,
      vendor: 'intel',
      architecture: 'gen-12lp',
      description: '',
      isFallbackAdapter: false,
      maxBufferSize: 2 ** 31,
    });
    expect(adapter.requestDevice).not.toHaveBeenCalled();
    expect(probe.deviceMemory).toBe(8);
    expect(probe.hardwareConcurrency).toBe(12);
  });

  test('no navigator.gpu, no adapter, and a throwing requestAdapter each say why', async () => {
    const none = await probeDevice({ scope: scopeWith({ navigator: {} }) });
    expect(none.webgpu).toEqual({ adapter: false, reason: 'no-api' });

    const nullAdapter = await probeDevice({
      scope: scopeWith({ navigator: { gpu: { requestAdapter: () => Promise.resolve(null) } } }),
    });
    expect(nullAdapter.webgpu).toEqual({ adapter: false, reason: 'no-adapter' });

    const throwing = await probeDevice({
      scope: scopeWith({
        navigator: {
          gpu: {
            requestAdapter: () => {
              throw new Error('boom');
            },
          },
        },
      }),
    });
    expect(throwing.webgpu).toEqual({ adapter: false, reason: 'error: Error' });
  });

  test('reports the storage estimate in megabytes', async () => {
    const storage = { estimate: () => Promise.resolve({ quota: 50 * 2 ** 20, usage: 2 ** 20 }) };
    const probe = await probeDevice({ scope: scopeWith({ navigator: { storage } }) });
    expect(probe.storage).toEqual({ quotaMB: 50, usageMB: 1 });
  });

  test('missing hardware figures are null, not guesses', async () => {
    const probe = await probeDevice({ scope: scopeWith({ navigator: {} }) });
    expect(probe.deviceMemory).toBeNull();
    expect(probe.hardwareConcurrency).toBeNull();
    expect(probe.storage).toBeNull();
    expect(probe.chromeVersion).toBeNull();
  });

  test('records the context it ran in and the Chrome version', async () => {
    const probe = await probeDevice({ scope: scopeWith(), context: 'offscreen' });
    expect(probe.context).toBe('offscreen');
    expect(probe.chromeVersion).toBe(155);
  });
});

describe('probeDevice — never throws', () => {
  test('a scope whose every property access throws still yields a full report', async () => {
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error('denied');
        },
      }
    );
    const probe = await probeDevice({ scope: hostile });
    expect(probe.languageModel).toMatch(/^error/);
    expect(probe.webgpu.adapter).toBe(false);
    expect(probe.deviceMemory).toBeNull();
  });
});

describe('deviceTier', () => {
  const base = {
    languageModel: 'unavailable',
    webgpu: { adapter: false, reason: 'no-api' },
    deviceMemory: 4,
  };
  const goodGpu = {
    adapter: true,
    vendor: 'nvidia',
    architecture: 'ampere',
    description: '',
    isFallbackAdapter: false,
  };

  test('Tier 0: no built-in AI, no usable GPU, no Ollama', () => {
    expect(deviceTier(base)).toBe(0);
    expect(deviceTier({ ...base, languageModel: 'no-api' })).toBe(0);
  });

  test.each(['available', 'downloadable', 'downloading'])('Tier 1: Gemini Nano is %s', value => {
    expect(deviceTier({ ...base, languageModel: value })).toBe(1);
  });

  test('Tier 2: a real WebGPU adapter and the memory the smallest browser model needs', () => {
    expect(WEBLLM_MIN_MEMORY_GB).toBe(4);
    expect(deviceTier({ ...base, webgpu: goodGpu, deviceMemory: 8 })).toBe(2);
    expect(deviceTier({ ...base, webgpu: goodGpu, deviceMemory: WEBLLM_MIN_MEMORY_GB })).toBe(2);
  });

  test('a GPU on a low-memory device, or a software adapter, is not Tier 2', () => {
    expect(deviceTier({ ...base, webgpu: goodGpu, deviceMemory: 2 })).toBe(0);
    expect(deviceTier({ ...base, webgpu: goodGpu, deviceMemory: null })).toBe(0);
    expect(
      deviceTier({ ...base, webgpu: { ...goodGpu, isFallbackAdapter: true }, deviceMemory: 8 })
    ).toBe(0);
  });

  test('Tier 3: Ollama answers, whatever else the device has', () => {
    expect(deviceTier(base, { ollamaAvailable: true })).toBe(3);
    expect(
      deviceTier(
        { ...base, languageModel: 'available', webgpu: goodGpu, deviceMemory: 8 },
        { ollamaAvailable: true }
      )
    ).toBe(3);
  });

  test('a missing or partial probe is Tier 0, never an exception', () => {
    expect(deviceTier(undefined)).toBe(0);
    expect(deviceTier({})).toBe(0);
  });
});
