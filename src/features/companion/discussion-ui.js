/**
 * Discussion reader + reply starters (companion feature #13, key 'discussions').
 *
 * A Canvas discussion thread nests replies inside replies, which is hard to scan for students
 * who struggle with visual hierarchy. This mounts a small in-flow companion card near the top
 * of the discussion offering two calm on-ramps: a linear, read-aloud-friendly "in order" view of
 * every post (built on `linearizeDiscussion`), and a set of fill-in-the-blank reply/group-work
 * scripts (`social-scripts.js`) so replying isn't blocked on "what do I even say."
 *
 * Deterministic — no AI, no network. Only `chrome.storage` (via companion-settings) is touched.
 *
 * @module features/companion/discussion-ui
 */

import {
  createCompanionCard,
  companionButton,
  companionStatusRegion,
  isCanvasDiscussionPage,
} from './companion-ui.js';
import { isCompanionEnabled } from './companion-settings.js';
import { linearizeDiscussion, summarizeThreadShape } from './discussion-linearize.js';
import { replyStarters, groupScripts, listGroupScriptKinds } from './social-scripts.js';

const ENTRY_CARD_ID = 'assist-companion-discussion';
const VIEW_CARD_ID = 'assist-companion-discussion-view';
const SCRIPTS_CARD_ID = 'assist-companion-discussion-scripts';

const MAX_POSTS = 50;

const ROOT_SELECTORS = [
  '#discussion_subentries',
  '.discussion-entries',
  '[data-testid="discussion-root-entries"]',
];

/**
 * Find the discussion's entries container using Canvas-shaped hints. Returns null when none
 * of the hints match (the caller decides its own fallback).
 * @returns {Element|null}
 */
function findEntryContainer() {
  for (const selector of ROOT_SELECTORS) {
    const el = document.querySelector(selector);
    if (el) {
      return el;
    }
  }
  return null;
}

/**
 * @param {number} count
 * @param {string} singular
 * @param {string} [pluralWord]
 * @returns {string}
 */
function plural(count, singular, pluralWord = `${singular}s`) {
  return count === 1 ? singular : pluralWord;
}

/**
 * "12 posts from 5 people, replies up to 3 deep" — or an honest empty-state line.
 * @param {{postCount: number, participantCount: number, deepestReply: number}} shape
 * @returns {string}
 */
function formatShapeSummary(shape) {
  if (!shape || shape.postCount === 0) {
    return 'No posts detected in this discussion yet.';
  }
  const { postCount, participantCount, deepestReply } = shape;
  return (
    `${postCount} ${plural(postCount, 'post')} from ${participantCount} ` +
    `${plural(participantCount, 'person', 'people')}, replies up to ${deepestReply} deep`
  );
}

/**
 * Read a single linearized post aloud, cancelling any speech in progress first.
 * @param {{text?: string}} post
 */
function speakPost(post) {
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance((post && post.text) || '');
    window.speechSynthesis.speak(utterance);
  } catch {
    // Speech synthesis unavailable in this context — nothing more we can do.
  }
}

/**
 * Copy text to the clipboard and report the result in a status region.
 * @param {string} text
 * @param {HTMLElement} statusRegion
 */
async function copyToClipboard(text, statusRegion) {
  try {
    await navigator.clipboard.writeText(text);
    if (statusRegion) {
      statusRegion.textContent = 'Copied — paste and fill in the blanks';
    }
  } catch {
    if (statusRegion) {
      statusRegion.textContent = 'Could not copy — select and copy manually';
    }
  }
}

/**
 * One template row: the text, plus a Copy button that reports through `statusRegion`.
 * @param {string} text
 * @param {HTMLElement} statusRegion
 * @returns {HTMLElement}
 */
function buildTemplateRow(text, statusRegion) {
  const row = document.createElement('div');
  row.style.margin = '6px 0';

  const p = document.createElement('p');
  p.style.margin = '0 0 4px';
  p.textContent = text;
  row.appendChild(p);

  const copyBtn = companionButton('📋 Copy', () => copyToClipboard(text, statusRegion), {
    secondary: true,
  });
  row.appendChild(copyBtn);

  return row;
}

/**
 * Mount the floating "Discussion, in order" readable view.
 */
