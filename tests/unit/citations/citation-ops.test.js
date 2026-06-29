/**
 * Unit tests for the shared citation op dispatcher (the single op→method contract used by both the
 * offscreen handler and the test RPC bridge).
 */

import { createCitationDispatcher } from '../../../src/features/citations/citation-ops.js';
import { CIT } from '../../../src/config/citation-messages.js';

function fakes() {
  const storage = {
    add: jest.fn(async () => 'id1'),
    getAll: jest.fn(async () => [{ id: 'id1' }]),
    update: jest.fn(async () => undefined),
  };
  const projects = {
    create: jest.fn(async () => 'p1'),
    getAll: jest.fn(async () => []),
  };
  const migration = {
    getStatus: jest.fn(async () => ({ done: false, mode: null })),
    startFresh: jest.fn(async () => ({ mode: 'fresh' })),
    bestEffortImport: jest.fn(async () => ({ mode: 'import' })),
  };
  return { storage, projects, migration };
}

describe('createCitationDispatcher', () => {
  it('routes a storage op with positional args and returns its result', async () => {
    const { storage, projects, migration } = fakes();
    const dispatch = createCitationDispatcher({ storage, projects, migration });

    const id = await dispatch(CIT.ADD, [{ title: 'T' }]);
    expect(id).toBe('id1');
    expect(storage.add).toHaveBeenCalledWith({ title: 'T' });
  });

  it('routes update with two positional args', async () => {
    const { storage, projects, migration } = fakes();
    const dispatch = createCitationDispatcher({ storage, projects, migration });
    await dispatch(CIT.UPDATE, ['7', { title: 'New' }]);
    expect(storage.update).toHaveBeenCalledWith('7', { title: 'New' });
  });

  it('routes a project op', async () => {
    const { storage, projects, migration } = fakes();
    const dispatch = createCitationDispatcher({ storage, projects, migration });
    const pid = await dispatch(CIT.PROJECT_CREATE, ['Proj', 'd']);
    expect(pid).toBe('p1');
    expect(projects.create).toHaveBeenCalledWith('Proj', 'd');
  });

  it('routes the migration ops', async () => {
    const { storage, projects, migration } = fakes();
    const dispatch = createCitationDispatcher({ storage, projects, migration });
    expect(await dispatch(CIT.MIGRATE_START_FRESH, [])).toEqual({ mode: 'fresh' });
    expect(migration.startFresh).toHaveBeenCalled();
  });

  it('rejects an unknown op', async () => {
    const { storage, projects, migration } = fakes();
    const dispatch = createCitationDispatcher({ storage, projects, migration });
    await expect(dispatch('CIT_BOGUS', [])).rejects.toThrow(/Unknown citation op: CIT_BOGUS/);
  });

  it('propagates a storage rejection', async () => {
    const { projects, migration } = fakes();
    const storage = { getAll: jest.fn(async () => { throw new Error('db down'); }) };
    const dispatch = createCitationDispatcher({ storage, projects, migration });
    await expect(dispatch(CIT.GET_ALL, [{}])).rejects.toThrow('db down');
  });
});
