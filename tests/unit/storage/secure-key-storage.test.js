/**
 * Secure key storage — the legacy-key sweep and the deletion of withdrawn translator keys.
 *
 * Node's Web Crypto drives the real AES-GCM encrypt/decrypt path (jsdom has no SubtleCrypto), and a
 * stateful chrome.storage.local stub lets migrateLegacyKeys read and rewrite storage like the real
 * API. DeepL and Azure Translator were withdrawn (ADR 0006), so their keys are deleted, never migrated;
 * 'azure' belongs to the Azure Speech (STT) key and must survive that deletion.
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

const ANTHROPIC_KEY = 'sk-ant-roundtrip-00000000000000000000000000000000';
const DEEPL_KEY = 'deepl-legacy-key-aaaaaaaa-bbbb-cccc-dddd-eeeeeeee:fx';
const AZURE_TRANSLATOR_KEY = 'azuretranslatorlegacykey00000000';
const AZURE_SPEECH_KEY = 'azurespeechservicekey00000000000';

describe('saveSecureAPIKey / getSecureAPIKey', () => {
  test('round-trips a key and never stores the plaintext', async () => {
    await saveSecureAPIKey('anthropic', ANTHROPIC_KEY);

    const record = store.secure_apikey_anthropic;
    expect(record?.encrypted).toBeDefined();
    expect(JSON.stringify(store)).not.toContain(ANTHROPIC_KEY);

    await expect(getSecureAPIKey('anthropic')).resolves.toBe(ANTHROPIC_KEY);
  });
});

/**
 * An install that used the withdrawn DeepL / Azure Translator fields, in every shape a past build
 * could have left behind: encrypted under both provider slugs, the plaintext `translationApiKeys`
 * object, the older `deepl_api_key` / `apiKey_deepl_encrypted` shapes, and the provider choice.
 */
async function seedWithdrawnTranslatorState() {
  await saveSecureAPIKey('deepl', DEEPL_KEY);
  await saveSecureAPIKey('azure-translator', AZURE_TRANSLATOR_KEY);
  store.translationApiKeys = {
    deepl: DEEPL_KEY,
    azure: AZURE_TRANSLATOR_KEY,
    azureRegion: 'westeurope',
  };
  store.deepl_api_key = DEEPL_KEY;
  store.apiKey_deepl_encrypted = 'U2FsdGVkX1-legacy-cryptojs';
  store.translationSettings = { provider: 'deepl', cacheEnabled: true, cacheDuration: 7 };
}

describe('migrateLegacyKeys — withdrawn translator credentials are deleted', () => {
  test('removes every stored DeepL and Azure Translator key and the region', async () => {
    await seedWithdrawnTranslatorState();

    await migrateLegacyKeys();

    for (const key of [
      'secure_apikey_deepl',
      'secure_apikey_azure-translator',
      'translationApiKeys',
      'deepl_api_key',
      'apiKey_deepl_encrypted',
    ]) {
      expect(store[key]).toBeUndefined();
    }
    await expect(getSecureAPIKey('deepl')).resolves.toBeNull();
    await expect(getSecureAPIKey('azure-translator')).resolves.toBeNull();
    expect(JSON.stringify(store)).not.toContain('westeurope');
  });

  test('drops the provider choice but keeps the MyMemory translation settings', async () => {
    await seedWithdrawnTranslatorState();

    await migrateLegacyKeys();

    expect(store.translationSettings).toEqual({ cacheEnabled: true, cacheDuration: 7 });
  });

  test('never re-encrypts a withdrawn key on its way out', async () => {
    store.translationApiKeys = { deepl: DEEPL_KEY, azure: AZURE_TRANSLATOR_KEY };

    const stats = await migrateLegacyKeys();

    expect(stats.migrated).toBe(0);
    expect(Object.keys(store).filter(k => k.startsWith('secure_apikey_'))).toEqual([]);
  });

  test('does NOT touch the Azure Speech key stored under provider "azure"', async () => {
    await saveSecureAPIKey('azure', AZURE_SPEECH_KEY);
    await seedWithdrawnTranslatorState();

    await migrateLegacyKeys();

    await expect(getSecureAPIKey('azure')).resolves.toBe(AZURE_SPEECH_KEY);
  });

  test('running it twice is harmless', async () => {
    await saveSecureAPIKey('azure', AZURE_SPEECH_KEY);
    await seedWithdrawnTranslatorState();

    await migrateLegacyKeys();
    const afterFirst = JSON.parse(JSON.stringify(store));
    const second = await migrateLegacyKeys();

    expect(second).toEqual({ migrated: 0, errors: 0 });
    expect(store).toEqual(afterFirst);
    await expect(getSecureAPIKey('azure')).resolves.toBe(AZURE_SPEECH_KEY);
  });

  test('leaves an install that never used them untouched', async () => {
    store.translationSettings = { cacheEnabled: false };

    await migrateLegacyKeys();

    expect(store).toEqual({ translationSettings: { cacheEnabled: false } });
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

describe('isValidKeyFormat', () => {
  test('keeps the Azure Speech rule: 32 characters or more', () => {
    expect(isValidKeyFormat('azure', 'a'.repeat(32))).toBe(true);
    expect(isValidKeyFormat('azure', 'short')).toBe(false);
  });
});
