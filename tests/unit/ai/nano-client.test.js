/**
 * Gemini Nano through Chrome's Prompt API: the global `LanguageModel`.
 *
 * The client used to read `window.ai.languageModel`, a namespace Chrome removed, and the old
 * availability words ('readily', 'after-download'), and it was called from the service worker,
 * which has neither. So the Gemini Nano mode could never work. It now runs in a window context
 * (the offscreen document generates; the AI setup page downloads), and a download starts only from
 * downloadNanoModel(), which the setup page calls from the student's click.
 */

import {
  checkNanoAvailability,
  generateText,
  downloadNanoModel,
  describeNanoStatus,
} from '../../../src/ai/nano-client.js';

function fakeLanguageModel(availability, { session, params } = {}) {
  const s = session || { prompt: jest.fn(() => Promise.resolve('hello')), destroy: jest.fn() };
  return {
    availability: jest.fn(() => Promise.resolve(availability)),
    create: jest.fn(() => Promise.resolve(s)),
    params: jest.fn(() =>
      Promise.resolve(
        params || { defaultTopK: 3, maxTopK: 8, defaultTemperature: 1, maxTemperature: 2 }
      )
    ),
    session: s,
  };
}

describe('checkNanoAvailability', () => {
  test.each([
    ['available', { available: true, status: 'ready' }],
    ['downloadable', { available: false, status: 'needs-download' }],
    ['downloading', { available: false, status: 'downloading' }],
    ['unavailable', { available: false, status: 'not-supported' }],
  ])('%s maps to %j', async (value, expected) => {
    expect(await checkNanoAvailability(fakeLanguageModel(value))).toMatchObject(expected);
  });

  test('no LanguageModel global is not supported, and says so', async () => {
    const result = await checkNanoAvailability(undefined);
    expect(result).toMatchObject({ available: false, status: 'not-supported' });
    expect(result.error).toEqual(expect.any(String));
  });

  test('an unknown availability word is not treated as ready', async () => {
    expect(await checkNanoAvailability(fakeLanguageModel('readily'))).toMatchObject({
      available: false,
    });
  });

  test('a throwing availability() is an error result, not an exception', async () => {
    const api = { availability: () => Promise.reject(new Error('nope')) };
    expect(await checkNanoAvailability(api)).toEqual({
      available: false,
      status: 'error',
      error: 'nope',
    });
  });

  test('never creates a session', async () => {
    const api = fakeLanguageModel('downloadable');
    await checkNanoAvailability(api);
    expect(api.create).not.toHaveBeenCalled();
  });
});

describe('generateText', () => {
  test('prompts a session and destroys it', async () => {
    const api = fakeLanguageModel('available');
    await expect(generateText('Say hi', {}, api)).resolves.toBe('hello');
    expect(api.session.prompt).toHaveBeenCalledWith('Say hi');
    expect(api.session.destroy).toHaveBeenCalled();
  });

  test.each(['downloadable', 'downloading', 'unavailable'])(
    'refuses when the model is %s, and never starts a download',
    async value => {
      const api = fakeLanguageModel(value);
      await expect(generateText('x', {}, api)).rejects.toThrow();
      expect(api.create).not.toHaveBeenCalled();
    }
  );

  test('tells the student where to download a model that is not on the device yet', async () => {
    await expect(generateText('x', {}, fakeLanguageModel('downloadable'))).rejects.toThrow(
      /AI setup/
    );
  });

  test('passes sampling options, held inside what this Chrome allows', async () => {
    const api = fakeLanguageModel('available');
    await generateText('x', { temperature: 0.3, topK: 40 }, api);
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ temperature: 0.3, topK: 8 }));
  });

  test('without sampling options, Chrome keeps its own defaults', async () => {
    const api = fakeLanguageModel('available');
    await generateText('x', {}, api);
    const options = api.create.mock.calls[0][0];
    expect(options).not.toHaveProperty('temperature');
    expect(options).not.toHaveProperty('topK');
  });

  test('destroys the session even when prompting fails', async () => {
    const session = {
      prompt: jest.fn(() => Promise.reject(new Error('fail'))),
      destroy: jest.fn(),
    };
    const api = fakeLanguageModel('available', { session });
    await expect(generateText('x', {}, api)).rejects.toThrow('fail');
    expect(session.destroy).toHaveBeenCalled();
  });
});

describe('downloadNanoModel', () => {
  test('creates a session with a monitor and reports download progress', async () => {
    const api = fakeLanguageModel('downloadable');
    api.create.mockImplementation(async options => {
      const target = new EventTarget();
      options.monitor(target);
      for (const loaded of [0, 0.5, 1]) {
        const event = new Event('downloadprogress');
        event.loaded = loaded;
        target.dispatchEvent(event);
      }
      return api.session;
    });
    const progress = [];
    const result = await downloadNanoModel(value => progress.push(value), api);
    expect(result).toEqual({ available: true, status: 'ready' });
    expect(progress).toEqual([0, 0.5, 1, 1]);
    expect(api.session.destroy).toHaveBeenCalled();
  });

  test('calls create() without awaiting anything first, so the click still counts', async () => {
    const api = fakeLanguageModel('downloadable');
    const pending = downloadNanoModel(() => {}, api);
    expect(api.create).toHaveBeenCalledTimes(1);
    await pending;
  });

  test('a second call while one runs joins it instead of starting another create()', async () => {
    const api = fakeLanguageModel('downloadable');
    let finish;
    api.create.mockImplementation(() => new Promise(resolve => (finish = () => resolve(api.session))));
    const first = downloadNanoModel(() => {}, api);
    const second = downloadNanoModel(() => {}, api);
    expect(api.create).toHaveBeenCalledTimes(1);
    finish();
    expect(await second).toEqual(await first);
    api.create.mockImplementation(() => Promise.resolve(api.session));
    await downloadNanoModel(() => {}, api);
    expect(api.create).toHaveBeenCalledTimes(2);
  });

  test('a failed download is a result, not an exception', async () => {
    const api = fakeLanguageModel('downloadable');
    api.create.mockRejectedValue(new DOMException('needs a click', 'NotAllowedError'));
    expect(await downloadNanoModel(() => {}, api)).toEqual({
      available: false,
      status: 'error',
      error: 'needs a click',
    });
  });

  test('no LanguageModel global is not supported', async () => {
    expect(await downloadNanoModel(() => {}, undefined)).toMatchObject({
      available: false,
      status: 'not-supported',
    });
  });
});

describe('describeNanoStatus', () => {
  test.each(['needs-download', 'downloading'])('%s points the student to AI setup', status => {
    const d = describeNanoStatus(status);
    expect(d.needsSetup).toBe(true);
    expect(d.headline).not.toMatch(/not available/i);
    expect(d.detail).toMatch(/AI setup/);
    expect(d.detail).toMatch(/Download Gemini Nano/);
  });

  test('ready needs no setup', () => {
    expect(describeNanoStatus('ready').needsSetup).toBe(false);
  });

  test.each(['not-supported', 'error', undefined])('%s says it is not available', status => {
    const d = describeNanoStatus(status);
    expect(d.needsSetup).toBe(false);
    expect(d.headline).toMatch(/not available/i);
  });
});
