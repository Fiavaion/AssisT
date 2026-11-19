/**
 * Synthetic Google Classroom assignment pages (/c/<courseId>/a/<workId>/details).
 *
 * The shape was measured on Google Classroom's teacher view of a demo class in November 2026 (UI
 * language en-GB). The student view is UNMEASURED: where it differs, these fixtures do not know.
 * Every name, title and sentence here is invented. Class names and jsname attributes are left out
 * on purpose: they are minified on the real page and the reader must not depend on them.
 *
 * Measured order inside div[role="main"]: the stream item (header block with an icon ligature, the
 * h1 and an options button; a meta row with the teacher, a "•" separator and the posted date; a
 * points row; the instructions as text nodes separated by <br>; an attachments block), then the
 * "Class comments" h2 and the Add comment button. The due line ("Due 25 Nov, 23:59") is expected
 * in the points row when a due date is set; that placement is expected, not seen.
 */

export const ORIGIN = 'https://classroom.google.com';
export const COURSE_ID = 'NzY1NDMyMTA5ODc2';
export const WORK_ID = 'ODc2NTQzMjEwOTg3';
export const OTHER_WORK_ID = 'OTg3NjU0MzIxMDk4';
export const ASSIGNMENT_URL = `${ORIGIN}/u/0/c/${COURSE_ID}/a/${WORK_ID}/details`;

/** Instructions as Classroom writes them: text nodes and <br>, a blank line is two <br>. */
export const INSTRUCTIONS =
  'Write a 1500 word reflection on one public building in your town.' +
  '<br>Use Harvard referencing and at least three sources.' +
  '<br><br>Hand in a PDF by the due date.';

/**
 * One assignment page as the measured structure has it.
 * @param {Object} [o]
 * @param {string|null} [o.title] - null leaves the h1 out
 * @param {string} [o.teacher]
 * @param {string[]} [o.details] - the points row's texts ("100 points", "Due 25 Nov, 23:59")
 * @param {string|null} [o.instructions] - HTML of the instructions span; null leaves the block out
 * @param {boolean} [o.comments] - the "Class comments" h2 after the item
 * @param {string} [o.lang]
 * @param {string} [o.extra] - more markup at the end of main
 */
export function assignmentHtml({
  title = 'Reflection on a public building',
  teacher = 'Orla Kinsella',
  details = ['100 points'],
  instructions = INSTRUCTIONS,
  comments = true,
  lang = 'en-GB',
  extra = '',
} = {}) {
  const heading =
    title === null
      ? ''
      : `<h1><span>${title}</span></h1>
        <div><button type="button" aria-label="Assignment options for ${title}"><i aria-hidden="true">more_vert</i></button>
        <div role="tooltip" aria-hidden="true">More options</div></div>`;
  const detailRow = details.length
    ? `<div>${details.map(text => `<div><div>${text}</div></div>`).join('')}</div>`
    : '';
  const instructionsBlock = instructions === null ? '' : `<div><span>${instructions}</span></div>`;
  return `<!doctype html><html lang="${lang}"><head><title>Classroom</title></head><body>
<div aria-label="Google Classroom">
  <nav aria-label="Main menu"><a href="/h">Home</a><a href="/a/not-turned-in/all">To-do</a></nav>
  <div role="main">
    <div data-stream-item-id="765432109876">
      <div>
        <div><i aria-hidden="true">assignment</i></div>
        ${heading}
      </div>
      <div>
        <div>${teacher}</div>
        <div aria-hidden="true">•</div>
        <div>18 May<!-- -->(Edited 18 May)</div>
      </div>
      ${detailRow}
      ${instructionsBlock}
      <div></div>
    </div>
    ${
      comments
        ? `<h2><span>Class comments</span></h2>
    <button type="button" aria-label="Add comment"><i aria-hidden="true">person_add</i></button>
    <div role="tooltip" aria-hidden="true">Add comment</div>
    <div><span>Niamh Doyle</span><span>Is the reflection one page or two?</span></div>`
        : ''
    }
    ${extra}
  </div>
</div></body></html>`;
}

/** The page as a parsed Document. */
export function assignmentDoc(options) {
  return new DOMParser().parseFromString(assignmentHtml(options), 'text/html');
}
