/**
 * Synthetic Google Classroom assignment pages (/u/<n>/c/<courseId>/a/<workId>/details).
 *
 * Measured 2026-11-19 on Classroom's TEACHER view of one assignment with no due date, UI language
 * en-GB, and checked on a student account on 2026-11-20: the same structure, with the due line in
 * the points row. Still unmeasured: an attachment that is a file, and formatted instructions
 * (bold, lists, links). Every name, title and sentence here is invented; class names and jsname attributes are left out on
 * purpose, since they are minified on the real page and the reader must not depend on them.
 *
 * The measured structure of the live [role="main"]:
 *   DIV                                     child 0 of 5
 *     DIV[data-stream-item-id=<digits>]     the item; its id is atob(<workId in the URL>)
 *       DIV                                 header: icon ligature, h1 > span, an empty div, and the
 *                                           options menu (a second [data-stream-item-id] element)
 *       DIV                                 meta row: teacher, aria-hidden "•", "18 May" "(Edited 18 May)"
 *       DIV > DIV > DIV "100 points"        points row
 *     DIV > SPAN                            the instructions: text nodes and <br>, the item's next sibling
 *   DIV (empty), DIV (empty)
 *   DIV[data-is-edit-mode …]                attachments (empty in the capture)
 *   DIV[id data-type data-visibility]       class comments: h2 "No class comments", h2 "Class comments"
 * Stale mains from earlier in-place navigation stay in the document, hidden only by an ancestor's
 * CSS. The fixtures put the due line in the points row, where the student view has it.
 */

export const ORIGIN = 'https://classroom.google.com';
export const COURSE_ID = 'NzY1NDMyMTA5ODc2';

/** A decimal stream item id as the URL carries it: base64, with the padding left off. */
export const workIdFor = digits => btoa(digits).replace(/=+$/, '');

export const ITEM_ID = '876543210987';
export const WORK_ID = workIdFor(ITEM_ID);
export const OTHER_ITEM_ID = '987654321098';
export const OTHER_WORK_ID = workIdFor(OTHER_ITEM_ID);
export const ASSIGNMENT_URL = `${ORIGIN}/u/0/c/${COURSE_ID}/a/${WORK_ID}/details`;

/** Instructions as Classroom writes them: text nodes and <br>, a blank line is two <br>. */
export const INSTRUCTIONS =
  'Write a 1500 word reflection on one public building in your town.' +
  '<br>Use Harvard referencing and at least three sources.' +
  '<br><br>Hand in a PDF by the due date.';

/**
 * One [role="main"] as measured.
 * @param {Object} [o]
 * @param {string|null} [o.title] - null leaves the h1 out
 * @param {string} [o.itemId] - the item's data-stream-item-id
 * @param {string} [o.teacher]
 * @param {string[]} [o.details] - the points row's texts ("100 points", "Due 25 Nov, 23:59")
 * @param {string} [o.rows] - more rows inside the item, after the points row
 * @param {string|null} [o.instructions] - HTML of the instructions span; null leaves the block out
 * @param {string|null} [o.sibling] - raw markup in place of the whole instructions block
 * @param {boolean} [o.comments] - the class comments block with its two h2
 * @param {string} [o.extra] - more markup at the end of main
 */
export function mainHtml({
  title = 'Reflection on a public building',
  itemId = ITEM_ID,
  teacher = 'Orla Kinsella',
  details = ['100 points'],
  rows = '',
  instructions = INSTRUCTIONS,
  sibling = null,
  comments = true,
  extra = '',
} = {}) {
  const heading = title === null ? '' : `<h1><span>${title}</span></h1>`;
  const detailRow = details.length
    ? `<div>${details.map(text => `<div><div>${text}</div></div>`).join('')}</div>`
    : '';
  const next =
    sibling !== null
      ? sibling
      : instructions === null
        ? ''
        : `<div><span>${instructions}</span></div>`;
  return `<div role="main">
    <div>
      <div data-stream-item-id="${itemId}">
        <div>
          <div><i aria-hidden="true">assignment</i></div>
          ${heading}
          <div></div>
          <div data-stream-item-id="${itemId}" data-user-id="1029384756"><i aria-hidden="true">more_vert</i></div>
        </div>
        <div><div>${teacher}</div><div aria-hidden="true">•</div><div>18 May<!-- -->(Edited 18 May)</div></div>
        ${detailRow}
        ${rows}
      </div>
      ${next}
    </div>
    <div></div>
    <div></div>
    <div data-is-edit-mode="false" data-filter="all" data-material-parent-id="${itemId}"></div>
    ${
      comments
        ? `<div id="c${itemId}" data-type="1" data-visibility="1">
      <h2>No class comments</h2><h2>Class comments</h2>
      <div><span>Niamh Doyle</span><span>Is the reflection one page or two?</span></div>
    </div>`
        : ''
    }
    ${extra}
  </div>`;
}

/**
 * The whole page.
 * @param {Object} [o] - mainHtml's options, and:
 * @param {string|null} [o.lang] - null leaves <html lang> out
 * @param {string} [o.before] - markup before the live main (a stale main, say)
 */
export function assignmentHtml(options = {}) {
  const { lang = 'en-GB', before = '' } = options;
  const title = options.title === undefined ? 'Reflection on a public building' : options.title;
  const langAttr = lang === null ? '' : ` lang="${lang}"`;
  return `<!doctype html><html${langAttr}><head><title>${title ?? ''} - Classroom</title></head><body>
<div aria-label="Google Classroom">
  <nav aria-label="Main menu"><a href="/h">Home</a><a href="/a/not-turned-in/all">To-do</a></nav>
  ${before}
  ${mainHtml(options)}
</div></body></html>`;
}

/** The page as a parsed Document. */
export function assignmentDoc(options) {
  return new DOMParser().parseFromString(assignmentHtml(options), 'text/html');
}
