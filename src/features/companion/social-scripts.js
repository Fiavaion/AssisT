/**
 * Social-initiation scripts for group work and discussion replies.
 *
 * Deterministic fill-in-the-blank message starters — NO AI, no network, no chrome.* — for
 * students (autism/social anxiety/ADHD) for whom the blank-page cost of "what do I even say"
 * is the actual barrier to participating, not the content itself. Every template uses
 * «guillemets» to mark a blank the student fills in themselves.
 */

/** @typedef {'kickoff'|'divide-work'|'check-in'|'ask-help'|'deadline-reminder'} GroupScriptKind */

/**
 * Reply-starter templates. `{author}` is substituted with the post's author when known,
 * otherwise it reads as a generic "them"/"they".
 * @type {Array<{withAuthor: string, withoutAuthor: string}>}
 */
const REPLY_STARTER_TEMPLATES = [
  {
    withAuthor: 'I agree with {author} about «point» because «reason».',
    withoutAuthor: 'I agree with «point» because «reason».',
  },
  {
    withAuthor: 'Building on what {author} said, I think «addition».',
    withoutAuthor: 'Building on that, I think «addition».',
  },
  {
    withAuthor:
      'I see it a bit differently to {author} — I think «alternative view», because «reason».',
    withoutAuthor: 'I see it a bit differently — I think «alternative view», because «reason».',
  },
  {
    withAuthor: "Can I ask {author} more about «detail»? I wasn't sure how that works.",
    withoutAuthor: "Can someone say more about «detail»? I wasn't sure how that works.",
  },
  {
    withAuthor: 'Thanks for sharing this, {author} — it made me think about «related idea».',
    withoutAuthor: 'Thanks for sharing this — it made me think about «related idea».',
  },
];

/**
 * Extract a usable author name from an optional post object.
 * @param {{author?: string|null}} [post]
 * @returns {string|null}
 */
function authorOf(post) {
  if (!post || typeof post !== 'object') {
    return null;
  }
  const author = typeof post.author === 'string' ? post.author.trim() : '';
  return author.length > 0 ? author : null;
}

/**
 * Build 3-5 reply-starter templates: agreement, building-on, respectful disagreement, and a
 * question form, at minimum. When a post with a known author is supplied, its name replaces
 * the generic phrasing.
 * @param {{author?: string|null}} [post]
 * @returns {string[]}
 */
export function replyStarters(post) {
  const author = authorOf(post);
  return REPLY_STARTER_TEMPLATES.map(entry =>
    author ? entry.withAuthor.replace(/\{author\}/g, author) : entry.withoutAuthor
  );
}

/**
 * Group-work scripts, keyed by kind. Warm, direct, low-pressure wording — never more than four
 * sentences, never assumes fault or blame.
 * @type {Record<GroupScriptKind, {title: string, template: string}>}
 */
const GROUP_SCRIPTS = {
  kickoff: {
    title: 'Starting the group off',
    template:
      "Hi everyone, I'm «your name». Should we start by figuring out what the assignment actually needs, then split up «task list»? I'm happy to go first if that helps — I could take «a part».",
  },
  'divide-work': {
    title: 'Suggesting how to split the work',
    template:
      "To keep things fair, what if we split it like this: «person 1» does «part 1», «person 2» does «part 2», and I'll do «part 3»? Let me know if that doesn't work for anyone — we can swap.",
  },
  'check-in': {
    title: 'Checking in on progress',
    template:
      "Just checking in — how's everyone getting on with «task»? I've got «status of your part» done so far. No worries if you're still working on it, just let me know if you're stuck.",
  },
  'ask-help': {
    title: 'Asking for help without feeling awkward',
    template:
      "I'm a bit stuck on «task/part» — could someone point me in the right direction, or is anyone free to talk it through? I've tried «what you've tried» so far.",
  },
  'deadline-reminder': {
    title: 'Reminding the group about a deadline',
    template:
      "Quick reminder that «task» is due «deadline». Just flagging it in case it slipped anyone's mind — happy to help if anyone's behind on «part».",
  },
};

const KIND_ORDER = ['kickoff', 'divide-work', 'check-in', 'ask-help', 'deadline-reminder'];

/**
 * Get the {title, template} script for a group-work situation kind.
 * @param {GroupScriptKind} kind
 * @returns {{title: string, template: string}}
 */
export function groupScripts(kind) {
  const entry = GROUP_SCRIPTS[kind];
  if (!entry) {
    throw new Error(`Unknown group script kind: ${String(kind)}`);
  }
  return { title: entry.title, template: entry.template };
}

/**
 * List all group-script kinds with their display labels (for a picker UI).
 * @returns {Array<{kind: GroupScriptKind, label: string}>}
 */
export function listGroupScriptKinds() {
  return KIND_ORDER.map(kind => ({ kind, label: GROUP_SCRIPTS[kind].title }));
}
