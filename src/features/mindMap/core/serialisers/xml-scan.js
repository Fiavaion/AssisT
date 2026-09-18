/**
 * The XML every serialiser reads and writes goes through here: one scanner, one escape, one decode
 * and one link allowlist, so a hardening made once holds for `.mm`, OPML and legacy XMind alike.
 *
 * **Why the XML is scanned by hand.** `core/` has no DOM (ADR 0001) and the purity suite asserts
 * it, so `DOMParser` is not available. The scanner knows elements, attributes, text, CDATA, the five
 * predefined entities plus `nbsp`, and numeric character references. It skips comments and
 * processing instructions. It is strict, because a file from another program is either a whole
 * document or a damaged one: an unclosed comment, CDATA section, declaration or tag, a close that
 * does not match its open, and an unquoted attribute are all refused rather than half-read.
 *
 * A DOCTYPE carrying an internal subset is refused outright, before any element is announced. The
 * subset is where a document declares its own entities, and an entity that expands to ten copies
 * of another is how a kilobyte of file becomes gigabytes of memory. Nothing is ever fetched, no
 * external DTD is loaded, and an entity this module does not define is left as the letters it was
 * written with.
 */

import { MindMapError } from '../map-model.js';

/** The schemes a link may use. Anything else, `javascript:` above all, never reaches a node. */
const SAFE_SCHEME = /^(?:https?|mailto):/i;

/**
 * Characters an XML 1.0 document may not contain, written raw or as a reference: the C0 controls
 * other than tab, line feed and carriage return, the two non-characters, and half a surrogate
 * pair. A conformant parser rejects the whole file on meeting one, and the everyday way in is a
 * paste from a word processor, whose soft line break is U+000B.
 */
const FORBIDDEN =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** Everything a URL parser ignores or a reader cannot see, taken out before the scheme is tested. */
const INVISIBLE_IN_A_SCHEME = /[\u0000-\u0020\u007f]+/g;

const NAMED_ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  // Not one of XML's five, but richcontent is XHTML and Freeplane writes it anyway.
  ['nbsp', '\u00a0'],
]);

/** No code point needs more digits than this; a longer run is an attack on the number parser. */
const MAX_REFERENCE_DIGITS = 8;

const badXml = detail => new MindMapError('BAD_XML', detail);

const withoutForbidden = value => value.replace(FORBIDDEN, '');

/**
 * Escape for an XML attribute or text node.
 *
 * Tab, line feed and carriage return become numeric references because a parser is required to
 * fold a literal one inside an attribute into a space, which would quietly flatten a multi-line
 * note. A character XML 1.0 forbids cannot be written even as a reference, so it is left out.
 *
 * @param {*} value
 * @returns {string}
 */
export function escapeXml(value) {
  return withoutForbidden(String(value))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#9;')
    .replace(/\n/g, '&#10;')
    .replace(/\r/g, '&#13;');
}

/**
 * Resolve entities and numeric character references, and drop what XML forbids.
 *
 * An entity this build does not define is left as it was written: a file that says `&sigma;`
 * should show those letters rather than lose them, and with no DTD loaded there is nothing else it
 * could honestly mean. A reference to a forbidden character, to a surrogate, to anything past
 * U+10FFFF or with an absurd run of digits resolves to nothing at all.
 *
 * @param {string} value
 * @returns {string}
 */
export function decodeXml(value) {
  const text = withoutForbidden(String(value));
  if (!text.includes('&')) {
    return text;
  }
  return text.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body) => {
    if (body[0] !== '#') {
      return NAMED_ENTITIES.has(body) ? NAMED_ENTITIES.get(body) : whole;
    }
    const hex = body[1] === 'x' || body[1] === 'X';
    const digits = body.slice(hex ? 2 : 1).replace(/^0+(?=.)/, '');
    if (digits.length > MAX_REFERENCE_DIGITS) {
      return '';
    }
    const code = parseInt(digits, hex ? 16 : 10);
    return code > 0x10ffff ? '' : withoutForbidden(String.fromCodePoint(code));
  });
}

/**
 * A link a student can safely follow, or null.
 *
 * The scheme is tested on a copy with every control character and space taken out, because
 * `java&#9;script:` is the oldest way of smuggling one past a check that only looks at the start
 * of the string. What is kept is the link as it was written, trimmed: taking the spaces out of the
 * stored value would turn `http://a b/c` into a different address.
 *
 * @param {*} url
 * @returns {string|null}
 */
export function safeLink(url) {
  if (typeof url !== 'string') {
    return null;
  }
  return SAFE_SCHEME.test(url.replace(INVISIBLE_IN_A_SCHEME, '')) ? url.trim() : null;
}

const isSpace = code => code === 32 || code === 9 || code === 10 || code === 13;

/**
 * Step past a `<!…>` declaration, refusing a DOCTYPE that carries an internal subset.
 *
 * Refusing at the bracket, before a single expansion, is what makes a billion-laughs file fail in
 * microseconds rather than filling memory. Quotes are tracked so a `>` inside a SYSTEM identifier
 * cannot end the declaration early.
 *
 * @returns {number} the index just past the declaration.
 */
function skipDeclaration(xml, start) {
  let cursor = start + 2;
  let quote = '';
  while (cursor < xml.length) {
    const character = xml[cursor];
    if (quote) {
      if (character === quote) {
        quote = '';
      }
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === '[') {
      throw new MindMapError(
        'UNSAFE_XML',
        'This file declares its own XML entities, which can expand without limit, so it has not been read.'
      );
    } else if (character === '>') {
      return cursor + 1;
    }
    cursor += 1;
  }
  throw badXml('A declaration near the top of this file is never closed.');
}

