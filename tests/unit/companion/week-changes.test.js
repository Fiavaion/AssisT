jest.mock('../../../src/features/companion/lms-data-store.js', () => ({
  readLmsData: jest.fn(),
  writeLmsData: jest.fn(),
  clearLmsData: jest.fn(),
}));

const store = require('../../../src/features/companion/lms-data-store.js');
const {
  snapshotOf,
  diffAgainstSnapshot,
  loadSnapshot,
  saveSnapshot,
  forgetSnapshot,
  STORE_NAME,
  MAX_SNAPSHOT_ITEMS,
} = require('../../../src/features/companion/week-changes.js');

const ORIGIN = 'https://canvas.example.edu';
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 10, 2, 9, 0, 0).getTime();
const item = (id, dueAt, extra = {}) => ({
  id,
  title: `Title ${id}`,
  dueAt,
  kind: 'assignment',
  state: 'open',
  ...extra,
});

describe('snapshotOf', () => {
  test('keeps only id, dueAt and state', () => {
    expect(snapshotOf([item('a', NOW + DAY)])).toEqual([
      { id: 'a', dueAt: NOW + DAY, state: 'open' },
    ]);
  });

  test('merges duplicate ids and caps the list, nearest dates first', () => {
    const many = Array.from({ length: 350 }, (_, i) => item(`i${i}`, NOW + (350 - i) * DAY));
    const snap = snapshotOf([...many, item('i0', NOW)]);
    expect(snap).toHaveLength(MAX_SNAPSHOT_ITEMS);
    expect(new Set(snap.map(s => s.id)).size).toBe(MAX_SNAPSHOT_ITEMS);
    expect(snap[0].dueAt).toBeLessThanOrEqual(snap[1].dueAt);
  });
});

describe('diffAgainstSnapshot', () => {
  const WIN = { start: NOW - 14 * DAY, end: NOW + 14 * DAY };
  const snap = (items, window = WIN) => ({ items, window });
  const prev = snap([
    { id: 'a', dueAt: NOW + DAY, state: 'open' },
    { id: 'b', dueAt: NOW + 2 * DAY, state: 'open' },
    { id: 'c', dueAt: NOW + 3 * DAY, state: 'open' },
  ]);

  test('null on a first visit', () => {
    expect(diffAgainstSnapshot(null, [item('a', NOW)], NOW)).toBeNull();
  });

  test('nothing changed gives empty lists', () => {
    const now = [item('a', NOW + DAY), item('b', NOW + 2 * DAY), item('c', NOW + 3 * DAY)];
    expect(diffAgainstSnapshot(prev, now, NOW)).toEqual({ added: [], moved: [], submitted: [] });
  });

  test('finds new items, moved dates and newly submitted work, as current items', () => {
    const now = [
      item('a', NOW + 5 * DAY),
      item('b', NOW + 2 * DAY, { state: 'submitted' }),
      item('c', NOW + 3 * DAY),
      item('d', NOW + 4 * DAY),
    ];
    const diff = diffAgainstSnapshot(prev, now, NOW);
    expect(diff.added.map(i => i.id)).toEqual(['d']);
    expect(diff.moved.map(i => i.id)).toEqual(['a']);
    expect(diff.submitted.map(i => i.id)).toEqual(['b']);
  });

  test('an item that gained a date counts as moved; one marked done counts as submitted', () => {
    const before = snap([
      { id: 'x', dueAt: null, state: 'open' },
      { id: 'y', dueAt: NOW + DAY, state: 'open' },
    ]);
    const diff = diffAgainstSnapshot(
      before,
      [item('x', NOW + DAY), item('y', NOW + DAY, { state: 'complete' })],
      NOW
    );
    expect(diff.moved.map(i => i.id)).toEqual(['x']);
    expect(diff.submitted.map(i => i.id)).toEqual(['y']);
  });

  test('a new item that is already past and settled is not news', () => {
    const now = [
      item('z', NOW - DAY, { state: 'submitted' }),
      item('e', NOW - DAY, { kind: 'event' }),
    ];
    expect(diffAgainstSnapshot(prev, now, NOW).added).toEqual([]);
  });

  test.each([
    ['inside the old window', NOW + 10 * DAY, true],
    ['on the old window start', NOW - 14 * DAY, true],
    ['on the old window end', NOW + 14 * DAY, true],
    ['just past the old window end (slid in)', NOW + 14 * DAY + 1, false],
    ['just before the old window start (slid in)', NOW - 14 * DAY - 1, false],
    ['undated', null, true],
  ])('a new item %s: counted as new = %s', (_label, dueAt, counted) => {
    const diff = diffAgainstSnapshot(prev, [item('n', dueAt, { state: 'open' })], NOW - 20 * DAY);
    expect(diff.added.map(i => i.id)).toEqual(counted ? ['n'] : []);
  });

  test('two days on: an old item that slides into the window is not new, a fresh one inside is', () => {
    const diff = diffAgainstSnapshot(
      prev,
      [item('slid', NOW + 15 * DAY), item('fresh', NOW + 5 * DAY)],
      NOW + 2 * DAY
    );
    expect(diff.added.map(i => i.id)).toEqual(['fresh']);
  });

  test('a snapshot with no window at all counts every unseen item, as before', () => {
    const diff = diffAgainstSnapshot(
      { items: prev.items, window: null },
      [item('far', NOW + 40 * DAY)],
      NOW
    );
    expect(diff.added.map(i => i.id)).toEqual(['far']);
  });

  test('an item that merely left the list is not reported', () => {
    expect(diffAgainstSnapshot(prev, [item('a', NOW + DAY)], NOW)).toEqual({
      added: [],
      moved: [],
      submitted: [],
    });
  });
});

