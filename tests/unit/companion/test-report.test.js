/**
 * @jest-environment jsdom
 *
 * The My week test report must hold only the allow-listed facts. These tests feed it data full of
 * names, ids, a session key and HTML, and check none of it can come out.
 */

const {
  buildReport,
  createRequestRecorder,
  endpointPattern,
  pathPattern,
  siteCategory,
  chromeMajor,
  minuteStamp,
} = require('../../../src/features/companion/test-report.js');

const FORBIDDEN = [
  'Sam Jones',
  'Art History',
  'Essay draft',
  'k3yS3sk3y',
  '48213',
  '<html',
  'token',
];

function response(status, body) {
  return { status, clone: () => ({ text: async () => body }) };
}

describe('patterns', () => {
  test('numbers become #, queries are dropped, unknown words become *', () => {
    expect(endpointPattern('/api/v1/courses/48213/assignments?access_token=token')).toBe(
      '/api/v1/courses/#/assignments'
    );
    expect(pathPattern('/courses/48213/pages/sam-jones-essay')).toBe('/courses/#/*/*');
  });

  test('keeps only the Moodle method name from a session-key URL', () => {
    const url = '/lib/ajax/service.php?sesskey=k3yS3sk3y&info=core_calendar_get_action_events';
    const pattern = endpointPattern(url);
    expect(pattern).toBe('/lib/ajax/service.php?info=core_calendar_get_action_events');
    expect(pattern).not.toContain('k3yS3sk3y');
  });

  test('an info value that is not a plain method name is dropped', () => {
    expect(endpointPattern('/lib/ajax/service.php?info=Sam%20Jones')).toBe('/lib/ajax/service.php');
  });

  test('site category names only known suffixes', () => {
    expect(siteCategory('ncad.instructure.com')).toBe('instructure.com');
    expect(siteCategory('x.moodlecloud.com')).toBe('moodlecloud.com');
    expect(siteCategory('vle.somecollege.ie')).toBe('self-hosted');
  });

  test('chrome major and minute rounding', () => {
    expect(chromeMajor('Mozilla/5.0 Chrome/131.0.6778.86 Safari/537.36')).toBe('131');
    expect(chromeMajor('other')).toBe('unknown');
    expect(minuteStamp(Date.UTC(2026, 9, 24, 10, 15, 59, 999))).toBe('2026-10-24T10:15Z');
  });
});

