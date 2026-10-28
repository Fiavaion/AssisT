/**
 * @jest-environment jsdom
 *
 * "What AI can this device run?" on the AI setup page, for a Learning Support adviser: it shows
 * only while Debug mode is on.
 *
 * It runs the device probe on the page itself and asks the service worker to run it in the
 * offscreen document, shows both in one table in plain words, names the suggested tier, and copies
 * the whole result as text for a support request. It downloads nothing.
 */

import fs from 'fs';
import path from 'path';
import {
  describeValue,
  reportRows,
  initDeviceReport,
} from '../../../../src/pages/ai-setup/device-report.js';

const HTML = fs.readFileSync(
  path.join(__dirname, '../../../../src/pages/ai-setup/ai-setup.html'),
  'utf8'
);

const PAGE_PROBE = {
  context: 'extension page',
  chromeVersion: 155,
  languageModel: 'downloadable',
  summarizer: 'available',
  languageDetector: 'available',
  translator: { 'en-ga': 'downloadable', 'en-fr': 'available', 'en-es': 'unavailable' },
  speech: {
    'en-IE': 'available',
    'en-GB': 'no-api',
    'en-US': 'downloading',
    'ga-IE': 'unavailable',
  },
  webgpu: { adapter: true, vendor: 'intel', architecture: 'gen-12lp', isFallbackAdapter: false },
  deviceMemory: 8,
  hardwareConcurrency: 8,
  storage: { quotaMB: 1000, usageMB: 12 },
};

const OFFSCREEN_PROBE = { ...PAGE_PROBE, context: 'offscreen', languageModel: 'no-api' };

// A full press: the shared handlers activate on the click that follows the release (SC 2.5.2).
function press(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

function pressEnter(el) {
  el.focus();
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
}

async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
}

let deps;

