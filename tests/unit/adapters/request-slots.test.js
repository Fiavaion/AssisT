/**
 * The request pacing the Canvas, Moodle and Brightspace clients share: a sleep that an abort cuts
 * short, and a fixed number of in-flight slots handed from one waiting request to the next.
 */

import { abortableSleep, createSlotQueue } from '../../../src/adapters/request-slots.js';

describe('abortableSleep', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('resolves after the delay', async () => {
    const done = jest.fn();
    abortableSleep(500).then(done);
    await jest.advanceTimersByTimeAsync(499);
    expect(done).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  test('resolves at once when the signal aborts, and when it had already aborted', async () => {
    const controller = new AbortController();
    const done = jest.fn();
    abortableSleep(60000, controller.signal).then(done);
    controller.abort();
    await jest.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledTimes(1);

    await expect(abortableSleep(60000, controller.signal)).resolves.toBeUndefined();
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('createSlotQueue', () => {
  test('grants up to the limit, then hands a released slot to the longest waiter', async () => {
    const { acquire, release } = createSlotQueue(2);
    await expect(acquire()).resolves.toBe(true);
    await expect(acquire()).resolves.toBe(true);

    const order = [];
    const third = acquire().then(got => order.push(['third', got]));
    const fourth = acquire().then(got => order.push(['fourth', got]));
    await Promise.resolve();
    expect(order).toEqual([]);

    release();
    await third;
    expect(order).toEqual([['third', true]]);

    release();
    await fourth;
    expect(order).toEqual([
      ['third', true],
      ['fourth', true],
    ]);
  });

  test('an abort while waiting answers false, holds no slot and leaves the queue intact', async () => {
    const { acquire, release } = createSlotQueue(1);
    await acquire();

    const controller = new AbortController();
    const gaveUp = acquire(controller.signal);
    const patient = acquire();
    controller.abort();
    await expect(gaveUp).resolves.toBe(false);

    // The one slot goes to the request still waiting, not to the one that left.
    release();
    await expect(patient).resolves.toBe(true);

    // And it is the only slot: the next request waits until it is released.
    let next = null;
    acquire().then(got => {
      next = got;
    });
    await Promise.resolve();
    expect(next).toBeNull();
    release();
    await Promise.resolve();
    await Promise.resolve();
    expect(next).toBe(true);
  });

  test('an already aborted signal takes no slot', async () => {
    const { acquire } = createSlotQueue(1);
    const controller = new AbortController();
    controller.abort();
    await expect(acquire(controller.signal)).resolves.toBe(false);
    await expect(acquire()).resolves.toBe(true);
  });
});
