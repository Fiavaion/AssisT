import {
  normaliseDropboxFolder,
  normaliseDropboxFolders,
} from '../../../src/adapters/brightspace-study-items.js';

// Folder shape from https://docs.valence.desire2learn.com/res/dropbox.html (unconfirmed live).
const ORIGIN = 'https://ncad.brightspace.com';
const course = { id: '101', name: 'Drawing Studio 2' };
const folder = {
  Id: 9,
  CategoryId: 2,
  Name: 'Sketchbook review',
  CustomInstructions: { Text: 'secret <b>html</b>', Html: '<script>x</script>' },
  IsHidden: false,
  DueDate: '2026-10-23T22:59:00.000Z',
  Availability: { StartDate: '2026-10-01T09:00:00.000Z', EndDate: '2026-10-30T22:59:00.000Z' },
  Assessment: { ScoreDenominator: 20 },
};

describe('normaliseDropboxFolder', () => {
  test('maps a folder to the neutral study item', () => {
    expect(normaliseDropboxFolder(folder, course, ORIGIN)).toEqual({
      id: 'brightspace:assignment:101:9',
      source: 'brightspace',
      courseId: '101',
      courseName: 'Drawing Studio 2',
      title: 'Sketchbook review',
      kind: 'assignment',
      dueAt: Date.parse('2026-10-23T22:59:00.000Z'),
      assignedAt: Date.parse('2026-10-01T09:00:00.000Z'),
      url: `${ORIGIN}/d2l/lms/dropbox/user/folder_submit_files.d2l?ou=101&db=9`,
      state: 'open',
      points: 20,
    });
  });

  test('carries no instructions text or html', () => {
    expect(JSON.stringify(normaliseDropboxFolder(folder, course, ORIGIN))).not.toMatch(/secret|script/);
  });

  test('falls back to the end date when there is no due date', () => {
    const item = normaliseDropboxFolder({ ...folder, DueDate: null }, course, ORIGIN);
    expect(item.dueAt).toBe(Date.parse('2026-10-30T22:59:00.000Z'));
  });

  test('reads a top-level EndDate when Availability is absent', () => {
    const item = normaliseDropboxFolder(
      { Id: 1, Name: 'X', EndDate: '2026-11-02T00:00:00.000Z' },
      course,
      ORIGIN
    );
    expect(item.dueAt).toBe(Date.parse('2026-11-02T00:00:00.000Z'));
  });

  test('an undated folder has null dates, points and an open state', () => {
    const item = normaliseDropboxFolder({ Id: 1, Name: 'X' }, course, ORIGIN);
    expect(item).toMatchObject({ dueAt: null, assignedAt: null, points: null, state: 'open' });
  });

  test('drops hidden folders and entries without an id or name', () => {
    expect(normaliseDropboxFolder({ ...folder, IsHidden: true }, course, ORIGIN)).toBeNull();
    expect(normaliseDropboxFolder({ Name: 'X' }, course, ORIGIN)).toBeNull();
    expect(normaliseDropboxFolder({ Id: 1 }, course, ORIGIN)).toBeNull();
    expect(normaliseDropboxFolder(null, course, ORIGIN)).toBeNull();
    expect(normaliseDropboxFolder(folder, null, ORIGIN)).toBeNull();
  });

  test('the url is built from ids on the page origin, so a hostile name cannot change it', () => {
    const item = normaliseDropboxFolder({ ...folder, Name: 'https://evil.test/' }, course, ORIGIN);
    expect(new URL(item.url).origin).toBe(ORIGIN);
  });
});

describe('normaliseDropboxFolders', () => {
  test('maps client pairs and omits unusable entries', () => {
    const items = normaliseDropboxFolders(
      [
        { course, folder },
        { course, folder: { ...folder, IsHidden: true } },
      ],
      ORIGIN
    );
    expect(items.map(i => i.id)).toEqual(['brightspace:assignment:101:9']);
    expect(normaliseDropboxFolders(undefined, ORIGIN)).toEqual([]);
  });
});
