/**
 * Google Classroom adapter for the three read buttons (Read Assignment, Read Stream, Read
 * Classwork): which kind of page is open, and the text on it.
 *
 * Measured 2026-11-20 on the student view of a real class, UI en-GB:
 *  - The page type is in the path: /c/<id> is the stream, /c/<id>/a/<id>/details an assignment,
 *    /w/<id>/t/all the classwork list, each optionally under /u/<n>. Nothing is in the hash.
 *  - Stream: each post is a top-level [data-stream-item-id] in the visible main. Its header holds
 *    an h2 ("Assignment: "…"", "Material: '…'", "Post by <name>"), a line naming who posted it, a
 *    created or edited line, a visibility tooltip and an options menu (a nested
 *    [data-stream-item-id]). An announcement's text follows the header; coursework posts have none.
 *  - Classwork: each row is a top-level li[data-stream-item-id]: a type label ("Assignment"), an
 *    icon ligature (aria-hidden), the title, the due line (rendered twice) and an options menu.
 *  - Assignment pages are read by classroom-assignment.js, measured on the same day.
 * Text is read by structure, never by class name: Google's class names are minified and change.
 * Not measured: topic views of classwork (/w/<id>/tc/<topic>), formatted announcements.
 *
 * Every reader runs when the student presses the button, on the page as it is then: Classroom
 * renders after its address changes, so text taken when the button was made could be from nothing
 * or from the page before.
 *
 * @module google-classroom-adapter
 */

import { sanitizeHTML } from '../utils/sanitize.js';
import { attachAccessibleHandler } from '../utils/event-handlers.js';
import { isGoogleClassroomPage } from './lms-detect.js';
import {
  DUE_ON_PAGE,
  classroomAssignmentItem,
  classroomAssignmentPage,
  isVisible,
  leaves,
  readClassroomAssignment,
} from './classroom-assignment.js';

// Detection lives in lms-detect.js because the feature module has to answer it before it
// loads this adapter; it stays part of the adapter's own surface.
export { isGoogleClassroomPage };

/** The kinds of Classroom page a read button is offered on, plus the rest. */
export const GoogleClassroomPageType = {
  UNKNOWN: 'unknown',
  STREAM: 'stream',
  CLASSWORK: 'classwork',
  ASSIGNMENT: 'assignment',
  OTHER: 'other',
};

const STREAM_PATH = /^\/(?:u\/\d+\/)?c\/[^/]+\/?$/;
const CLASSWORK_PATH = /^\/(?:u\/\d+\/)?w\/[^/]+\/t\/all\/?$/;
const ITEM = '[data-stream-item-id]';

/**
 * Which kind of Classroom page a URL is, from its path alone.
 * @param {string} url
 * @returns {string} a GoogleClassroomPageType value; UNKNOWN off Classroom
 */
export function classroomPageType(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return GoogleClassroomPageType.UNKNOWN;
  }
  if (!isGoogleClassroomPage(parsed)) {
    return GoogleClassroomPageType.UNKNOWN;
  }
  if (classroomAssignmentPage(parsed.href)) {
    return GoogleClassroomPageType.ASSIGNMENT;
  }
  if (STREAM_PATH.test(parsed.pathname)) {
    return GoogleClassroomPageType.STREAM;
  }
  if (CLASSWORK_PATH.test(parsed.pathname)) {
    return GoogleClassroomPageType.CLASSWORK;
  }
  return GoogleClassroomPageType.OTHER;
}

/** The kind of Classroom page open in this tab. */
export function detectGoogleClassroomPageType() {
  return classroomPageType(window.location.href);
}

/** The items of one kind that are not inside another item, in the visible main, in page order. */
function topLevelItems(doc, selector) {
  const main = [...doc.querySelectorAll('[role="main"], main')].find(isVisible);
  if (!main) {
    return [];
  }
  return [...main.querySelectorAll(selector)].filter(
    el => !el.parentElement?.closest(ITEM) && isVisible(el)
  );
}

/** Texts as sentences: a full stop between two, unless the first already ends one. */
const sentences = parts =>
  parts
    .filter(Boolean)
    .reduce((out, part) => (out ? `${out}${/[.!?:]$/.test(out) ? ' ' : '. '}${part}` : part), '');

/** Readable texts under `el` with repeats dropped, as one spoken line. */
const spokenLine = el => sentences([...new Set(leaves(el))]);

/**
 * The assignment the page shows: its title, then the due line in the page's words and the brief,
 * as one text, with the item element for read aloud. Null until the page has the assignment.
 * @param {Document} [doc]
 * @param {{url?: string, now?: number}} [options]
 * @returns {{title: string, text: string, element: Element}|null}
 */
