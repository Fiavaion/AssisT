/**
 * Request pacing shared by the Canvas, Moodle and Brightspace clients: a delay that an abort cuts
 * short, and a fixed number of in-flight slots.
 *
 * Each client keeps its own queue, so one learning site's requests never wait on another's.
 *
 * @module adapters/request-slots
 */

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
