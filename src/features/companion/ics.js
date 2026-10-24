/**
 * A calendar file (iCalendar, RFC 5545) of all-day events. Pure: no DOM, no storage. The student
 * downloads it and opens it themselves, so no calendar permission is involved.
 *
 * Lines end in CRLF, TEXT values escape backslash, semicolon, comma and newlines, and lines are
 * folded at 75 octets without ever splitting a character. UIDs come from the caller so the same
 * plan always gives the same events.
 *
 * @typedef {Object} IcsEvent
 * @property {string} uid - stable and unique per event
 * @property {string} date - local calendar date, YYYY-MM-DD
 * @property {string} summary
 * @property {string} [description]
 *
 * @module features/companion/ics
 */

const CRLF = '\r\n';
const MAX_OCTETS = 75;
const ENCODER = new TextEncoder();
const PRODID = '-//AssisT//Plan backwards//EN';

function escapeText(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** One content line folded at 75 octets; continuation lines start with a space. */
function fold(line) {
  const parts = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const octets = ENCODER.encode(char).length;
    const limit = parts.length === 0 ? MAX_OCTETS : MAX_OCTETS - 1;
    if (size + octets > limit) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += octets;
  }
  parts.push(current);
  return parts.map((part, index) => (index === 0 ? part : ` ${part}`)).join(CRLF);
}

const pad = (n, width = 2) => String(n).padStart(width, '0');

function stamp(ms) {
  const d = new Date(ms);
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

/** [YYYYMMDD of the date, YYYYMMDD of the next day], or null for a malformed date. */
function dateAndNext(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || '');
  if (!match) {
    return null;
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const start = new Date(Date.UTC(year, month - 1, day));
  if (start.getUTCMonth() !== month - 1 || start.getUTCDate() !== day) {
    return null;
  }
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  const ymd = d => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
  return [ymd(start), ymd(next)];
}

/**
 * @param {IcsEvent[]} events
 * @param {{now?: number}} [options] - `now` (ms epoch) sets DTSTAMP
 * @returns {string} the .ics text
 */
export function buildIcs(events, { now = Date.now() } = {}) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:${PRODID}`, 'CALSCALE:GREGORIAN'];
  for (const event of events || []) {
    const days = dateAndNext(event.date);
    if (!days) {
      continue;
    }
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.uid}`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART;VALUE=DATE:${days[0]}`,
      `DTEND;VALUE=DATE:${days[1]}`,
      `SUMMARY:${escapeText(event.summary)}`
    );
    if (event.description) {
      lines.push(`DESCRIPTION:${escapeText(event.description)}`);
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join(CRLF) + CRLF;
}
