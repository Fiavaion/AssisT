import {
  pickStartItem,
  firstSmallStep,
  formatClock,
  createCountdown,
  START_MS,
} from '../../../src/features/companion/start-small.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 10, 2, 9, 0, 0).getTime();
const item = (id, dueAt, extra = {}) => ({
  id,
  title: id,
  dueAt,
  kind: 'assignment',
  state: 'open',
  ...extra,
});
const SHAME = /overdue|\blate\b|missed|failed|\bfail\b|urgent/i;

describe('pickStartItem', () => {
  test('null when nothing is waiting', () => {
    expect(pickStartItem([], NOW)).toBeNull();
    expect(pickStartItem([item('a', NOW + DAY, { state: 'submitted' })], NOW)).toBeNull();
    expect(pickStartItem([item('a', NOW + DAY, { kind: 'event' })], NOW)).toBeNull();
  });

  test('the open item due soonest', () => {
    const picked = pickStartItem(
      [item('later', NOW + 5 * DAY), item('soon', NOW + DAY), item('mid', NOW + 2 * DAY)],
      NOW
    );
    expect(picked.id).toBe('soon');
  });

  test('prefers upcoming work to work whose date has passed', () => {
    const picked = pickStartItem([item('past', NOW - DAY), item('next', NOW + 3 * DAY)], NOW);
    expect(picked.id).toBe('next');
  });

  test('falls back to the most recent open past item, then to undated work', () => {
    expect(pickStartItem([item('old', NOW - 5 * DAY), item('recent', NOW - DAY)], NOW).id).toBe(
      'recent'
    );
    expect(pickStartItem([item('none', null)], NOW).id).toBe('none');
  });
});

describe('firstSmallStep', () => {
  test.each(['assignment', 'quiz', 'discussion', 'page', 'other', 'mystery'])(
    '%s gets a calm small step',
    kind => {
      const step = firstSmallStep({ kind });
      expect(step.length).toBeGreaterThan(10);
      expect(step).not.toMatch(SHAME);
    }
  );
});

describe('formatClock', () => {
  test('minutes and seconds, rounding up', () => {
    expect(formatClock(600000)).toBe('10:00');
    expect(formatClock(599001)).toBe('10:00');
    expect(formatClock(61000)).toBe('1:01');
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(-5)).toBe('0:00');
  });
});

describe('createCountdown', () => {
  function rig() {
    let t = 1000;
    let tick = null;
    const timers = { cleared: 0 };
    const events = [];
    const countdown = createCountdown({
      now: () => t,
      setIntervalFn: fn => {
        tick = fn;
        return 7;
      },
      clearIntervalFn: id => {
        if (id === 7) {
          timers.cleared += 1;
          tick = null;
        }
      },
      onTick: ms => events.push(['tick', ms]),
      onEnd: () => events.push(['end']),
    });
    return {
      countdown,
      events,
      timers,
      advance: ms => {
        t += ms;
        tick?.();
      },
      ticking: () => tick !== null,
    };
  }

  test('is ten minutes and reports the time left', () => {
    const r = rig();
    expect(START_MS).toBe(600000);
    r.countdown.start();
    expect(r.countdown.state()).toBe('running');
    r.advance(1000);
    expect(r.events.at(-1)).toEqual(['tick', 599000]);
  });

  test('pause holds the time, resume carries on', () => {
    const r = rig();
    r.countdown.start();
    r.advance(60000);
    r.countdown.pause();
    expect(r.countdown.state()).toBe('paused');
    expect(r.ticking()).toBe(false);
    expect(r.countdown.remainingMs()).toBe(540000);
    r.countdown.resume();
    r.advance(40000);
    expect(r.countdown.remainingMs()).toBe(500000);
  });

  test('ends once, announcing the end and stopping the timer', () => {
    const r = rig();
    r.countdown.start();
    r.advance(START_MS + 50);
    expect(r.events.filter(e => e[0] === 'end')).toHaveLength(1);
    expect(r.countdown.state()).toBe('done');
    expect(r.ticking()).toBe(false);
  });

  test('stop clears the timer and never ends', () => {
    const r = rig();
    r.countdown.start();
    r.countdown.stop();
    expect(r.countdown.state()).toBe('stopped');
    expect(r.ticking()).toBe(false);
    expect(r.events.some(e => e[0] === 'end')).toBe(false);
  });

  test('starting twice does not leave a second timer running', () => {
    const r = rig();
    r.countdown.start();
    r.countdown.start();
    expect(r.timers.cleared).toBe(1);
  });
});
