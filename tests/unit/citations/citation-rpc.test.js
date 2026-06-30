/**
 * Unit tests for the citation RPC client.
 *
 * The RPC client presents the SAME async interface as CitationStorage / ProjectStorage but routes
 * every call through chrome.runtime.sendMessage → service worker → offscreen document. These tests
 * assert the wire envelope (type/op/args), the unwrapping of { ok, result, error } replies, and the
 * error behaviour — without any real Dexie or offscreen document.
 */

import {
  CitationStorageRPC,
  ProjectStorageRPC,
  CitationMigrationRPC,
} from '../../../src/features/citations/citation-rpc.js';
import { CITATION_DB_OP, CIT } from '../../../src/config/citation-messages.js';

/** Make chrome.runtime.sendMessage resolve with a fixed reply and capture the sent envelope. */
function mockReply(reply) {
  const sent = [];
  chrome.runtime.sendMessage.mockImplementation(async msg => {
    sent.push(msg);
    return reply;
  });
  return sent;
}

describe('CitationStorageRPC — wire envelope', () => {
  it('sends CITATION_DB_OP with the op and positional args, and unwraps result', async () => {
    const sent = mockReply({ ok: true, result: 'new-id-42' });

    const id = await CitationStorageRPC.add({ title: 'T', url: 'https://x', authors: ['A'] });

    expect(id).toBe('new-id-42');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      type: CITATION_DB_OP,
      op: CIT.ADD,
      args: [{ title: 'T', url: 'https://x', authors: ['A'] }],
    });
  });

  it('passes multiple args positionally (update id + updates)', async () => {
    const sent = mockReply({ ok: true, result: undefined });

    await CitationStorageRPC.update('7', { title: 'New' });

    expect(sent[0].op).toBe(CIT.UPDATE);
    expect(sent[0].args).toEqual(['7', { title: 'New' }]);
  });

  it('defaults optional args (import replace=false) so the wire is explicit', async () => {
    const sent = mockReply({ ok: true, result: 3 });

    await CitationStorageRPC.import([{ title: 'A' }]);

    expect(sent[0].op).toBe(CIT.IMPORT);
    expect(sent[0].args).toEqual([[{ title: 'A' }], false]);
  });

  it('getAll with no options sends an empty options object', async () => {
    const sent = mockReply({ ok: true, result: [] });

    await CitationStorageRPC.getAll();

    expect(sent[0].op).toBe(CIT.GET_ALL);
    expect(sent[0].args).toEqual([{}]);
  });

  it('returns the result array for reads', async () => {
    mockReply({ ok: true, result: [{ id: '1' }, { id: '2' }] });
    const rows = await CitationStorageRPC.getByURL('https://x');
    expect(rows).toEqual([{ id: '1' }, { id: '2' }]);
  });
});

describe('CitationStorageRPC — error handling', () => {
  it('throws with the offscreen error message when ok is false', async () => {
    mockReply({ ok: false, error: 'Invalid citation: title is required' });
    await expect(CitationStorageRPC.add({})).rejects.toThrow(
      'Invalid citation: title is required'
    );
  });

  it('throws a generic message when the reply is malformed (no ok)', async () => {
    mockReply(undefined);
    await expect(CitationStorageRPC.count()).rejects.toThrow(/Citation RPC failed: CIT_COUNT/);
  });

  it('propagates a rejected sendMessage (no offscreen / channel closed)', async () => {
    chrome.runtime.sendMessage.mockRejectedValue(new Error('Could not establish connection'));
    await expect(CitationStorageRPC.count()).rejects.toThrow('Could not establish connection');
  });

  it('rejects with a timeout when the offscreen reply never settles', async () => {
    jest.useFakeTimers();
    // A never-settling reply simulates an idle SW / missing offscreen document.
    chrome.runtime.sendMessage.mockReturnValue(new Promise(() => {}));
    const pending = CitationStorageRPC.count();
    const assertion = expect(pending).rejects.toThrow(/timed out/i);
    await jest.advanceTimersByTimeAsync(10000);
    await assertion;
    jest.useRealTimers();
  });
});

describe('ProjectStorageRPC — wire envelope', () => {
  it('maps project ops to the PROJECT_* codes', async () => {
    const sent = mockReply({ ok: true, result: 'p1' });
    await ProjectStorageRPC.create('My Project', 'desc');
    expect(sent[0]).toEqual({
      type: CITATION_DB_OP,
      op: CIT.PROJECT_CREATE,
      args: ['My Project', 'desc'],
    });
  });

  it('create defaults description to empty string', async () => {
    const sent = mockReply({ ok: true, result: 'p1' });
    await ProjectStorageRPC.create('Solo');
    expect(sent[0].args).toEqual(['Solo', '']);
  });

  it('getAll projects sends no args', async () => {
    const sent = mockReply({ ok: true, result: [] });
    await ProjectStorageRPC.getAll();
    expect(sent[0].op).toBe(CIT.PROJECT_GET_ALL);
    expect(sent[0].args).toEqual([]);
  });
});

describe('CitationMigrationRPC', () => {
  it('maps the migration ops and unwraps results', async () => {
    const sent = mockReply({ ok: true, result: { done: false, mode: null } });
    const status = await CitationMigrationRPC.getStatus();
    expect(status).toEqual({ done: false, mode: null });
    expect(sent[0]).toEqual({ type: CITATION_DB_OP, op: CIT.MIGRATE_GET_STATUS, args: [] });
  });

  it('startFresh and bestEffortImport send the right ops', async () => {
    const sent = mockReply({ ok: true, result: { mode: 'import', imported: 2, skipped: 1 } });
    await CitationMigrationRPC.startFresh();
    const r = await CitationMigrationRPC.bestEffortImport();
    expect(sent[0].op).toBe(CIT.MIGRATE_START_FRESH);
    expect(sent[1].op).toBe(CIT.MIGRATE_BEST_EFFORT);
    expect(r).toEqual({ mode: 'import', imported: 2, skipped: 1 });
  });
});
