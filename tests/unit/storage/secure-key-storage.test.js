/**
 * Secure key storage — the translationApiKeys migration sweep + provider slugs.
 *
 * Node's Web Crypto drives the real AES-GCM encrypt/decrypt path (jsdom has no SubtleCrypto), and a
 * stateful chrome.storage.local stub lets migrateLegacyKeys read and rewrite storage like the real
 * API. The critical pin: the Azure TRANSLATOR key migrates to provider 'azure-translator', because
 * 'azure' already belongs to the Azure Speech (STT) key.
 */
import { webcrypto } from 'crypto';
import {
  saveSecureAPIKey,
  getSecureAPIKey,
  migrateLegacyKeys,
  isValidKeyFormat,
} from '../../../src/core/storage/secure-key-storage.js';

let store;

function statefulStorage() {
  return {
    get: jest.fn(async keys => {
      if (keys === null || keys === undefined) {
        return { ...store };
      }
      if (typeof keys === 'string') {
        return keys in store ? { [keys]: store[keys] } : {};
      }
      if (Array.isArray(keys)) {
        const out = {};
        for (const k of keys) {
          if (k in store) {
            out[k] = store[k];
          }
        }
        return out;
      }
      const out = {};
      for (const [k, fallback] of Object.entries(keys)) {
        out[k] = k in store ? store[k] : fallback;
      }
      return out;
    }),
    set: jest.fn(async obj => {
      Object.assign(store, obj);
    }),
    remove: jest.fn(async keys => {
      for (const k of [].concat(keys)) {
        delete store[k];
      }
    }),
    clear: jest.fn(async () => {
      store = {};
    }),
  };
}

beforeAll(() => {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
});

beforeEach(() => {
  store = {};
  global.chrome.storage.local = statefulStorage();
});

const DEEPL_KEY = 'deepl-legacy-key-aaaaaaaa-bbbb-cccc-dddd-eeeeeeee:fx';
const AZURE_TRANSLATOR_KEY = 'azuretranslatorlegacykey00000000';
const AZURE_SPEECH_KEY = 'azurespeechservicekey00000000000';

describe('saveSecureAPIKey / getSecureAPIKey', () => {
  test('round-trips a key and never stores the plaintext', async () => {
    await saveSecureAPIKey('deepl', DEEPL_KEY);

    const record = store.secure_apikey_deepl;
    expect(record?.encrypted).toBeDefined();
    expect(JSON.stringify(store)).not.toContain(DEEPL_KEY);

    await expect(getSecureAPIKey('deepl')).resolves.toBe(DEEPL_KEY);
  });
});

describe('migrateLegacyKeys — translationApiKeys sweep', () => {
  test('moves deepl and azure into secure storage under distinct provider slugs', async () => {
    store.translationApiKeys = {
      deepl: DEEPL_KEY,
      azure: AZURE_TRANSLATOR_KEY,
      azureRegion: 'westeurope',
    };

    const stats = await migrateLegacyKeys();

    expect(stats.migrated).toBe(2);
    await expect(getSecureAPIKey('deepl')).resolves.toBe(DEEPL_KEY);
    await expect(getSecureAPIKey('azure-translator')).resolves.toBe(AZURE_TRANSLATOR_KEY);
  });

  test('strips the migrated secrets but keeps the non-secret azureRegion', async () => {
    store.translationApiKeys = {
      deepl: DEEPL_KEY,
      azure: AZURE_TRANSLATOR_KEY,
      azureRegion: 'westeurope',
    };

    await migrateLegacyKeys();

    expect(store.translationApiKeys).toEqual({ azureRegion: 'westeurope' });
    expect(JSON.stringify(store)).not.toContain(DEEPL_KEY);
    expect(JSON.stringify(store)).not.toContain(AZURE_TRANSLATOR_KEY);
  });

  test('removes translationApiKeys entirely when only secrets were stored', async () => {
    store.translationApiKeys = { deepl: DEEPL_KEY };

    await migrateLegacyKeys();

    expect(store.translationApiKeys).toBeUndefined();
  });

  test('does NOT clobber the Azure Speech key stored under provider "azure"', async () => {
    await saveSecureAPIKey('azure', AZURE_SPEECH_KEY);
    store.translationApiKeys = { azure: AZURE_TRANSLATOR_KEY };

    await migrateLegacyKeys();

    await expect(getSecureAPIKey('azure')).resolves.toBe(AZURE_SPEECH_KEY);
    await expect(getSecureAPIKey('azure-translator')).resolves.toBe(AZURE_TRANSLATOR_KEY);
  });

  test('is idempotent — a second run migrates nothing and keeps the stored key', async () => {
    store.translationApiKeys = { deepl: DEEPL_KEY, azureRegion: 'global' };

    await migrateLegacyKeys();
    const second = await migrateLegacyKeys();

    expect(second.migrated).toBe(0);
    await expect(getSecureAPIKey('deepl')).resolves.toBe(DEEPL_KEY);
  });

  test('still migrates the legacy <provider>_api_key shape (regression)', async () => {
    const legacy = 'sk-ant-legacy-000000000000000000000000000000';
    store.anthropic_api_key = legacy;

    const stats = await migrateLegacyKeys();

    expect(stats.migrated).toBe(1);
    expect(store.anthropic_api_key).toBeUndefined();
    await expect(getSecureAPIKey('anthropic')).resolves.toBe(legacy);
  });
});

describe('isValidKeyFormat — azure-translator', () => {
  test('accepts a 32-character key like the azure rule', () => {
    expect(isValidKeyFormat('azure-translator', 'a'.repeat(32))).toBe(true);
  });

  test('rejects a short key', () => {
    expect(isValidKeyFormat('azure-translator', 'short')).toBe(false);
  });
});
