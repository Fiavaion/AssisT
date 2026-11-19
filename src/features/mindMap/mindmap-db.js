/**
 * Mind map storage — the Dexie database `AssistMindMaps`.
 *
 * Maps are free-standing: a student reaches one from the popup, from the highlight menu on any
 * page, or from a keyboard shortcut, so every write has to land in one database owned by the
 * extension origin. The editor page and the service worker open it directly, the way the
 * annotation store already does. Content scripts never open it; they message the service worker.
 *
 * See docs/adr/0001-mind-map-outline-first.md.
 */

import Dexie from 'dexie';
import { isBranchView } from './core/branch-view.js';
import { MindMapError, createMap, validateMap } from './core/map-model.js';
import { addChild, nodeCount } from './core/map-ops.js';
import { INBOX_ID, TARGET_KEY, readTargetId } from './mindmap-keys.js';

const DB_NAME = 'AssistMindMaps';

/** Channel that lets two tabs showing the same map hear each other's saves. */
const CHANNEL_NAME = 'assist-mindmap';

export { INBOX_ID, TARGET_KEY };

let db = null;
let channel;

/**
 * Open (once) the mind map database.
 *
 * The connection is this module's own: every read and write in the extension goes through the
 * functions below, so nothing outside has to know Dexie is here at all.
 *
 * @returns {Dexie} the shared connection
 */
function openMindMapDb() {
  if (!db) {
    db = new Dexie(DB_NAME);
    // The whole map object is the record. `sourceUrl` is a denormalised copy of source.url, which
    // `listMaps` hands to the library in each summary. Nothing queries the index on it yet, and
    // `listMaps` reads every record; the index stays because taking it out is a schema version for
    // every database already written, which is not a change to make for tidiness.
    db.version(1).stores({ maps: 'id, title, updatedAt, sourceUrl' });
    // Version 2 files each node's picture apart from the map (ADR 0015), keyed by the map and the
    // picture's own id, so a copy of a map under a new id has pictures of its own. The record keeps
    // the picture's id, size and description, and the data is put back on the way out. Kept out of
    // the record because the record is rewritten on every autosave and read in full by every
    // library listing: with eight megabytes of pictures inside it, each pause in typing serialised
    // and wrote about 11 MB, and listing twenty such maps read over 200 MB. Version 1 holds no
    // pictures, so adding the table is the whole upgrade.
    db.version(2).stores({ maps: 'id, title, updatedAt, sourceUrl', images: '[mapId+id], mapId' });
  }
  return db;
}

/**
 * The BroadcastChannel, opened on first use.
 * A context without one (jsdom under test) still saves; it simply hears nothing.
 * @returns {BroadcastChannel|null}
 */
function mapsChannel() {
  if (channel === undefined) {
    channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null;
  }
  return channel;
}

/**
 * Tell the other tabs that a map changed.
 * @param {string} mapId
 * @param {number} updatedAt
 */
function announce(mapId, updatedAt) {
  mapsChannel()?.postMessage({ mapId, updatedAt });
}

/**
 * Listen for saves and deletions made in another tab or in the service worker.
 * @param {(change: {mapId: string, updatedAt: number}) => void} listener
 * @returns {() => void} unsubscribe
 */
export function onMapsChanged(listener) {
  const open = mapsChannel();
  if (!open) {
    return () => {};
  }
  const handler = event => listener(event.data);
  open.addEventListener('message', handler);
  return () => open.removeEventListener('message', handler);
}

/**
 * The stored record: the map with each picture's data taken out (it is filed in `images`) and the
 * denormalised index field added. A map with no pictures keeps its own `nodes` object, so its
 * record is exactly what version 1 wrote.
 *
 * @param {Object} map
 * @returns {Object} the stored record
 */
function toRecord(map) {
  const entries = Object.entries(map.nodes);
  const nodes = entries.some(([, node]) => node.image)
    ? Object.fromEntries(
        entries.map(([id, node]) => {
          if (!node.image) {
            return [id, node];
          }
          const { src: _src, ...kept } = node.image;
          return [id, { ...node, image: kept }];
        })
      )
    : map.nodes;
  return { ...map, nodes, sourceUrl: map.source?.url || null };
}

/**
 * The record without the denormalised index field and nothing else changed: pictures stay the
 * references the record holds. For a write that puts the record straight back.
 *
 * @param {Object} record
 * @returns {Object}
 */
function unindexed(record) {
  const { sourceUrl: _sourceUrl, ...map } = record;
  return map;
}

