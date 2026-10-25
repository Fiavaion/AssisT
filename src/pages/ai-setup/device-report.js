/**
 * "What AI can this device run?" — the device check on the AI setup page.
 *
 * Runs the device probe here on the page and, through the service worker, in the offscreen
 * document (where AssisT's Gemini Nano mode generates), and shows both side by side in plain
 * words, with the suggested tier and a Copy results button for a support request. Which of Chrome's
 * built-in AI APIs each extension context exposes is not documented, which is why both are shown.
 * Nothing is downloaded. It is for support staff, so it shows only while Debug mode is on.
 *
 * @module pages/ai-setup/device-report
 */

import { probeDevice, deviceTier } from '../../ai/device-probe.js';
import { detectOllamaAvailability } from './system-detector.js';
import { attachAccessibleHandler } from '../../utils/event-handlers.js';
import { whenDebugModeKnown } from '../../utils/debug-log.js';

const WORDS = {
  available: 'Ready on this device',
  downloadable: 'Can be downloaded',
  downloading: 'Downloading now',
  unavailable: 'Not supported on this device',
  'no-api': 'Not offered here',
  timeout: 'No answer (timed out)',
};

const TIER_WORDS = [
  'Tier 0: no on-device AI. Reading aloud and dictation still work; AI features need a cloud provider.',
  'Tier 1: Chrome’s built-in AI (Gemini Nano) can run on this device.',
  'Tier 2: this device’s graphics can run a downloaded AI model inside the browser.',
  'Tier 3: Ollama is running on this computer, so larger local AI models can be used.',
];

const UNREACHED = 'Could not check';

/**
 * One availability answer in plain words.
 * @param {string} value - 'available', 'no-api', 'error: NotSupportedError', ...
 * @returns {string}
 */
export function describeValue(value) {
  if (WORDS[value]) {
    return WORDS[value];
  }
  if (typeof value === 'string' && value.startsWith('error: ')) {
    return `Check failed (${value.slice('error: '.length)})`;
  }
  return String(value ?? 'Unknown');
}

function describeGraphics(webgpu) {
  if (!webgpu?.adapter) {
    const reasons = { 'no-api': 'Not offered here', 'no-adapter': 'No graphics adapter found' };
    return reasons[webgpu?.reason] || describeValue(webgpu?.reason);
  }
  const name = [webgpu.vendor, webgpu.architecture || webgpu.description].filter(Boolean).join(' ');
  const found = `Found${name ? `: ${name}` : ''}`;
  return webgpu.isFallbackAdapter ? `${found} (software only, too slow for AI)` : found;
}

const describeMemory = gb =>
  gb === null || gb === undefined ? 'Not reported' : gb >= 8 ? '8 GB or more' : `${gb} GB`;
const describeCores = n => (n === null || n === undefined ? 'Not reported' : String(n));
const describeStorage = storage =>
  storage
    ? `Up to ${storage.quotaMB} MB for AssisT (${storage.usageMB} MB used)`
    : 'Not reported';

/** Each row: what was checked, and how to read it out of a probe. */
const ROWS = [
  ['Writing help with Gemini Nano (Prompt API)', p => describeValue(p.languageModel)],
  ['Summaries (Summarizer API)', p => describeValue(p.summarizer)],
  ['Translate English to Irish', p => describeValue(p.translator?.['en-ga'])],
  ['Translate English to French', p => describeValue(p.translator?.['en-fr'])],
  ['Translate English to Spanish', p => describeValue(p.translator?.['en-es'])],
  ['Detect which language text is in', p => describeValue(p.languageDetector)],
  ['Dictation without internet: English (Ireland, en-IE)', p => describeValue(p.speech?.['en-IE'])],
  ['Dictation without internet: English (UK, en-GB)', p => describeValue(p.speech?.['en-GB'])],
  ['Dictation without internet: English (US, en-US)', p => describeValue(p.speech?.['en-US'])],
  ['Dictation without internet: Irish (ga-IE)', p => describeValue(p.speech?.['ga-IE'])],
  ['Graphics for AI models (WebGPU)', p => describeGraphics(p.webgpu)],
  ['Memory (Chrome reports at most 8 GB)', p => describeMemory(p.deviceMemory)],
  ['Processor cores', p => describeCores(p.hardwareConcurrency)],
  ['Storage', p => describeStorage(p.storage)],
];

/**
 * The table rows, page and background helper side by side.
 * @param {Object} page - probe from this page
 * @param {Object|null} offscreen - probe from the offscreen document, null if it could not be reached
 * @returns {{label: string, page: string, offscreen: string}[]}
 */
