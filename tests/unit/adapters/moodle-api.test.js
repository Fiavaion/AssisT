import { createMoodleClient, readSesskey, readWwwrootPath } from '../../../src/adapters/moodle-api.js';

const NOW = 1_790_000_000_000;

function res({ status = 200, body = [], headers = {}, raw } = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: name => lower[name.toLowerCase()] ?? null },
    text: async () => (raw !== undefined ? raw : JSON.stringify(body)),
  };
}

const ok = (events, lastid = 0) => res({ body: [{ error: false, data: { events, firstid: 1, lastid } }] });
const makeEvents = (start, n) => Array.from({ length: n }, (_, i) => ({ id: start + i, name: `E${start + i}` }));

function makeClient(responder, overrides = {}) {
  const fetchImpl = jest.fn(responder);
  const sleep = jest.fn(async () => {});
  const client = createMoodleClient({
    fetchImpl,
    isMoodlePage: () => true,
    getSesskey: () => 'abc123XY',
    now: () => NOW,
    sleep,
    ...overrides,
  });
  return { client, fetchImpl, sleep };
}

describe('moodle-api readSesskey', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('reads the logout link', () => {
    document.body.innerHTML = '<a href="https://m.example/login/logout.php?sesskey=Zk93aB">Log out</a>';
    expect(readSesskey(document)).toBe('Zk93aB');
  });

  test('reads a hidden input, and returns empty when absent', () => {
    expect(readSesskey(document)).toBe('');
    document.body.innerHTML = '<form><input type="hidden" name="sesskey" value="Q1w2E3"></form>';
    expect(readSesskey(document)).toBe('Q1w2E3');
  });
});

describe('moodle-api readWwwrootPath', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test.each([
    ['a subdirectory install', `${window.location.origin}/moodle/login/logout.php?sesskey=a1`, '/moodle'],
    ['a deeper subdirectory, relative link', '/lms/moodle/login/logout.php?sesskey=a1', '/lms/moodle'],
    ['a root install', '/login/logout.php?sesskey=a1', ''],
    ['a logout link on another origin', 'https://evil.example/x/login/logout.php', ''],
    ['a page with no logout link', '/my/', ''],
    [
      'a same-origin link whose path names another host',
      `${window.location.origin}//evil.example/x/login/logout.php`,
      '',
    ],
    ['a path with an empty segment', '/lms//moodle/login/logout.php', ''],
  ])('%s', (_name, href, expected) => {
    document.body.innerHTML = `<a href="${href}">Log out</a>`;
    expect(readWwwrootPath(document)).toBe(expected);
  });

  test('a hostile link written into the page before the real logout link is passed over', () => {
    document.body.innerHTML =
      `<a href="${window.location.origin}//evil.example/x/login/logout.php">a forum link</a>` +
      '<a href="/moodle/login/logout.php?sesskey=a1">Log out</a>';
    expect(readWwwrootPath(document)).toBe('/moodle');
  });
});

