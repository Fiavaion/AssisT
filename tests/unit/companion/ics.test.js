import { buildIcs } from '../../../src/features/companion/ics.js';

const NOW = Date.UTC(2026, 9, 24, 10, 30, 5);
const event = (over = {}) => ({
  uid: 'plan-essay-draft@assist',
  date: '2026-10-28',
  summary: 'Essay: write a first draft',
  description: 'Planned in AssisT.',
  ...over,
});
const lines = text => text.split('\r\n');
const bytes = s => Buffer.byteLength(s, 'utf8');

describe('buildIcs', () => {
  test('is a VCALENDAR with VERSION, PRODID and CRLF line endings, ending in CRLF', () => {
    const ics = buildIcs([event()], { now: NOW });
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).toMatch(/\r\nVERSION:2\.0\r\n/);
    expect(ics).toMatch(/\r\nPRODID:[^\r\n]+\r\n/);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  test('writes an all-day VEVENT with DATE values, a stamp and the given uid', () => {
    const ics = buildIcs([event()], { now: NOW });
    expect(ics).toContain('BEGIN:VEVENT\r\n');
    expect(ics).toContain('UID:plan-essay-draft@assist\r\n');
    expect(ics).toContain('DTSTAMP:20261024T103005Z\r\n');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261028\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20261029\r\n');
    expect(ics).toContain('SUMMARY:Essay: write a first draft\r\n');
    expect(ics).toContain('END:VEVENT\r\n');
  });

  test('the end date rolls over a month and a year', () => {
    expect(buildIcs([event({ date: '2026-10-31' })], { now: NOW })).toContain(
      'DTEND;VALUE=DATE:20261101'
    );
    expect(buildIcs([event({ date: '2026-12-31' })], { now: NOW })).toContain(
      'DTEND;VALUE=DATE:20270101'
    );
  });

  test('one VEVENT per event, in order', () => {
    const ics = buildIcs([event({ uid: 'a@x' }), event({ uid: 'b@x' })], { now: NOW });
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics.indexOf('UID:a@x')).toBeLessThan(ics.indexOf('UID:b@x'));
  });

  test('the same input gives the same output (stable UIDs, no random parts)', () => {
    expect(buildIcs([event()], { now: NOW })).toBe(buildIcs([event()], { now: NOW }));
  });

  test.each([
    ['backslash', 'a\\b', 'a\\\\b'],
    ['semicolon', 'a;b', 'a\\;b'],
    ['comma', 'a,b', 'a\\,b'],
    ['newline', 'a\nb', 'a\\nb'],
    ['CRLF', 'a\r\nb', 'a\\nb'],
    ['all together', 'x\\y;z,w\nv', 'x\\\\y\\;z\\,w\\nv'],
  ])('escapes %s in TEXT values', (_name, input, escaped) => {
    const ics = buildIcs([event({ summary: input, description: input })], { now: NOW });
    expect(ics).toContain(`SUMMARY:${escaped}\r\n`);
    expect(ics).toContain(`DESCRIPTION:${escaped}\r\n`);
  });

  test('folds long lines at 75 octets with a leading space, and unfolding gives the original', () => {
    const long = 'word, '.repeat(40);
    const ics = buildIcs([event({ description: long })], { now: NOW });
    for (const line of lines(ics)) {
      expect(bytes(line)).toBeLessThanOrEqual(75);
    }
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain(`DESCRIPTION:${long.replace(/,/g, '\\,')}\r\n`);
  });

  test('never splits a multi-byte character when folding', () => {
    const accents = 'é'.repeat(100) + '😀'.repeat(30);
    const ics = buildIcs([event({ summary: accents })], { now: NOW });
    for (const line of lines(ics)) {
      expect(bytes(line)).toBeLessThanOrEqual(75);
    }
    expect(ics.replace(/\r\n /g, '')).toContain(`SUMMARY:${accents}\r\n`);
  });

  test('leaves out DESCRIPTION when there is none', () => {
    expect(buildIcs([event({ description: undefined })], { now: NOW })).not.toContain(
      'DESCRIPTION'
    );
  });

  test('skips events with a malformed date', () => {
    const ics = buildIcs([event({ date: 'tomorrow' }), event({ uid: 'ok@x' })], { now: NOW });
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain('UID:ok@x');
  });

  test('an empty list is still a valid, empty calendar', () => {
    const out = lines(buildIcs([], { now: NOW }));
    expect(out[0]).toBe('BEGIN:VCALENDAR');
    expect(out).toContain('VERSION:2.0');
    expect(out[out.length - 2]).toBe('END:VCALENDAR');
    expect(out.some(l => l.startsWith('BEGIN:VEVENT'))).toBe(false);
  });
});
