/**
 * Ask without the stress: a short, polite draft message to a lecturer that the student edits and
 * copies. AssisT never sends anything; the student pastes it into the LMS inbox themselves.
 *
 *  - draftMessage: the pure draft for a reason (the brief, an extension, feedback, other).
 *  - inboxUrl: a same-origin link to the LMS message inbox, or null.
 *  - renderAskSection: the reason picker, the editable draft, Copy, the inbox link, and an
 *    optional "Make it clearer" through the student's AI mode (rewrites their words, adds no claims).
 *
 * The extension draft never implies a reason: the reason line is a placeholder the student can
 * fill or delete.
 *
 * @module features/companion/ask-lecturer
 */

import { companionButton } from './companion-ui.js';
import { appendAIBadge } from './brief-outline.js';

const REASONS = [
  ['brief', 'Understand the brief'],
  ['extension', 'Ask about an extension'],
  ['feedback', 'Understand my feedback'],
  ['other', 'Something else'],
];

const INBOX_PATHS = { canvas: '/conversations', moodle: '/message/index.php' };

let idCounter = 0;

/**
 * @param {{reason: string, detail: Object|null, courseName?: string|null, lms?: string|null}} input
 * @returns {{subject: string, body: string}}
 */
export function draftMessage({ reason, detail, courseName }) {
  const title = detail?.title?.trim() || '';
  const what = title ? `"${title}"` : 'my assignment';
  const inCourse = courseName ? ` in ${courseName}` : '';
  // The page's own name for the teacher when it shows one plainly (Google Classroom); else a gap.
  const lecturer = detail?.lecturer?.trim() || '';
  const greeting = lecturer ? `Hello ${lecturer},` : "Hello [lecturer's name],";
  const close = 'Thank you for your time.\n\n[your name]';

  switch (reason) {
    case 'brief':
      return {
        subject: title
          ? `Question about the brief: ${title}`
          : 'Question about the assignment brief',
        body: [
          greeting,
          `I'm working on ${what}${inCourse} and I'd like to check I've understood the brief. Could you explain [the part you'd like explained]?`,
          close,
        ].join('\n\n'),
      };
    case 'extension':
      return {
        subject: title ? `Asking about an extension: ${title}` : 'Asking about an extension',
        body: [
          greeting,
          `I'd like to ask whether a short extension is possible for ${what}${inCourse}. [reason, if you want to share it]`,
          "It would help me to know if this is possible and, if so, what new date would work. I'm happy to talk it through if that's easier.",
          close,
        ].join('\n\n'),
      };
    case 'feedback':
      return {
        subject: title ? `Question about my feedback: ${title}` : 'Question about my feedback',
        body: [
          greeting,
          `Thank you for the feedback on ${what}${inCourse}. I'd like to understand it better, especially [the part of the feedback you would like to understand]. Could you help me see what I could do with it next time?`,
          close,
        ].join('\n\n'),
      };
    default:
      return {
        subject: title ? `A question about ${title}` : 'A question',
        body: [
          greeting,
          `I'm writing about ${what}${inCourse}. [what you would like to ask]`,
          close,
        ].join('\n\n'),
      };
  }
}

/**
 * A same-origin link to the LMS message inbox.
 * @param {string|null} lms - 'canvas' | 'moodle' | other
 * @param {string} origin - the page's origin (anything with a valid http(s) origin is accepted)
 * @param {string} [wwwrootPath] - where Moodle is installed under the origin ('' or '/moodle')
 * @returns {string|null}
 */
export function inboxUrl(lms, origin, wwwrootPath = '') {
  const path = INBOX_PATHS[lms];
  if (!path || !origin) {
    return null;
  }
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return null;
    }
    const root = lms === 'moodle' ? String(wwwrootPath || '').replace(/\/+$/, '') : '';
    return `${url.origin}${root}${path}`;
  } catch {
    return null;
  }
}

const tidy = text => {
  const clean = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean && clean.length <= 120 ? clean : null;
};

