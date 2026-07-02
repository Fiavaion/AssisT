jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  isCompanionEnabled: jest.fn(),
}));

jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isCanvasAnnouncementsPage: jest.fn(),
}));

import { isCompanionEnabled } from '../../../src/features/companion/companion-settings.js';
import { isCanvasAnnouncementsPage } from '../../../src/features/companion/companion-ui.js';
import { init, cleanup } from '../../../src/features/companion/announcement-ui.js';

const CHIP_SELECTOR = '.assist-announcement-triage-chip';
const TRIAGE_ATTR = 'data-assist-triaged';

function buildRow({ title, body }) {
  const row = document.createElement('li');
  row.className = 'ic-announcement-row';

  const heading = document.createElement('h3');
  const link = document.createElement('a');
  link.href = '#';
  link.textContent = title;
  heading.appendChild(link);
  row.appendChild(heading);

  // Note: intentionally NOT "discussion-summary" — that class is also a top-level row hint
  // (ROW_SELECTOR), so a nested element with that class would itself be picked up as a "row".
  const summary = document.createElement('p');
  summary.className = 'message';
  summary.textContent = body;
  row.appendChild(summary);

  return row;
}

function mountFixture() {
  const list = document.createElement('ul');
  list.id = 'content';
  list.appendChild(
    buildRow({ title: 'Essay deadline extended to Friday', body: 'The essay deadline has been extended.' })
  );
  list.appendChild(
    buildRow({ title: 'Please submit your topic by Monday', body: 'Submit your topic choice.' })
  );
  list.appendChild(
    buildRow({ title: 'Guest lecture recording available', body: 'A recording is now posted.' })
  );
  document.body.appendChild(list);
  return list;
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('announcement-ui', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    isCompanionEnabled.mockResolvedValue(true);
    isCanvasAnnouncementsPage.mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
    jest.useRealTimers();
  });

  test('tags rows with the correct category chips', async () => {
    const list = mountFixture();
    await init();
    await flushMicrotasks();

    const rows = list.querySelectorAll('.ic-announcement-row');
    expect(rows).toHaveLength(3);

    expect(rows[0].getAttribute(TRIAGE_ATTR)).toBe('deadline-change');
    expect(rows[0].querySelector(CHIP_SELECTOR).textContent).toBe('📅 Deadline change');

    expect(rows[1].getAttribute(TRIAGE_ATTR)).toBe('action');
    expect(rows[1].querySelector(CHIP_SELECTOR).textContent).toBe('✅ Action needed');

    expect(rows[2].getAttribute(TRIAGE_ATTR)).toBe('fyi');
    expect(rows[2].querySelector(CHIP_SELECTOR).textContent).toBe('ℹ️ FYI');
  });

  test('chip carries the classifier reason as its title attribute', async () => {
    const list = mountFixture();
    await init();
    await flushMicrotasks();

    const chip = list.querySelector('.ic-announcement-row').querySelector(CHIP_SELECTOR);
    expect(chip.title).toEqual(expect.any(String));
    expect(chip.title.length).toBeGreaterThan(0);
  });

  test('chip tone maps deadline-change -> attention, action -> info, fyi -> calm', async () => {
    const list = mountFixture();
    await init();
    await flushMicrotasks();

    const rows = list.querySelectorAll('.ic-announcement-row');
    expect(rows[0].querySelector(CHIP_SELECTOR).className).toMatch(/assist-companion-chip--attention/);
    expect(rows[1].querySelector(CHIP_SELECTOR).className).toMatch(/assist-companion-chip--info/);
    expect(rows[2].querySelector(CHIP_SELECTOR).className).toMatch(/assist-companion-chip--calm/);
  });

  test('is idempotent: calling init twice does not duplicate chips', async () => {
    const list = mountFixture();
    await init();
    await flushMicrotasks();
    await init();
    await flushMicrotasks();

    const rows = list.querySelectorAll('.ic-announcement-row');
    rows.forEach(row => {
      expect(row.querySelectorAll(CHIP_SELECTOR)).toHaveLength(1);
    });
  });

  test('does nothing when the companion feature is disabled', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    const list = mountFixture();
    await init();
    await flushMicrotasks();

    expect(list.querySelectorAll(CHIP_SELECTOR)).toHaveLength(0);
    list.querySelectorAll('.ic-announcement-row').forEach(row => {
      expect(row.hasAttribute(TRIAGE_ATTR)).toBe(false);
    });
  });

  test('does nothing when not on a Canvas announcements page', async () => {
    isCanvasAnnouncementsPage.mockReturnValue(false);
    const list = mountFixture();
    await init();
    await flushMicrotasks();

    expect(list.querySelectorAll(CHIP_SELECTOR)).toHaveLength(0);
  });

  test('tags lazily-loaded rows added after init via the debounced MutationObserver', async () => {
    const list = mountFixture();
    await init();
    await flushMicrotasks();

    const lazyRow = buildRow({ title: 'Deadline moved to next week', body: 'The deadline was moved.' });
    list.appendChild(lazyRow);

    // Allow the MutationObserver microtask to fire and the 500ms debounce to elapse.
    await new Promise(resolve => setTimeout(resolve, 700));

    expect(lazyRow.hasAttribute(TRIAGE_ATTR)).toBe(true);
    expect(lazyRow.querySelector(CHIP_SELECTOR).textContent).toBe('📅 Deadline change');
  }, 10000);

  test('cleanup disconnects the observer and removes all injected chips', async () => {
    const list = mountFixture();
    await init();
    await flushMicrotasks();

    let rows = list.querySelectorAll('.ic-announcement-row');
    expect(rows[0].querySelectorAll(CHIP_SELECTOR)).toHaveLength(1);

    cleanup();

    rows = list.querySelectorAll('.ic-announcement-row');
    rows.forEach(row => {
      expect(row.querySelectorAll(CHIP_SELECTOR)).toHaveLength(0);
      expect(row.hasAttribute(TRIAGE_ATTR)).toBe(false);
    });

    // After cleanup, DOM additions should no longer be triaged (observer disconnected).
    const postCleanupRow = buildRow({ title: 'FYI only', body: 'Nothing to act on.' });
    list.appendChild(postCleanupRow);
    await new Promise(resolve => setTimeout(resolve, 700));
    expect(postCleanupRow.hasAttribute(TRIAGE_ATTR)).toBe(false);
  }, 10000);
});
