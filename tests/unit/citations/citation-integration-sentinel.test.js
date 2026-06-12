/**
 * @jest-environment jsdom
 *
 * M7.5 wiring: openLibrary() must create an AI Claim Sentinel and pass it to the library overlay
 * ONLY when AI is enabled. With AI off, no sentinel is created (the deterministic UI stands alone).
 *
 * NOTE: jest.config.cjs sets resetMocks:true, which wipes factory-provided implementations before
 * every test — so all mock return values are (re)established in beforeEach, not in the factories.
 */

import { openLibrary } from '../../../src/features/citations/citation-integration.js';
import { openCitationLibrary } from '../../../src/features/citations/ui/citation-library-overlay.js';
import { getAIMode } from '../../../src/features/shared/ai-feature-client.js';
import { createCitationSentinel } from '../../../src/features/citations/sentinel/claim-sentinel.js';
import { createCitationStore } from '../../../src/features/citations/citation-store.js';

jest.mock('../../../src/features/citations/ui/citation-library-overlay.js', () => ({
  openCitationLibrary: jest.fn(),
}));
jest.mock('../../../src/features/shared/ai-feature-client.js', () => ({ getAIMode: jest.fn() }));
jest.mock('../../../src/features/citations/sentinel/claim-sentinel.js', () => ({
  createCitationSentinel: jest.fn(),
}));
// The store + index touch IndexedDB; stub them so the test exercises only the sentinel wiring.
jest.mock('../../../src/features/citations/citation-store.js', () => ({ createCitationStore: jest.fn() }));
jest.mock('../../../src/features/citations/citation-index.js', () => ({ initCitationIndex: jest.fn() }));

const SENTINEL = { __sentinel: true };

beforeEach(() => {
  openCitationLibrary.mockReturnValue({ close: jest.fn() });
  createCitationSentinel.mockReturnValue(SENTINEL);
  createCitationStore.mockReturnValue({ init: jest.fn(), getState: () => ({ style: 'harvard' }) });
});

describe('openLibrary() — AI Claim Sentinel wiring', () => {
  test('creates a sentinel and passes it to the overlay when AI is enabled', async () => {
    getAIMode.mockResolvedValue({ isOff: false, aiMode: 'cloud' });

    await openLibrary();

    expect(createCitationSentinel).toHaveBeenCalledTimes(1);
    const passed = openCitationLibrary.mock.calls[0][0];
    expect(passed.sentinel).toBe(SENTINEL);
    expect(passed.store).toBeTruthy();
  });

  test('passes no sentinel when AI is off', async () => {
    getAIMode.mockResolvedValue({ isOff: true, aiMode: 'off' });

    await openLibrary();

    expect(createCitationSentinel).not.toHaveBeenCalled();
    expect(openCitationLibrary.mock.calls[0][0].sentinel).toBeUndefined();
  });

  test('still opens the library (no sentinel) if the AI-mode read fails', async () => {
    getAIMode.mockRejectedValue(new Error('storage unavailable'));

    await openLibrary();

    expect(createCitationSentinel).not.toHaveBeenCalled();
    expect(openCitationLibrary).toHaveBeenCalledTimes(1);
    expect(openCitationLibrary.mock.calls[0][0].sentinel).toBeUndefined();
  });
});
