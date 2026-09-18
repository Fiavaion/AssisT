/**
 * Plain indented text: the import for everything that is not a file format.
 *
 * It is what Coggle offers as a text export, what a student pastes out of a lecture handout or a
 * notes app, and what they type into a text editor when they are thinking rather than mapping.
 * There is no writer: Markdown already writes an indented outline, and a second one carrying less
 * would be a parallel path (ADR 0003).
 *
 * Reading is forgiving on purpose. Tabs or any number of spaces set the depth, a step that changes
 * part-way through the file is followed rather than refused, and a leading bullet of any common
 * shape is stripped. Ragged indentation produces an odd-looking tree, never an error — a student
 * who pasted the wrong thing should see it and fix it, not be told the file is invalid.
 *
 * The first line is the centre, and every later line at the margin becomes one of its children.
 * That is `markdown.js`'s convention for a document with a single top-level bullet, applied to the
 * case plain text always presents: the file has no heading to make a centre from, so its first line
 * is the only honest candidate.
 */

import { createMap, createNode } from '../map-model.js';
import { addChild } from '../map-ops.js';

/** A tab is one step of indentation, whatever the file's space convention is. */
const indentWidth = whitespace => whitespace.replace(/\t/g, '    ').length;

/** `-`, `*`, `+`, `•`, `1.` or `1)` at the head of a line is a bullet, not part of the text. */
const BULLET = /^(?:[-*+•·‣◦]|\d{1,3}[.)])[ \t]*/;

/**
 * Pull one row out of each line that says something, with the depth its indentation implies.
 *
 * @returns {Array<{depth: number, text: string}>} in document order.
 */
function readRows(text) {
  const rows = [];
  const steps = [];

  for (const rawLine of String(text).replace(/^﻿/, '').split(/\r?\n/)) {
    const indent = (rawLine.match(/^[ \t]*/) || [''])[0];
    const body = rawLine.slice(indent.length).replace(BULLET, '').trim();
    if (body === '') {
      continue;
    }

    const width = indentWidth(indent);
    while (steps.length > 0 && width < steps[steps.length - 1]) {
      steps.pop();
    }
    if (steps.length === 0 || width > steps[steps.length - 1]) {
      steps.push(width);
    }
    rows.push({ depth: steps.length - 1, text: body });
  }

  return rows;
}

/**
 * Read an indented text outline into a map.
 *
 * @param {string} text
 * @param {Object} [options]
 * @param {string} [options.title='Imported map'] - the map's name when the file says nothing.
 * @param {string} [options.id] - map id; taken from `ids()` when absent.
 * @param {() => string} [options.ids] - fresh id source; core never calls crypto.
 * @returns {Object} a valid map.
 */
export function fromOutlineText(text, options = {}) {
  const { title: fallbackTitle = 'Imported map', id, ids = defaultIds() } = options;
  const rows = readRows(text);
  const centre = rows.length > 0 ? rows[0].text : '';

  let map = createMap({
    id: id || ids(),
    title: centre || fallbackTitle,
    rootId: ids(),
    rootText: centre || fallbackTitle,
  });

  // parents[depth] is the id a row at that depth attaches to; a later row back at the margin finds
  // nothing above it and lands on the centre, which is how several top-level lines become children.
  const parents = [map.rootId];
  for (const row of rows.slice(1)) {
    const parentId = parents[row.depth - 1] || map.rootId;
    const nodeId = ids();
    map = addChild(map, { parentId, node: createNode({ id: nodeId, text: row.text }) });
    parents[row.depth] = nodeId;
    parents.length = row.depth + 1;
  }

  return map;
}

/** Ids for a caller that did not bring its own: unique within this map, and nothing more. */
function defaultIds() {
  let seen = 0;
  return () => `imported-${++seen}`;
}
