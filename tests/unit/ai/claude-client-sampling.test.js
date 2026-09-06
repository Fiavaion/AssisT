/**
 * Sampling parameters are rejected with a 400 by Opus 4.7 and later.
 * The client must omit `temperature` for those models and keep sending it for the ones that accept it.
 */
jest.mock('../../../src/core/storage/secure-key-storage.js', () => ({
  getSecureAPIKey: jest.fn(),
  hasSecureAPIKey: jest.fn(),
}));

import { getSecureAPIKey } from '../../../src/core/storage/secure-key-storage.js';
import { claudeGenerate } from '../../../src/ai/claude-client.js';
import { modelSupportsSampling } from '../../../src/ai/model-registry.js';

async function sentBody(model) {
  await claudeGenerate(`prompt for ${model}`, { model, noCache: true });
  return JSON.parse(global.fetch.mock.calls[0][1].body);
}

describe('modelSupportsSampling', () => {
  test('Opus 4.7 rejects sampling; Sonnet 4.6 and Haiku 4.5 accept it', () => {
    expect(modelSupportsSampling('claude-opus-4-7')).toBe(false);
    expect(modelSupportsSampling('claude-sonnet-4-6')).toBe(true);
    expect(modelSupportsSampling('claude-haiku-4-5-20251001')).toBe(true);
  });

  test('an ID the registry does not know is assumed to accept sampling', () => {
    expect(modelSupportsSampling('claude-something-else')).toBe(true);
  });
});

describe('claudeGenerate request shape', () => {
  beforeEach(() => {
    // jest.config resetMocks wipes factory implementations, so they are set here.
    getSecureAPIKey.mockResolvedValue('sk-ant-test-key');
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        content: [{ type: 'text', text: 'ok' }],
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    });
  });

  afterEach(() => {
    delete global.fetch;
  });

  test('sends no temperature to claude-opus-4-7', async () => {
    const body = await sentBody('opus-4.7');
    expect(body.model).toBe('claude-opus-4-7');
    expect(body).not.toHaveProperty('temperature');
  });

  test('still sends temperature to claude-sonnet-4-6', async () => {
    const body = await sentBody('sonnet-4.6');
    expect(body.model).toBe('claude-sonnet-4-6');
    expect(body.temperature).toBe(0.7);
  });
});