function mountReadableView() {
  const root = findEntryContainer() || document.body;
  const posts = linearizeDiscussion(root);
  const capped = posts.slice(0, MAX_POSTS);

  const { root: cardRoot, body } = createCompanionCard({
    id: VIEW_CARD_ID,
    title: '📖 Discussion, in order',
    floating: true,
  });

  const list = document.createElement('ul');
  list.style.listStyle = 'none';
  list.style.margin = '0';
  list.style.padding = '0';

  for (const post of capped) {
    const item = document.createElement('li');
    item.style.margin = '0 0 12px';

    if (post.depth > 0) {
      const replyPrefix = document.createElement('p');
      replyPrefix.style.margin = '0';
      replyPrefix.style.fontSize = '12px';
      replyPrefix.textContent = post.replyToAuthor ? `↳ reply to ${post.replyToAuthor}` : '↳ reply';
      item.appendChild(replyPrefix);
    }

    const author = document.createElement('strong');
    author.textContent = post.author || 'Unknown author';
    item.appendChild(author);

    const text = document.createElement('p');
    text.style.margin = '2px 0 4px';
    text.textContent = post.text || '';
    item.appendChild(text);

    const readBtn = companionButton('🔊', () => speakPost(post), { secondary: true });
    readBtn.setAttribute('aria-label', `Read post by ${post.author || 'unknown author'} aloud`);
    item.appendChild(readBtn);

    list.appendChild(item);
  }

  body.appendChild(list);

  if (posts.length > MAX_POSTS) {
    const note = document.createElement('p');
    note.textContent = `Showing first ${MAX_POSTS} of ${posts.length} posts.`;
    body.appendChild(note);
  }

  document.body.appendChild(cardRoot);
}

/**
 * Mount the floating "Reply starters" card: generic reply openers + a group-script picker.
 */
function mountScriptsCard() {
  const { root: cardRoot, body } = createCompanionCard({
    id: SCRIPTS_CARD_ID,
    title: '💬 Reply starters',
    floating: true,
  });

  const intro = document.createElement('p');
  intro.style.margin = '0 0 8px';
  intro.textContent = 'Not sure what to say? Try one of these:';
  body.appendChild(intro);

  const status = companionStatusRegion(body);

  const starterList = document.createElement('ul');
  starterList.style.listStyle = 'none';
  starterList.style.margin = '0';
  starterList.style.padding = '0';
  for (const starter of replyStarters()) {
    const li = document.createElement('li');
    li.appendChild(buildTemplateRow(starter, status));
    starterList.appendChild(li);
  }
  body.appendChild(starterList);

  const groupHeading = document.createElement('p');
  groupHeading.style.margin = '10px 0 4px';
  groupHeading.textContent = 'Group work scripts:';
  body.appendChild(groupHeading);

  const kinds = listGroupScriptKinds();
  const select = document.createElement('select');
  select.setAttribute('aria-label', 'Group work situation');
  for (const { kind, label } of kinds) {
    const option = document.createElement('option');
    option.value = kind;
    option.textContent = label;
    select.appendChild(option);
  }
  body.appendChild(select);

  const templateHolder = document.createElement('div');
  body.appendChild(templateHolder);

  const renderTemplate = kind => {
    templateHolder.replaceChildren();
    const { template } = groupScripts(kind);
    templateHolder.appendChild(buildTemplateRow(template, status));
  };

  select.addEventListener('change', () => renderTemplate(select.value));
  if (kinds.length > 0) {
    renderTemplate(kinds[0].kind);
  }

  document.body.appendChild(cardRoot);
}

/**
 * Mount the small in-flow entry card near the top of the discussion (or floating, when no
 * entries container can be found).
 */
function mountEntryCard() {
  const container = findEntryContainer();
  const root = container || document.body;
  const posts = linearizeDiscussion(root);
  const shape = summarizeThreadShape(posts);

  const { root: cardRoot, body } = createCompanionCard({
    id: ENTRY_CARD_ID,
    title: '📖 Readable view',
    floating: !container,
  });

  const summary = document.createElement('p');
  summary.style.margin = '0 0 8px';
  summary.textContent = formatShapeSummary(shape);
  body.appendChild(summary);

  body.appendChild(companionButton('Open readable view', mountReadableView));
  body.appendChild(companionButton('Reply starters', mountScriptsCard, { secondary: true }));

  if (container && container.parentNode) {
    container.parentNode.insertBefore(cardRoot, container);
  } else {
    document.body.appendChild(cardRoot);
  }
}

/**
 * Gate on the companion toggle + page detection, then mount the entry card. Idempotent —
 * `createCompanionCard` replaces any existing card with the same id.
 * @returns {Promise<void>}
 */
export async function init() {
  let enabled = false;
  try {
    enabled = await isCompanionEnabled('discussions');
  } catch {
    enabled = false;
  }
  if (!enabled || !isCanvasDiscussionPage()) {
    return;
  }
  mountEntryCard();
}

/**
 * Remove every card this feature mounts and stop any in-progress speech.
 */
export function cleanup() {
  document.getElementById(ENTRY_CARD_ID)?.remove();
  document.getElementById(VIEW_CARD_ID)?.remove();
  document.getElementById(SCRIPTS_CARD_ID)?.remove();
  try {
    window.speechSynthesis.cancel();
  } catch {
    // No speech synthesis available in this context.
  }
}
