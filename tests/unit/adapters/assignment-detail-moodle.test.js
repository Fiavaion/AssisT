/**
 * @jest-environment jsdom
 *
 * moodleAssignmentDetail against the page shapes of a real Moodle 4.5.4 (Boost): the feedback
 * comment printed twice (summary plus full text), the marker's name behind an initials avatar, a
 * marking guide instead of a rubric, and due dates in any language the site is set to.
 */

import { moodleAssignmentDetail } from '../../../src/adapters/assignment-detail.js';
import {
  activityDates,
  assignmentPageInLanguage,
  gradedAssignmentPage,
} from './moodle-4.5-fixtures.js';

const parse = html => new DOMParser().parseFromString(html, 'text/html');
const local = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe('feedback on a graded page', () => {
  const detail = moodleAssignmentDetail(parse(gradedAssignmentPage));

  test('the comment is read once, in full, not as a summary plus the full text', () => {
    expect(detail.feedback.comments).toEqual([
      {
        author: 'Rowan Thistlewood',
        text:
          'Your claim about the ochre is clear and well argued. Next time, check every source you cite.\n' +
          'The closing paragraph is the strongest part.',
      },
    ]);
  });

  test('the marker is a clean name, without the avatar initials', () => {
    expect(detail.feedback.comments[0].author).toBe('Rowan Thistlewood');
  });

  test('a comment with no hidden full block is read whole', () => {
    const doc = parse(gradedAssignmentPage);
    doc.querySelector('.hidefull').remove();
    doc.querySelector('.plugincontentsummary p').textContent = 'Short and complete.';
    expect(moodleAssignmentDetail(doc).feedback.comments[0].text).toBe('Short and complete.');
  });

  test('the marker and the comment are found without the English row labels', () => {
    const doc = parse(gradedAssignmentPage);
    for (const th of doc.querySelectorAll('.feedback th')) {
      th.textContent = 'Etiquette';
    }
    const { comments } = moodleAssignmentDetail(doc).feedback;
    expect(comments).toHaveLength(1);
    expect(comments[0].author).toBe('Rowan Thistlewood');
  });
});

describe('a marking guide', () => {
  test('the criteria come from the guide shown above the feedback, with their maximum', () => {
    const { criteria } = moodleAssignmentDetail(parse(gradedAssignmentPage));
    expect(criteria).toEqual([
      {
        id: 'moodle-criterion-0',
        title: 'Thesis',
        detail: 'A claim the whole piece defends',
        points: 40,
      },
      { id: 'moodle-criterion-1', title: 'Sources', detail: 'Named, checked sources', points: 30 },
      { id: 'moodle-criterion-2', title: 'Style', detail: 'Plain, consistent prose', points: 30 },
    ]);
  });

  test('the marker remark and score per criterion fill the rubric results', () => {
    const { rubric } = moodleAssignmentDetail(parse(gradedAssignmentPage)).feedback;
    expect(rubric).toEqual([
      { title: 'Thesis', rating: '', points: '31 of 40', comment: 'Sharp claim, stated late.' },
      { title: 'Sources', rating: '', points: '22 of 30', comment: 'Two sources are unchecked.' },
      { title: 'Style', rating: '', points: '25 of 30', comment: '' },
    ]);
  });

  test('before marking, the guide still gives the checklist and there are no results', () => {
    const doc = parse(gradedAssignmentPage);
    doc.querySelector('.feedback').remove();
    const detail = moodleAssignmentDetail(doc);
    expect(detail.criteria.map(c => c.title)).toEqual(['Thesis', 'Sources', 'Style']);
    expect(detail.feedback).toEqual({ grade: null, comments: [], rubric: [] });
  });

  test('a guide shown only inside the feedback still gives the checklist', () => {
    const doc = parse(gradedAssignmentPage);
    doc.querySelector('#guide-guide').remove();
    expect(moodleAssignmentDetail(doc).criteria.map(c => c.title)).toEqual([
      'Thesis',
      'Sources',
      'Style',
    ]);
  });

  test('a score that is not "a / b" is kept as Moodle wrote it', () => {
    const doc = parse(gradedAssignmentPage);
    doc.querySelector('#guide0-criteria-11 .score').textContent = 'Excellent';
    expect(moodleAssignmentDetail(doc).feedback.rubric[0].points).toBe('Excellent');
  });
});