beforeEach(() => {
  document.body.innerHTML = HTML.slice(HTML.indexOf('<body'), HTML.lastIndexOf('</body>')).replace(
    /<body[^>]*>/,
    ''
  );
  deps = {
    probe: jest.fn(() => Promise.resolve(PAGE_PROBE)),
    probeOffscreen: jest.fn(() => Promise.resolve({ success: true, probe: OFFSCREEN_PROBE })),
    detectOllama: jest.fn(() => Promise.resolve({ available: false })),
    copyText: jest.fn(() => Promise.resolve()),
    debugMode: jest.fn(() => Promise.resolve(true)),
  };
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

describe('describeValue', () => {
  test.each([
    ['available', 'Ready on this device'],
    ['downloadable', 'Can be downloaded'],
    ['downloading', 'Downloading now'],
    ['unavailable', 'Not supported on this device'],
    ['no-api', 'Not offered here'],
    ['timeout', 'No answer (timed out)'],
    ['error: NotSupportedError', 'Check failed (NotSupportedError)'],
  ])('%s reads as "%s"', (value, words) => {
    expect(describeValue(value)).toBe(words);
  });
});

describe('reportRows', () => {
  test('one row per check, page and background side by side, in plain words', () => {
    const rows = reportRows(PAGE_PROBE, OFFSCREEN_PROBE);
    const nano = rows.find(row => /Gemini Nano/.test(row.label));
    expect(nano).toEqual(
      expect.objectContaining({ page: 'Can be downloaded', offscreen: 'Not offered here' })
    );
    expect(rows.find(row => /Irish \(ga-IE\)/.test(row.label)).page).toBe(
      'Not supported on this device'
    );
    expect(rows.find(row => /Graphics/.test(row.label)).page).toMatch(/intel/);
    expect(rows.find(row => /Memory/.test(row.label)).page).toBe('8 GB or more');
  });

  test('a background helper that could not be reached says so in every row', () => {
    const rows = reportRows(PAGE_PROBE, null);
    expect(rows.every(row => row.offscreen === 'Could not check')).toBe(true);
  });
});

describe('the device check is for support staff, not students', () => {
  test('is hidden in the page as shipped', () => {
    expect(document.getElementById('device-report').hidden).toBe(true);
  });

  test('stays hidden while Debug mode is off', async () => {
    initDeviceReport({ ...deps, debugMode: () => Promise.resolve(false) });
    await settle();
    expect(document.getElementById('device-report').hidden).toBe(true);
  });

  test('appears once Debug mode is known to be on', async () => {
    initDeviceReport(deps);
    await settle();
    expect(document.getElementById('device-report').hidden).toBe(false);
  });
});

describe('the device check on the AI setup page', () => {
  test('the results are a real table with a caption and column headers', () => {
    const table = document.querySelector('#device-report table');
    expect(table.querySelector('caption').textContent.trim()).not.toBe('');
    const headers = [...table.querySelectorAll('thead th')];
    expect(headers.length).toBe(3);
    headers.forEach(th => expect(th.getAttribute('scope')).toBe('col'));
  });

  test('progress and results are announced in a live status region', () => {
    const status = document.getElementById('device-report-status');
    expect(status.getAttribute('role')).toBe('status');
  });

  test('Check this device works from the keyboard and fills the table', async () => {
    initDeviceReport(deps);
    pressEnter(document.getElementById('btn-device-check'));
    await settle();

    const rows = [...document.querySelectorAll('#device-report-body tr')];
    expect(rows.length).toBeGreaterThan(10);
    rows.forEach(tr => {
      expect(tr.firstElementChild.tagName).toBe('TH');
      expect(tr.firstElementChild.getAttribute('scope')).toBe('row');
    });
    expect(document.getElementById('device-report-results').hidden).toBe(false);
    expect(document.getElementById('device-report-status').textContent).toMatch(/Tier 2/);
    expect(deps.probe).toHaveBeenCalledWith(expect.objectContaining({ context: 'extension page' }));
  });

  test('Ollama answering makes it Tier 3, using the existing Ollama check', async () => {
    deps.detectOllama.mockResolvedValue({ available: true, models: ['qwen3:8b'] });
    initDeviceReport(deps);
    press(document.getElementById('btn-device-check'));
    await settle();
    expect(document.getElementById('device-report-tier').textContent).toMatch(/Tier 3/);
  });

  test('a background helper that fails still leaves the page column and says what happened', async () => {
    deps.probeOffscreen.mockRejectedValue(new Error('no offscreen'));
    initDeviceReport(deps);
    press(document.getElementById('btn-device-check'));
    await settle();
    expect(document.querySelectorAll('#device-report-body tr').length).toBeGreaterThan(10);
    expect(document.getElementById('device-report-status').textContent).toMatch(
      /background helper/i
    );
  });

  test('Copy results copies the table and the raw results as text, from the keyboard', async () => {
    initDeviceReport(deps);
    press(document.getElementById('btn-device-check'));
    await settle();
    pressEnter(document.getElementById('btn-device-copy'));
    await settle();
    const text = deps.copyText.mock.calls[0][0];
    expect(text).toMatch(/Tier 2/);
    expect(text).toMatch(/Gemini Nano/);
    expect(text).toContain('"languageModel": "downloadable"');
    expect(document.getElementById('device-report-status').textContent).toMatch(/copied/i);
  });

  test('a copy the browser refuses is reported, not swallowed', async () => {
    deps.copyText.mockRejectedValue(new Error('denied'));
    initDeviceReport(deps);
    press(document.getElementById('btn-device-check'));
    await settle();
    press(document.getElementById('btn-device-copy'));
    await settle();
    expect(document.getElementById('device-report-status').textContent).toMatch(/could not copy/i);
  });

  test('no probe text reaches the page as markup', async () => {
    deps.probe.mockResolvedValue({
      ...PAGE_PROBE,
      webgpu: { adapter: true, vendor: '<img src=x onerror=alert(1)>', architecture: '' },
    });
    initDeviceReport(deps);
    press(document.getElementById('btn-device-check'));
    await settle();
    expect(document.querySelector('#device-report-body img')).toBeNull();
  });
});
