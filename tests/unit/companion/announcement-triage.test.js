import {
  classifyAnnouncement,
  triageAnnouncements,
  CATEGORY_META,
} from '../../../src/features/companion/announcement-triage.js';

describe('CATEGORY_META', () => {
  test('provides a word + icon for every category (never colour alone)', () => {
    expect(CATEGORY_META['deadline-change']).toEqual({ label: 'Deadline change', icon: '📅' });
    expect(CATEGORY_META.action).toEqual({ label: 'Action needed', icon: '✅' });
    expect(CATEGORY_META.fyi).toEqual({ label: 'FYI', icon: 'ℹ️' });
  });
});

describe('classifyAnnouncement — deadline-change', () => {
  test('extended due date in body', () => {
    const result = classifyAnnouncement({
      title: 'Assignment 2 update',
      body: 'The due date for Assignment 2 has been extended to next Friday.',
    });
    expect(result.category).toBe('deadline-change');
    expect(result.reason).toMatch(/due date/i);
  });

  test('quiz moved to a new date', () => {
    const result = classifyAnnouncement({
      title: 'Quiz rescheduled',
      body: "This week's quiz date has been moved to Thursday due to a room conflict.",
    });
    expect(result.category).toBe('deadline-change');
  });

  test('exam postponed', () => {
    const result = classifyAnnouncement({
      title: 'Midterm exam postponed',
      body: 'The midterm exam originally scheduled for Monday has been postponed one week.',
    });
    expect(result.category).toBe('deadline-change');
  });

  test('"now due" phrasing', () => {
    const result = classifyAnnouncement({
      title: 'Project timeline change',
      body: 'The final project is now due on the 15th instead of the 10th.',
    });
    expect(result.category).toBe('deadline-change');
    expect(result.reason).toMatch(/now due/i);
  });

  test('"pushed to" phrasing', () => {
    const result = classifyAnnouncement({
      title: 'Lab report deadline',
      body: 'The lab report deadline has been pushed to next Wednesday.',
    });
    expect(result.category).toBe('deadline-change');
  });

  test('cancelled class/exam', () => {
    const result = classifyAnnouncement({
      title: "Tomorrow's quiz is cancelled",
      body: 'We will reschedule for a later date, details to follow.',
    });
    expect(result.category).toBe('deadline-change');
    expect(result.reason).toMatch(/cancel/i);
  });

  test('deadline extension announced in title', () => {
    const result = classifyAnnouncement({
      title: 'Deadline extended for Essay 1',
      body: 'Please note the new submission window below.',
    });
    expect(result.category).toBe('deadline-change');
  });

  test('new due date phrase', () => {
    const result = classifyAnnouncement({
      title: 'Homework 3',
      body: 'The new due date is Friday at 5pm.',
    });
    expect(result.category).toBe('deadline-change');
  });

  test('case-insensitive matching (all caps)', () => {
    const result = classifyAnnouncement({
      title: 'DEADLINE EXTENDED',
      body: 'THE DUE DATE HAS BEEN EXTENDED TO MONDAY.',
    });
    expect(result.category).toBe('deadline-change');
  });

  test('title-only deadline signal outranks unrelated body', () => {
    const result = classifyAnnouncement({
      title: 'Exam date rescheduled',
      body: 'Please read the syllabus for general course policies.',
    });
    expect(result.category).toBe('deadline-change');
  });
});

describe('classifyAnnouncement — action', () => {
  test('submit your draft by Friday', () => {
    const result = classifyAnnouncement({
      title: 'Draft reminder',
      body: 'Please submit your draft by Friday at noon for peer review.',
    });
    expect(result.category).toBe('action');
    expect(result.reason).toMatch(/submit/i);
  });

  test('register for the workshop', () => {
    const result = classifyAnnouncement({
      title: 'Workshop sign up',
      body: 'Please register for the optional workshop by Wednesday.',
    });
    expect(result.category).toBe('action');
  });

  test('bring materials to class', () => {
    const result = classifyAnnouncement({
      title: 'Studio session tomorrow',
      body: 'Remember to bring your sketchbook and materials to class tomorrow.',
    });
    expect(result.category).toBe('action');
  });

  test('required to respond', () => {
    const result = classifyAnnouncement({
      title: 'Group survey',
      body: 'All students are required to respond to the group survey this week.',
    });
    expect(result.category).toBe('action');
  });

  test('"don\'t forget to" reminder', () => {
    const result = classifyAnnouncement({
      title: 'Friendly reminder',
      body: "Don't forget to complete the reading log before class.",
    });
    expect(result.category).toBe('action');
    expect(result.reason).toMatch(/forget/i);
  });

  test('reply by a certain time', () => {
    const result = classifyAnnouncement({
      title: 'Group project check-in',
      body: 'Please reply by 5pm today to confirm your group.',
    });
    expect(result.category).toBe('action');
  });

  test('sign up for office hours slot', () => {
    const result = classifyAnnouncement({
      title: 'Office hours',
      body: 'Sign up for a slot using the shared calendar link.',
    });
    expect(result.category).toBe('action');
  });
});

