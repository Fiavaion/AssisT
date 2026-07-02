/**
 * Tests for discussion-linearize.js — flattening a nested Canvas-style discussion thread into
 * a depth-first reading-order list, plus the thread-shape summary used for a header line.
 */

import { linearizeDiscussion, summarizeThreadShape } from '../../../src/features/companion/discussion-linearize.js';

/** Build a DOM tree from an HTML string and return its first element child. */
function buildDom(html) {
  const container = document.createElement('div');
  container.innerHTML = html;
  return container;
}

describe('linearizeDiscussion', () => {
  test('flattens a 3-level nested thread in depth-first reading order', () => {
    const root = buildDom(`
      <div id="discussion_root">
        <div class="discussion_entry" id="entry_1">
          <div class="author_name">Alice</div>
          <div class="message">Top level post text</div>
          <div class="replies">
            <div class="discussion_entry" id="entry_2">
              <div class="author_name">Bob</div>
              <div class="message">Reply to Alice text</div>
              <div class="replies">
                <div class="discussion_entry" id="entry_3">
                  <div class="author_name">Carol</div>
                  <div class="message">Reply to Bob text</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `);

    const posts = linearizeDiscussion(root);

    expect(posts).toHaveLength(3);
    expect(posts.map((p) => p.id)).toEqual(['entry_1', 'entry_2', 'entry_3']);
    expect(posts.map((p) => p.author)).toEqual(['Alice', 'Bob', 'Carol']);
    expect(posts.map((p) => p.depth)).toEqual([0, 1, 2]);
    expect(posts.map((p) => p.text)).toEqual([
      'Top level post text',
      'Reply to Alice text',
      'Reply to Bob text',
    ]);
    expect(posts.map((p) => p.replyToAuthor)).toEqual([null, 'Alice', 'Bob']);
  });

  test('handles a flat thread (multiple top-level posts, no nesting) in document order', () => {
    const root = buildDom(`
      <div id="discussion_root">
        <div class="discussion_entry" id="entry_1">
          <div class="author_name">Alice</div>
          <div class="message">First post</div>
        </div>
        <div class="discussion_entry" id="entry_2">
          <div class="author_name">Bob</div>
          <div class="message">Second post</div>
        </div>
        <div class="discussion_entry" id="entry_3">
          <div class="author_name">Carol</div>
          <div class="message">Third post</div>
        </div>
      </div>
    `);

    const posts = linearizeDiscussion(root);

    expect(posts).toHaveLength(3);
    expect(posts.every((p) => p.depth === 0)).toBe(true);
    expect(posts.every((p) => p.replyToAuthor === null)).toBe(true);
    expect(posts.map((p) => p.author)).toEqual(['Alice', 'Bob', 'Carol']);
  });

  test('returns [] for an empty container', () => {
    const root = buildDom('<div id="discussion_root"></div>');
    expect(linearizeDiscussion(root)).toEqual([]);
  });

  test('returns [] for malformed/garbage markup with no post-like structure', () => {
    const root = buildDom(`
      <div>
        <span>random</span>
        <ul><li>not a post</li><li>also not a post</li></ul>
      </div>
    `);
    expect(linearizeDiscussion(root)).toEqual([]);
  });

  test('never throws on null, undefined, or a non-element input', () => {
    expect(() => linearizeDiscussion(null)).not.toThrow();
    expect(() => linearizeDiscussion(undefined)).not.toThrow();
    expect(() => linearizeDiscussion('not an element')).not.toThrow();
    expect(() => linearizeDiscussion(42)).not.toThrow();
    expect(linearizeDiscussion(null)).toEqual([]);
    expect(linearizeDiscussion('not an element')).toEqual([]);
  });

  test('collapses whitespace and newlines in message text', () => {
    const root = buildDom(`
      <div class="discussion_entry" id="entry_1">
        <div class="author_name">Alice</div>
        <div class="message">
          <p>Line one.</p>
          <p>Line   two   with   gaps.</p>
        </div>
      </div>
    `);
    const posts = linearizeDiscussion(root);
    expect(posts).toHaveLength(1);
    expect(posts[0].text).toBe('Line one. Line two with gaps.');
    expect(posts[0].text).not.toMatch(/\s{2,}/);
  });

  test('caps captured text at 4000 characters', () => {
    const longText = 'a'.repeat(5000);
    const root = buildDom(`
      <div class="discussion_entry" id="entry_1">
        <div class="author_name">Alice</div>
        <div class="message">${longText}</div>
      </div>
    `);
    const posts = linearizeDiscussion(root);
    expect(posts[0].text).toHaveLength(4000);
  });

  test('recognises alternate/data-testid Canvas-like hint markup structurally', () => {
    const root = buildDom(`
      <div id="discussion_root">
        <div data-testid="discussion-root-entry-container" id="entry_1">
          <span data-testid="author_name">Dana</span>
          <div data-testid="message_body">Structural variant post</div>
        </div>
      </div>
    `);
    const posts = linearizeDiscussion(root);
    expect(posts).toHaveLength(1);
    expect(posts[0].author).toBe('Dana');
    expect(posts[0].text).toBe('Structural variant post');
  });

  test('treats a missing author gracefully (null, not a throw)', () => {
    const root = buildDom(`
      <div class="discussion_entry" id="entry_1">
        <div class="message">Anonymous-looking post with no author node</div>
      </div>
    `);
    const posts = linearizeDiscussion(root);
    expect(posts).toHaveLength(1);
    expect(posts[0].author).toBeNull();
    expect(posts[0].text).toBe('Anonymous-looking post with no author node');
  });

  test('uses the root element itself as the single top-level post when root is an entry', () => {
    const root = buildDom(`
      <div class="discussion_entry" id="entry_1">
        <div class="author_name">Alice</div>
        <div class="message">Root is itself the entry</div>
        <div class="replies">
          <div class="discussion_entry" id="entry_2">
            <div class="author_name">Bob</div>
            <div class="message">A reply</div>
          </div>
        </div>
      </div>
    `);
    const entry = root.firstElementChild;
    const posts = linearizeDiscussion(entry);
    expect(posts).toHaveLength(2);
    expect(posts.map((p) => p.id)).toEqual(['entry_1', 'entry_2']);
    expect(posts.map((p) => p.depth)).toEqual([0, 1]);
  });

  test('handles two separate reply branches under one top-level post', () => {
    const root = buildDom(`
      <div id="discussion_root">
        <div class="discussion_entry" id="entry_1">
          <div class="author_name">Alice</div>
          <div class="message">Top level</div>
          <div class="replies">
            <div class="discussion_entry" id="entry_2">
              <div class="author_name">Bob</div>
              <div class="message">First branch reply</div>
            </div>
            <div class="discussion_entry" id="entry_3">
              <div class="author_name">Carol</div>
              <div class="message">Second branch reply</div>
            </div>
          </div>
        </div>
      </div>
    `);
    const posts = linearizeDiscussion(root);
    expect(posts).toHaveLength(3);
    expect(posts.map((p) => p.id)).toEqual(['entry_1', 'entry_2', 'entry_3']);
    expect(posts.map((p) => p.depth)).toEqual([0, 1, 1]);
    expect(posts.map((p) => p.replyToAuthor)).toEqual([null, 'Alice', 'Alice']);
  });
});