describe('the store layer', () => {
  beforeEach(() => {
    store.readLmsData.mockReset();
    store.writeLmsData.mockReset();
    store.clearLmsData.mockReset();
  });

  test('uses the weekSnapshot name and keeps each origin apart', async () => {
    let held = null;
    store.readLmsData.mockImplementation(async () => held);
    store.writeLmsData.mockImplementation(async (_name, value) => {
      held = value;
      return true;
    });

    expect(STORE_NAME).toBe('weekSnapshot');
    expect(await loadSnapshot(ORIGIN)).toBeNull();
    expect(await saveSnapshot(ORIGIN, [item('a', NOW + DAY)], NOW)).toBe(true);
    await saveSnapshot('https://moodle.example.edu', [item('m', NOW)], NOW);
    expect(store.writeLmsData.mock.calls[0][0]).toBe('weekSnapshot');
    expect((await loadSnapshot(ORIGIN)).items).toEqual([
      { id: 'a', dueAt: NOW + DAY, state: 'open' },
    ]);
    expect((await loadSnapshot('https://moodle.example.edu')).items).toHaveLength(1);
    expect(JSON.stringify(held)).not.toContain('Title');
  });

  test('stores the loaded window with the snapshot and reads it back', async () => {
    let held = null;
    store.readLmsData.mockImplementation(async () => held);
    store.writeLmsData.mockImplementation(async (_name, value) => {
      held = value;
      return true;
    });
    const window = { start: NOW - 14 * DAY, end: NOW + 14 * DAY };
    await saveSnapshot(ORIGIN, [item('a', NOW)], NOW, window);
    expect(held[ORIGIN]).toEqual({ at: NOW, items: expect.any(Array), window });
    expect((await loadSnapshot(ORIGIN)).window).toEqual(window);
  });

  test('a snapshot saved without a window reads as 14 days either side of when it was saved', async () => {
    store.readLmsData.mockResolvedValue({ [ORIGIN]: { at: NOW, items: [] } });
    expect((await loadSnapshot(ORIGIN)).window).toEqual({
      start: NOW - 14 * DAY,
      end: NOW + 14 * DAY,
    });
  });

  test('a snapshot with neither window nor time reads with no window', async () => {
    store.readLmsData.mockResolvedValue({ [ORIGIN]: { items: [] } });
    expect((await loadSnapshot(ORIGIN)).window).toBeNull();
  });

  test('reports a refused write (shared device) as false', async () => {
    store.readLmsData.mockResolvedValue(null);
    store.writeLmsData.mockResolvedValue(false);
    expect(await saveSnapshot(ORIGIN, [item('a', NOW)], NOW)).toBe(false);
  });

  test('forget clears the whole weekSnapshot value', async () => {
    await forgetSnapshot();
    expect(store.clearLmsData).toHaveBeenCalledWith('weekSnapshot');
  });

  test('a malformed stored value reads as a first visit', async () => {
    store.readLmsData.mockResolvedValue({ [ORIGIN]: { items: 'nope' } });
    expect(await loadSnapshot(ORIGIN)).toBeNull();
  });
});