describe('recorder', () => {
  afterEach(() => {
    delete global.fetch;
  });

  test('records status, reason, count, prefix and duration, and none of the body', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        response(200, 'while(1);[{"id":48213,"name":"Essay draft","context_name":"Art History"}]')
      )
      .mockResolvedValueOnce(response(403, '{"errors":"Sam Jones"}'));
    const recorder = createRequestRecorder();
    recorder.startLoad();
    await recorder.fetch('/api/v1/planner/items?start=2026-10-01&access_token=token');
    await recorder.fetch('/api/v1/users/self/missing_submissions');
    recorder.finishLoad('partial');
    const snap = await recorder.snapshot();

    expect(snap.requests).toHaveLength(2);
    expect(snap.requests[0]).toMatchObject({
      endpoint: '/api/v1/planner/items',
      status: 200,
      reason: 'ok',
      items: 1,
      whilePrefix: true,
    });
    expect(snap.requests[1]).toMatchObject({ status: 403, reason: 'forbidden', items: null });
    expect(JSON.stringify(snap)).not.toMatch(/Essay|Art History|Sam|48213|token/);
  });

  test('a failed request is typed offline, or aborted when the load was cancelled', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('x'));
    const recorder = createRequestRecorder();
    recorder.startLoad();
    await expect(recorder.fetch('/a')).rejects.toThrow();
    const controller = new AbortController();
    controller.abort();
    await expect(recorder.fetch('/b', { signal: controller.signal })).rejects.toThrow();
    const snap = await recorder.snapshot();
    expect(snap.requests.map(r => r.reason)).toEqual(['offline', 'aborted']);
  });

  test('a request that ran out of time is offline, not cancelled', async () => {
    global.fetch = jest.fn().mockRejectedValue(new DOMException('', 'TimeoutError'));
    const recorder = createRequestRecorder();
    recorder.startLoad();
    const timedOut = new AbortController();
    timedOut.abort(new DOMException('The request took too long.', 'TimeoutError'));
    await expect(recorder.fetch('/a', { signal: timedOut.signal })).rejects.toThrow();
    const snap = await recorder.snapshot();
    expect(snap.requests.map(r => r.reason)).toEqual(['offline']);
  });

  test('startLoad forgets the earlier load', async () => {
    global.fetch = jest.fn().mockResolvedValue(response(200, '[]'));
    const recorder = createRequestRecorder();
    recorder.startLoad();
    await recorder.fetch('/a');
    recorder.startLoad();
    expect((await recorder.snapshot()).requests).toHaveLength(0);
  });

  test('observe records a request some other client made, without making one', async () => {
    global.fetch = jest.fn();
    const recorder = createRequestRecorder();
    recorder.startLoad();
    recorder.observe(
      '/api/v1/planner/items?access_token=token',
      { method: 'GET' },
      Promise.resolve(response(200, 'while(1);[{"id":1},{"id":2}]'))
    );
    const failed = Promise.reject(new TypeError('x'));
    recorder.observe('/api/v1/users/self/missing_submissions', {}, failed);
    await failed.catch(() => {});
    const snap = await recorder.snapshot();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(snap.requests).toHaveLength(2);
    expect(snap.requests[0]).toMatchObject({
      endpoint: '/api/v1/planner/items',
      status: 200,
      reason: 'ok',
      items: 2,
      whilePrefix: true,
    });
    expect(snap.requests[1]).toMatchObject({ status: null, reason: 'offline' });
  });

  test('counts a Moodle answer through its data wrapper', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        response(200, '[{"error":false,"data":{"events":[{"name":"a"},{"name":"b"}]}}]')
      );
    const recorder = createRequestRecorder();
    recorder.startLoad();
    await recorder.fetch('/lib/ajax/service.php?sesskey=k3yS3sk3y&info=core_calendar_x', {
      method: 'POST',
    });
    const [entry] = (await recorder.snapshot()).requests;
    expect(entry.method).toBe('POST');
    expect(entry.items).toBe(2);
  });
});

describe('buildReport', () => {
  const base = {
    version: '1.1.0',
    versionName: '1.1.0-dawn-preview',
    userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
    lms: 'canvas',
    signal: 'host',
    hostname: 'ncad.instructure.com',
    pathname: '/courses/48213/pages/sam-jones-essay',
    requests: [
      {
        method: 'GET',
        endpoint: '/api/v1/planner/items',
        status: 200,
        reason: 'ok',
        items: 12,
        ms: 340,
        whilePrefix: false,
      },
    ],
    loadResult: 'ok',
    buckets: [{ heading: 'Today', count: 2 }],
    loadedAt: Date.UTC(2026, 9, 24, 10, 15, 30),
    now: Date.UTC(2026, 9, 24, 10, 17, 5),
  };

  test('has the allowed facts', () => {
    const text = buildReport(base);
    expect(text).toContain('Extension: 1.1.0 (1.1.0-dawn-preview)');
    expect(text).toContain('Chrome: 131');
    expect(text).toContain('LMS: Canvas (matched by host)');
    expect(text).toContain('Site: instructure.com');
    expect(text).toContain('Page: /courses/#/*/*');
    expect(text).toContain('Last load: 2026-10-24T10:15Z');
    expect(text).toContain('Report made: 2026-10-24T10:17Z');
    expect(text).toContain(
      '1. GET /api/v1/planner/items | status 200 | ok | items 12 | 340 ms | while(1) prefix no'
    );
    expect(text).toContain('Today: 2');
    expect(text).not.toMatch(/[—–]/);
  });

  test('never carries forbidden data, even from a hostile hostname and path', () => {
    const text = buildReport({
      ...base,
      hostname: 'sam-jones-art-history.example.org',
      pathname: '/courses/48213/Essay draft/k3yS3sk3y',
    });
    for (const word of FORBIDDEN) {
      expect(text).not.toContain(word);
    }
    expect(text).toContain('Site: self-hosted');
  });

  test('no requests and no buckets read plainly', () => {
    const text = buildReport({
      ...base,
      requests: [],
      buckets: [],
      lms: 'blackboard',
      loadedAt: null,
    });
    expect(text).toContain('Requests:\n  none');
    expect(text).toContain('Buckets:\n  none');
    expect(text).toContain('Last load: not yet');
  });
});
