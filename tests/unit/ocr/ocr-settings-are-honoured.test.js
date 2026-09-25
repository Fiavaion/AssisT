/**
 * OCR's five settings, tested on what they do rather than on whether their switch clicks.
 *
 * The suite that once covered this area only drove the popup: it set a slider and read the
 * label back. That proves the popup can change its own mind, not that a capture recognises
 * Spanish, discards a word the engine was not sure of, or zooms the image before reading it.
 * This file follows each setting from the store the popup writes into the call the engine
 * receives, and — for one of them — proves nothing reads it at all.
 *
 * Node, not jsdom for the reachability check, and jsdom for the recognition path because
 * ocr_recognizeText builds canvases. Tesseract, Image and canvas are mocked for the same
 * reason the sibling wiring test mocks them: jsdom decodes no images and has no 2D context.
 *
 * @jest-environment jsdom
 */

import fs from 'fs';
import path from 'path';

const mockWorker = {
  setParameters: jest.fn(),
  recognize: jest.fn(),
  terminate: jest.fn(),
};
const mockCreateWorker = jest.fn();

jest.mock('tesseract.js', () => ({
  createWorker: (...args) => mockCreateWorker(...args),
  PSM: { AUTO: 3 },
  OEM: { LSTM_ONLY: 1 },
}));

const { ocr_recognizeText } = require('../../../src/features/ocr/ocr.js');

const SRC = path.join(__dirname, '../../../src');
const IMAGE = 'data:image/png;base64,ORIGINAL';

/**
 * A Tesseract result with words of known, differing confidence, so a threshold has something
 * to bite on.
 */
function resultWithConfidences() {
  return {
    data: {
      text: 'Photosynthesis\nrnakes glucose',
      confidence: 71,
      words: [
        { text: 'Photosynthesis', confidence: 96 },
        { text: 'rnakes', confidence: 32 },
        { text: 'glucose', confidence: 88 },
      ],
      lines: [],
    },
  };
}

const OriginalImage = global.Image;
const OriginalCreateElement = document.createElement.bind(document);

/** jsdom does not decode images, so Image is replaced with one whose onload fires. */
function installImageMock({ width = 100, height = 100 } = {}) {
  class FakeImage {
    constructor() {
      this.width = width;
      this.height = height;
      this.onload = null;
      this.onerror = null;
    }

    set src(value) {
      this._src = value;
      Promise.resolve().then(() => this.onload && this.onload());
    }

    get src() {
      return this._src;
    }
  }
  global.Image = FakeImage;
}

/**
 * Stubs canvas creation, recording the size each canvas was set to so the upscale factor is
 * observable. jsdom's getContext('2d') returns null without the native canvas package.
 *
 * @returns {Array<{width: number, height: number}>} The canvases created, in order.
 */
function installCanvasMock() {
  const created = [];
  let counter = 0;
  jest.spyOn(document, 'createElement').mockImplementation(tag => {
    if (tag !== 'canvas') {
      return OriginalCreateElement(tag);
    }
    const id = `canvas-${counter++}`;
    const ctx = {
      drawImage: jest.fn(),
      getImageData: jest.fn(() => ({ data: new Uint8ClampedArray(4), width: 10, height: 10 })),
      putImageData: jest.fn(),
      imageSmoothingEnabled: false,
      imageSmoothingQuality: '',
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: jest.fn(() => ctx),
      toDataURL: jest.fn(() => `data:image/png;base64,${id}`),
    };
    created.push(canvas);
    return canvas;
  });
  return created;
}

// jest.config.cjs sets resetMocks: true, which wipes the factory implementations above before
// every test, so they are installed here rather than at module scope.
beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockCreateWorker.mockResolvedValue(mockWorker);
  mockWorker.setParameters.mockResolvedValue(undefined);
  mockWorker.terminate.mockResolvedValue(undefined);
  mockWorker.recognize.mockResolvedValue(resultWithConfidences());
  chrome.storage.local.get.mockResolvedValue({});
});

afterEach(() => {
  global.Image = OriginalImage;
  jest.restoreAllMocks();
});

describe('language', () => {
  test('the saved language is the one the recognition worker is created for', async () => {
    // A student reading a Spanish handout with the engine loaded for English gets nonsense back,
    // and nothing in the UI would say why.
    await ocr_recognizeText(IMAGE, { lang: 'spa', upscaleFactor: 1.0 });

    expect(mockCreateWorker).toHaveBeenCalledTimes(1);
    expect(mockCreateWorker.mock.calls[0][0]).toBe('spa');
  });

  test('English is the fallback when no language is given', async () => {
    await ocr_recognizeText(IMAGE, { upscaleFactor: 1.0 });

    expect(mockCreateWorker.mock.calls[0][0]).toBe('eng');
  });

  test('every language the popup offers is a code the engine is asked for verbatim', async () => {
    // The popup's list and the engine's argument must be the same vocabulary. A label-to-code
    // mismatch would look like a recognition failure rather than a wiring one.
    const { TOOLS } = require('../../../src/popup/registry/tool-registry.js');
    const control = TOOLS.find(tool => tool.id === 'ocr').controls.find(c => c.id === 'ocr-language');

    expect(control.options.length).toBeGreaterThan(1);
    for (const option of control.options) {
      mockCreateWorker.mockClear();
      await ocr_recognizeText(IMAGE, { lang: option.value, upscaleFactor: 1.0 });
      expect(mockCreateWorker.mock.calls[0][0]).toBe(option.value);
    }
  });
});

