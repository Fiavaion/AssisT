/**
 * Quiz → study path bridge — question harvesting and generator hand-off.
 */
jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  isCompanionEnabled: jest.fn(),
}));
jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isCanvasHost: jest.fn(),
}));

import { isCompanionEnabled } from '../../../src/features/companion/companion-settings.js';
import { isCanvasHost } from '../../../src/features/companion/companion-ui.js';
import {
  init,
  cleanup,
  collectQuizText,
} from '../../../src/features/companion/quiz-study-path-ui.js';

const LONG_QUESTION =
  'Explain how the phenolic compounds in oak barrels influence the maturation of spirits over time.';

function fixtureQuiz() {
  document.body.innerHTML = `
    <div class="question"><div class="question_text">${LONG_QUESTION}</div></div>
    <div class="display_question"><div class="question_text">Describe two limitations of the study design.</div></div>
  `;
}

beforeEach(() => {
  document.body.innerHTML = '';
  isCompanionEnabled.mockResolvedValue(true);
  isCanvasHost.mockReturnValue(true);
  window.history.replaceState({}, '', '/courses/1/quizzes/42/take');
  delete window.assistFeatures;
});

afterEach(() => cleanup());

test('collects question text in order', () => {
  fixtureQuiz();
  const text = collectQuizText();
  expect(text).toContain('phenolic compounds');
  expect(text.indexOf('phenolic')).toBeLessThan(text.indexOf('limitations'));
});

test('renders the card on a quiz page with enough content', async () => {
  fixtureQuiz();
  await init();
  expect(document.getElementById('assist-companion-quiz-study-path')).not.toBeNull();
});

test('stays absent when there are no readable questions', async () => {
  await init();
  expect(document.getElementById('assist-companion-quiz-study-path')).toBeNull();
});

test('stays absent when the toggle is off', async () => {
  fixtureQuiz();
  isCompanionEnabled.mockResolvedValue(false);
  await init();
  expect(document.getElementById('assist-companion-quiz-study-path')).toBeNull();
});

test('hands the harvested text to the study path generator', async () => {
  fixtureQuiz();
  const generate = jest.fn().mockResolvedValue({});
  const show = jest.fn();
  window.assistFeatures = { studyPathGenerator: { generate, show } };
  await init();

  const button = [...document.querySelectorAll('button')].find(b =>
    b.textContent.includes('study plan')
  );
  button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  await Promise.resolve();

  expect(show).toHaveBeenCalled();
  expect(generate).toHaveBeenCalledWith(expect.stringContaining('phenolic compounds'));
});

test('cleanup removes the card', async () => {
  fixtureQuiz();
  await init();
  cleanup();
  expect(document.getElementById('assist-companion-quiz-study-path')).toBeNull();
});
