/**
 * Cloud AI behind the student's consent (ADR 0006).
 *
 * A cloud AI provider is a destination like any other, but its prompts are arbitrary text, so it is
 * never routed through the worker's third-party allowlist. Instead the cloud router itself refuses
 * to call a provider the student has not allowed. Each refusal is proven by the provider client
 * never being called, not by the shape of the error.
 *
 * An install that already had a key saved and cloud AI chosen before consent existed is carried
 * over once on update: that key, pasted into a field for that provider, is the informed act.
 */

const mockClaudeGenerate = jest.fn();
const mockOpenaiGenerate = jest.fn();
jest.mock('../../../src/ai/claude-client.js', () => ({
  claudeGenerate: (...args) => mockClaudeGenerate(...args),
}));
jest.mock('../../../src/ai/openai-client.js', () => ({
  openaiGenerate: (...args) => mockOpenaiGenerate(...args),
  fetchOpenAIModels: jest.fn(),
}));

import { webcrypto } from 'crypto';
import { cloudGenerate, checkCloudAvailability } from '../../../src/ai/cloud-router.js';
import { saveSecureAPIKey } from '../../../src/core/storage/secure-key-storage.js';
import { carryOverCloudConsent } from '../../../src/ai/cloud-consent.js';
import {
  CONSENT_STORAGE_KEY,
  CLOUD_AI_DESTINATIONS,
  DESTINATIONS,
  getConsent,
  recordConsent,
  withdrawConsent,
} from '../../../src/utils/consent.js';

let stored;

function saveKey(provider) {
  stored[`secure_apikey_${provider}`] = { encrypted: 'opaque', createdAt: 1, version: 2 };
}

beforeEach(() => {
  stored = {};
  chrome.storage.local.get = jest.fn(async key => {
    if (key === null) {
      return JSON.parse(JSON.stringify(stored));
    }
    const keys = Array.isArray(key) ? key : [key];
    const out = {};
    for (const k of keys) {
      if (k in stored) {
        out[k] = JSON.parse(JSON.stringify(stored[k]));
      }
    }
    return out;
  });
  chrome.storage.local.set = jest.fn(async values => {
    Object.assign(stored, JSON.parse(JSON.stringify(values)));
  });
  mockClaudeGenerate.mockResolvedValue({ content: 'ok', usage: {} });
  mockOpenaiGenerate.mockResolvedValue({ content: 'ok', usage: {} });
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

describe('the cloud AI destinations', () => {
  it('has one per provider the router supports, named as a student knows it', () => {
    expect(CLOUD_AI_DESTINATIONS).toEqual(['anthropic', 'openai', 'google', 'perplexity']);
    expect(DESTINATIONS.anthropic.service).toMatch(/Anthropic/);
    expect(DESTINATIONS.anthropic.service).toMatch(/Claude/);
    expect(DESTINATIONS.openai.service).toMatch(/OpenAI/);
    expect(DESTINATIONS.google.service).toMatch(/Gemini/);
    expect(DESTINATIONS.perplexity.service).toMatch(/Perplexity/);
    for (const id of CLOUD_AI_DESTINATIONS) {
      expect(DESTINATIONS[id].sends).toMatch(/text you ask/);
    }
  });
});

describe('the cloud router', () => {
  it('calls no provider the student has not been asked about', async () => {
    stored.cloudProvider = 'anthropic';
    await expect(cloudGenerate('Summarise this essay')).rejects.toThrow(/Anthropic/);
    expect(mockClaudeGenerate).not.toHaveBeenCalled();
  });

  it('calls no provider the student said no to', async () => {
    stored.cloudProvider = 'openai';
    await recordConsent('openai', false);
    await expect(cloudGenerate('Summarise this essay')).rejects.toThrow(/OpenAI/);
    expect(mockOpenaiGenerate).not.toHaveBeenCalled();
  });

  it('calls the provider the student allowed', async () => {
    stored.cloudProvider = 'anthropic';
    await recordConsent('anthropic', true);
    await expect(cloudGenerate('Summarise this essay')).resolves.toMatchObject({ content: 'ok' });
    expect(mockClaudeGenerate).toHaveBeenCalledTimes(1);
  });

  it('stops at the very next request after a withdrawal', async () => {
    stored.cloudProvider = 'anthropic';
    await recordConsent('anthropic', true);
    await cloudGenerate('first');
    await withdrawConsent('anthropic');
    await expect(cloudGenerate('second')).rejects.toThrow();
    expect(mockClaudeGenerate).toHaveBeenCalledTimes(1);
  });

  it('does not let consent for one provider cover another', async () => {
    stored.cloudProvider = 'openai';
    await recordConsent('anthropic', true);
    await expect(cloudGenerate('x')).rejects.toThrow();
    expect(mockOpenaiGenerate).not.toHaveBeenCalled();
  });

  it('reports cloud AI as unavailable, and says why, while the provider is not allowed', async () => {
    stored.cloudProvider = 'anthropic';
    // Availability decrypts the key, so this one is really encrypted (jsdom has no SubtleCrypto).
    const realCrypto = global.crypto;
    Object.defineProperty(global, 'crypto', { value: webcrypto, configurable: true });
    await saveSecureAPIKey('anthropic', 'sk-ant-test-0004');
    const status = await checkCloudAvailability();
    expect(status.available).toBe(false);
    expect(status.reason).toMatch(/not allowed/i);

    await recordConsent('anthropic', true);
    await expect(checkCloudAvailability()).resolves.toMatchObject({ available: true });
    Object.defineProperty(global, 'crypto', { value: realCrypto, configurable: true });
  });
});

describe('carrying an existing cloud setup over on update', () => {
  it('records consent for the chosen provider when its key is saved and cloud AI is on', async () => {
    stored.aiMode = 'cloud';
    stored.cloudProvider = 'openai';
    saveKey('openai');
    saveKey('anthropic');

    await carryOverCloudConsent();

    await expect(getConsent('openai')).resolves.toBe('granted');
    // A key for a provider that is not in use is not the same act: it stays unasked.
    await expect(getConsent('anthropic')).resolves.toBe('unasked');
  });

  it('falls back to the router default provider when none was ever chosen', async () => {
    stored.aiMode = 'cloud';
    saveKey('anthropic');
    await carryOverCloudConsent();
    await expect(getConsent('anthropic')).resolves.toBe('granted');
  });

  it.each([
    ['cloud AI is not the chosen mode', { aiMode: 'local', cloudProvider: 'anthropic' }, true],
    ['no key is saved', { aiMode: 'cloud', cloudProvider: 'anthropic' }, false],
  ])('records nothing when %s', async (_label, settings, withKey) => {
    Object.assign(stored, settings);
    if (withKey) {
      saveKey('anthropic');
    }
    await carryOverCloudConsent();
    expect(stored[CONSENT_STORAGE_KEY]).toBeUndefined();
  });

  it('never overturns an answer the student already gave', async () => {
    stored.aiMode = 'cloud';
    stored.cloudProvider = 'anthropic';
    saveKey('anthropic');
    await recordConsent('anthropic', false);
    await carryOverCloudConsent();
    await expect(getConsent('anthropic')).resolves.toBe('declined');
  });
});
