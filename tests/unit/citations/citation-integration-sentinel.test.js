/**
 * @jest-environment jsdom
 *
 * openLibrary() AI wiring: when AI is ON it passes BOTH the CrossRef sentinel and the AI source
 * analyser to the library overlay; when AI is OFF (or the mode read fails) it passes neither, and
 * the deterministic library stands alone. Both gate on a single fast getAIMode() read.
 *
 * NOTE: jest.config.cjs sets resetMocks:true, which wipes factory-provided implementations before
 * every test — so all mock return values are (re)established in beforeEach, not in the factories.
 */

import { openLibrary } from '../../../src/features/citations/citation-integration.js';
import { openCitationLibrary } from '../../../src/features/citations/ui/citation-library-overlay.js';
import { getAIMode } from '../../../src/features/shared/ai-feature-client.js';
import { createCitationSentinel } from '../../../src/features/citations/sentinel/claim-sentinel.js';
import { analyseCitation } from '../../../src/features/citations/citation-ai-analyser.js';
import { createCitationStore } from '../../../src/features/citations/citation-store.js';

jest.mock('../../../src/features/citations/ui/citation-library-overlay.js', () => ({
  openCitationLibrary: jest.fn(),
}));
jest.mock('../../../src/features/shared/ai-feature-client.js', () => ({ getAIMode: jest.fn() }));
jest.mock('../../../src/features/citations/sentinel/claim-sentinel.js', () => ({
  createCitationSentinel: jest.fn(),
}));
// The store + index touch IndexedDB; stub them so the test exercises only the AI wiring.
jest.mock('../../../src/features/citations/citation-store.js', () => ({ createCitationStore: jest.fn() }));
jest.mock('../../../src/features/citations/citation-index.js', () => ({ initCitationIndex: jest.fn() }));

const SENTINEL = { __sentinel: true };

beforeEach(() => {
  openCitationLibrary.mockReturnValue({ close: jest.fn() });
  createCitationSentinel.mockReturnValue(SENTINEL);
  createCitationStore.mockReturnValue({ init: jest.fn(), getState: () => ({ style: 'harvard' }) });
});

describe('openLibrary() — AI affordance wiring', () => {
  test('passes BOTH a sentinel and an analyser (wired to analyseCitation) when AI is on', async () => {
    getAIMode.mockResolvedValue({ isOff: false, aiMode: 'cloud' });

    await openLibrary();

    const passed = openCitationLibrary.mock.calls[0][0];
    expect(createCitationSentinel).toHaveBeenCalledTimes(1);
    expect(passed.sentinel).toBe(SENTINEL);
    expect(passed.analyser).toBeTruthy();
    expect(passed.analyser.analyse).toBe(analyseCitation);
    expect(passed.store).toBeTruthy();
  });

  test('passes neither sentinel nor analyser when AI is off', async () => {
    getAIMode.mockResolvedValue({ isOff: true, aiMode: 'off' });

    await openLibrary();

    const passed = openCitationLibrary.mock.calls[0][0];
    expect(createCitationSentinel).not.toHaveBeenCalled();
    expect(passed.sentinel).toBeUndefined();
    expect(passed.analyser).toBeUndefined();
  });

  test('still opens the library with no AI affordances if the AI-mode read fails', async () => {
    getAIMode.mockRejectedValue(new Error('storage unavailable'));

    await openLibrary();

    expect(createCitationSentinel).not.toHaveBeenCalled();
    expect(openCitationLibrary).toHaveBeenCalledTimes(1);
    const passed = openCitationLibrary.mock.calls[0][0];
    expect(passed.sentinel).toBeUndefined();
    expect(passed.analyser).toBeUndefined();
  });
});
