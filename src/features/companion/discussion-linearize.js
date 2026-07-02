/**
 * Discussion-thread linearization.
 *
 * Canvas (and similar LMS) discussion threads nest replies inside replies, which is hard to
 * scan for students who struggle with visual hierarchy (ADHD/autism/dyslexia). This flattens a
 * discussion-entry DOM tree into a single reading-order list, so it can be read aloud or shown
 * as a plain scroll instead of an indentation maze.
 *
 * Structural, not brittle — Canvas class names (`.discussion_entry`, `.entry`, `.author`,
 * `.message`, `.replies`, `.discussion-entry-reply`) are used as HINTS to pick the best author/
 * message/reply-container node inside an entry, but a "does this look like a post" heuristic
 * (an author-ish node + a message-ish node) is the real parser, so markup drift doesn't produce
 * an empty result. Pure DOM read, no chrome.*, no network, never throws.
 */

const ENTRY_SELECTOR =
  '.discussion_entry, .entry, .discussion-entry, [data-testid="discussion-root-entry-container"], [data-testid="discussion-entry-container"]';
const REPLY_CONTAINER_SELECTOR =
  '.replies, .discussion-entry-reply, .discussion-entry-replies, [data-testid="threaded-discussion-entry-container"]';
const AUTHOR_SELECTOR =
  '.author_name, .author, .discussion-author, [data-testid="author_name"], cite, .user_content .author';
const MESSAGE_SELECTOR =
  '.message, .discussion-message, .user_content, [data-testid="message_body"], .entry_content';

const MAX_TEXT_LENGTH = 4000;
const MAX_DEPTH = 40; // guards against pathological/circular-looking markup

/**
 * Collapse runs of whitespace (including newlines/tabs from markup) to single spaces and trim.
 * @param {string} text
 * @returns {string}
 */