/**
 * The map back from its record, with the denormalised index field taken off and each picture's
 * data put back from the rows `images` holds for it. A node whose picture row has gone missing
 * opens without the picture rather than not at all: the words are the map, and a reference to data
 * that is not there would fail validation on the next save and leave the map unsaveable.
 *
 * @param {Object} record
 * @param {Array<{id: string, src: string}>} [pictures] - this map's rows in `images`.
 * @returns {Object} the map
 */
function fromRecord(record, pictures = []) {
  const map = unindexed(record);
  const entries = Object.entries(map.nodes);
  if (!entries.some(([, node]) => node.image)) {
    return map;
  }
  const dataOf = new Map(pictures.map(row => [row.id, row.src]));
  const nodes = Object.fromEntries(
    entries.map(([id, node]) => {
      if (!node.image) {
        return [id, node];
      }
      if (!dataOf.has(node.image.id)) {
        const { image: _missing, ...without } = node;
        return [id, without];
      }
      return [id, { ...node, image: { ...node.image, src: dataOf.get(node.image.id) } }];
    })
  );
  return { ...map, nodes };
}

/** @param {Object} record @returns {boolean} whether any node in the record has a picture */
const hasPictures = record => Object.values(record.nodes).some(node => node.image);

/**
 * Read one map, pictures and all, inside whatever transaction is running. Only Dexie promises are
 * chained, so a caller can use it inside its own.
 *
 * @param {Dexie} connection
 * @param {string} id
 * @returns {Promise<Object|null>}
 */
function readMap(connection, id) {
  return connection.maps.get(id).then(record => {
    if (!record) {
      return null;
    }
    if (!hasPictures(record)) {
      return fromRecord(record);
    }
    return connection.images
      .where('mapId')
      .equals(id)
      .toArray()
      .then(rows => fromRecord(record, rows));
  });
}

/**
 * Write a map and bring its pictures into line with it, in the caller's transaction: file each
 * picture not yet filed, and delete each one no node refers to any more. A picture is filed once,
 * under its own id, so a save that changed only words writes no picture data at all.
 *
 * A picture taken off and then brought back by Undo is filed again by the next save, because the
 * editor's history holds every picture whole; this is why a removed picture can be deleted at once
 * rather than kept against a later undo.
 *
 * @param {Dexie} connection
 * @param {Object} map - a whole, valid map.
 * @returns {Promise<void>}
 */
function writeMap(connection, map) {
  const wanted = new Map();
  for (const node of Object.values(map.nodes)) {
    if (node.image) {
      wanted.set(node.image.id, node.image.src);
    }
  }
  return connection.images
    .where('mapId')
    .equals(map.id)
    .primaryKeys()
    .then(keys => {
      const filed = new Set(keys.map(([, imageId]) => imageId));
      const added = [...wanted]
        .filter(([imageId]) => !filed.has(imageId))
        .map(([imageId, src]) => ({ mapId: map.id, id: imageId, src }));
      const gone = keys.filter(([, imageId]) => !wanted.has(imageId));
      return connection.images
        .bulkPut(added)
        .then(() => connection.images.bulkDelete(gone))
        .then(() => connection.maps.put(toRecord(map)));
    });
}

/**
 * Every map, newest first, as summaries for the library and the target-map picker.
 * @returns {Promise<Array<{id: string, title: string, updatedAt: number, nodeCount: number, sourceUrl: string|null}>>}
 */
export async function listMaps() {
  const records = await openMindMapDb().maps.orderBy('updatedAt').reverse().toArray();
  return records.map(record => ({
    id: record.id,
    title: record.title,
    updatedAt: record.updatedAt,
    nodeCount: nodeCount(record),
    sourceUrl: record.sourceUrl || null,
  }));
}

/**
 * @param {string} id
 * @returns {Promise<Object|null>} the map, or null when nothing is stored under that id
 */
export async function getMap(id) {
  const connection = openMindMapDb();
  // One read transaction, so a save landing between the record and its pictures cannot pair a
  // record with the pictures of another version of it.
  return connection.transaction('r', connection.maps, connection.images, () =>
    readMap(connection, id)
  );
}

