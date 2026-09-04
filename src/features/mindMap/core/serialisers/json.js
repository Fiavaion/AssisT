/**
 * JSON: the lossless export, and the only import that carries colours, symbols, cross-links,
 * citation ids and timestamps as well as the outline.
 *
 * A file is untrusted input — it may have been hand-edited, truncated by a sync client, or written
 * by an older build — so reading one validates the whole structure and refuses anything the editor
 * could not open, rather than loading a broken map and failing later in the renderer.
 */

import { MAP_SCHEMA, MindMapError, createNode, validateMap } from '../map-model.js';

/**
 * @param {Object} map
 * @returns {string} indented JSON, so a student who opens the file can read it.
 */
export function toJSON(map) {
  return JSON.stringify(map, null, 2);
}

/**
 * Read a map from JSON text.
 *
 * @param {string} text
 * @returns {Object} a valid map.
 * @throws {MindMapError} BAD_JSON if the text will not parse, BAD_SCHEMA if it is not a map of a
 *   version this build reads, INVALID_MAP (with a `problems` array) if the structure is broken.
 */
export function fromJSON(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new MindMapError('BAD_JSON', `This file is not valid JSON: ${error.message}`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new MindMapError('BAD_SCHEMA', 'This file does not hold a mind map object.');
  }
  if (parsed.schema !== MAP_SCHEMA) {
    throw new MindMapError(
      'BAD_SCHEMA',
      `Unknown schema ${String(parsed.schema)}; this build reads ${MAP_SCHEMA}.`
    );
  }

  // Fill fields an older export left out before validating, so a file that is merely thin opens
  // while one that is actually broken still does not.
  const nodes = {};
  for (const [id, node] of Object.entries(
    parsed.nodes && typeof parsed.nodes === 'object' ? parsed.nodes : {}
  )) {
    const usable = node && typeof node === 'object' && !Array.isArray(node) && id !== '';
    nodes[id] = usable
      ? createNode({ ...node, id: typeof node.id === 'string' && node.id ? node.id : id })
      : node;
  }

  const map = {
    schema: parsed.schema,
    id: parsed.id,
    title: typeof parsed.title === 'string' ? parsed.title : 'Untitled map',
    rootId: parsed.rootId,
    nodes,
    links: Array.isArray(parsed.links) ? parsed.links : [],
    source: parsed.source || null,
    createdAt: Number.isFinite(parsed.createdAt) ? parsed.createdAt : 0,
    updatedAt: Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0,
  };

  const problems = validateMap(map);
  if (problems.length > 0) {
    const error = new MindMapError(
      'INVALID_MAP',
      `This mind map file is damaged: ${problems.map(p => p.message).join(' ')}`
    );
    error.problems = problems;
    throw error;
  }

  return map;
}