function canvasCourseName(doc) {
  const crumbs = doc.querySelectorAll('#breadcrumbs li, nav[aria-label="breadcrumbs"] li');
  const course = [...crumbs].filter(li => !li.classList.contains('home'))[0];
  const link = course?.querySelector('a[href*="/courses/"]');
  return /\/courses\/\d+\/?$/.test(link?.getAttribute('href') ?? '')
    ? tidy(link.textContent)
    : null;
}

function moodleCourseName(doc) {
  const crumb = doc.querySelector('.breadcrumb a[href*="/course/view.php"]');
  const named =
    tidy(crumb?.textContent) ?? tidy(doc.querySelector('.page-header-headings h1')?.textContent);
  if (named) {
    return named;
  }
  const title = doc.title || '';
  return title.includes(': ') ? tidy(title.split(': ')[0]) : null;
}

/**
 * The course the student is looking at, read from the page: Canvas breadcrumbs, or Moodle's
 * breadcrumb, page header or title. Null when it cannot be told.
 * @param {Document|null} doc
 * @param {string|null} lms - 'canvas' | 'moodle' | other
 * @returns {string|null}
 */
export function readCourseName(doc, lms) {
  if (!doc) {
    return null;
  }
  try {
    if (lms === 'canvas') {
      return canvasCourseName(doc);
    }
    return lms === 'moodle' ? moodleCourseName(doc) : null;
  } catch {
    return null;
  }
}

function fieldLabel(id, text) {
  const label = document.createElement('label');
  label.htmlFor = id;
  label.textContent = text;
  Object.assign(label.style, { display: 'block', fontWeight: '600', margin: '8px 0 2px' });
  return label;
}

function stretch(control) {
  Object.assign(control.style, {
    width: '100%',
    boxSizing: 'border-box',
    font: 'inherit',
    lineHeight: '1.5',
  });
}

/**
 * Render the "Ask your lecturer" section into `container`.
 *
 * @param {HTMLElement} container
 * @param {() => Object|null} getDetail - the current AssignmentDetail, or null before it loads
 * @param {Object} deps
 * @param {(text: string) => void} deps.setStatus - the card's one live region
 * @param {string|null} deps.lms - 'canvas' | 'moodle' | other
 * @param {string} deps.origin - the page's origin, for the inbox link
 * @param {string} [deps.wwwrootPath] - where Moodle is installed under the origin
 * @param {() => string|null} [deps.getCourseName]
 * @param {() => Promise<string>} deps.getAIMode - 'off' or the mode in use
 * @param {(prompt: string, opts: {maxTokens: number}) => Promise<{text: string}>} deps.generateWithAI
 * @param {() => Promise<{mode: string, label: string}>} deps.getAIBadgeInfo
 * @param {(error: Error) => string} deps.getFailureMessage
 * @returns {(() => void) & {refresh: () => void}} cleanup, with refresh() to redraw the draft for
 *   a detail that loaded after the section was drawn (skipped once the student has edited it)
 */