describe('due dates in the site language', () => {
  const due = (lang, line) => moodleAssignmentDetail(parse(assignmentPageInLanguage(lang, line)));

  test.each([
    ['en', 'Friday, 31 October 2026, 5:00 PM', local(2026, 10, 31, 17)],
    ['en', 'Friday, 31 October 2026, 17:00', local(2026, 10, 31, 17)],
    ['en', 'Friday, October 31, 2026, 5:00 PM', local(2026, 10, 31, 17)],
    ['en', 'Sat, 14 Nov 2026, 12:30 AM', local(2026, 11, 14, 0, 30)],
    ['en', 'Sat, 14 Nov 2026, 12:30 PM', local(2026, 11, 14, 12, 30)],
    ['fr', 'vendredi 31 octobre 2026, 17:00', local(2026, 10, 31, 17)],
    ['fr', 'ven. 31 oct. 2026, 17:00', local(2026, 10, 31, 17)],
    ['fr', 'jeudi 5 février 2026, 09:05', local(2026, 2, 5, 9, 5)],
    ['de', 'Freitag, 31. Oktober 2026, 17:00', local(2026, 10, 31, 17)],
    ['de', 'Samstag, 14. März 2026, 08:15', local(2026, 3, 14, 8, 15)],
    ['de', 'Fr., 31. Okt. 2026, 17:00', local(2026, 10, 31, 17)],
    ['es', 'viernes, 31 de octubre de 2026, 17:00', local(2026, 10, 31, 17)],
    ['es', 'viernes, 31 de octubre de 2026, 5:00 p. m.', local(2026, 10, 31, 17)],
    ['ga', 'Dé hAoine, 31 Deireadh Fómhair 2026, 17:00', local(2026, 10, 31, 17)],
    ['ga', 'Dé Sathairn, 14 Samhain 2026, 5:00 i.n.', local(2026, 11, 14, 17)],
    ['pt-br', 'sexta-feira, 31 de outubro de 2026, 17:00', local(2026, 10, 31, 17)],
    ['de_du', 'Freitag, 31. Oktober 2026, 17:00', local(2026, 10, 31, 17)],
    // After midday a 24-hour time is plain, whatever word follows it.
    ['de', 'Freitag, 31. Oktober 2026, 17:00 Uhr', local(2026, 10, 31, 17)],
  ])('lang=%s: %s', (lang, line, expected) => {
    const detail = due(lang, line);
    expect(detail.dueAt).toBe(expected);
    expect(detail.dueText).toBe(line);
  });

  test.each([
    ['fr', '31/10/2026 17:00'],
    ['en', '31/10/2026 17:00'],
    ['en', 'vendredi 31 octobre 2026, 17:00'],
    ['fr', 'Friday, 31 October 2026, 5:00 PM'],
    ['en', 'Friday, 31 October 2026'],
    ['en', 'Friday, 31 February 2026, 5:00 PM'],
    ['en', 'Friday, 0 October 2026, 5:00 PM'],
    ['en', 'Friday, 32 October 2026, 5:00 PM'],
    ['en', 'Friday, 31 October 2026, 25:61'],
    ['en', 'Friday, 31 October 2026, 13:00 PM'],
    // A 12-hour time whose marker this browser does not know could be morning or afternoon.
    ['de', 'Freitag, 31. Oktober 2026, 5:00 nachm.'],
    ['de', 'Freitag, 31. Oktober 2026, 5:00nachm.'],
    ['en', 'Friday, 31 October 2026, 5:00 in the afternoon'],
    ['en', 'Friday, 31 October 2026, 0:30 AM'],
    ['en', 'Friday, 31 October 99999, 5:00 PM'],
    ['en', 'Friday, 31 October 26, 5:00 PM'],
    ['en', 'Friday, 31 October 2026, 5:00 PM and 6:00 PM'],
    ['en', 'Friday, 31 October or 1 November 2026, 5:00 PM'],
    ['en', 'Friday, 31 and 30 October 2026, 5:00 PM'],
    ['en', '<img src=x onerror=alert(1)> 31 October 2026, 5:00 PM'],
    ['en', `${'x'.repeat(5000)} 31 October 2026, 5:00 PM`],
    ['es', 'martes, 14 de octubre de 2026, 17:00 y marzo'],
    ['not a language tag', 'Friday, 31 October 2026, 5:00 PM and 1 March'],
  ])('lang=%s: unreadable %#, no time and Moodle words kept', (lang, line) => {
    const detail = due(lang, line);
    expect(detail.dueAt).toBeNull();
    expect(detail.dueText).toBe(line.trim());
  });

  test('an unusable lang attribute reads as English', () => {
    expect(due('???', 'Friday, 31 October 2026, 5:00 PM').dueAt).toBe(local(2026, 10, 31, 17));
  });

  test('no lang attribute reads as English', () => {
    const html = assignmentPageInLanguage('en', 'Friday, 31 October 2026, 5:00 PM').replace(
      /lang="en" xml:lang="en"/,
      ''
    );
    expect(moodleAssignmentDetail(parse(html)).dueAt).toBe(local(2026, 10, 31, 17));
  });
});

describe('the due line in another language', () => {
  const page = (lang, opened, due, labels) => `<!doctype html>
    <html lang="${lang}"><head><title>Studio | Moodle</title></head><body>
    <div id="region-main"><div class="page-header-headings"><h1>Studio</h1></div>
    ${activityDates(opened, due, labels)}</div></body></html>`;

  test('the last of two date lines is the due date when the labels are not English', () => {
    const detail = moodleAssignmentDetail(
      parse(
        page('fr', 'samedi 25 octobre 2026, 17:00', 'samedi 14 novembre 2026, 17:00', {
          opened: 'Ouverture :',
          due: 'Échéance :',
        })
      )
    );
    expect(detail.dueText).toBe('samedi 14 novembre 2026, 17:00');
    expect(detail.dueAt).toBe(local(2026, 11, 14, 17));
  });

  test('English labels are still matched by name, so an opening date is never the due date', () => {
    const doc = parse(
      page('en', 'Sunday, 25 October 2026, 5:00 PM', 'Saturday, 14 November 2026, 5:00 PM')
    );
    doc.querySelector('.activity-dates div:last-child').remove();
    const detail = moodleAssignmentDetail(doc);
    expect(detail.dueText).toBeNull();
    expect(detail.dueAt).toBeNull();
  });

  test('one unlabelled date line is not guessed to be the due date', () => {
    const doc = parse(
      page('fr', 'samedi 25 octobre 2026, 17:00', 'x', { opened: 'Ouverture :', due: 'x' })
    );
    doc.querySelector('.activity-dates div:last-child').remove();
    expect(moodleAssignmentDetail(doc).dueText).toBeNull();
  });
});
