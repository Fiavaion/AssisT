/**
 * Quiz → study path — turn a real Canvas quiz into a revision plan.
 *
 * Bridges two shipped engines: the quiz page's question text feeds the Study Path Generator, so
 * "what should I revise" comes straight from what the course actually asks. Works on quiz pages
 * (including review/take views); quietly absent when there are no readable questions.
 *
 * @module features/companion/quiz-study-path-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import {
  createCompanionCard,
  companionButton,
  companionStatusRegion,
  isCanvasHost,
} from './companion-ui.js';

const CARD_ID = 'assist-companion-quiz-study-path';
const MIN_CONTENT_CHARS = 100;

function isCanvasQuizPage() {
  return isCanvasHost() && /\/quizzes\/\d+/.test(location.pathname);
}

/** Collect visible question text from the quiz DOM (defensive; '' when none). */
export function collectQuizText() {
  const nodes = document.querySelectorAll(
    '.question .question_text, .display_question .question_text, .quiz_question .question_text'
  );
  const parts = [];
  for (const node of nodes) {
    const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
    if (text) {
      parts.push(text);
    }
  }
  return parts.join('\n').slice(0, 3000);
}

export async function init() {
  if (!(await isCompanionEnabled('quizStudyPath')) || !isCanvasQuizPage()) {
    return;
  }
  if (document.getElementById(CARD_ID)) {
    return;
  }

  const quizText = collectQuizText();
  if (quizText.length < MIN_CONTENT_CHARS) {
    return;
  }

  const { root, body } = createCompanionCard({
    id: CARD_ID,
    title: '📚 Revise what this quiz asks',
    floating: true,
  });

  const intro = document.createElement('p');
  intro.textContent = 'Turn the questions on this page into a step-by-step revision plan.';
  body.appendChild(intro);

  const status = companionStatusRegion(body);

  body.insertBefore(
    companionButton('📚 Make a study plan', async () => {
      const spg = window.assistFeatures && window.assistFeatures.studyPathGenerator;
      if (!spg || typeof spg.generate !== 'function') {
        status.textContent = 'The study path tool is not available on this page.';
        return;
      }
      try {
        status.textContent = 'Building your plan…';
        if (typeof spg.show === 'function') {
          spg.show();
        }
        await spg.generate(quizText);
        status.textContent = 'Plan ready — it opened in the study path panel.';
      } catch (error) {
        status.textContent = `Could not build the plan: ${error.message}. Try again in a moment.`;
      }
    }),
    status
  );

  document.body.appendChild(root);
}

export function cleanup() {
  document.getElementById(CARD_ID)?.remove();
}
