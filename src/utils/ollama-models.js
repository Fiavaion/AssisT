/**
 * Pure helpers for Ollama: classifying models by capability, sizing their token budgets, and
 * reading what they send back.
 *
 * Embeddings-only models (e.g. nomic-embed-text) cannot serve /api/generate —
 * selecting one yields a 400 "<model> does not support generate" from Ollama.
 * They must therefore be excluded from any text-generation model picker.
 *
 * Lives in src/utils/ so it can be imported by the popup, the service worker,
 * AND the ai-setup page (a web_accessible_resource that may only import from
 * src/pages/ai-setup/ and src/utils/).
 *
 * @module utils/ollama-models
 */

/** Project default chat model (best JSON compliance on the user's hardware). */
export const DEFAULT_CHAT_MODEL = 'qwen3:8b-q4_K_M';

/**
 * What to tell a student to install when nothing they have can generate text. Small, fast, and
 * the tag really exists on the Ollama library, which the project default's quantised tag does not
 * on an ordinary machine.
 */
export const RECOMMENDED_PULL_MODEL = 'llama3.2:3b';

/**
 * Said to the student when Ollama is running but holds no model that can write text, in place of
 * quietly handing back an extractive answer and a badge. One sentence, naming the command and
 * where to type it.
 */
export const MISSING_CHAT_MODEL_MESSAGE = `Local AI is on, but Ollama has no model installed that can write text, so open a terminal and run "ollama pull ${RECOMMENDED_PULL_MODEL}" (or install a model from AssisT's AI setup page) and try again.`;

/**
 * True when an installed model is the one wanted, allowing for the tag.
 *
 * A wanted name is written with the tag the project measured against (qwen3:8b-q4_K_M), while a
 * student has whatever size and quantisation they pulled (qwen3:4b). Those are the same model to
 * everyone except an exact-string comparison, and treating them as different is what sent requests
 * to a model nobody had. The family name is compared whole, so qwen3.5 is not read as a qwen3.
 *
 * @param {string} installed  A name from /api/tags, e.g. "qwen3:4b".
 * @param {string} wanted     A name the project asks for, with or without a tag.
 * @returns {boolean}
 */
export function matchesModelFamily(installed, wanted) {
  if (!installed || !wanted || typeof installed !== 'string' || typeof wanted !== 'string') {
    return false;
  }
  const have = installed.toLowerCase();
  const want = wanted.toLowerCase();
  if (have === want || have.startsWith(`${want}:`)) {
    return true;
  }
  return have.split(':')[0] === want.split(':')[0];
}

/**
 * True when a model name denotes an embeddings-only model that cannot generate text.
 * @param {string} name  Ollama model name/tag (e.g. "nomic-embed-text:latest").
 * @returns {boolean}
 */
export function isEmbeddingModel(name) {
  if (!name || typeof name !== 'string') {
    return false;
  }
  const n = name.toLowerCase();
  const base = n.split(':')[0];
  // *embed* family: nomic-embed-text, mxbai-embed-large, snowflake-arctic-embed, granite-embedding
  if (n.includes('embed')) {
    return true;
  }
  // Sentence-transformer / reranker families that omit "embed" in their name
  if (base.startsWith('bge') || base.startsWith('gte') || base.startsWith('e5-')) {
    return true;
  }
  if (base.includes('minilm')) {
    return true;
  }
  return false;
}

/**
 * Model families that reason before answering: they emit a long hidden monologue first,
 * and it is spent from the same token budget as the answer. Matched on the family name
 * because the tag varies by size and quantisation (qwen3:4b, qwen3:8b-q4_K_M, ...).
 */
const REASONING_FAMILIES = /qwen3|deepseek-r1|qwq|exaone-deep|marco-o1|reasoning|-r1\b/i;

/**
 * True when a model thinks before it answers. Two consequences follow, and both are bugs
 * when ignored: under a small num_predict the whole allowance goes on thinking and Ollama
 * returns an empty response, and latency is governed by how much the model chooses to
 * reason rather than by its parameter count.
 * @param {string} name  Ollama model name/tag (e.g. "qwen3:8b-q4_K_M").
 * @returns {boolean}
 */