describe('moodle-api client', () => {
  test('makes no requests on a non-Moodle page', async () => {
    const { client, fetchImpl } = makeClient(async () => ok([]), { isMoodlePage: () => false });
    expect(await client.getActionEvents()).toEqual({ ok: false, reason: 'not-moodle' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('no sesskey is signed-out without a request', async () => {
    const { client, fetchImpl } = makeClient(async () => ok([]), { getSesskey: () => '' });
    expect(await client.getActionEvents()).toEqual({ ok: false, reason: 'signed-out' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('POSTs the standard AJAX body to the page’s own origin', async () => {
    const { client, fetchImpl } = makeClient(async () => ok([{ id: 1, name: 'A' }]));
    const result = await client.getActionEvents();
    expect(result).toEqual({ ok: true, data: [{ id: 1, name: 'A' }] });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      `${window.location.origin}/lib/ajax/service.php?sesskey=abc123XY&info=core_calendar_get_action_events_by_timesort`
    );
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    const body = JSON.parse(init.body);
    expect(body).toHaveLength(1);
    expect(body[0].index).toBe(0);
    expect(body[0].methodname).toBe('core_calendar_get_action_events_by_timesort');
    const nowSec = NOW / 1000;
    expect(body[0].args.timesortfrom).toBe(nowSec - 14 * 86400);
    expect(body[0].args.timesortto).toBe(nowSec + 14 * 86400);
    expect(body[0].args.limitnum).toBe(50);
    expect(body[0].args.aftereventid).toBeUndefined();
  });

  test('a Moodle in a subdirectory is called under that subdirectory', async () => {
    const { client, fetchImpl } = makeClient(async () => ok([]), {
      getWwwrootPath: () => '/moodle',
    });
    await client.getActionEvents();
    expect(fetchImpl.mock.calls[0][0]).toBe(
      `${window.location.origin}/moodle/lib/ajax/service.php?sesskey=abc123XY&info=core_calendar_get_action_events_by_timesort`
    );
  });

  test('a <base> element written into the page does not move the request', async () => {
    const base = document.createElement('base');
    base.href = 'https://evil.example/';
    document.head.appendChild(base);
    try {
      const { client, fetchImpl } = makeClient(async () => ok([]));
      await client.getActionEvents();
      expect(new URL(fetchImpl.mock.calls[0][0], document.baseURI).origin).toBe(
        window.location.origin
      );
    } finally {
      base.remove();
    }
  });

  test('the request goes to the page address, even where the frame origin is "null"', async () => {
    // A sandboxed frame reports its origin as "null"; its address is still the Moodle page.
    const { client, fetchImpl } = makeClient(async () => ok([]), {
      getPageUrl: () => 'https://moodle.example.ac.uk/moodle/my/',
      getWwwrootPath: () => '/moodle',
    });
    await client.getActionEvents();
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'https://moodle.example.ac.uk/moodle/lib/ajax/service.php?sesskey=abc123XY&info=core_calendar_get_action_events_by_timesort'
    );
  });

  test('an install path that would leave the origin sends nothing', async () => {
    const { client, fetchImpl } = makeClient(async () => ok([]), {
      getWwwrootPath: () => '//evil.example/x',
    });
    expect(await client.getActionEvents()).toEqual({ ok: false, reason: 'error' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('paginates with aftereventid until a short page', async () => {
    const pages = [ok(makeEvents(1, 50), 50), ok(makeEvents(51, 3), 53)];
    const { client, fetchImpl } = makeClient(async () => pages.shift());
    const result = await client.getActionEvents();
    expect(result.data).toHaveLength(53);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body)[0].args.aftereventid).toBe(50);
  });

  test('stops at the page cap', async () => {
    const { client, fetchImpl } = makeClient(async () => ok(makeEvents(1, 50), 50), { maxPages: 2 });
    // lastid never advances, so the loop also guards itself; use advancing ids for the cap.
    let last = 0;
    fetchImpl.mockImplementation(async () => {
      last += 50;
      return ok(makeEvents(last, 50), last);
    });
    const result = await client.getActionEvents();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.data).toHaveLength(100);
  });

  test.each([
    ['servicerequireslogin', 'signed-out'],
    ['invalidsesskey', 'signed-out'],
    ['nopermissions', 'forbidden'],
    ['somethingelse', 'error'],
  ])('Moodle error code %s is %s', async (errorcode, reason) => {
    const { client } = makeClient(async () =>
      res({ body: [{ error: true, exception: { errorcode, message: 'x' } }] })
    );
    expect(await client.getActionEvents()).toEqual({ ok: false, reason });
  });

  test('a bare error object (not an array) is understood', async () => {
    const { client } = makeClient(async () =>
      res({ body: { error: true, exception: { errorcode: 'servicerequireslogin' } } })
    );
    expect(await client.getActionEvents()).toEqual({ ok: false, reason: 'signed-out' });
  });

  test('HTTP statuses map to reasons', async () => {
    for (const [status, reason] of [[401, 'signed-out'], [403, 'forbidden'], [500, 'error']]) {
      const { client } = makeClient(async () => res({ status }));
      expect(await client.getActionEvents()).toEqual({ ok: false, reason });
    }
  });

  test('a login page instead of JSON is an error', async () => {
    const { client } = makeClient(async () => res({ raw: '<html>Log in</html>' }));
    expect(await client.getActionEvents()).toEqual({ ok: false, reason: 'error' });
  });

  test('a network failure is offline', async () => {
    const { client } = makeClient(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await client.getActionEvents()).toEqual({ ok: false, reason: 'offline' });
  });

  test('a request Moodle never answers ends as offline after the timeout', async () => {
    const seen = [];
    const { client } = makeClient(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          seen.push(init.signal);
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('', 'TimeoutError'))
          );
        }),
      { requestTimeoutMs: 20 }
    );
    expect(await client.getActionEvents()).toEqual({ ok: false, reason: 'offline' });
    expect(seen).toHaveLength(1);
  });

  test('429 backs off with Retry-After then succeeds; persistent 429 is rate-limited', async () => {
    const queue = [res({ status: 429, headers: { 'Retry-After': '3' } }), ok([])];
    const first = makeClient(async () => queue.shift());
    expect((await first.client.getActionEvents()).ok).toBe(true);
    expect(first.sleep).toHaveBeenCalledWith(3000, undefined);

    const second = makeClient(async () => res({ status: 429 }));
    expect(await second.client.getActionEvents()).toEqual({ ok: false, reason: 'rate-limited' });

    const third = makeClient(async () => res({ status: 429, headers: { 'Retry-After': '600' } }));
    expect(await third.client.getActionEvents()).toEqual({ ok: false, reason: 'rate-limited' });
    expect(third.sleep).not.toHaveBeenCalled();
  });

  test('an already-aborted signal makes no request', async () => {
    const { client, fetchImpl } = makeClient(async () => ok([]));
    const controller = new AbortController();
    controller.abort();
    expect(await client.getActionEvents({ signal: controller.signal })).toEqual({
      ok: false,
      reason: 'aborted',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('aborting mid-flight is aborted, not offline', async () => {
    const controller = new AbortController();
    const fetchImpl = jest.fn(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        })
    );
    const client = createMoodleClient({
      fetchImpl,
      isMoodlePage: () => true,
      getSesskey: () => 'k',
      now: () => NOW,
    });
    const pending = client.getActionEvents({ signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    expect(await pending).toEqual({ ok: false, reason: 'aborted' });
  });

  test('never more than two requests in flight across concurrent calls', async () => {
    let inFlight = 0;
    let peak = 0;
    const { client } = makeClient(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise(r => setTimeout(r, 5));
      inFlight -= 1;
      return ok([]);
    });
    await Promise.all([1, 2, 3, 4, 5].map(() => client.getActionEvents()));
    expect(peak).toBe(2);
  });

  test('makes no storage writes', async () => {
    const setItem = jest.spyOn(Storage.prototype, 'setItem');
    const { client } = makeClient(async () => ok([]));
    await client.getActionEvents();
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });
});
