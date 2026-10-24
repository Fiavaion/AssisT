import { findBusyStretches } from '../../../src/features/companion/workload.js';

const DAY = 24 * 60 * 60 * 1000;
// Monday 2 Nov 2026, 09:00 local.
const NOW = new Date(2026, 10, 2, 9, 0, 0).getTime();
const at = (days, hour = 17) => new Date(2026, 10, 2 + days, hour, 0, 0).getTime();
const item = (id, dueAt, extra = {}) => ({
  id,
  dueAt,
  kind: 'assignment',
  state: 'open',
  ...extra,
});

describe('findBusyStretches', () => {
  test('nothing for an empty or light week', () => {
    expect(findBusyStretches([], NOW)).toEqual([]);
    expect(findBusyStretches([item('a', at(1)), item('b', at(4))], NOW)).toEqual([]);
  });

  test('three open items inside seven days is a busy stretch', () => {
    const stretches = findBusyStretches(
      [item('a', at(1)), item('b', at(3)), item('c', at(6))],
      NOW
    );
    expect(stretches).toHaveLength(1);
    expect(stretches[0]).toMatchObject({ type: 'week', count: 3, startAt: at(1), endAt: at(6) });
  });

  test('three items spread over more than seven days is not busy', () => {
    expect(findBusyStretches([item('a', at(1)), item('b', at(5)), item('c', at(9))], NOW)).toEqual(
      []
    );
  });

  test('two items on the same day is a busy day', () => {
    const stretches = findBusyStretches([item('a', at(2, 10)), item('b', at(2, 16))], NOW);
    expect(stretches).toHaveLength(1);
    expect(stretches[0]).toMatchObject({ type: 'day', count: 2 });
  });

  test('a busy day inside a busy stretch is reported once, as the stretch', () => {
    const stretches = findBusyStretches(
      [item('a', at(2, 10)), item('b', at(2, 16)), item('c', at(4))],
      NOW
    );
    expect(stretches).toHaveLength(1);
    expect(stretches[0].type).toBe('week');
    expect(stretches[0].count).toBe(3);
  });

  test('ignores settled, event, note, undated, past and beyond-fourteen-day items', () => {
    const items = [
      item('a', at(1), { state: 'submitted' }),
      item('b', at(1), { state: 'complete' }),
      item('c', at(1), { state: 'excused' }),
      item('d', at(1), { kind: 'event' }),
      item('e', at(1), { kind: 'note' }),
      item('f', null),
      item('g', NOW - DAY),
      item('h', NOW + 15 * DAY),
    ];
    expect(findBusyStretches(items, NOW)).toEqual([]);
  });

  test('counts work the LMS lists as missing as open', () => {
    const items = [item('a', at(1), { state: 'missing' }), item('b', at(2)), item('c', at(3))];
    expect(findBusyStretches(items, NOW)).toHaveLength(1);
  });

  test('a duplicate id counts once', () => {
    expect(findBusyStretches([item('a', at(1)), item('a', at(1)), item('b', at(2))], NOW)).toEqual(
      []
    );
  });

  test('two separate busy stretches are both returned, earliest first', () => {
    const items = [
      item('a', at(0, 18)),
      item('b', at(1)),
      item('c', at(2)),
      item('d', at(10)),
      item('e', at(11)),
      item('f', at(12)),
    ];
    const stretches = findBusyStretches(items, NOW);
    expect(stretches.map(s => s.startAt)).toEqual([at(0, 18), at(10)]);
  });
});