function collapseWhitespace(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strip HTML down to plain text via textContent, collapse whitespace, cap length.
 * @param {Element|null} el
 * @returns {string}
 */
function textOf(el) {
  if (!el) {
    return '';
  }
  const raw = collapseWhitespace(el.textContent);
  return raw.length > MAX_TEXT_LENGTH ? raw.slice(0, MAX_TEXT_LENGTH) : raw;
}

/**
 * Find the first descendant matching a selector, scoped to `el` but not reaching into a nested
 * entry/reply container (so a parent's message-lookup doesn't pick up a child reply's message).
 * @param {Element} el
 * @param {string} selector
 * @returns {Element|null}
 */
function findOwn(el, selector) {
  if (!el || typeof el.querySelectorAll !== 'function') {
    return null;
  }
  const candidates = el.querySelectorAll(selector);
  for (const candidate of candidates) {
    // Reject a match that lives inside a nested entry (belongs to a child/reply, not this post).
    const closestEntry = candidate.closest ? candidate.closest(ENTRY_SELECTOR) : null;
    if (closestEntry && closestEntry !== el) {
      continue;
    }
    return candidate;
  }
  return null;
}

/**
 * Heuristically decide whether an element looks like a single discussion post: it has some
 * text content and either matches the entry hints or contains an author-ish/message-ish child.
 * @param {Element} el
 * @returns {boolean}
 */
function looksLikePost(el) {
  if (!el || typeof el.querySelectorAll !== 'function') {
    return false;
  }
  const hasAuthor = !!findOwn(el, AUTHOR_SELECTOR);
  const hasMessage = !!findOwn(el, MESSAGE_SELECTOR);
  return hasAuthor || hasMessage;
}

/**
 * Find the direct child post entries of a container (an entry itself, or a replies wrapper),
 * without descending into a matched child's own subtree (avoids double-counting nested posts).
 * @param {Element} container
 * @returns {Element[]}
 */
function findChildEntries(container) {
  if (!container || typeof container.querySelectorAll !== 'function') {
    return [];
  }
  const all = container.querySelectorAll(ENTRY_SELECTOR);
  const result = [];
  for (const candidate of all) {
    if (candidate === container) {
      continue;
    }
    // Keep only entries whose nearest ancestor entry is this container's own entry (or none) —
    // i.e. skip ones that are actually nested inside another already-collected entry.
    let ancestor = candidate.parentElement;
    let ownerEntry = null;
    while (ancestor && ancestor !== container) {
      if (ancestor.matches && ancestor.matches(ENTRY_SELECTOR)) {
        ownerEntry = ancestor;
        break;
      }
      ancestor = ancestor.parentElement;
    }
    if (!ownerEntry) {
      result.push(candidate);
    }
  }
  return result;
}

/**
 * Find the reply container(s) that belong directly to an entry (not nested inside a sub-reply).
 * @param {Element} entry
 * @returns {Element[]}
 */
function findOwnReplyContainers(entry) {
  if (!entry || typeof entry.querySelectorAll !== 'function') {
    return [];
  }
  const containers = entry.querySelectorAll(REPLY_CONTAINER_SELECTOR);
  const result = [];
  for (const container of containers) {
    let ancestor = container.parentElement;
    let ownerEntry = null;
    while (ancestor && ancestor !== entry) {
      if (ancestor.matches && ancestor.matches(ENTRY_SELECTOR)) {
        ownerEntry = ancestor;
        break;
      }
      ancestor = ancestor.parentElement;
    }
    if (!ownerEntry) {
      result.push(container);
    }
  }
  return result;
}

let idCounter = 0;

/**
 * Recursively walk a post entry, emitting itself then its replies in depth-first reading order.
 * @param {Element} entry
 * @param {number} depth
 * @param {string|null} replyToAuthor
 * @param {Array<object>} out
 */
function walkEntry(entry, depth, replyToAuthor, out) {
  if (!entry || depth > MAX_DEPTH) {
    return;
  }

  const authorEl = findOwn(entry, AUTHOR_SELECTOR);
  const messageEl = findOwn(entry, MESSAGE_SELECTOR);
  const author = textOf(authorEl) || null;
  const text = textOf(messageEl);

  idCounter += 1;
  const id = entry.id || entry.getAttribute?.('data-entry-id') || `discussion-entry-${idCounter}`;

  out.push({ id, author, text, depth, replyToAuthor: replyToAuthor || null });

  // Gather children: entries nested directly under this one, plus entries inside its own
  // reply-container(s), in document order, deduped.
  const seen = new Set();
  const children = [];
  for (const child of findChildEntries(entry)) {
    if (!seen.has(child)) {
      seen.add(child);
      children.push(child);
    }
  }
  for (const replyContainer of findOwnReplyContainers(entry)) {
    for (const child of findChildEntries(replyContainer)) {
      if (!seen.has(child)) {
        seen.add(child);
        children.push(child);
      }
    }
  }
  // Keep document order across the combined set.
  children.sort((a, b) => {
    if (a === b) {
      return 0;
    }
    const pos = a.compareDocumentPosition ? a.compareDocumentPosition(b) : 0;

    return pos & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  });

  for (const child of children) {
    walkEntry(child, depth + 1, author, out);
  }
}

/**
 * Flatten a Canvas-style discussion thread DOM into a readable, depth-first linear list.
 * Never throws — malformed/garbage input yields [].
 * @param {Element} rootElement
 * @returns {Array<{id: string, author: string|null, text: string, depth: number, replyToAuthor: string|null}>}
 */
export function linearizeDiscussion(rootElement) {
  try {
    if (!rootElement || typeof rootElement.querySelectorAll !== 'function') {
      return [];
    }

    idCounter = 0;
    // If the root itself is a post entry, it's the single top-level root (its own nested
    // replies are discovered by the normal recursive walk) — don't also list its children here.
    const topEntries =
      rootElement.matches && rootElement.matches(ENTRY_SELECTOR)
        ? [rootElement]
        : findChildEntries(rootElement);

    // If nothing matched the Canvas hints at all, fall back to any element under root that
    // structurally looks like a post (author-ish or message-ish descendant), top-level only.
    const roots = topEntries.length > 0 ? topEntries : [];
    if (roots.length === 0) {
      const all = rootElement.querySelectorAll('*');
      for (const el of all) {
        if (!looksLikePost(el)) {
          continue;
        }
        // Skip if an ancestor (other than root) already looks like a post — keep only the
        // shallowest matches as top-level.
        let ancestor = el.parentElement;
        let hasPostAncestor = false;
        while (ancestor && ancestor !== rootElement) {
          if (looksLikePost(ancestor)) {
            hasPostAncestor = true;
            break;
          }
          ancestor = ancestor.parentElement;
        }
        if (!hasPostAncestor) {
          roots.push(el);
        }
      }
    }

    const out = [];
    for (const entry of roots) {
      walkEntry(entry, 0, null, out);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Summarize the shape of a linearized thread for a header line ("12 posts, 5 people, 3 unanswered").
 * @param {Array<{id: string, author: string|null, depth: number}>} posts
 * @returns {{postCount: number, participantCount: number, deepestReply: number, unansweredTopLevel: number}}
 */
export function summarizeThreadShape(posts) {
  if (!Array.isArray(posts) || posts.length === 0) {
    return { postCount: 0, participantCount: 0, deepestReply: 0, unansweredTopLevel: 0 };
  }

  const participants = new Set();
  let deepestReply = 0;
  for (const post of posts) {
    if (post && post.author) {
      participants.add(post.author);
    }
    if (post && typeof post.depth === 'number' && post.depth > deepestReply) {
      deepestReply = post.depth;
    }
  }

  // A top-level post (depth 0) is "unanswered" if no later post in the list has a strictly
  // greater depth before the next depth-0 post begins (i.e. it has no direct/indirect replies).
  let unansweredTopLevel = 0;
  for (let i = 0; i < posts.length; i += 1) {
    const post = posts[i];
    if (!post || post.depth !== 0) {
      continue;
    }
    const next = posts[i + 1];
    const hasReply = !!(next && typeof next.depth === 'number' && next.depth > 0);
    if (!hasReply) {
      unansweredTopLevel += 1;
    }
  }

  return {
    postCount: posts.length,
    participantCount: participants.size,
    deepestReply,
    unansweredTopLevel,
  };
}