describe('confidence threshold', () => {
  test('a word the engine was unsure of is dropped from the text', async () => {
    // "rnakes" is the classic rn/m misread. At 32% confidence a threshold of 60 should keep it
    // out of what gets read aloud, rather than have TTS pronounce a word that was never there.
    const { text } = await ocr_recognizeText(IMAGE, { confidenceThreshold: 60, upscaleFactor: 1.0 });

    expect(text).toContain('Photosynthesis');
    expect(text).toContain('glucose');
    expect(text).not.toContain('rnakes');
  });

  test('a lower threshold keeps the word the higher one discarded', async () => {
    // Proves the number is used, not that some fixed filter happens to match it.
    const { text } = await ocr_recognizeText(IMAGE, { confidenceThreshold: 30, upscaleFactor: 1.0 });

    expect(text).toContain('rnakes');
  });

  test('a threshold of zero returns the engine’s text untouched', async () => {
    // The bottom of the slider means "show me everything", including the line breaks the word
    // list loses — which is why the fixture's raw text is not simply its words joined by spaces.
    const { text } = await ocr_recognizeText(IMAGE, { confidenceThreshold: 0, upscaleFactor: 1.0 });

    expect(text).toBe('Photosynthesis\nrnakes glucose');
  });

  test('the original text is returned alongside the filtered one, whatever the threshold', async () => {
    // Filtering is not destructive: the unfiltered text stays available for the layout and for a
    // student who wants to check what was thrown away.
    const result = await ocr_recognizeText(IMAGE, {
      confidenceThreshold: 90,
      upscaleFactor: 1.0,
    });

    expect(result.text).not.toContain('glucose');
    expect(result.originalText).toBe('Photosynthesis\nrnakes glucose');
  });
});

describe('upscale factor', () => {
  test('a factor above one enlarges the image by that factor before recognition', async () => {
    // Small text on a lecture slide is the case this exists for: the engine reads a 2x image far
    // better than the original, so the number must reach the canvas.
    installImageMock({ width: 300, height: 200 });
    const canvases = installCanvasMock();

    await ocr_recognizeText(IMAGE, { upscaleFactor: 2.0 });

    expect(canvases.length).toBeGreaterThan(0);
    expect(canvases[0].width).toBe(600);
    expect(canvases[0].height).toBe(400);
    expect(mockWorker.recognize.mock.calls[0][0]).not.toBe(IMAGE);
  });

  test('a different factor gives a different size, so the setting is not a constant', async () => {
    installImageMock({ width: 300, height: 200 });
    const canvases = installCanvasMock();

    await ocr_recognizeText(IMAGE, { upscaleFactor: 1.5 });

    expect(canvases[0].width).toBe(450);
    expect(canvases[0].height).toBe(300);
  });

  test('a factor of one leaves the image exactly as captured', async () => {
    installImageMock({ width: 300, height: 200 });
    const canvases = installCanvasMock();

    await ocr_recognizeText(IMAGE, { upscaleFactor: 1.0 });

    expect(canvases).toHaveLength(0);
    expect(mockWorker.recognize.mock.calls[0][0]).toBe(IMAGE);
  });

  test('skipUpscaling wins over the factor, for an image that is already sharp', async () => {
    installImageMock({ width: 300, height: 200 });
    const canvases = installCanvasMock();

    await ocr_recognizeText(IMAGE, { upscaleFactor: 3.0, skipUpscaling: true });

    expect(canvases).toHaveLength(0);
    expect(mockWorker.recognize.mock.calls[0][0]).toBe(IMAGE);
  });
});

describe('auto-activate reading mode, and auto-TTS', () => {
  /**
   * The OCR feature's own source, concatenated. A setting the popup writes into
   * assist_settings.ocr has to be read here, in the capture path, or the switch in front of the
   * student is decoration. The popup and the defaults table in storage-manager.js only ever write
   * the key, so neither counts as a reader and neither is scanned.
   *
   * @returns {string} Every .js file under src/features/ocr.
   */
  function ocrFeatureSource() {
    const dir = path.join(SRC, 'features/ocr');
    return fs
      .readdirSync(dir)
      .filter(name => name.endsWith('.js'))
      .map(name => fs.readFileSync(path.join(dir, name), 'utf8'))
      .join('\n');
  }

  test('autoActivateReadingMode is read by the capture path, not only written by the popup', () => {
    // Turning it off means "capture the page as it is"; leaving it on means reading mode opens
    // first so the capture gets the stripped-back article. Either way something has to read it.
    expect(ocrFeatureSource()).toMatch(/\bautoActivateReadingMode\b/);
  });

  // DEFECT: "Auto-play TTS" does nothing at all.
  // The popup writes assist_settings.ocr.autoTTS (src/popup/popup.js:2447, declared at
  // src/popup/registry/tools/reading.js:334-338, shipped checked in src/popup/popup.html:903-913)
  // and no file outside src/popup ever reads the key. src/features/ocr/ocr.js:1483-1486 loads
  // autoActivateReadingMode, language, confidenceThreshold and upscaleFactor from the same object
  // and stops there. So the switch is on by default and never speaks, and turning it off changes
  // nothing either.
  test.skip('autoTTS is read by the capture path (defect: nothing outside the popup reads ocr.autoTTS)', () => {
    expect(ocrFeatureSource()).toMatch(/\bautoTTS\b/);
  });
});
