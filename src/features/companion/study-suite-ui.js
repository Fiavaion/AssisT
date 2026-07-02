/**
 * Study-suite discovery — a one-time tip that teaches the select-text study tools.
 *
 * The AI study suite (Summarize, Simplify, Socratic Tutor, Assignment Breakdown, Knowledge Graph,
 * Compare, Study Path) has always been reachable only from the text-selection menu, so students
 * who never highlight text never learn it exists. This shows a single dismissible card the first
 * time the student lands on an LMS page, then never again.
 *
 * @module features/companion/study-suite-ui
 */

import { isCompanionEnabled } from './companion-settings.js';
import { createCompanionCard, companionButton, isCanvasHost } from './companion-ui.js';

const CARD_ID = 'assist-companion-study-tip';
const SEEN_KEY = 'companionStudyTipSeen';

const TOOLS = [
  ['📝 Summarize', 'a short version of what you selected'],
  ['🪄 Simplify', 'the same text in plainer language'],
  ['🧑‍🏫 Tutor', 'guided questions that help you think it through'],
  ['🗂️ Tasks', 'an assignment broken into manageable steps'],
  ['🕸️ Graph', 'a map of how the ideas connect'],
  ['📚 Study path', 'a revision plan built from the topic'],
];

export async function init() {
  if (!(await isCompanionEnabled('studySuite')) || !isCanvasHost()) {
    return;
  }
  if (document.getElementById(CARD_ID)) {
    return;
  }

  const stored = await chrome.storage.local.get(SEEN_KEY);
  if (stored[SEEN_KEY]) {
    return;
  }

  const { root, body, close } = createCompanionCard({
    id: CARD_ID,
    title: '✨ Did you know? Select text to study it',
    floating: true,
  });

  const intro = document.createElement('p');
  intro.textContent =
    'Highlight any paragraph on this page and a small toolbar appears with study tools:';
  body.appendChild(intro);

  const list = document.createElement('ul');
  for (const [name, what] of TOOLS) {
    const item = document.createElement('li');
    item.textContent = `${name} — ${what}`;
    list.appendChild(item);
  }
  body.appendChild(list);

  const dismiss = async () => {
    await chrome.storage.local.set({ [SEEN_KEY]: true });
    close();
  };
  body.appendChild(companionButton('👍 Got it', dismiss));

  document.body.appendChild(root);
}

export function cleanup() {
  document.getElementById(CARD_ID)?.remove();
}