export function extractAssignmentContent(
  doc = document,
  { url = window.location.href, now = Date.now() } = {}
) {
  const read = readClassroomAssignment(doc, { url, now });
  const element = read.ok ? classroomAssignmentItem(doc, url) : null;
  if (!element) {
    return null;
  }
  const { title, dueText, brief } = read.detail;
  const due = dueText && dueText !== DUE_ON_PAGE ? `Due: ${dueText}` : '';
  const paragraphs = brief.map(paragraph => paragraph.replace(/\s+/g, ' ').trim());
  return { title, text: sentences([due, ...paragraphs]), element };
}

/**
 * A post's header: the smallest block round its heading that also holds the post's options menu
 * (a nested item), else the post's child that holds the heading.
 */
function postHeader(post, heading) {
  let el = heading;
  while (el.parentElement && el.parentElement !== post && !el.querySelector(ITEM)) {
    el = el.parentElement;
  }
  return el;
}

/** Readable texts under `el`, leaving out every nested item (menus, attachments) and its text. */
function textOutsideItems(el) {
  if (el.matches(ITEM)) {
    return [];
  }
  if (!el.querySelector(ITEM)) {
    return leaves(el);
  }
  return [...el.children].flatMap(textOutsideItems);
}

/**
 * The stream's posts: each one's heading and, for an announcement, its text.
 * @param {Document} [doc]
 * @returns {{title: string, content: string, element: Element}[]|null} null when there are none
 */
export function extractStreamPosts(doc = document) {
  const posts = topLevelItems(doc, ITEM).flatMap(post => {
    const heading = [...post.querySelectorAll('h2')].find(h2 => h2.closest(ITEM) === post);
    if (!heading) {
      return [];
    }
    // The text the teacher wrote follows the header, beside it. A block with a heading of its own
    // (the class comments) is not that text, and neither is a nested item (an attachment).
    const body = [];
    for (
      let next = postHeader(post, heading).nextElementSibling;
      next;
      next = next.nextElementSibling
    ) {
      if (!next.querySelector('h2')) {
        body.push(...textOutsideItems(next));
      }
    }
    return [{ title: leaves(heading).join(' '), content: body.join(' '), element: post }];
  });
  return posts.length > 0 ? posts : null;
}

/**
 * The classwork list: one spoken line per row (type, title, due line).
 * @param {Document} [doc]
 * @returns {{text: string, element: Element}[]|null} null when there are no rows
 */
export function extractClassworkItems(doc = document) {
  const rows = topLevelItems(doc, `li${ITEM}`)
    .map(row => ({ text: spokenLine(row), element: row }))
    .filter(row => row.text);
  return rows.length > 0 ? rows : null;
}

/**
 * Create floating action button for Google Classroom features
 * @param {Object} options - Button options
 * @returns {HTMLElement} FAB element
 */
export function createGoogleClassroomFAB(options = {}) {
  const { text = 'Read', icon = '▶️', onClick = () => {}, position = 'bottom-right' } = options;

  const fab = document.createElement('button');
  fab.className = 'assist-google-classroom-fab';
  fab.setAttribute('aria-label', text);

  // Position styles
  const positions = {
    'bottom-right': 'bottom: 20px; right: 20px;',
    'bottom-left': 'bottom: 20px; left: 20px;',
    'top-right': 'top: 80px; right: 20px;',
    'top-left': 'top: 80px; left: 20px;',
  };

  fab.style.cssText = `
    position: fixed;
    ${positions[position] || positions['bottom-right']}
    width: 56px;
    height: 56px;
    border-radius: 50%;
    background: linear-gradient(135deg, #4285f4 0%, #34a853 100%);
    color: white;
    border: none;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
    cursor: pointer;
    z-index: 9999;
    font-size: 24px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.3s ease;
  `;

  fab.innerHTML = sanitizeHTML(icon);

  // Hover effect
  fab.addEventListener('mouseenter', () => {
    fab.style.transform = 'scale(1.1)';
    fab.style.boxShadow = '0 6px 16px rgba(0, 0, 0, 0.4)';
  });

  fab.addEventListener('mouseleave', () => {
    fab.style.transform = 'scale(1)';
    fab.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.3)';
  });

  attachAccessibleHandler(fab, 'Google Classroom FAB', onClick, { enableVisualFeedback: false });

  return fab;
}

/** Export all functions as default object */
export default {
  isGoogleClassroomPage,
  classroomPageType,
  detectGoogleClassroomPageType,
  extractAssignmentContent,
  extractStreamPosts,
  extractClassworkItems,
  createGoogleClassroomFAB,
  GoogleClassroomPageType,
};
