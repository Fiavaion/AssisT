/**
 * @jest-environment jsdom
 *
 * Pictures in the mind map database (ADR 0015).
 *
 * The map record stays text: each node's picture is filed in the `images` table under the map's
 * id and the picture's own id, and the node in the record keeps only the id, size and description.
 * `getMap` puts the data back, `saveMap` files it and removes what no node refers to any more, and
 * `deleteMap` takes a map's pictures with it. In memory a map is whole, which is what lets undo,
 * redo, duplicate and every export carry a picture without knowing where it is stored.
 *
 * The first test must run before anything opens the database through the module, because it plays
 * the part of a 1.0.x install: a version 1 database holding a map, opened by this version.
 */

import 'fake-indexeddb/auto';

const channels = [];
class TestBroadcastChannel {
  constructor(name) {
    this.name = name;
    this.listeners = new Set();
    channels.push(this);
  }
  postMessage(data) {
    for (const other of channels) {
      if (other !== this && other.name === this.name) {
        for (const listener of other.listeners) {
          listener({ data });
        }
      }
    }
  }
  addEventListener(type, listener) {
    if (type === 'message') {
      this.listeners.add(listener);
    }
  }
  removeEventListener(type, listener) {
    if (type === 'message') {
      this.listeners.delete(listener);
    }
  }
}
global.BroadcastChannel = TestBroadcastChannel;

const Dexie = require('dexie').default;
const { createMap, createNode } = require('../../../../src/features/mindMap/core/map-model.js');
const {
  addChild,
  removeNode,
  setImage,
  setImageAlt,
} = require('../../../../src/features/mindMap/core/map-ops.js');
const { createHistory } = require('../../../../src/features/mindMap/core/history.js');
const {
  INBOX_ID,
  appendNode,
  deleteMap,
  getMap,
  getTargetMap,
  listMaps,
  saveMap,
} = require('../../../../src/features/mindMap/mindmap-db.js');
const { picture } = require('./core/image-fixtures.js');

const clockAt = value => () => value;

/** Root with two branches, `a` and `b`. */
function twoBranches(id = 'm1') {
  let map = createMap({ id, title: 'Biology' });
  map = addChild(map, { parentId: map.rootId, node: createNode({ id: 'a', text: 'Cells' }) });
  map = addChild(map, { parentId: map.rootId, node: createNode({ id: 'b', text: 'Plants' }) });
  return map;
}

/** The database as another connection sees it: by name, with whatever schema is on disk. */
async function raw(read) {
  const stored = await new Dexie('AssistMindMaps').open();
  try {
    return await read(stored);
  } finally {
    stored.close();
  }
}

const imageRows = () =>
  raw(stored =>
    stored.tables.some(table => table.name === 'images') ? stored.table('images').toArray() : []
  );

afterEach(async () => {
  for (const summary of await listMaps()) {
    await deleteMap(summary.id);
  }
});

describe('a database written by 1.0.x', () => {
  it('opens at the new version with its maps exactly as they were', async () => {
    const old = new Dexie('AssistMindMaps');
    old.version(1).stores({ maps: 'id, title, updatedAt, sourceUrl' });
    const map = { ...twoBranches('legacy'), updatedAt: 7 };
    const record = { ...map, sourceUrl: null };
    await old.maps.put(record);
    old.close();

    expect(await getMap('legacy')).toEqual(map);
    const after = await raw(stored => stored.table('maps').get('legacy'));
    expect(JSON.stringify(after)).toBe(JSON.stringify(record));
    expect(await raw(stored => stored.verno)).toBe(2);
  });
});

describe('a map with no pictures', () => {
  it('is stored byte for byte as before, and touches no picture row', async () => {
    const map = twoBranches();
    await saveMap(map, { now: clockAt(5) });
    const record = await raw(stored => stored.table('maps').get('m1'));
    expect(JSON.stringify(record)).toBe(JSON.stringify({ ...map, updatedAt: 5, sourceUrl: null }));
    expect(await imageRows()).toEqual([]);
  });
});

