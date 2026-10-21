import { createCanvasClient } from '../../../src/adapters/canvas-api.js';

const ORIGIN = 'https://ncad.instructure.com';

function res({ status = 200, body = {}, headers = {}, raw } = {}) {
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

describe('canvas-api client', () => {
  test('makes no requests on a non-Canvas page', async () => {
    const { client, fetchImpl } = makeClient(async () => res(), { isCanvasPage: () => false });
    const result = await client.getCurrentUser();
    expect(result).toEqual({ ok: false, reason: 'not-canvas' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('GET only, same-origin relative URL, session cookie, no body', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ body: { id: 1, name: 'Sam' } }));
    const result = await client.getCurrentUser();
    expect(result).toEqual({ ok: true, data: { id: 1, name: 'Sam' } });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('/api/v1/users/self');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('same-origin');
    expect(init.body).toBeUndefined();
  });

  test('strips the while(1); prefix before parsing', async () => {
    const { client } = makeClient(async () => res({ raw: 'while(1);{"id":7}' }));
    expect(await client.getCurrentUser()).toEqual({ ok: true, data: { id: 7 } });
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
      return res({ body: { id: 1 } });
    });
    await Promise.all([
      client.getCurrentUser(),
      client.getCurrentUser(),
      client.getCurrentUser(),
      client.getCurrentUser(),
      client.getCurrentUser(),
    ]);
    expect(peak).toBe(2);
  });

  test('backs off on 429 honouring Retry-After, then succeeds', async () => {
    let n = 0;
    const { client, fetchImpl, sleep } = makeClient(async () => {
      n += 1;
      return n === 1
        ? res({ status: 429, headers: { 'Retry-After': '3' } })
        : res({ body: { id: 1 } });
    });
    const result = await client.getCurrentUser();
    expect(result.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(3000);
  });

  test('gives up with rate-limited after repeated 429s', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ status: 429 }));
    const result = await client.getCurrentUser();
    expect(result).toEqual({ ok: false, reason: 'rate-limited' });
    expect(fetchImpl.mock.calls.length).toBeLessThanOrEqual(4);
  });

  test('pauses before the next request when X-Rate-Limit-Remaining is low', async () => {
    const { client, sleep } = makeClient(async () =>
      res({ body: { id: 1 }, headers: { 'X-Rate-Limit-Remaining': '20.5' } })
    );
    await client.getCurrentUser();
    await client.getCurrentUser();
    expect(sleep).toHaveBeenCalled();
  });

  test('does not pause when quota is healthy', async () => {
    const { client, sleep } = makeClient(async () =>
      res({ body: { id: 1 }, headers: { 'X-Rate-Limit-Remaining': '600' } })
    );
    await client.getCurrentUser();
    await client.getCurrentUser();
    expect(sleep).not.toHaveBeenCalled();
  });

  test('401 returns signed-out and stops further requests', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ status: 401 }));
    expect(await client.getCurrentUser()).toEqual({ ok: false, reason: 'signed-out' });
    expect(await client.getPlannerItems({ start: 'a', end: 'b' })).toEqual({
      ok: false,
      reason: 'signed-out',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('403 returns forbidden for that call without blocking others', async () => {
    let n = 0;
    const { client } = makeClient(async () =>
      ++n === 1 ? res({ status: 403 }) : res({ body: { id: 1 } })
    );
    expect(await client.getAssignment(5, 9)).toEqual({ ok: false, reason: 'forbidden' });
    expect((await client.getCurrentUser()).ok).toBe(true);
  });

  test('network failure returns offline without throwing', async () => {
    const { client } = makeClient(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await client.getCurrentUser()).toEqual({ ok: false, reason: 'offline' });
  });

  test('unparseable body returns error, not a throw', async () => {
    const { client } = makeClient(async () => res({ raw: '<html>login</html>' }));
    expect(await client.getCurrentUser()).toEqual({ ok: false, reason: 'error' });
  });

  test('assignment detail accepts numeric ids only', async () => {
    const { client, fetchImpl } = makeClient(async () => res({ body: { id: 9 } }));
    await client.getAssignment('5', '9');
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/v1/courses/5/assignments/9');
    expect(await client.getAssignment('../conversations', '9')).toEqual({
      ok: false,
      reason: 'error',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('exposes no method that reaches inbox, rosters or other users', () => {
    const { client } = makeClient(async () => res());
    expect(Object.keys(client).sort()).toEqual(
      ['getAssignment', 'getCurrentUser', 'getMissingSubmissions', 'getPlannerItems'].sort()
    );
  });
});