/**
 * Read one tag, starting at its `<`.
 *
 * @returns {{name: string, attributes: Object, closing: boolean, selfClosing: boolean, end: number}}
 */
function readTag(xml, start) {
  const length = xml.length;
  let cursor = start + 1;
  const closing = xml[cursor] === '/';
  if (closing) {
    cursor += 1;
  }

  const nameStart = cursor;
  while (cursor < length) {
    const code = xml.charCodeAt(cursor);
    if (isSpace(code) || code === 47 || code === 62) {
      break;
    }
    cursor += 1;
  }
  const name = xml.slice(nameStart, cursor).toLowerCase();
  if (name === '') {
    throw badXml('A tag in this file has no name, so it is not valid XML.');
  }

  // No prototype: an attribute called `constructor` is a value like any other, never a function.
  const attributes = Object.create(null);
  let selfClosing = false;
  for (;;) {
    while (cursor < length && isSpace(xml.charCodeAt(cursor))) {
      cursor += 1;
    }
    if (cursor >= length) {
      throw badXml(`The tag <${name}> is never closed, so this file is cut short.`);
    }
    if (xml[cursor] === '>') {
      cursor += 1;
      break;
    }
    if (xml[cursor] === '/') {
      if (xml[cursor + 1] !== '>') {
        throw badXml(`The tag <${name}> has a stray slash, so this file is not valid XML.`);
      }
      selfClosing = true;
      cursor += 2;
      break;
    }

    const attributeStart = cursor;
    while (cursor < length) {
      const code = xml.charCodeAt(cursor);
      if (isSpace(code) || code === 61 || code === 47 || code === 62) {
        break;
      }
      cursor += 1;
    }
    const attribute = xml.slice(attributeStart, cursor).toLowerCase();
    if (attribute === '') {
      throw badXml(`The tag <${name}> holds something that is not an attribute.`);
    }
    while (cursor < length && isSpace(xml.charCodeAt(cursor))) {
      cursor += 1;
    }
    if (xml[cursor] !== '=') {
      throw badXml(`The ${attribute} attribute of <${name}> has no value.`);
    }
    cursor += 1;
    while (cursor < length && isSpace(xml.charCodeAt(cursor))) {
      cursor += 1;
    }
    const quote = xml[cursor];
    if (quote !== '"' && quote !== "'") {
      throw badXml(`The ${attribute} attribute of <${name}> is not quoted.`);
    }
    const valueEnd = xml.indexOf(quote, cursor + 1);
    if (valueEnd === -1) {
      throw badXml(`The ${attribute} attribute of <${name}> is never closed.`);
    }
    // XML folds a literal tab or newline inside an attribute to a space; a character reference for
    // one does not fold, which is how a multi-line label survives the trip.
    attributes[attribute] = decodeXml(xml.slice(cursor + 1, valueEnd).replace(/[\t\r\n]/g, ' '));
    cursor = valueEnd + 1;
  }

  return { name, attributes, closing, selfClosing, end: cursor };
}

/**
 * Walk an XML document once, announcing elements and text as they arrive.
 *
 * Push rather than pull, and a loop rather than recursion, so a caller can stop on the five
 * thousandth node of a hundred thousand node file and so nesting cannot overflow the stack.
 *
 * @param {string} xml
 * @param {{open: (name: string, attributes: Object) => void, close: (name: string) => void,
 *   text: (value: string) => void}} handlers - element and attribute names arrive lower-cased,
 *   attribute values and text arrive decoded, and `attributes` has no prototype.
 * @throws {MindMapError} UNSAFE_XML for a DOCTYPE with an internal subset, BAD_XML for anything
 *   malformed or cut short.
 */
export function scanXml(xml, handlers) {
  const stack = [];
  const length = xml.length;
  let index = 0;

  while (index < length) {
    const next = xml.indexOf('<', index);
    if (next === -1) {
      handlers.text(decodeXml(xml.slice(index)));
      break;
    }
    if (next > index) {
      handlers.text(decodeXml(xml.slice(index, next)));
    }

    if (xml.startsWith('<!--', next)) {
      const end = xml.indexOf('-->', next + 4);
      if (end === -1) {
        throw badXml('A comment in this file is never closed.');
      }
      index = end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', next)) {
      const end = xml.indexOf(']]>', next + 9);
      if (end === -1) {
        throw badXml('A CDATA section in this file is never closed.');
      }
      handlers.text(withoutForbidden(xml.slice(next + 9, end)));
      index = end + 3;
      continue;
    }
    if (xml.startsWith('<?', next)) {
      const end = xml.indexOf('?>', next + 2);
      if (end === -1) {
        throw badXml('A processing instruction in this file is never closed.');
      }
      index = end + 2;
      continue;
    }
    if (xml.startsWith('<!', next)) {
      index = skipDeclaration(xml, next);
      continue;
    }

    const tag = readTag(xml, next);
    index = tag.end;
    if (tag.closing) {
      const opened = stack.pop();
      if (opened !== tag.name) {
        throw badXml(
          `The tag </${tag.name}> closes ${opened ? `<${opened}>` : 'nothing'}, so this file is not valid XML.`
        );
      }
      handlers.close(tag.name);
      continue;
    }
    handlers.open(tag.name, tag.attributes);
    if (tag.selfClosing) {
      handlers.close(tag.name);
    } else {
      stack.push(tag.name);
    }
  }

  if (stack.length > 0) {
    throw badXml(
      `The tag <${stack[stack.length - 1]}> is never closed, so this file is cut short.`
    );
  }
}
