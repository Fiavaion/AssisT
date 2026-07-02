/**
 * Translation providers — the consumer path reads keys from secure storage.
 *
 * translate() must default missing apiKeys from secure-key-storage (deepl / azure-translator) so
 * that when the premium provider path is wired live it reads the encrypted store by construction.
 * Explicitly passed keys still win, and the keyless MyMemory path never touches key storage.
 */
jest.mock('../../../src/core/storage/secure-key-storage.js', () => ({
  getSecureAPIKey: jest.fn(),
}));

import { getSecureAPIKey } from '../../../src/core/storage/secure-key-storage.js';
import {
  translate,
  getTranslationApiKeys,
} from '../../../src/features/translation/translation-providers.js';

const DEEPL_KEY = 'stored-deepl-key-aaaa-bbbb-cccc-dddd:fx';
const AZURE_KEY = 'storedazuretranslatorkey00000000';

function mockSecureKeys({ deepl = null, azure = null } = {}) {
  // resetMocks wipes factory implementations — install them per test (see MEMORY gotcha)
  getSecureAPIKey.mockImplementation(async provider => {
    if (provider === 'deepl') {
      return deepl;
    }
    if (provider === 'azure-translator') {
      return azure;
    }
    return null;
  });
}

function mockFetchJson(body, status = 200) {
  global.fetch = jest.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

beforeAll(() => {
  // jsdom has no AbortSignal.timeout — a never-aborting signal is fine for mocked fetches
  if (typeof AbortSignal.timeout !== 'function') {
    AbortSignal.timeout = () => new AbortController().signal;
  }
});

beforeEach(() => {
  mockSecureKeys();
});

describe('getTranslationApiKeys', () => {
  test('reads deepl + azure-translator from secure storage and the region from plain settings', async () => {
    mockSecureKeys({ deepl: DEEPL_KEY, azure: AZURE_KEY });
    chrome.storage.local.get.mockResolvedValue({
      translationApiKeys: { azureRegion: 'westeurope' },
    });

    await expect(getTranslationApiKeys()).resolves.toEqual({
      deepl: DEEPL_KEY,
      azure: AZURE_KEY,
      azureRegion: 'westeurope',
    });
  });

  test('returns undefined fields when nothing is stored', async () => {
    chrome.storage.local.get.mockResolvedValue({});

    await expect(getTranslationApiKeys()).resolves.toEqual({
      deepl: undefined,
      azure: undefined,
      azureRegion: undefined,
    });
  });
});

describe('translate — secure-storage defaults', () => {
  test('deepl with no apiKeys argument uses the securely stored key', async () => {
    mockSecureKeys({ deepl: DEEPL_KEY });
    chrome.storage.local.get.mockResolvedValue({});
    mockFetchJson({ translations: [{ text: 'Bonjour' }] });

    await expect(translate('Hello', 'fr', 'en', 'deepl')).resolves.toBe('Bonjour');

    const body = global.fetch.mock.calls[0][1].body;
    expect(body.get('auth_key')).toBe(DEEPL_KEY);
  });

  test('explicitly passed apiKeys win and secure storage is not consulted', async () => {
    mockFetchJson({ translations: [{ text: 'Hallo' }] });

    await expect(
      translate('Hello', 'de', 'en', 'deepl', { deepl: 'explicit-key-000000000000000000:fx' })
    ).resolves.toBe('Hallo');

    expect(getSecureAPIKey).not.toHaveBeenCalled();
    expect(global.fetch.mock.calls[0][1].body.get('auth_key')).toBe(
      'explicit-key-000000000000000000:fx'
    );
  });

  test('azure with no apiKeys argument uses the stored key and region', async () => {
    mockSecureKeys({ azure: AZURE_KEY });
    chrome.storage.local.get.mockResolvedValue({
      translationApiKeys: { azureRegion: 'westeurope' },
    });
    mockFetchJson([{ translations: [{ text: 'Bonjour' }] }]);

    await expect(translate('Hello', 'fr', 'auto', 'azure')).resolves.toBe('Bonjour');

    const headers = global.fetch.mock.calls[0][1].headers;
    expect(headers['Ocp-Apim-Subscription-Key']).toBe(AZURE_KEY);
    expect(headers['Ocp-Apim-Subscription-Region']).toBe('westeurope');
  });

  test('azure with an explicit source language appends &from= to the URL', async () => {
    mockFetchJson([{ translations: [{ text: 'Bonjour' }] }]);

    await expect(
      translate('Hello', 'fr', 'en', 'azure', { azure: AZURE_KEY })
    ).resolves.toBe('Bonjour');

    expect(global.fetch.mock.calls[0][0]).toContain('&from=en');
  });

  test('a keyed provider with nothing stored fails closed with API_KEY_REQUIRED', async () => {
    chrome.storage.local.get.mockResolvedValue({});
    global.fetch = jest.fn();

    await expect(translate('Hello', 'fr', 'auto', 'deepl')).rejects.toThrow('API_KEY_REQUIRED');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('mymemory never touches key storage', async () => {
    mockFetchJson({ responseStatus: 200, responseData: { translatedText: 'Bonjour' } });

    await expect(translate('Hello', 'fr', 'en', 'mymemory')).resolves.toBe('Bonjour');

    expect(getSecureAPIKey).not.toHaveBeenCalled();
    expect(chrome.storage.local.get).not.toHaveBeenCalled();
  });
});
