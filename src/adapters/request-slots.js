/**
 * Request pacing shared by the Canvas, Moodle and Brightspace clients: a delay that an abort cuts
 * short, and a fixed number of in-flight slots.
 *
 * Each client keeps its own queue, so one learning site's requests never wait on another's.
 *
 * @module adapters/request-slots
 */

/** How long one request may take, answer and body together, before it counts as offline. */
export const REQUEST_TIMEOUT_MS = 20000;

/**
 * The signal for one fetch: the caller's, plus a time limit. A server that takes the request and
 * never answers would otherwise leave a card loading and hold one of the in-flight slots for good.
 * The caller's own abort still reads as an abort, because the clients check the caller's signal.
 * Combined by hand: AbortSignal.any arrived in Chrome 116 and the manifest allows 109.
 *
 * @param {AbortSignal} [signal] the caller's signal
 * @param {number} ms the time limit
 * @returns {AbortSignal}
 */
export function requestSignal(signal, ms) {
  const controller = new AbortController();
  const stop = reason => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
    controller.abort(reason);
  };
  const onCallerAbort = () => stop(signal.reason);
  const timer = setTimeout(
    () => stop(new DOMException('The request took too long.', 'TimeoutError')),
    ms
  );
  if (signal?.aborted) {
    onCallerAbort();
  } else {
    signal?.addEventListener('abort', onCallerAbort, { once: true });
  }
  return controller.signal;
}

/** Wait `ms`, or less if `signal` aborts first. Always resolves. */
export function abortableSleep(ms, signal) {
  return new Promise(resolve => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/**
 * A queue that lets at most `maxInFlight` requests run at once.
 * @param {number} maxInFlight
 * @returns {{acquire: (signal?: AbortSignal) => Promise<boolean>, release: () => void}}
 */
export function createSlotQueue(maxInFlight) {
  let inFlight = 0;
  const waiting = [];

  /**
   * Take one of the in-flight slots. The slot is handed over inside release(), so nothing can slip
   * in between. Resolves false, holding no slot, when the signal aborts first.
   */
  function acquire(signal) {
    if (signal?.aborted) {
      return Promise.resolve(false);
    }
    if (inFlight < maxInFlight) {
      inFlight += 1;
      return Promise.resolve(true);
    }
    return new Promise(resolve => {
      const onAbort = () => {
        waiting.splice(waiting.indexOf(grant), 1);
        resolve(false);
      };
      const grant = () => {
        signal?.removeEventListener('abort', onAbort);
        inFlight += 1;
        resolve(true);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      waiting.push(grant);
    });
  }

  function release() {
    inFlight -= 1;
    waiting.shift()?.();
  }

  return { acquire, release };
}
