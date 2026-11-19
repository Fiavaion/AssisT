/**
 * Synthetic mod/assign/view.php pages. The element structure, classes and attributes are those of
 * Moodle 4.5.4 (Boost theme) as seen by a student, cut down to what moodleAssignmentDetail reads;
 * every name and sentence is invented.
 */

/** The activity dates under the page heading, as Moodle 4.5 prints them. */
export const activityDates = (opened, due, labels = { opened: 'Opened:', due: 'Due:' }) => `
  <div data-region="activity-dates" class="activity-dates">
    <div><strong>${labels.opened}</strong> ${opened}</div>
    <div><strong>${labels.due}</strong> ${due}</div>
  </div>`;

/** A bare assignment page in a given page language, with the due line as written. */
export const assignmentPageInLanguage = (lang, dueLine) => `<!doctype html>
<html dir="ltr" lang="${lang}" xml:lang="${lang}"><head><title>Studio brief | Moodle</title></head>
<body id="page-mod-assign-view" class="path-mod-assign">
<div id="region-main">
  <div class="page-header-headings"><h1 class="h2 mb-0">Studio brief</h1></div>
  <div data-region="activity-dates" class="activity-dates">
    <div><strong>Opened:</strong> </div>
    <div><strong>Due:</strong> ${dueLine.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</div>
  </div>
  <div class="activity-description" id="intro"><div class="no-overflow"><p>Make three studies.</p></div></div>
</div></body></html>`;

const guideDefinition = (prefix, readOnly) => `
<div id="guide-${prefix}" class="clearfix gradingform_guide ${readOnly ? 'view' : 'editor preview'}">
  <div class="hidden" id="guide-${prefix}-desc" aria-hidden="true">Marking guide</div>
  <table class="criteria" id="${prefix}-criteria" aria-describedby="guide-${prefix}-desc">
    ${[
      [
        '11',
        'Thesis',
        'A claim the whole piece defends',
        '40',
        'Sharp claim, stated late.',
        '31 / 40',
      ],
      ['12', 'Sources', 'Named, checked sources', '30', 'Two sources are unchecked.', '22 / 30'],
      ['13', 'Style', 'Plain, consistent prose', '30', '', '25 / 30'],
    ]
      .map(
        ([id, name, description, max, remark, score]) => `
    <tr class="criterion" id="${prefix}-criteria-${id}">
      <td class="${readOnly ? 'descriptionreadonly' : 'description'}" tabindex="0">
        <div class="criterionshortname" name="${prefix}[criteria][${id}][shortname]">${name}</div>
        <div class="criteriondescription" name="${prefix}[criteria][${id}][descriptionmarkers]">${description}</div>
        <label>Maximum score</label>
        <div class="criteriondescriptionscore" name="${prefix}[criteria][${id}][maxscore]">${max}</div>
      </td>
      ${
        readOnly
          ? `<td class="remark" tabindex="0"><div class="hidden">${name} criterion remark</div><div>${remark}</div></td>
      <td class="score" tabindex="0"><div>${score}</div></td>`
          : ''
      }
    </tr>`
      )
      .join('')}
  </table>
</div>`;

/** The marker's cell: an initials avatar, a spacer image, then the name as plain text. */
export const markerCell = `<a href="http://moodle.test/user/view.php?id=21&amp;course=4" class="d-inline-block aabtn"><span class="userinitials size-35" title="Rowan Thistlewood" aria-label="Rowan Thistlewood" role="img">RT</span></a><img class="icon spacer" width="30" height="1" alt="" aria-hidden="true" src="spacer.gif" />Rowan Thistlewood`;

/** A graded page: marking guide shown before and after marking, feedback with summary and full text. */
export const gradedAssignmentPage = `<!doctype html>
<html dir="ltr" lang="en" xml:lang="en"><head><title>Pigment essay | Moodle</title></head>
<body id="page-mod-assign-view" class="path-mod-assign">
<div id="region-main">
  <div class="page-header-headings"><h1 class="h2 mb-0">Pigment essay</h1></div>
  ${activityDates('Sunday, 25 October 2026, 5:00 PM', 'Saturday, 14 November 2026, 5:00 PM')}
  <div class="activity-description" id="intro"><div class="no-overflow"><h3>Pigment study</h3><p>Write on one pigment.</p></div></div>
  <div class="submissionstatustable"><h3>Submission status</h3><div class="table-responsive"><table class="generaltable table-bordered"><tbody>
    <tr><th class="cell c0" scope="row">Submission status</th><td class="cell c1 lastcol">Submitted for grading</td></tr>
  </tbody></table></div>
  <h4>Grading criteria</h4>
  <div class="box py-3 gradingform_guide-description">Marks are awarded per criterion.</div>
  ${guideDefinition('guide', false)}
  </div>
  <div class="feedback"><h3>Feedback</h3><div class="box py-3 boxaligncenter feedbacktable"><div class="table-responsive"><table class="generaltable"><tbody>
    <tr><th class="cell c0" scope="row">Grade</th><td class="cell c1 lastcol">78.00 / 100.00</td></tr>
    <tr><th class="cell c0" scope="row">Graded on</th><td class="cell c1 lastcol">Thursday, 19 November 2026, 6:20 PM</td></tr>
    <tr><th class="cell c0" scope="row">Graded by</th><td class="cell c1 lastcol">${markerCell}</td></tr>
    <tr class="lastrow"><th class="cell c0" scope="row">Feedback comments</th><td class="cell c1 lastcol">
      <div class="box py-3 boxaligncenter plugincontentsummary summary_assignfeedback_comments_7"><a class="expandsummaryicon expand_assignfeedback_comments_7" aria-label="View full" role="button" aria-expanded="false" href=""><i class="icon fa fa-plus fa-fw" title="View full" role="img" aria-label="View full"></i></a><noscript><a href="http://moodle.test/mod/assign/view.php?id=9&amp;gid=7">View feedback</a></noscript><img class="icon spacer" width="15" height="1" alt="" aria-hidden="true" src="spacer.gif" /><p>Your claim about the ochre is clear and well argued. Next time, check ...</p></div>
      <div class="box py-3 boxaligncenter hidefull full_assignfeedback_comments_7"><a class="expandsummaryicon contract_assignfeedback_comments_7" aria-label="View summary" role="button" aria-expanded="true" href=""><i class="icon fa fa-minus fa-fw" title="View summary" role="img" aria-label="View summary"></i></a><p>Your claim about the ochre is clear and well argued. Next time, check every source you cite.</p><p>The closing paragraph is the strongest part.</p></div>
    </td></tr>
  </tbody></table></div></div>
  <h4>Grade breakdown</h4>
  <div class="advancedgrade"><div class="box py-3 gradingform_guide-description">Marks are awarded per criterion.</div>
  ${guideDefinition('guide0', true)}
  </div></div>
</div></body></html>`;
