/**
 * Pure helpers for classifying Ollama models by capability.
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
  const preferredBase = preferred.split(':')[0];
  const match = chat.find(m => m === preferred || m.split(':')[0] === preferredBase);
  return match || chat[0];
}
