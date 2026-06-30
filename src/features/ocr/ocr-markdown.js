/**
 * Minimal, safe Markdown renderer for OCR output (Phase 5, B2).
 *
 * Renders the constrained subset that layout reconstruction (B1) and cloud-vision (B3) emit —
 * headings (#–###), paragraphs, and inline bold/italic — into HTML. The security boundary is simple
 * and total: every piece of text is HTML-escaped BEFORE any tag is introduced, so untrusted OCR or AI
 * output can never inject markup. Pure and deterministic; the modal call site additionally runs the
 * result through DOMPurify as defense-in-depth.
 *
 * Intentionally not a full Markdown engine (no raw HTML, no links/images, no scripts) — a deliberately
 * small surface keeps it safe and dependency-free.
 */

/** Escape the five HTML-significant characters. */
export function escapeHtml(text) {
  return String(text === null || text === undefined ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Apply inline emphasis to already-escaped text. `**x**` → bold, `*x*` → italic. Safe because the
 * text is escaped first (no `<`/`>` survive) and only `<strong>`/`<em>` tags are introduced.
 */
function applyInline(escaped) {
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
}

/** Render one block (heading or paragraph) to a single HTML element string. */
function renderBlock(block) {
  const headingMatch = /^(#{1,3})\s+(.*)$/.exec(block.trim());
  if (headingMatch) {
    const level = headingMatch[1].length;
    return `<h${level}>${applyInline(escapeHtml(headingMatch[2].trim()))}</h${level}>`;
  }
  // Paragraph: reflow internal single newlines into spaces.
  const text = block
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join(' ');
  return `<p>${applyInline(escapeHtml(text))}</p>`;
}

/**
 * Render the Markdown subset to safe HTML.
 * @param {string} markdown
 * @returns {string} HTML (empty string for empty input)
 */
export function renderMarkdownToHtml(markdown) {
  const source = String(markdown === null || markdown === undefined ? '' : markdown).trim();
  if (!source) {
    return '';
  }
  return source
    .split(/\n{2,}/)
    .map(block => block.trim())
    .filter(Boolean)
    .map(renderBlock)
    .join('\n');
}

export default { renderMarkdownToHtml, escapeHtml };
