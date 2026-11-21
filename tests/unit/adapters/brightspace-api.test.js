import { createBrightspaceClient } from '../../../src/adapters/brightspace-api.js';

// Fixtures follow D2L Valence docs (unconfirmed against a live tenant):
// versions: https://docs.valence.desire2learn.com/about/versions.html
// myenrollments: https://docs.valence.desire2learn.com/res/enroll.html
// dropbox folders: https://docs.valence.desire2learn.com/res/dropbox.html
const VERSIONS = [
  { ProductCode: 'lp', LatestVersion: '1.49', SupportedVersions: ['1.48', '1.49'] },
  { ProductCode: 'le', LatestVersion: '1.82', SupportedVersions: ['1.81', '1.82'] },
];

const course = (id, name, extra = {}) => ({
  OrgUnit: { Id: id, Type: { Id: 3, Code: 'Course Offering', Name: 'Course Offering' }, Name: name },
  Access: { IsActive: true, CanAccess: true },
  ...extra,
});

function res({ status = 200, body = [], headers = {}, raw, redirected = false } = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    ok: status >= 200 && status < 300,
    redirected,
    headers: { get: name => lower[name.toLowerCase()] ?? null },
    text: async () => (raw !== undefined ? raw : JSON.stringify(body)),
  };
}

/** Routes by path prefix; unknown paths fail the test loudly. */
function router(routes) {
  return jest.fn(async (url, init) => {
    const key = Object.keys(routes).find(prefix => url.startsWith(prefix));
    if (!key) {
      throw new Error(`unexpected request ${url}`);
    }
    const value = routes[key];
    return typeof value === 'function' ? value(url, init) : value;
  });
}

function makeClient(routes, overrides = {}) {
  const fetchImpl = typeof routes === 'function' ? routes : router(routes);
  const sleep = jest.fn(async () => {});
  const client = createBrightspaceClient({
    fetchImpl,
    isBrightspacePage: () => true,
    getXsrfToken: () => null,
    sleep,
    ...overrides,
  });
  return { client, fetchImpl, sleep };
}

const baseRoutes = () => ({
  '/d2l/api/versions/': res({ body: VERSIONS }),
});

