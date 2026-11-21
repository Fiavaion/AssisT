import { createCanvasClient, getSharedCanvasClient } from '../../../src/adapters/canvas-api.js';

const ORIGIN = 'https://ncad.instructure.com';

function res({ status = 200, body = [], headers = {}, raw } = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: name => lower[name.toLowerCase()] ?? null },
    text: async () => (raw !== undefined ? raw : JSON.stringify(body)),
  };
}

function makeClient(responder, overrides = {}) {
  const fetchImpl = jest.fn(responder);
  const sleep = jest.fn(async () => {});
  const client = createCanvasClient({
    fetchImpl,
    origin: ORIGIN,
    isCanvasPage: () => true,
    sleep,
    ...overrides,
  });
  return { client, fetchImpl, sleep };
}

/** A fetch that never answers until it is aborted, the way a stalled request behaves. */
function stalledFetch(tracker) {
  return jest.fn((_url, init) => {
    tracker.calls += 1;
    tracker.inFlight += 1;
    tracker.peak = Math.max(tracker.peak, tracker.inFlight);
    return new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        tracker.inFlight -= 1;
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });
  });
}

/**
 * A fetch gets the caller's signal plus a time limit, so it is not the caller's object; what
 * matters is that cancelling the caller's request cancels the fetch.
 */
function expectFollowsCaller(fetchSignal, controller) {
  expect(fetchSignal.aborted).toBe(false);
  controller.abort();
  expect(fetchSignal.aborted).toBe(true);
}

const flush = async () => {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
};

