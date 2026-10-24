/**
 * Unit tests for feedback-library-store.js: the student's own feedback, through lms-data-store.js.
 */

jest.mock('../../../src/features/companion/lms-data-store.js', () => ({
  readLmsData: jest.fn(),
  writeLmsData: jest.fn(),
  clearLmsData: jest.fn(),
}));

const {
  readLmsData,
  writeLmsData,
  clearLmsData,
} = require('../../../src/features/companion/lms-data-store.js');
const {
  saveFeedback,
  listFeedback,
  clearFeedback,
  entryFromDetail,
  MAX_ENTRIES,
} = require('../../../src/features/companion/feedback-library-store.js');

let device;
let allowWrites;

beforeEach(async () => {
  device = null;
  allowWrites = true;
  readLmsData.mockImplementation(async () => device);
  writeLmsData.mockImplementation(async (name, value) => {
    if (!allowWrites) {
      return false;
    }
    device = value;
    return true;
  });
  clearLmsData.mockImplementation(async () => {
    device = null;
  });
  await clearFeedback();
});

const entry = (id, gradedAt, extra = {}) => ({
  key: `https://c.test|canvas|${id}`,
  source: 'canvas',
  title: `Essay ${id}`,
  courseName: 'Art History',
  url: `https://c.test/courses/1/assignments/${id}`,
  gradedAt,
  comments: [{ author: 'Dr Lee', text: 'Check your referencing.' }],
  rubric: [],
  ...extra,
});

describe('saveFeedback / listFeedback / clearFeedback', () => {
  it('upserts by key under the name feedbackLibrary', async () => {
    await saveFeedback(entry(1, 100));
    await saveFeedback(entry(1, 100, { title: 'Renamed' }));
    const all = await listFeedback();
    expect(all).toHaveLength(1);
    expect(all[0].title).toBe('Renamed');
    expect(writeLmsData.mock.calls[0][0]).toBe('feedbackLibrary');
  });

  it('merges on upsert: an empty incoming field never overwrites a known one', async () => {
    await saveFeedback(entry(1, 100));
    await saveFeedback(entry(1, null, { courseName: '', title: 'Essay 1' }));
    const [kept] = await listFeedback();
    expect(kept.courseName).toBe('Art History');
    expect(kept.gradedAt).toBe(100);
  });

  it('stamps savedAt on every entry', async () => {
    await saveFeedback(entry(1, null));
    const [kept] = await listFeedback();
    expect(typeof kept.savedAt).toBe('number');
  });

  it('with no gradedAt (Moodle) the newest saves are kept at the cap, not cut at once', async () => {
    const now = jest.spyOn(Date, 'now');
    for (let i = 0; i < MAX_ENTRIES; i += 1) {
      now.mockReturnValue(1000 + i);
      await saveFeedback(entry(i, null));
    }
    now.mockReturnValue(5000);
    await saveFeedback(entry('new', null));
    const all = await listFeedback();
    expect(all).toHaveLength(MAX_ENTRIES);
    expect(all[0].key).toBe('https://c.test|canvas|new');
    expect(all.some(e => e.key.endsWith('|0'))).toBe(false);
    now.mockRestore();
  });

  it('lists newest first and keeps the 200 newest', async () => {
    const many = [];
    for (let i = 0; i < MAX_ENTRIES + 5; i += 1) {
      many.push(entry(i, i));
    }
    await saveFeedback(many);
    const all = await listFeedback();
    expect(all).toHaveLength(MAX_ENTRIES);
    expect(all[0].gradedAt).toBe(MAX_ENTRIES + 4);
    expect(all[all.length - 1].gradedAt).toBe(5);
  });

  it('skips entries with no comments and no rubric comments', async () => {
    await saveFeedback(entry(1, 1, { comments: [], rubric: [] }));
    expect(await listFeedback()).toEqual([]);
    expect(writeLmsData).not.toHaveBeenCalled();
  });

  it('holds entries in memory for this page when the device is not saving', async () => {
    allowWrites = false;
    expect(await saveFeedback(entry(1, 1))).toBe(false);
    expect(device).toBeNull();
    expect(await listFeedback()).toHaveLength(1);
    await clearFeedback();
    expect(await listFeedback()).toEqual([]);
  });

  it('clears the library', async () => {
    await saveFeedback(entry(1, 1));
    await clearFeedback();
    expect(clearLmsData).toHaveBeenCalledWith('feedbackLibrary');
    expect(await listFeedback()).toEqual([]);
  });

  it('returns an empty list when reading fails', async () => {
    readLmsData.mockRejectedValue(new Error('no'));
    expect(await listFeedback()).toEqual([]);
  });
});

describe('entryFromDetail', () => {
  const ctx = {
    origin: 'https://c.test',
    source: 'canvas',
    assignmentId: '9',
    courseName: 'Art History',
    url: 'https://c.test/courses/1/assignments/9',
    gradedAt: 5,
  };

  it('keeps lecturer comments and rubric comments only, with no grade, rating or points', () => {
    const detail = {
      title: 'Essay',
      feedback: {
        grade: '8 out of 10',
        comments: [
          { author: 'You', text: 'My note' },
          { author: 'Dr Lee', text: 'Lovely argument.' },
        ],
        rubric: [
          { title: 'Sources', rating: 'Good', points: '3 of 4', comment: 'More sources.' },
          { title: 'Style', rating: 'Good', points: '', comment: '' },
        ],
      },
    };
    const result = entryFromDetail(detail, ctx);
    expect(result).toEqual({
      key: 'https://c.test|canvas|9',
      source: 'canvas',
      title: 'Essay',
      courseName: 'Art History',
      url: ctx.url,
      gradedAt: 5,
      comments: [{ author: 'Dr Lee', text: 'Lovely argument.' }],
      rubric: [{ title: 'Sources', comment: 'More sources.' }],
    });
    expect(JSON.stringify(result)).not.toMatch(/8 out of 10|3 of 4|Good/);
  });

  it('gives null when there is nothing to keep', () => {
    expect(entryFromDetail({ title: 'x', feedback: { comments: [], rubric: [] } }, ctx)).toBeNull();
    expect(entryFromDetail(null, ctx)).toBeNull();
  });
});