/**
 * Stamp and store a map. An invalid map is refused rather than written: a broken tree in the
 * database would take the editor down on open, and the caller can still recover in memory.
 *
 * A derived VIEW is refused too, and that one matters more than it looks. Focus mode shows one branch
 * as a map of its own, carrying the same id as the map it was cut from (`branchOf`, slice E2), and it
 * is a valid map — so storing one would quietly replace the student's whole map with one branch of
 * it. Nothing does that today: the autosave and every export hold the real history. This is here so
 * that nothing can start to.
 *
 * @param {Object} map
 * @param {{now?: () => number}} [options]
 * @returns {Promise<Object>} the map as stored, with its new updatedAt
 * @throws {MindMapError} NOT_A_WHOLE_MAP for a derived view, INVALID_MAP for a broken tree.
 */
export async function saveMap(map, { now = Date.now } = {}) {
  if (isBranchView(map)) {
    throw new MindMapError(
      'NOT_A_WHOLE_MAP',
      'Refusing to save one branch of a mind map over the whole map.'
    );
  }
  const problems = validateMap(map);
  if (problems.length > 0) {
    throw new MindMapError(
      'INVALID_MAP',
      `Refusing to save an invalid mind map: ${problems.map(problem => problem.code).join(', ')}`
    );
  }
  const stored = { ...map, updatedAt: now() };
  const connection = openMindMapDb();
  await connection.transaction('rw', connection.maps, connection.images, () =>
    writeMap(connection, stored)
  );
  announce(stored.id, stored.updatedAt);
  return stored;
}

/**
 * Add a node under a map's root, reading and writing inside one transaction.
 *
 * Two highlights captured moments apart are two messages in flight at once. Reading the map,
 * adding to it and writing it back across separate awaits lets the second write build on the map
 * as it was before the first, so one capture disappears while both report success. IndexedDB runs
 * overlapping read-write transactions on a store one at a time, so doing the whole read-modify-
 * write inside one is what makes the second capture see the first.
 *
 * Only Dexie promises are awaited inside the transaction; anything else would let it commit early.
 *
 * The record is read and written as stored, pictures as references, and the `images` table is
 * left alone: a capture adds a node of text and changes no picture.
 *
 * @param {string} mapId
 * @param {Object} node - a node from `createNode`.
 * @param {{now?: () => number}} [options]
 * @returns {Promise<Object>} the map as stored, with the node in it
 */
export async function appendNode(mapId, node, { now = Date.now } = {}) {
  const connection = openMindMapDb();

  const stored = await connection.transaction('rw', connection.maps, () =>
    connection.maps.get(mapId).then(record => {
      if (!record) {
        throw new MindMapError('NO_SUCH_MAP', `No mind map with id ${mapId}`);
      }
      const map = addChild(unindexed(record), { parentId: record.rootId, node });
      const next = { ...map, updatedAt: now() };
      return connection.maps.put(toRecord(next)).then(() => next);
    })
  );

  announce(stored.id, stored.updatedAt);
  return stored;
}

/**
 * @param {string} id
 * @param {{now?: () => number}} [options]
 * @returns {Promise<void>}
 */
export async function deleteMap(id, { now = Date.now } = {}) {
  const connection = openMindMapDb();
  // The map and its pictures go together; a copy made under another id keeps its own.
  await connection.transaction('rw', connection.maps, connection.images, () =>
    connection.maps.delete(id).then(() => connection.images.where('mapId').equals(id).delete())
  );
  announce(id, now());
}

/**
 * The inbox map, created on demand. Reached through `getTargetMap`, which is what a capture asks.
 * @param {{now?: () => number}} [options]
 * @returns {Promise<Object>}
 */
async function getInbox({ now = Date.now } = {}) {
  const connection = openMindMapDb();
  let made = false;

  // Create-or-get in one transaction: two captures arriving together would otherwise both find
  // nothing and both write a fresh Inbox, the second one empty and over the first.
  const inbox = await connection.transaction('rw', connection.maps, connection.images, () =>
    readMap(connection, INBOX_ID).then(existing => {
      if (existing) {
        return existing;
      }
      made = true;
      const fresh = createMap({ id: INBOX_ID, title: 'Inbox', now: now() });
      return connection.maps.put(toRecord(fresh)).then(() => fresh);
    })
  );

  if (made) {
    announce(inbox.id, inbox.updatedAt);
  }
  return inbox;
}

/**
 * The map a capture should land in: the student's chosen target, or the inbox when they have not
 * chosen one or the map they chose has since been deleted.
 * @param {{now?: () => number}} [options]
 * @returns {Promise<Object>}
 */
export async function getTargetMap({ now = Date.now } = {}) {
  const targetId = await readTargetId();
  if (targetId) {
    const target = await getMap(targetId);
    if (target) {
      return target;
    }
  }
  return getInbox({ now });
}