describe('summarizeThreadShape', () => {
  test('summarizes a 3-level thread', () => {
    const posts = [
      { id: 'entry_1', author: 'Alice', depth: 0, replyToAuthor: null },
      { id: 'entry_2', author: 'Bob', depth: 1, replyToAuthor: 'Alice' },
      { id: 'entry_3', author: 'Carol', depth: 2, replyToAuthor: 'Bob' },
    ];
    const shape = summarizeThreadShape(posts);
    expect(shape).toEqual({
      postCount: 3,
      participantCount: 3,
      deepestReply: 2,
      unansweredTopLevel: 0,
    });
  });

  test('counts unanswered top-level posts (no following deeper reply)', () => {
    const posts = [
      { id: 'e1', author: 'Alice', depth: 0, replyToAuthor: null },
      { id: 'e2', author: 'Bob', depth: 1, replyToAuthor: 'Alice' },
      { id: 'e3', author: 'Carol', depth: 0, replyToAuthor: null },
    ];
    const shape = summarizeThreadShape(posts);
    expect(shape.postCount).toBe(3);
    expect(shape.participantCount).toBe(3);
    expect(shape.deepestReply).toBe(1);
    expect(shape.unansweredTopLevel).toBe(1); // Carol's post has no reply
  });

  test('returns all zeros for an empty list', () => {
    expect(summarizeThreadShape([])).toEqual({
      postCount: 0,
      participantCount: 0,
      deepestReply: 0,
      unansweredTopLevel: 0,
    });
  });

  test('returns all zeros for non-array input without throwing', () => {
    expect(() => summarizeThreadShape(null)).not.toThrow();
    expect(summarizeThreadShape(null)).toEqual({
      postCount: 0,
      participantCount: 0,
      deepestReply: 0,
      unansweredTopLevel: 0,
    });
    expect(summarizeThreadShape(undefined)).toEqual({
      postCount: 0,
      participantCount: 0,
      deepestReply: 0,
      unansweredTopLevel: 0,
    });
  });

  test('counts distinct participants, not distinct posts', () => {
    const posts = [
      { id: 'e1', author: 'Alice', depth: 0, replyToAuthor: null },
      { id: 'e2', author: 'Alice', depth: 1, replyToAuthor: 'Alice' },
      { id: 'e3', author: 'Bob', depth: 1, replyToAuthor: 'Alice' },
    ];
    const shape = summarizeThreadShape(posts);
    expect(shape.postCount).toBe(3);
    expect(shape.participantCount).toBe(2);
  });
});