export function isReasoningModel(name) {
  if (!name || typeof name !== 'string') {
    return false;
  }
  return REASONING_FAMILIES.test(name);
}

/** A complete reasoning block, in either spelling these models use. */
const THINK_BLOCK = /<(think|thinking)>[\s\S]*?<\/\1>/gi;

/**
 * A closer with no opener, i.e. everything up to and including the last stray closing tag.
 *
 * This is the ordinary shape, not an edge case: qwen3 and its relatives pre-fill the opening tag
 * into the PROMPT via their chat template, so the reply begins mid-thought and the only tag it ever
 * emits is the closing one. Anything before that tag is thinking by definition, and the answer is
 * whatever follows it.
 */
const THINK_CLOSE_HEAD = /^[\s\S]*<\/(?:think|thinking)>/i;

/**
 * An opener with no closer, i.e. everything from the unclosed tag to the end. This is what a
 * truncated reply looks like: the budget ran out mid-monologue, so the closing tag was never
 * written and a block-only strip leaves the whole trace behind.
 */
const THINK_OPEN_TAIL = /<(?:think|thinking)>[\s\S]*$/i;

/**
 * Remove a reasoning model's monologue from a reply, leaving only the answer.
 *
 * This is the fallback path, not the main one. Current Ollama hands the trace back in its own field
 * and needs no stripping at all (see readOllamaReply); this covers the backends that still emit it
 * in-band, WebLLM and older Ollama among them, where the trace arrives wrapped in tags.
 *
 * Do NOT reach for `think: false` to avoid needing this. That flag does not stop the model
 * reasoning, it stops Ollama separating the reasoning, and the monologue then arrives untagged
 * inside the answer where this function is powerless. Measured on Ollama 0.32.9 against qwen3:4b.
 *
 * Returns '' when the reply was nothing but thinking - the caller decides what to say about that,
 * because "the model thought until it ran out of room" is a different problem from "the model
 * returned nothing at all".
 *
 * @param {string} text  Raw `response` body from Ollama.
 * @returns {string}  The answer, trimmed, or '' if there was none.
 */
export function stripThinking(text) {
  if (!text || typeof text !== 'string') {
    return '';
  }
  // Order matters. Take the well-formed blocks out first, so that a tag still standing afterwards
  // is genuinely unpaired and can be read as one of the two half-open shapes rather than as part
  // of a block this pass would have handled.
  return text
    .replace(THINK_BLOCK, '')
    .replace(THINK_CLOSE_HEAD, '')
    .replace(THINK_OPEN_TAIL, '')
    .trim();
}

/**
 * Room, in tokens, for a reasoning model to think before it starts answering. Measured against
 * Ollama 0.32.9: qwen3:4b spent ~330 tokens reasoning on a one-sentence question and qwen3.5 spent
 * 1049. A feature budget of 300 or 600 is therefore consumed entirely by the monologue, and the
 * model is cut off before writing a single word of the answer.
 */
const THINKING_HEADROOM = 1500;

/** Used when a caller names no budget, matching the service worker's own long-standing default. */
const DEFAULT_BUDGET = 500;

/**
 * The number of tokens to allow a model, given what the caller asked for.
 *
 * A reasoning model needs its own budget plus the caller's, because the two come out of one
 * allowance and the thinking is spent first. Raising the ceiling costs nothing when the model
 * finishes early: it stops on its own and reports done_reason "stop".
 *
 * @param {string} model      Resolved Ollama model name.
 * @param {number} [requested] Tokens the caller wants for the answer itself.
 * @returns {number}
 */
export function tokenBudget(model, requested) {
  const asked = typeof requested === 'number' && requested > 0 ? requested : DEFAULT_BUDGET;
  return isReasoningModel(model) ? asked + THINKING_HEADROOM : asked;
}

/**
 * Read what Ollama sent back, separating the answer from the reasoning that preceded it.
 *
 * Ollama keeps a reasoning model's monologue in its own `thinking` field and leaves `response`
 * holding the answer alone, which is why this must never be second-guessed with `think: false` -
 * that flag does not stop the model reasoning, it stops Ollama separating the reasoning, and the
 * monologue then arrives inside `response` with no tags on it at all. Untagged prose cannot be told
 * apart from an answer by any amount of parsing, so the separation has to be left switched on.
 *
 * `problem` distinguishes the two ways an answer can be missing, because they need different things
 * from the reader: a model that reasoned past its budget needs more room, and a model that returned
 * nothing needs a different prompt or a different model.
 *
 * @param {Object} data  Parsed body of an Ollama /api/generate reply.
 * @returns {{answer: string, thinking: string, problem: null|'reasoned-without-answering'|'empty'}}
 */