export function renderAskSection(container, getDetail, deps) {
  const id = `assist-ask-${++idCounter}`;
  let alive = true;
  let run = null;
  let mineBeforeRewrite = null;
  /** True once the student has typed in the draft; a refresh then leaves it alone. */
  let edited = false;

  const say = text => {
    if (alive) {
      deps.setStatus(text);
    }
  };

  const section = document.createElement('section');
  const heading = document.createElement('h3');
  heading.textContent = 'Ask your lecturer';
  Object.assign(heading.style, { fontSize: '15px', margin: '12px 0 4px' });
  const hint = document.createElement('p');
  hint.textContent =
    'Pick what you want to ask and edit the draft in your own words. AssisT never sends anything: you copy it and send it yourself.';
  Object.assign(hint.style, { fontSize: '13px', margin: '0 0 6px' });

  const select = document.createElement('select');
  select.id = `${id}-reason`;
  stretch(select);
  for (const [value, text] of REASONS) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    select.appendChild(option);
  }

  const subject = document.createElement('input');
  subject.type = 'text';
  subject.id = `${id}-subject`;
  stretch(subject);

  const message = document.createElement('textarea');
  message.id = `${id}-message`;
  message.rows = 10;
  stretch(message);

  const row = document.createElement('div');
  const undoRow = document.createElement('div');

  function writeDraft() {
    const draft = draftMessage({
      reason: select.value,
      detail: getDetail(),
      courseName: deps.getCourseName?.() ?? null,
      lms: deps.lms,
    });
    subject.value = draft.subject;
    message.value = draft.body;
    mineBeforeRewrite = null;
    edited = false;
    undoRow.replaceChildren();
  }
  writeDraft();

  const onEdit = () => {
    edited = true;
  };
  subject.addEventListener('input', onEdit);
  message.addEventListener('input', onEdit);

  // A select takes `change` directly, like the checklist's checkboxes.
  const onReason = () => {
    run = null;
    writeDraft();
    say('A new draft is ready below. Your earlier words were replaced.');
  };
  select.addEventListener('change', onReason);

  row.appendChild(
    companionButton('Copy message', async () => {
      try {
        await navigator.clipboard.writeText(`Subject: ${subject.value}\n\n${message.value}`);
        say('Message copied.');
      } catch {
        say("Couldn't copy. Select the message in the box and copy it yourself.");
      }
    })
  );

  async function clearer() {
    const text = message.value.trim();
    if (!text) {
      say('Write or pick a draft first, then ask for a clearer version.');
      return;
    }
    const mine = {};
    run = mine;
    say('Making your message clearer…');
    const prompt =
      "Rewrite this message from a student to their lecturer so it is clearer and polite, in the student's own voice, in first person. Keep it short and plain. Do not add any new claims, reasons, facts, dates or apologies, and do not remove the student's questions. Keep any text in [square brackets] exactly as it is. Reply with the message only.\n\nMessage:\n" +
      text;
    try {
      const { text: rewritten } = await deps.generateWithAI(prompt, { maxTokens: 500 });
      if (!alive || run !== mine) {
        return;
      }
      mineBeforeRewrite = message.value;
      message.value = String(rewritten).replace(/\*\*/g, '').trim();
      undoRow.replaceChildren(
        companionButton(
          'Put my version back',
          () => {
            if (mineBeforeRewrite !== null) {
              message.value = mineBeforeRewrite;
              mineBeforeRewrite = null;
              undoRow.replaceChildren();
              message.focus();
              say('Your version is back.');
            }
          },
          { secondary: true }
        )
      );
      say('A clearer version is in the box. You can put your version back.');
    } catch (error) {
      if (alive && run === mine) {
        say(deps.getFailureMessage(error));
      }
    }
  }

  section.append(
    heading,
    hint,
    fieldLabel(select.id, 'What would you like to ask about?'),
    select,
    fieldLabel(subject.id, 'Subject'),
    subject,
    fieldLabel(message.id, 'Your message (you can change anything)'),
    message,
    row,
    undoRow
  );

  const href = inboxUrl(deps.lms, deps.origin, deps.wwwrootPath);
  if (href) {
    const p = document.createElement('p');
    Object.assign(p.style, { fontSize: '13px', margin: '6px 0 0' });
    const link = document.createElement('a');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Open your inbox (opens in a new tab)';
    p.append(link, ' to paste it in and send it yourself.');
    section.appendChild(p);
  }
  container.appendChild(section);

  (async () => {
    let mode = 'off';
    try {
      mode = await deps.getAIMode();
    } catch {
      return;
    }
    if (!alive || !mode || mode === 'off') {
      return;
    }
    let info = { mode, label: '' };
    try {
      info = await deps.getAIBadgeInfo();
    } catch {
      // The badge falls back to a generic label.
    }
    if (!alive) {
      return;
    }
    row.appendChild(companionButton('✨ Make it clearer', clearer, { secondary: true }));
    appendAIBadge(row, info);
  })();

  const cleanup = () => {
    alive = false;
    run = null;
    select.removeEventListener('change', onReason);
    subject.removeEventListener('input', onEdit);
    message.removeEventListener('input', onEdit);
    section.remove();
  };
  /** Redraw the draft for a detail that has just loaded, unless the student has started on it. */
  cleanup.refresh = () => {
    if (alive && !edited) {
      writeDraft();
    }
  };
  return cleanup;
}
