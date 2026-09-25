/**
 * @jest-environment jsdom
 *
 * Translating a whole page asks MyMemory once per block of text. After the student has said "not
 * now" to MyMemory (ADR 0006), the first refusal ends the run and the student is told why; it
 * does not go on asking for every paragraph, and it does not announce a translation that never
 * happened.
 */

let fullPage;
let translate;

beforeAll(() => {
  require('../../../src/features/translation/full-page-translate.js');
  fullPage = window.assistFeatures.fullPageTranslate;
});

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  document.body.innerHTML =
    '<p>The first paragraph of the page.</p><p>The second paragraph.</p><p>A third one.</p>';
  translate = jest.fn().mockResolvedValue({
    translatedText: null,
    consentDeclined: true,
    error: 'Nothing was sent. You chose not to use MyMemory to translate text.',
  });
  window.assistFeatures.translation = { translate };
  window.showToast = jest.fn();
});

test('stops at the first refusal and says nothing was sent', async () => {
  await fullPage.translate('es', 'en');

  expect(translate).toHaveBeenCalledTimes(1);
  expect(window.showToast).toHaveBeenCalledWith(expect.stringMatching(/nothing was sent/i));
  expect(window.showToast).not.toHaveBeenCalledWith(expect.stringMatching(/translated to/i));
  expect(fullPage.isTranslated()).toBe(false);
});