describe('canvas-api client', () => {
  test('makes no requests on a non-Canvas page', async () => {
    const { client, fetchImpl } = makeClient(async () => res(), { isCanvasPage: () => false });
    const result = await client.getMissingSubmissions();
    expect(result).toEqual({ ok: false, reason: 'not-canvas' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('GET only, same-origin relative URL, session cookie, no body', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ body: [{ id: 1 }] }));
    const result = await client.getMissingSubmissions();
    expect(result).toEqual({ ok: true, data: [{ id: 1 }] });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url.startsWith('/api/v1/users/self/missing_submissions?')).toBe(true);
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('same-origin');
    expect(init.body).toBeUndefined();
  });

  test('strips the while(1); prefix before parsing', async () => {
    const { client } = makeClient(async () => res({ raw: 'while(1);[{"id":7}]' }));
    expect(await client.getMissingSubmissions()).toEqual({ ok: true, data: [{ id: 7 }] });
  });

  test('planner items pass the date window and per_page=50', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ body: [] }));
    await client.getPlannerItems({ start: '2026-10-20T00:00:00Z', end: '2026-11-03T00:00:00Z' });
    const url = new URL(fetchImpl.mock.calls[0][0], ORIGIN);
    expect(url.pathname).toBe('/api/v1/planner/items');
    expect(url.searchParams.get('start_date')).toBe('2026-10-20T00:00:00Z');
    expect(url.searchParams.get('end_date')).toBe('2026-11-03T00:00:00Z');
    expect(url.searchParams.get('per_page')).toBe('50');
  });

  test('follows Link rel=next across pages and concatenates', async () => {
    const calls = [];
    const { client, fetchImpl } = makeClient(async url => {
      calls.push(url);
      if (calls.length === 1) {
        return res({
          body: [{ id: 1 }],
          headers: {
            Link: `<${ORIGIN}/api/v1/users/self/missing_submissions?page=2&per_page=50>; rel="next", <${ORIGIN}/x?page=1>; rel="first"`,
          },
        });
      }
      return res({ body: [{ id: 2 }] });
    });
    const result = await client.getMissingSubmissions();
    expect(result).toEqual({ ok: true, data: [{ id: 1 }, { id: 2 }] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(calls[1]).toBe('/api/v1/users/self/missing_submissions?page=2&per_page=50');
  });

  test('never follows a next link to a different origin', async () => {
    const { client, fetchImpl } = makeClient(async () =>
      res({
        body: [{ id: 1 }],
        headers: { Link: '<https://evil.example/api/v1/planner/items?page=2>; rel="next"' },
      })
    );
    const result = await client.getPlannerItems({ start: 'a', end: 'b' });
    expect(result).toEqual({ ok: true, data: [{ id: 1 }] });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('caps the number of pages', async () => {
    const { client, fetchImpl } = makeClient(
      async () =>
        res({
          body: [{ id: 1 }],
          headers: { Link: `<${ORIGIN}/api/v1/planner/items?page=9>; rel="next"` },
        }),
      { maxPages: 3 }
    );
    const result = await client.getPlannerItems({ start: 'a', end: 'b' });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(result.data).toHaveLength(3);
  });

  test('never has more than 2 requests in flight', async () => {
    let inFlight = 0;
    let peak = 0;
    const { client } = makeClient(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise(r => setTimeout(r, 5));
      inFlight -= 1;
      return res({ body: [{ id: 1 }] });
    });
    await Promise.all([
      client.getMissingSubmissions(),
      client.getMissingSubmissions(),
      client.getPlannerItems({ start: 'a', end: 'b' }),
      client.getPlannerItems({ start: 'a', end: 'b' }),
      client.getMissingSubmissions(),
    ]);
    expect(peak).toBe(2);
  });

  test('backs off on 429 honouring a short Retry-After, then succeeds', async () => {
    let n = 0;
    const { client, fetchImpl, sleep } = makeClient(async () => {
      n += 1;
      return n === 1 ? res({ status: 429, headers: { 'Retry-After': '3' } }) : res({ body: [] });
    });
    const result = await client.getMissingSubmissions();
    expect(result.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep.mock.calls[0][0]).toBe(3000);
  });

  test('a Retry-After longer than a minute is not waited out: rate-limited at once', async () => {
    const { client, fetchImpl, sleep } = makeClient(async () =>
      res({ status: 429, headers: { 'Retry-After': '86400' } })
    );
    const result = await client.getMissingSubmissions();
    expect(result).toEqual({ ok: false, reason: 'rate-limited' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  test('back-off across retries never adds up to more than a minute', async () => {
    const { client, sleep } = makeClient(async () =>
      res({ status: 429, headers: { 'Retry-After': '45' } })
    );
    const result = await client.getMissingSubmissions();
    expect(result).toEqual({ ok: false, reason: 'rate-limited' });
    const total = sleep.mock.calls.reduce((sum, [ms]) => sum + ms, 0);
    expect(total).toBeLessThanOrEqual(60000);
  });

  test('gives up with rate-limited after repeated 429s', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ status: 429 }));
    const result = await client.getMissingSubmissions();
    expect(result).toEqual({ ok: false, reason: 'rate-limited' });
    expect(fetchImpl.mock.calls.length).toBeLessThanOrEqual(4);
  });

  test('pauses before the next request when X-Rate-Limit-Remaining is low', async () => {
    const { client, sleep } = makeClient(async () =>
      res({ body: [], headers: { 'X-Rate-Limit-Remaining': '20.5' } })
    );
    await client.getMissingSubmissions();
    await client.getMissingSubmissions();
    expect(sleep).toHaveBeenCalled();
  });

  test('does not pause when quota is healthy', async () => {
    const { client, sleep } = makeClient(async () =>
      res({ body: [], headers: { 'X-Rate-Limit-Remaining': '600' } })
    );
    await client.getMissingSubmissions();
    await client.getMissingSubmissions();
    expect(sleep).not.toHaveBeenCalled();
  });

  test('401 returns signed-out and stops further requests', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ status: 401 }));
    expect(await client.getMissingSubmissions()).toEqual({ ok: false, reason: 'signed-out' });
    expect(await client.getPlannerItems({ start: 'a', end: 'b' })).toEqual({
      ok: false,
      reason: 'signed-out',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('403 returns forbidden for that call without blocking others', async () => {
    let n = 0;
    const { client } = makeClient(async () =>
      ++n === 1 ? res({ status: 403 }) : res({ body: [] })
    );
    expect(await client.getMissingSubmissions()).toEqual({ ok: false, reason: 'forbidden' });
    expect((await client.getPlannerItems({ start: 'a', end: 'b' })).ok).toBe(true);
  });

  test('network failure returns offline without throwing', async () => {
    const { client } = makeClient(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await client.getMissingSubmissions()).toEqual({ ok: false, reason: 'offline' });
  });

  test('unparseable body returns error, not a throw', async () => {
    const { client } = makeClient(async () => res({ raw: '<html>login</html>' }));
    expect(await client.getMissingSubmissions()).toEqual({ ok: false, reason: 'error' });
  });

  test('forgetSignedOut lets the next call ask again, so signing in elsewhere recovers', async () => {
    let n = 0;
    const { client, fetchImpl } = makeClient(async () =>
      ++n === 1 ? res({ status: 401 }) : res({ body: [{ id: 3 }] })
    );
    expect(await client.getMissingSubmissions()).toEqual({ ok: false, reason: 'signed-out' });
    client.forgetSignedOut();
    expect(await client.getMissingSubmissions()).toEqual({ ok: true, data: [{ id: 3 }] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  test('exposes only the reads the companion cards need, plus reset and observe', () => {
    const { client } = makeClient(async () => res());
    expect(Object.keys(client).sort()).toEqual([
      'forgetSignedOut',
      'getAssignment',
      'getCourse',
      'getCourseModules',
      'getCoursePage',
      'getCourseSubmissions',
      'getCourses',
      'getMissingSubmissions',
      'getOwnSubmission',
      'getPlannerItems',
      'observeRequests',
    ]);
  });
});

describe('observeRequests', () => {
  test('tells each observer of every request: url, init and the answer to come', async () => {
    const { client } = makeClient(async () => res({ body: [{ id: 1 }] }));
    const seen = [];
    client.observeRequests((url, init, answer) => seen.push({ url, init, answer }));
    const controller = new AbortController();
    await client.getMissingSubmissions({ signal: controller.signal });
    expect(seen).toHaveLength(1);
    expect(seen[0].url.startsWith('/api/v1/users/self/missing_submissions?')).toBe(true);
    // Observers are told of the request as the caller made it, with the caller's own signal.
    expect(seen[0].init.signal).toBe(controller.signal);
    expect((await seen[0].answer).status).toBe(200);
  });

  test('the returned function stops the observer', async () => {
    const { client } = makeClient(async () => res());
    const observer = jest.fn();
    const stop = client.observeRequests(observer);
    await client.getMissingSubmissions();
    stop();
    await client.getMissingSubmissions();
    expect(observer).toHaveBeenCalledTimes(1);
  });

  test('an observer that throws never breaks the request', async () => {
    const { client } = makeClient(async () => res({ body: [{ id: 1 }] }));
    client.observeRequests(() => {
      throw new Error('observer broke');
    });
    expect(await client.getMissingSubmissions()).toEqual({ ok: true, data: [{ id: 1 }] });
  });

  test('a failed fetch still reads as offline with an observer attached', async () => {
    const { client } = makeClient(async () => {
      throw new TypeError('Failed to fetch');
    });
    let answer;
    client.observeRequests((_url, _init, a) => {
      answer = a;
    });
    expect(await client.getMissingSubmissions()).toEqual({ ok: false, reason: 'offline' });
    await expect(answer).rejects.toThrow('Failed to fetch');
  });

  test('a request Canvas never answers ends as offline and gives its slot back', async () => {
    const tracker = { calls: 0, inFlight: 0, peak: 0 };
    const client = createCanvasClient({
      fetchImpl: stalledFetch(tracker),
      origin: ORIGIN,
      isCanvasPage: () => true,
      requestTimeoutMs: 20,
    });
    const results = await Promise.all([
      client.getMissingSubmissions(),
      client.getMissingSubmissions(),
      client.getMissingSubmissions(),
    ]);
    expect(results).toEqual(Array(3).fill({ ok: false, reason: 'offline' }));
    // The third waited for a slot and still got one: a stalled request does not hold it for good.
    expect(tracker.calls).toBe(3);
    expect(tracker.inFlight).toBe(0);
  });
});

describe('cancelling', () => {
  test('aborting ends requests in flight, frees their slots, and queued ones never start', async () => {
    const tracker = { calls: 0, inFlight: 0, peak: 0 };
    const client = createCanvasClient({
      fetchImpl: stalledFetch(tracker),
      origin: ORIGIN,
      isCanvasPage: () => true,
    });
    const controller = new AbortController();
    const { signal } = controller;
    const pending = [
      client.getPlannerItems({ start: 'a', end: 'b', signal }),
      client.getMissingSubmissions({ signal }),
      client.getMissingSubmissions({ signal }),
      client.getPlannerItems({ start: 'a', end: 'b', signal }),
    ];
    await flush();
    expect(tracker.calls).toBe(2);

    controller.abort();
    const results = await Promise.all(pending);
    await flush();

    expect(results).toEqual(Array(4).fill({ ok: false, reason: 'aborted' }));
    expect(tracker.calls).toBe(2);
    expect(tracker.inFlight).toBe(0);
    expect(tracker.peak).toBe(2);

    // The slots are free again for the next caller.
    client.getMissingSubmissions({ signal: new AbortController().signal });
    client.getMissingSubmissions({ signal: new AbortController().signal });
    await flush();
    expect(tracker.calls).toBe(4);
    expect(tracker.inFlight).toBe(2);
  });

  test('an abort during a 429 back-off ends the wait at once and fetches nothing more', async () => {
    const fetchImpl = jest.fn(async () => res({ status: 429, headers: { 'Retry-After': '30' } }));
    const client = createCanvasClient({ fetchImpl, origin: ORIGIN, isCanvasPage: () => true });
    const controller = new AbortController();
    const pending = client.getMissingSubmissions({ signal: controller.signal });
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const started = Date.now();
    controller.abort();
    expect(await pending).toEqual({ ok: false, reason: 'aborted' });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('an abort between pages stops paginating', async () => {
    const controller = new AbortController();
    const fetchImpl = jest.fn(async () => {
      controller.abort();
      return res({
        body: [{ id: 1 }],
        headers: { Link: `<${ORIGIN}/api/v1/planner/items?page=2>; rel="next"` },
      });
    });
    const client = createCanvasClient({ fetchImpl, origin: ORIGIN, isCanvasPage: () => true });
    const result = await client.getPlannerItems({
      start: 'a',
      end: 'b',
      signal: controller.signal,
    });
    expect(result).toEqual({ ok: false, reason: 'aborted' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('each request carries the signal so the browser can cancel it', async () => {
    const { client, fetchImpl } = makeClient(async () => res());
    const controller = new AbortController();
    await client.getMissingSubmissions({ signal: controller.signal });
    expectFollowsCaller(fetchImpl.mock.calls[0][1].signal, controller);
  });
});

describe('canvas-api: one assignment and the student’s own submission', () => {
  test('reads one assignment as an object, GET only, same origin', async () => {
    const assignment = { id: 22, name: 'Essay', rubric: [] };
    const { client, fetchImpl } = makeClient(async () =>
      res({ raw: `while(1);${JSON.stringify(assignment)}` })
    );
    const result = await client.getAssignment({ courseId: '7', assignmentId: '22' });
    expect(result).toEqual({ ok: true, data: assignment });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('/api/v1/courses/7/assignments/22');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('same-origin');
  });

  test('reads the student’s own submission with comments and rubric assessment', async () => {
    const submission = { id: 5, submission_comments: [], rubric_assessment: {} };
    const { client, fetchImpl } = makeClient(async () => res({ body: submission }));
    const result = await client.getOwnSubmission({ courseId: 7, assignmentId: 22 });
    expect(result).toEqual({ ok: true, data: submission });
    const url = new URL(fetchImpl.mock.calls[0][0], ORIGIN);
    expect(url.pathname).toBe('/api/v1/courses/7/assignments/22/submissions/self');
    expect(url.searchParams.getAll('include[]')).toEqual([
      'submission_comments',
      'rubric_assessment',
    ]);
  });

  test.each([
    ['7/../users', '22'],
    ['7', '22?x=1'],
    ['', '22'],
    ['7', undefined],
    ['-1', '2'],
  ])('refuses ids that are not plain numbers (%p, %p) without fetching', async (c, a) => {
    const { client, fetchImpl } = makeClient(async () => res({ body: {} }));
    expect(await client.getAssignment({ courseId: c, assignmentId: a })).toEqual({
      ok: false,
      reason: 'error',
    });
    expect(await client.getOwnSubmission({ courseId: c, assignmentId: a })).toEqual({
      ok: false,
      reason: 'error',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('an array where an object belongs is an error, not data', async () => {
    const { client } = makeClient(async () => res({ body: [{ id: 1 }] }));
    expect(await client.getAssignment({ courseId: 7, assignmentId: 22 })).toEqual({
      ok: false,
      reason: 'error',
    });
  });

  test('a 401 reads as signed out, and the abort signal reaches fetch', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ status: 401 }));
    const controller = new AbortController();
    expect(
      await client.getAssignment({ courseId: 7, assignmentId: 22, signal: controller.signal })
    ).toEqual({ ok: false, reason: 'signed-out' });
    expectFollowsCaller(fetchImpl.mock.calls[0][1].signal, controller);
  });

  test('not a Canvas page: no request', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ body: {} }), {
      isCanvasPage: () => false,
    });
    expect(await client.getOwnSubmission({ courseId: 7, assignmentId: 22 })).toEqual({
      ok: false,
      reason: 'not-canvas',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('canvas-api: courses, feedback across a course, modules and pages', () => {
  test('lists the active courses, with their enrollments', async () => {
    const { client, fetchImpl } = makeClient(async () =>
      res({ body: [{ id: 7, name: 'Design' }] })
    );
    expect(await client.getCourses()).toEqual({ ok: true, data: [{ id: 7, name: 'Design' }] });
    const url = new URL(fetchImpl.mock.calls[0][0], ORIGIN);
    expect(url.pathname).toBe('/api/v1/courses');
    // No enrollment_type filter: Canvas leaves Student View's test student out of it.
    expect(url.searchParams.has('enrollment_type')).toBe(false);
    expect(url.searchParams.get('enrollment_state')).toBe('active');
  });

  test('reads the student’s own submissions in one course, with comments, rubric and assignment', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ body: [{ id: 1 }] }));
    expect(await client.getCourseSubmissions({ courseId: 7 })).toEqual({
      ok: true,
      data: [{ id: 1 }],
    });
    const url = new URL(fetchImpl.mock.calls[0][0], ORIGIN);
    expect(url.pathname).toBe('/api/v1/courses/7/students/submissions');
    // No student_ids: Canvas then answers for the signed-in student only.
    expect(url.searchParams.has('student_ids[]')).toBe(false);
    expect(url.searchParams.getAll('include[]')).toEqual([
      'submission_comments',
      'rubric_assessment',
      'assignment',
    ]);
  });

  test('reads a course’s modules with their items', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ body: [{ id: 3, items: [] }] }));
    expect(await client.getCourseModules({ courseId: '7' })).toEqual({
      ok: true,
      data: [{ id: 3, items: [] }],
    });
    const url = new URL(fetchImpl.mock.calls[0][0], ORIGIN);
    expect(url.pathname).toBe('/api/v1/courses/7/modules');
    expect(url.searchParams.getAll('include[]')).toEqual(['items']);
  });

  test('reads one course, for its name', async () => {
    const { client, fetchImpl } = makeClient(async () =>
      res({ body: { id: 7, name: 'Y2 T2 Moving Image Design', course_code: 'Y2T2-MID' } })
    );
    const controller = new AbortController();
    expect(await client.getCourse({ courseId: 7, signal: controller.signal })).toEqual({
      ok: true,
      data: { id: 7, name: 'Y2 T2 Moving Image Design', course_code: 'Y2T2-MID' },
    });
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/v1/courses/7');
    expect(fetchImpl.mock.calls[0][1].method).toBe('GET');
    expectFollowsCaller(fetchImpl.mock.calls[0][1].signal, controller);
  });

  test('refuses a course id that is not a plain number without fetching', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ body: {} }));
    expect(await client.getCourse({ courseId: '7/../8' })).toEqual({ ok: false, reason: 'error' });
    expect(await client.getCourse({})).toEqual({ ok: false, reason: 'error' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('reads one course page by its url slug, encoded', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ body: { body: '<p>Hi</p>' } }));
    expect(await client.getCoursePage({ courseId: 7, pageUrl: 'week-1-intro' })).toEqual({
      ok: true,
      data: { body: '<p>Hi</p>' },
    });
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/v1/courses/7/pages/week-1-intro');
  });

  test.each(['../users/self', 'a/b', '', 'x?y=1', undefined])(
    'refuses a page slug that could leave the course (%p) without fetching',
    async slug => {
      const { client, fetchImpl } = makeClient(async () => res({ body: {} }));
      expect(await client.getCoursePage({ courseId: 7, pageUrl: slug })).toEqual({
        ok: false,
        reason: 'error',
      });
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  );

  test('refuses course ids that are not plain numbers without fetching', async () => {
    const { client, fetchImpl } = makeClient(async () => res());
    expect(await client.getCourseSubmissions({ courseId: '7/../8' })).toEqual({
      ok: false,
      reason: 'error',
    });
    expect(await client.getCourseModules({ courseId: '' })).toEqual({ ok: false, reason: 'error' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('getSharedCanvasClient', () => {
  test('hands every caller in the content script the same client', () => {
    const first = getSharedCanvasClient();
    expect(getSharedCanvasClient()).toBe(first);
    expect(typeof first.getAssignment).toBe('function');
    expect(typeof first.getPlannerItems).toBe('function');
  });
});