export function reportRows(page, offscreen) {
  return ROWS.map(([label, read]) => ({
    label,
    page: read(page),
    offscreen: offscreen ? read(offscreen) : UNREACHED,
  }));
}

function reportText({ rows, tierText, page, offscreen, ollama }) {
  return [
    `AssisT device check, ${new Date().toISOString()}`,
    `Chrome ${page.chromeVersion ?? 'version unknown'}`,
    tierText,
    '',
    'What was checked | On this page | In the background helper',
    ...rows.map(row => `${row.label} | ${row.page} | ${row.offscreen}`),
    '',
    'Raw results:',
    JSON.stringify({ page, offscreen, ollamaAvailable: ollama }, null, 2),
  ].join('\n');
}

function renderRows(tbody, rows) {
  tbody.replaceChildren(
    ...rows.map(row => {
      const tr = document.createElement('tr');
      const th = document.createElement('th');
      th.scope = 'row';
      th.textContent = row.label;
      const page = document.createElement('td');
      page.textContent = row.page;
      const offscreen = document.createElement('td');
      offscreen.textContent = row.offscreen;
      tr.append(th, page, offscreen);
      return tr;
    })
  );
}

/**
 * Wire the device check. Every dependency is injectable so tests can drive it with fakes.
 *
 * @param {Object} [deps]
 * @param {typeof probeDevice} [deps.probe]
 * @param {() => Promise<{success: boolean, probe?: Object}>} [deps.probeOffscreen]
 * @param {() => Promise<{available: boolean}>} [deps.detectOllama]
 * @param {(text: string) => Promise<void>} [deps.copyText]
 * @param {() => Promise<boolean>} [deps.debugMode] whether Debug mode is on; the check is a
 *   support tool, so the page ships it hidden and only Debug mode shows it
 */
export function initDeviceReport({
  probe = probeDevice,
  probeOffscreen = () => chrome.runtime.sendMessage({ action: 'DEVICE_PROBE' }),
  detectOllama = detectOllamaAvailability,
  copyText = text => navigator.clipboard.writeText(text),
  debugMode = whenDebugModeKnown,
} = {}) {
  const section = document.getElementById('device-report');
  if (section) {
    Promise.resolve()
      .then(debugMode)
      .then(on => {
        section.hidden = on !== true;
      })
      .catch(() => {});
  }
  const checkBtn = document.getElementById('btn-device-check');
  const copyBtn = document.getElementById('btn-device-copy');
  const status = document.getElementById('device-report-status');
  const tierEl = document.getElementById('device-report-tier');
  const results = document.getElementById('device-report-results');
  const tbody = document.getElementById('device-report-body');
  if (!checkBtn || !copyBtn || !status || !tierEl || !results || !tbody) {
    return;
  }

  let report = null;
  let running = false;

  attachAccessibleHandler(checkBtn, 'Check this device', async () => {
    if (running) {
      return;
    }
    running = true;
    status.textContent = 'Checking this device. Nothing will be downloaded.';
    try {
      const [page, offscreenReply, ollamaReply] = await Promise.all([
        probe({ context: 'extension page' }),
        Promise.resolve()
          .then(probeOffscreen)
          .catch(() => null),
        Promise.resolve()
          .then(detectOllama)
          .catch(() => null),
      ]);
      const offscreen = offscreenReply?.success ? offscreenReply.probe : null;
      const ollama = ollamaReply?.available === true;
      const tier = Math.max(
        deviceTier(page, { ollamaAvailable: ollama }),
        offscreen ? deviceTier(offscreen) : 0
      );
      const tierText = TIER_WORDS[tier];
      const rows = reportRows(page, offscreen);

      renderRows(tbody, rows);
      tierEl.textContent = tierText;
      results.hidden = false;
      report = reportText({ rows, tierText, page, offscreen, ollama });
      status.textContent = offscreen
        ? `Check finished. ${tierText}`
        : `Check finished, but the background helper could not be reached, so only this page was checked. ${tierText}`;
    } finally {
      running = false;
    }
  });

  attachAccessibleHandler(copyBtn, 'Copy device check results', async () => {
    if (!report) {
      return;
    }
    try {
      await copyText(report);
      status.textContent = 'Results copied. You can paste them into an email or a support request.';
    } catch {
      status.textContent =
        'Could not copy the results. You can select the table and copy it instead.';
    }
  });
}
