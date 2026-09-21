/**
 * @jest-environment jsdom
 *
 * Integration smoke for the full-page citation library bootstrap.
 *
 * Mounts the REAL library.js entry in jsdom with the citation RPC bridge simulating the offscreen
 * store, and asserts the page comes up: header actions, the collections/tags sidebar, and the library
 * view all mount without throwing. This is NOT a Chrome gate — no real paint, no chrome.tabs, no
 * screen reader — but it catches mount-time crashes and wiring/structure regressions.
 */

import 'fake-indexeddb/auto';
import { CitationStorage } from '../../../src/features/citations/citation-storage.js';
import { EXPORT_FORMATS } from '../../../src/features/citations/citation-export.js';
import { installCitationRpcBridge } from '../citations/helpers/rpc-bridge.js';

// AI off — keeps the sentinel/analyser (and any network) out of the mount path.
jest.mock('../../../src/features/shared/ai-feature-client.js', () => ({
  getAIMode: jest.fn(async () => ({ isOff: true })),
}));

const SKELETON = `
  <a class="assist-lib-skip" href="#assist-lib-main">Skip</a>
  <header class="assist-lib-header" id="assist-lib-header"></header>
  <div class="assist-lib-layout">
    <div id="assist-lib-sidebar-host"></div>
    <main id="assist-lib-main" class="assist-lib-main" tabindex="-1" aria-label="Your citations">
      <p id="assist-lib-loading">Loading…</p>
    </main>
  </div>`;

/** Wait (real timers) for main()'s async chain — store.init reads fake-indexeddb, which is async. */
async function waitForMount(timeoutMs = 4000) {
  const start = Date.now();
  while (document.getElementById('assist-lib-loading')) {
    if (Date.now() - start > timeoutMs) {
      break;
    }
    await new Promise(r => setTimeout(r, 25));
  }
}

describe('full-page library bootstrap (jsdom smoke)', () => {
  beforeEach(() => {
    jest.resetModules();
    document.body.innerHTML = SKELETON;
    chrome.runtime.sendMessage.mockResolvedValue({});
    installCitationRpcBridge();
  });

  afterEach(async () => {
    await CitationStorage.clear();
  });

  it('mounts the header, sidebar, and library view without throwing', async () => {
    await CitationStorage.add({ title: 'Seed', url: 'https://x', authors: ['A'], tags: ['t'] });

    await import('../../../src/pages/citation-library/library.js');
    await waitForMount();

    // Loading placeholder removed.
    expect(document.getElementById('assist-lib-loading')).toBeNull();

    // Header actions present and labelled.
    const header = document.getElementById('assist-lib-header');
    const importBtn = [...header.querySelectorAll('button')].find(b => /import/i.test(b.textContent));
    const dedupeBtn = [...header.querySelectorAll('button')].find(b => /duplicate/i.test(b.textContent));
    expect(importBtn).toBeTruthy();
    expect(dedupeBtn).toBeTruthy();

    // Export menu offers exactly the shared format list — the selection bar builds its menu from
    // the same constant, so the two can never drift apart.
    const select = header.querySelector('select');
    expect(select).toBeTruthy();
    expect([...select.options].map(o => [o.value, o.textContent])).toEqual(EXPORT_FORMATS);

    // Sidebar (labelled nav landmark) mounted.
    const nav = document.querySelector('#assist-lib-sidebar-host nav.assist-lib-sidebar');
    expect(nav).toBeTruthy();
    expect(nav.getAttribute('aria-label')).toMatch(/collections/i);

    // Library view mounted into main.
    const main = document.getElementById('assist-lib-main');
    expect(main.querySelector('.assist-cite-library, .assist-cite-toolbar, input')).toBeTruthy();
  });

  it('gives Import one Tab stop: the button, not the hidden input it drives', async () => {
    await import('../../../src/pages/citation-library/library.js');
    await waitForMount();

    const fileInput = document.getElementById('assist-lib-import-input');
    expect(fileInput).toBeTruthy();
    // Out of the tab order, but still named and still reachable programmatically by the button.
    expect(fileInput.tabIndex).toBe(-1);
    expect(fileInput.getAttribute('aria-label')).toMatch(/import citations/i);
  });
});