export function readOllamaReply(data, { wantJson = false } = {}) {
  const body = data && typeof data === 'object' ? data : {};
  const thinking = typeof body.thinking === 'string' ? body.thinking.trim() : '';

  // Still strip inline tags: older Ollama, WebLLM and other backends emit the trace in-band.
  const answer = stripThinking(body.response);
  if (answer) {
    return { answer, thinking, problem: null };
  }

  // JSON mode on a reasoning model with thinking left separated files the whole object under
  // `thinking` and leaves `response` empty (measured, Ollama 0.32.9). buildGenerateBody avoids
  // that by switching separation off for JSON requests; this is the defence for a backend that
  // does not honour the flag.
  if (wantJson && thinking) {
    const object = thinking.match(/\{[\s\S]*\}/);
    if (object) {
      try {
        JSON.parse(object[0]);
        return { answer: object[0], thinking, problem: null };
      } catch {
        // Not an object after all; fall through to the honest failure.
      }
    }
  }

  const reasoned =
    Boolean(thinking) || Boolean(typeof body.response === 'string' && body.response.trim());
  return { answer: '', thinking, problem: reasoned ? 'reasoned-without-answering' : 'empty' };
}

/**
 * The body of an /api/generate request, in one place so that the two facts below cannot drift
 * apart from each other or from the tests that pin them.
 *
 * `think: false` is sent in exactly one case: JSON mode on a reasoning model. Measured on Ollama
 * 0.32.9 against qwen3:4b and qwen3.5 — with separation left on, the model writes the whole JSON
 * object into `thinking` and `response` comes back empty; with the flag, the JSON grammar leaves
 * nothing for a monologue to be, the object lands in `response`, and it takes under a second.
 * For plain text the flag must never be sent: there it merges an untagged monologue into the
 * answer, which nothing downstream can separate. Neither `/no_think` in the prompt nor an
 * explicit `think: true` changes either outcome.
 *
 * @param {string} model     Resolved Ollama model name.
 * @param {string} prompt
 * @param {Object} [options] Caller options: format, maxTokens, temperature, num_ctx.
 * @param {Object} [profile] Model optimisation profile: num_ctx, temperature, top_p, top_k, repeat_penalty.
 * @returns {Object} Ready for JSON.stringify.
 */
export function buildGenerateBody(model, prompt, options = {}, profile = {}) {
  const wantJson = options.format === 'json';
  return {
    model,
    prompt,
    stream: false,
    ...(options.format ? { format: options.format } : {}),
    ...(wantJson && isReasoningModel(model) ? { think: false } : {}),
    options: {
      num_ctx: options.num_ctx ?? profile.num_ctx,
      temperature: options.temperature ?? profile.temperature,
      num_predict: tokenBudget(model, options.maxTokens),
      top_p: profile.top_p,
      top_k: profile.top_k,
      repeat_penalty: profile.repeat_penalty,
    },
  };
}

/**
 * Filter a list of Ollama model names down to text-generation-capable models,
 * preserving order.
 * @param {string[]} models
 * @returns {string[]}
 */
export function filterChatModels(models) {
  if (!Array.isArray(models)) {
    return [];
  }
  return models.filter(m => typeof m === 'string' && !isEmbeddingModel(m));
}

/**
 * Pick a sensible default chat model from installed models. Prefers the project
 * default, then any installed chat model, and never an embeddings-only model.
 * @param {string[]} models       Installed model names.
 * @param {string}  [preferred=DEFAULT_CHAT_MODEL]
 * @returns {string}  A model name, or '' when no chat model is installed.
 */
export function pickDefaultChatModel(models, preferred = DEFAULT_CHAT_MODEL) {
  const chat = filterChatModels(models);
  if (chat.length === 0) {
    return '';
  }
  return chat.find(m => matchesModelFamily(m, preferred)) || chat[0];
}