describe('saveMap and getMap with pictures', () => {
  it('keeps the data out of the map record and gives it back whole', async () => {
    const map = setImage(twoBranches(), { id: 'a', image: picture({ id: 'img-a' }) });
    const stored = await saveMap(map, { now: clockAt(1) });

    expect(stored.nodes.a.image).toEqual(picture({ id: 'img-a' }));
    const record = await raw(db => db.table('maps').get('m1'));
    expect(record.nodes.a.image).toEqual({
      id: 'img-a',
      width: 320,
      height: 200,
      alt: 'A diagram',
    });
    expect(JSON.stringify(record)).not.toContain('data:');
    expect(await imageRows()).toEqual([{ mapId: 'm1', id: 'img-a', src: picture().src }]);

    expect(await getMap('m1')).toEqual(stored);
  });

  it('keeps the library listing free of picture data', async () => {
    await saveMap(setImage(twoBranches(), { id: 'a', image: picture() }), { now: clockAt(1) });
    const records = await raw(db => db.table('maps').toArray());
    expect(JSON.stringify(records)).not.toContain('data:');
    expect((await listMaps())[0].nodeCount).toBe(3);
  });

  it('writes a description change without writing the picture again', async () => {
    const map = await saveMap(setImage(twoBranches(), { id: 'a', image: picture({ alt: '' }) }));
    await saveMap(setImageAlt(map, { id: 'a', alt: 'Animal cell' }));
    expect((await getMap('m1')).nodes.a.image.alt).toBe('Animal cell');
    expect(await imageRows()).toHaveLength(1);
  });

  it('removes the picture a replacement stood in for', async () => {
    const first = await saveMap(
      setImage(twoBranches(), { id: 'a', image: picture({ id: 'old' }) })
    );
    await saveMap(setImage(first, { id: 'a', image: picture({ id: 'new', type: 'jpeg' }) }));
    expect((await imageRows()).map(row => row.id)).toEqual(['new']);
    expect((await getMap('m1')).nodes.a.image.id).toBe('new');
  });

  it('removes a picture no node refers to any more: its node was deleted, or it was taken off', async () => {
    let map = setImage(twoBranches(), { id: 'a', image: picture({ id: 'on-a' }) });
    map = setImage(map, { id: 'b', image: picture({ id: 'on-b', type: 'webp' }) });
    map = await saveMap(map);
    map = await saveMap(removeNode(map, { id: 'a' }));
    expect((await imageRows()).map(row => row.id)).toEqual(['on-b']);
    await saveMap(setImage(map, { id: 'b', image: null }));
    expect(await imageRows()).toEqual([]);
  });

  it('refuses a map in which one picture id names two different pictures', async () => {
    let map = setImage(twoBranches(), { id: 'a', image: picture({ id: 'same' }) });
    map = setImage(map, { id: 'b', image: picture({ id: 'same', type: 'jpeg' }) });
    await expect(saveMap(map)).rejects.toMatchObject({ code: 'INVALID_MAP' });
    expect(await getMap('m1')).toBeNull();
  });

  it('lets two nodes share one picture under one id', async () => {
    let map = setImage(twoBranches(), { id: 'a', image: picture({ id: 'shared' }) });
    map = setImage(map, { id: 'b', image: picture({ id: 'shared' }) });
    await saveMap(map);
    const back = await getMap('m1');
    expect(back.nodes.b.image).toEqual(back.nodes.a.image);
    expect(await imageRows()).toHaveLength(1);
  });

  it('opens a map whose picture row has gone missing, without the picture rather than not at all', async () => {
    await saveMap(setImage(twoBranches(), { id: 'a', image: picture({ id: 'lost' }) }));
    await raw(db => db.table('images').clear());
    const back = await getMap('m1');
    expect('image' in back.nodes.a).toBe(false);
    expect(back.nodes.a.text).toBe('Cells');
  });
});

describe('undo after a save', () => {
  it('brings a picture back that the save had already removed, and the next save files it again', async () => {
    const start = await saveMap(
      setImage(twoBranches(), { id: 'a', image: picture({ id: 'kept' }) })
    );
    const history = createHistory(start);
    history.apply('setImage', { id: 'a', image: null });
    await saveMap(history.current());
    expect(await imageRows()).toEqual([]);

    history.undo();
    expect(history.current().nodes.a.image.id).toBe('kept');
    await saveMap(history.current());
    expect((await getMap('m1')).nodes.a.image).toEqual(picture({ id: 'kept' }));
  });
});

describe('duplicate and delete', () => {
  it('a copy saved under a new id keeps every picture, and outlives the original', async () => {
    const original = await saveMap(
      setImage(twoBranches(), { id: 'a', image: picture({ id: 'img' }) })
    );
    await saveMap({ ...original, id: 'copy', title: 'Biology (copy)' });

    await deleteMap('m1');
    expect(await getMap('m1')).toBeNull();
    const copy = await getMap('copy');
    expect(copy.nodes.a.image).toEqual(picture({ id: 'img' }));
    expect((await imageRows()).map(row => row.mapId)).toEqual(['copy']);
  });

  it('deleting a map deletes its pictures', async () => {
    await saveMap(setImage(twoBranches(), { id: 'a', image: picture() }));
    await deleteMap('m1');
    expect(await imageRows()).toEqual([]);
  });
});

describe('captures and the inbox', () => {
  beforeEach(() => {
    chrome.storage.local.get.mockResolvedValue({});
    chrome.storage.local.set.mockResolvedValue(undefined);
  });

  it('a highlight captured into a map with pictures leaves them in place', async () => {
    await saveMap(setImage(twoBranches(), { id: 'a', image: picture() }));
    await appendNode('m1', createNode({ id: 'k1', text: 'A quote' }));
    const back = await getMap('m1');
    expect(back.nodes.k1.text).toBe('A quote');
    expect(back.nodes.a.image).toEqual(picture());
  });

  it('the inbox comes back with its pictures', async () => {
    const inbox = await getTargetMap({ now: clockAt(1) });
    const filled = addChild(inbox, {
      parentId: inbox.rootId,
      node: createNode({ id: 'k', text: 'Slide' }),
    });
    await saveMap(setImage(filled, { id: 'k', image: picture() }));
    const again = await getTargetMap({ now: clockAt(2) });
    expect(again.id).toBe(INBOX_ID);
    expect(again.nodes.k.image).toEqual(picture());
  });
});

describe('two tabs', () => {
  it('a save with a picture is announced, and the other tab reads the picture back', async () => {
    // The page reloads the map when it hears another tab saved it; the message carries no map.
    const otherTab = new TestBroadcastChannel('assist-mindmap');
    const heard = [];
    otherTab.addEventListener('message', event => heard.push(event.data));
    await saveMap(setImage(twoBranches(), { id: 'a', image: picture() }), { now: clockAt(9) });

    expect(heard).toEqual([{ mapId: 'm1', updatedAt: 9 }]);
    expect((await getMap('m1')).nodes.a.image).toEqual(picture());
  });
});