describe('classifyAnnouncement — fyi', () => {
  test('guest lecture announcement', () => {
    const result = classifyAnnouncement({
      title: 'Guest lecture next week',
      body: 'We are pleased to welcome a guest lecturer from industry next Tuesday. Attendance is optional.',
    });
    expect(result.category).toBe('fyi');
    expect(result.reason).toMatch(/no deadline or action/i);
  });

  test('office hours location change (no deadline, no action verb)', () => {
    const result = classifyAnnouncement({
      title: 'Office hours moved to Room 204',
      body: 'Just a note that office hours will be held in Room 204 this semester.',
    });
    expect(result.category).toBe('fyi');
  });

  test('general course update with no signals', () => {
    const result = classifyAnnouncement({
      title: 'Welcome to the course',
      body: 'This module covers introductory topics. Slides will be posted after each session.',
    });
    expect(result.category).toBe('fyi');
  });
});

describe('classifyAnnouncement — missing/empty fields', () => {
  test('empty title and body', () => {
    const result = classifyAnnouncement({ title: '', body: '' });
    expect(result.category).toBe('fyi');
  });

  test('missing fields entirely', () => {
    const result = classifyAnnouncement({});
    expect(result.category).toBe('fyi');
  });

  test('undefined argument does not throw', () => {
    expect(() => classifyAnnouncement(undefined)).not.toThrow();
    expect(classifyAnnouncement(undefined).category).toBe('fyi');
  });

  test('non-string field values do not throw', () => {
    expect(() => classifyAnnouncement({ title: 42, body: null })).not.toThrow();
    expect(classifyAnnouncement({ title: 42, body: null }).category).toBe('fyi');
  });

  test('only a title, no body', () => {
    const result = classifyAnnouncement({ title: 'Please submit your consent form.' });
    expect(result.category).toBe('action');
  });

  test('only a body, no title', () => {
    const result = classifyAnnouncement({ body: 'The exam has been rescheduled to next week.' });
    expect(result.category).toBe('deadline-change');
  });
});

describe('classifyAnnouncement — precedence when signals mix', () => {
  test('deadline-change beats action when both present', () => {
    const result = classifyAnnouncement({
      title: 'Assignment update',
      body: 'Please submit your work — note the deadline has been extended to Friday.',
    });
    expect(result.category).toBe('deadline-change');
  });

  test('action beats fyi when no deadline signal present', () => {
    const result = classifyAnnouncement({
      title: 'Reading list',
      body: 'Here is some background reading. Please complete the short quiz to check understanding.',
    });
    expect(result.category).toBe('action');
  });

  test('title deadline signal wins even when body reads as action-only', () => {
    const result = classifyAnnouncement({
      title: 'Exam cancelled',
      body: 'Please bring your notes to the makeup session instead.',
    });
    expect(result.category).toBe('deadline-change');
  });
});

describe('triageAnnouncements', () => {
  test('attaches a triage result to each item', () => {
    const list = [
      { title: 'Deadline extended', body: 'The due date has been extended.' },
      { title: 'Please submit', body: 'Submit your form by Friday.' },
      { title: 'FYI', body: 'General news, nothing to do.' },
    ];
    const result = triageAnnouncements(list);
    expect(result).toHaveLength(3);
    expect(result[0].triage.category).toBe('deadline-change');
    expect(result[1].triage.category).toBe('action');
    expect(result[2].triage.category).toBe('fyi');
    // original fields preserved
    expect(result[0].title).toBe('Deadline extended');
  });

  test('never throws on malformed list items', () => {
    const list = [null, undefined, 42, { title: 'ok' }, {}];
    expect(() => triageAnnouncements(list)).not.toThrow();
    const result = triageAnnouncements(list);
    expect(result).toHaveLength(5);
    result.forEach((item) => {
      expect(item.triage).toHaveProperty('category');
      expect(item.triage).toHaveProperty('reason');
    });
  });

  test('non-array input returns an empty array without throwing', () => {
    expect(triageAnnouncements(null)).toEqual([]);
    expect(triageAnnouncements(undefined)).toEqual([]);
    expect(triageAnnouncements('not an array')).toEqual([]);
  });

  test('empty list returns empty list', () => {
    expect(triageAnnouncements([])).toEqual([]);
  });
});
