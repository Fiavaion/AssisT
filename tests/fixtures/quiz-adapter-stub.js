/**
 * A stand-in for src/adapters/canvas-adapter.js, loaded by canvas.js through
 * `chrome.runtime.getURL(...)` and a dynamic import. The test points getURL at this file so the
 * quiz helper can run against questions the test built, with no Canvas page and no real adapter.
 *
 * The questions come from `globalThis.__assistStubQuizQuestions` because the adapter is reached
 * only by path — there is no handle to configure it through.
 */

export const CanvasPageType = {
  ASSIGNMENT: 'assignment',
  QUIZ: 'quiz',
  OTHER: 'other',
};

export function isCanvasPage() {
  return true;
}

// Deliberately not QUIZ: the test drives the quiz helper through the settings path, and a second
// entry through canvas_initialize() would inject over the same questions twice.
export function detectCanvasPageType() {
  return CanvasPageType.OTHER;
}

export async function waitForCanvasContent() {}

export function extractQuizQuestions() {
  return globalThis.__assistStubQuizQuestions || [];
}