describe('brightspace-api client', () => {
  test('makes no requests on a non-Brightspace page', async () => {
    const { client, fetchImpl } = makeClient(baseRoutes(), { isBrightspacePage: () => false });
    expect(await client.getDropboxFolders('101')).toEqual({ ok: false, reason: 'not-brightspace' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('discovers versions at runtime and builds the folders path from the le version', async () => {
    const { client, fetchImpl } = makeClient({
      ...baseRoutes(),
      '/d2l/api/le/1.82/101/dropbox/folders/': res({ body: [{ Id: 1 }] }),
    });
    const result = await client.getDropboxFolders('101');
    expect(result).toEqual({ ok: true, data: [{ Id: 1 }] });
    expect(fetchImpl.mock.calls.map(c => c[0])).toEqual([
      '/d2l/api/versions/',
      '/d2l/api/le/1.82/101/dropbox/folders/',
    ]);
  });

  test('has no whoAmI: nothing calls it', () => {
    const { client } = makeClient(baseRoutes());
    expect(client.whoAmI).toBeUndefined();
  });

  test('GET only, same-origin relative URL, session cookie, no body', async () => {
    const { client, fetchImpl } = makeClient({
      ...baseRoutes(),
      '/d2l/api/le/1.82/101/dropbox/folders/': res({ body: {} }),
    });
    await client.getDropboxFolders('101');
    for (const [url, init] of fetchImpl.mock.calls) {
      expect(url.startsWith('/d2l/api/')).toBe(true);
      expect(init.method).toBe('GET');
      expect(init.credentials).toBe('same-origin');
      expect(init.body).toBeUndefined();
    }
  });

  test('versions are fetched once per client', async () => {
    const { client, fetchImpl } = makeClient({
      ...baseRoutes(),
      '/d2l/api/le/1.82/101/dropbox/folders/': res({ body: {} }),
    });
    await client.getDropboxFolders('101');
    await client.getDropboxFolders('101');
    expect(fetchImpl.mock.calls.filter(c => c[0] === '/d2l/api/versions/')).toHaveLength(1);
  });

  test('a versions answer without lp and le is an error', async () => {
    const { client } = makeClient({ '/d2l/api/versions/': res({ body: [{ ProductCode: 'lp', LatestVersion: '1.49' }] }) });
    expect(await client.getDropboxFolders('101')).toEqual({ ok: false, reason: 'error' });
  });

  test('a version that is not a plain number is refused rather than put in a path', async () => {
    const { client, fetchImpl } = makeClient({
      '/d2l/api/versions/': res({
        body: [
          { ProductCode: 'lp', LatestVersion: '../../evil' },
          { ProductCode: 'le', LatestVersion: '1.82' },
        ],
      }),
    });
    expect(await client.getDropboxFolders('101')).toEqual({ ok: false, reason: 'error' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('sends X-Csrf-Token only when a token exists', async () => {
    const routes = { ...baseRoutes(), '/d2l/api/le/1.82/101/dropbox/folders/': res({ body: {} }) };
    const withToken = makeClient(routes, { getXsrfToken: () => 'tok-1' });
    await withToken.client.getDropboxFolders('101');
    expect(withToken.fetchImpl.mock.calls[1][1].headers['X-Csrf-Token']).toBe('tok-1');

    const without = makeClient(routes);
    await without.client.getDropboxFolders('101');
    expect(without.fetchImpl.mock.calls[1][1].headers).toEqual({ Accept: 'application/json' });
  });

  describe('getMyCourses', () => {
    test('keeps active course offerings only and follows the bookmark', async () => {
      const page = url => {
        const bookmark = new URL(url, 'https://x.test').searchParams.get('bookmark');
        if (!bookmark) {
          return res({
            body: {
              PagingInfo: { Bookmark: 'b2', HasMoreItems: true },
              Items: [
                course(101, 'Drawing Studio 2'),
                {
                  OrgUnit: { Id: 5, Type: { Id: 5, Code: 'Group' }, Name: 'A group' },
                  Access: { IsActive: true },
                },
              ],
            },
          });
        }
        return res({
          body: {
            PagingInfo: { Bookmark: null, HasMoreItems: false },
            Items: [course(102, 'Art History'), course(103, 'Closed', { Access: { IsActive: false } })],
          },
        });
      };
      const { client, fetchImpl } = makeClient({
        ...baseRoutes(),
        '/d2l/api/lp/1.49/enrollments/myenrollments/': page,
      });
      const result = await client.getMyCourses();
      expect(result).toEqual({
        ok: true,
        data: [
          { id: '101', name: 'Drawing Studio 2' },
          { id: '102', name: 'Art History' },
        ],
      });
      const urls = fetchImpl.mock.calls.map(c => c[0]);
      expect(urls[1]).toContain('orgUnitTypeId=3');
      expect(urls[2]).toContain('bookmark=b2');
    });

    test('stops at the page cap even when the server keeps saying there is more', async () => {
      let n = 0;
      const { client, fetchImpl } = makeClient(
        {
          ...baseRoutes(),
          '/d2l/api/lp/1.49/enrollments/myenrollments/': () => {
            n += 1;
            return res({
              body: {
                PagingInfo: { Bookmark: `b${n}`, HasMoreItems: true },
                Items: [course(n, `C${n}`)],
              },
            });
          },
        },
        { maxPages: 3 }
      );
      const result = await client.getMyCourses();
      expect(result.data).toHaveLength(3);
      expect(fetchImpl.mock.calls.filter(c => c[0].includes('myenrollments'))).toHaveLength(3);
    });

    test('a repeated bookmark ends the loop', async () => {
      const { client, fetchImpl } = makeClient({
        ...baseRoutes(),
        '/d2l/api/lp/1.49/enrollments/myenrollments/': res({
          body: { PagingInfo: { Bookmark: 'same', HasMoreItems: true }, Items: [course(1, 'A')] },
        }),
      });
      await client.getMyCourses();
      expect(fetchImpl.mock.calls.filter(c => c[0].includes('myenrollments'))).toHaveLength(2);
    });
  });

  describe('getDropboxFolders', () => {
    test('reads the le folders list for one course', async () => {
      const folders = [{ Id: 9, Name: 'Essay', DueDate: '2026-11-01T12:00:00.000Z' }];
      const { client, fetchImpl } = makeClient({
        ...baseRoutes(),
        '/d2l/api/le/1.82/101/dropbox/folders/': res({ body: folders }),
      });
      expect(await client.getDropboxFolders('101')).toEqual({ ok: true, data: folders });
      expect(fetchImpl.mock.calls[1][0]).toBe('/d2l/api/le/1.82/101/dropbox/folders/');
    });

    test('rejects an org unit id that is not digits without a request', async () => {
      const { client, fetchImpl } = makeClient(baseRoutes());
      expect(await client.getDropboxFolders('1/../2')).toEqual({ ok: false, reason: 'error' });
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });

  describe('getAssignmentFolders', () => {
    const enrol = res({
      body: {
        PagingInfo: { HasMoreItems: false },
        Items: [course(101, 'Drawing'), course(102, 'History'), course(103, 'Studio')],
      },
    });

    test('joins folders to courses and skips a course it may not read', async () => {
      const { client } = makeClient({
        ...baseRoutes(),
        '/d2l/api/lp/1.49/enrollments/myenrollments/': enrol,
        '/d2l/api/le/1.82/101/dropbox/folders/': res({ body: [{ Id: 1, Name: 'A' }] }),
        '/d2l/api/le/1.82/102/dropbox/folders/': res({ status: 403 }),
        '/d2l/api/le/1.82/103/dropbox/folders/': res({ status: 404 }),
      });
      const result = await client.getAssignmentFolders();
      expect(result).toEqual({
        ok: true,
        data: [{ course: { id: '101', name: 'Drawing' }, folder: { Id: 1, Name: 'A' } }],
        skipped: 2,
        truncated: false,
      });
    });

    test('caps the number of courses read', async () => {
      const { client, fetchImpl } = makeClient(
        {
          ...baseRoutes(),
          '/d2l/api/lp/1.49/enrollments/myenrollments/': enrol,
          '/d2l/api/le/1.82/': res({ body: [] }),
        },
        { maxCourses: 2 }
      );
      const result = await client.getAssignmentFolders();
      expect(result.truncated).toBe(true);
      expect(fetchImpl.mock.calls.filter(c => c[0].includes('/dropbox/'))).toHaveLength(2);
    });

    test('a signed-out answer on any course ends the whole call', async () => {
      const { client } = makeClient({
        ...baseRoutes(),
        '/d2l/api/lp/1.49/enrollments/myenrollments/': enrol,
        '/d2l/api/le/1.82/101/dropbox/folders/': res({ body: [] }),
        '/d2l/api/le/1.82/102/dropbox/folders/': res({ status: 401 }),
        '/d2l/api/le/1.82/103/dropbox/folders/': res({ body: [] }),
      });
      expect(await client.getAssignmentFolders()).toEqual({ ok: false, reason: 'signed-out' });
    });

    const manyCourses = n =>
      res({
        body: {
          PagingInfo: { HasMoreItems: false },
          Items: Array.from({ length: n }, (_, i) => course(100 + i, `C${i}`)),
        },
      });

    test('a 429 on every course shares one minute of back-off and stops the fan-out', async () => {
      let inFlight = 0;
      let peak = 0;
      let slept = 0;
      const { client, fetchImpl } = makeClient(
        {
          ...baseRoutes(),
          '/d2l/api/lp/1.49/enrollments/myenrollments/': manyCourses(30),
          '/d2l/api/le/1.82/': async () => {
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            await Promise.resolve();
            inFlight -= 1;
            return res({ status: 429, headers: { 'Retry-After': '20' } });
          },
        },
        {
          sleep: async ms => {
            slept += ms;
          },
        }
      );
      expect(await client.getAssignmentFolders()).toEqual({ ok: false, reason: 'rate-limited' });
      expect(slept).toBeLessThanOrEqual(60 * 1000);
      expect(peak).toBeLessThanOrEqual(2);
      // Three 20 s waits use the minute and the fourth 429 is the answer; at most the request in
      // the other slot is already out, and it is cancelled. Nothing more is asked.
      expect(fetchImpl.mock.calls.filter(c => c[0].includes('/dropbox/')).length).toBeLessThanOrEqual(
        5
      );
    });

    test('a signed-out answer cancels the requests still queued and in flight', async () => {
      const seen = [];
      const { client } = makeClient({
        ...baseRoutes(),
        '/d2l/api/lp/1.49/enrollments/myenrollments/': manyCourses(10),
        '/d2l/api/le/1.82/': (url, init) => {
          seen.push(url);
          if (url.includes('/100/')) {
            return res({ status: 401 });
          }
          return new Promise((resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError'))
            );
          });
        },
      });
      expect(await client.getAssignmentFolders()).toEqual({ ok: false, reason: 'signed-out' });
      expect(seen.length).toBeLessThanOrEqual(2);
    });

    test('the caller aborting still ends the call as aborted', async () => {
      const controller = new AbortController();
      const { client } = makeClient({
        ...baseRoutes(),
        '/d2l/api/lp/1.49/enrollments/myenrollments/': manyCourses(4),
        '/d2l/api/le/1.82/': (url, init) =>
          new Promise((resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError'))
            );
            controller.abort();
          }),
      });
      expect(await client.getAssignmentFolders({ signal: controller.signal })).toEqual({
        ok: false,
        reason: 'aborted',
      });
    });
  });

  describe('typed errors', () => {
    test.each([
      [401, 'signed-out'],
      [403, 'forbidden'],
      [500, 'error'],
    ])('status %i maps to %s', async (status, reason) => {
      const { client } = makeClient({ '/d2l/api/versions/': res({ status }) });
      expect(await client.getDropboxFolders('101')).toEqual({ ok: false, reason });
    });

    test('a network failure is offline', async () => {
      const { client } = makeClient(async () => {
        throw new TypeError('Failed to fetch');
      });
      expect(await client.getDropboxFolders('101')).toEqual({ ok: false, reason: 'offline' });
    });

    test('a request Brightspace never answers ends as offline after the timeout', async () => {
      const { client } = makeClient(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('', 'TimeoutError'))
            );
          }),
        { requestTimeoutMs: 20 }
      );
      expect(await client.getDropboxFolders('101')).toEqual({ ok: false, reason: 'offline' });
    });

    test('a redirected answer (login page) is signed-out, and later calls make no request', async () => {
      const { client, fetchImpl } = makeClient({
        '/d2l/api/versions/': res({ raw: '<html>login</html>', redirected: true }),
      });
      expect(await client.getDropboxFolders('101')).toEqual({ ok: false, reason: 'signed-out' });
      await client.getDropboxFolders('101');
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    test('forgetSignedOut lets the next call ask again, so signing in elsewhere recovers', async () => {
      let n = 0;
      const { client, fetchImpl } = makeClient({
        '/d2l/api/versions/': () =>
          ++n === 1 ? res({ status: 401 }) : res({ raw: '<html>', status: 200 }),
      });
      expect(await client.getDropboxFolders('101')).toEqual({ ok: false, reason: 'signed-out' });
      client.forgetSignedOut();
      expect(await client.getDropboxFolders('101')).toEqual({ ok: false, reason: 'error' });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    test('unparseable JSON is an error', async () => {
      const { client } = makeClient({ '/d2l/api/versions/': res({ raw: '<html>' }) });
      expect(await client.getDropboxFolders('101')).toEqual({ ok: false, reason: 'error' });
    });

    test('a 429 is retried after Retry-After and then succeeds', async () => {
      let calls = 0;
      const { client, sleep } = makeClient({
        '/d2l/api/versions/': () => {
          calls += 1;
          return calls === 1
            ? res({ status: 429, headers: { 'Retry-After': '2' } })
            : res({ body: VERSIONS });
        },
        '/d2l/api/le/1.82/101/dropbox/folders/': res({ body: {} }),
      });
      expect((await client.getDropboxFolders('101')).ok).toBe(true);
      expect(sleep).toHaveBeenCalledWith(2000, undefined);
    });

    test('a 429 asking for longer than a minute gives up at once', async () => {
      const { client, sleep } = makeClient({
        '/d2l/api/versions/': res({ status: 429, headers: { 'Retry-After': '300' } }),
      });
      expect(await client.getDropboxFolders('101')).toEqual({ ok: false, reason: 'rate-limited' });
      expect(sleep).not.toHaveBeenCalled();
    });

    test('repeated 429s end as rate-limited', async () => {
      const { client, fetchImpl } = makeClient({ '/d2l/api/versions/': res({ status: 429 }) });
      expect(await client.getDropboxFolders('101')).toEqual({ ok: false, reason: 'rate-limited' });
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    });
  });

  describe('concurrency and abort', () => {
    test('never more than two requests in flight', async () => {
      let inFlight = 0;
      let peak = 0;
      const { client } = makeClient({
        ...baseRoutes(),
        '/d2l/api/lp/1.49/enrollments/myenrollments/': res({
          body: {
            PagingInfo: { HasMoreItems: false },
            Items: [course(1, 'A'), course(2, 'B'), course(3, 'C'), course(4, 'D'), course(5, 'E')],
          },
        }),
        '/d2l/api/le/1.82/': async () => {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          await new Promise(resolve => setTimeout(resolve, 5));
          inFlight -= 1;
          return res({ body: [] });
        },
      });
      await client.getAssignmentFolders();
      expect(peak).toBe(2);
    });

    test('an aborted signal makes no request and resolves aborted', async () => {
      const controller = new AbortController();
      controller.abort();
      const { client, fetchImpl } = makeClient(baseRoutes());
      expect(await client.getDropboxFolders('101', { signal: controller.signal })).toEqual({
        ok: false,
        reason: 'aborted',
      });
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    test('aborting mid-request resolves aborted and passes the signal to fetch', async () => {
      const controller = new AbortController();
      const fetchImpl = jest.fn(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError'))
            );
          })
      );
      const { client } = makeClient(fetchImpl);
      const pending = client.getDropboxFolders('101', { signal: controller.signal });
      controller.abort();
      expect(await pending).toEqual({ ok: false, reason: 'aborted' });
    });
  });
});
