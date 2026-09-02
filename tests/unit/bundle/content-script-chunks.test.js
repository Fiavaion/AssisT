/**
 * Build-output gate for content-script chunk loading.
 *
 * The content script runs inside someone else's page. Any URL it resolves against the *document*
 * instead of the extension points at that website, so a chunk reference like "/assets/x.js" becomes
 * https://whatever-they-are-reading.com/assets/x.js and 404s. Vite's module-preload helper did
 * exactly that (base is '/', and it appends <link rel="modulepreload"> to document.head), which is
 * why `build.modulePreload` is false in vite.config.js.
 *
 * Unit tests over src/ cannot see this — the bug only exists in the emitted bundle — so this suite
 * reads the real build output and walks the content script's module graph.
 *
 * Requires a build: `npm run build` (CI builds before running tests, per .github/workflows/ci.yml).
 */

const fs = require('fs');
const path = require('path');

const OUT_DIR = path.join(__dirname, '..', '..', '..', '.vite');
const ASSETS_DIR = path.join(OUT_DIR, 'assets');
const BUILT_MANIFEST = path.join(OUT_DIR, 'manifest.json');

const MISSING_BUILD =
  `Build output not found at ${OUT_DIR}. Run \`npm run build\` before the test suite — ` +
  `this suite checks emitted chunks, not source.`;

/** Every filename actually on disk, so membership tests are case-SENSITIVE even on Windows/macOS. */
function readAssetNames() {
  return new Set(fs.readdirSync(ASSETS_DIR));
}

/** Chunk specifiers a JS bundle references: `from"./x.js"`, `import("./x.js")`, `import"./x.js"`. */
function relativeChunkRefs(code) {
  const refs = new Set();
  const pattern = /(?:from|import)\s*\(?\s*["'](\.\/[^"']+\.js)["']/g;
  let match;
  while ((match = pattern.exec(code)) !== null) {
    refs.add(match[1].slice(2));
  }
  return refs;
}

/** Root-absolute asset URLs — these resolve against the visited page, never the extension. */
function rootAbsoluteAssetRefs(code) {
  return [...new Set(code.match(/["'`]\/assets\/[^"'`]+["'`]/g) || [])];
}

/** Walks out from the content-script entry chunk, following relative imports. */
function reachableChunks(entryFile, assetNames) {
  const seen = new Set();
  const missing = [];
  const queue = [entryFile];

  while (queue.length > 0) {
    const name = queue.shift();
    if (seen.has(name)) {continue;}
    seen.add(name);

    if (!assetNames.has(name)) {
      missing.push(name);
      continue;
    }
    const code = fs.readFileSync(path.join(ASSETS_DIR, name), 'utf-8');
    for (const ref of relativeChunkRefs(code)) {queue.push(ref);}
  }

  return { seen, missing };
}

describe('build output: content-script chunk loading', () => {
  let assetNames;
  let entryChunk;
  let graph;

  beforeAll(() => {
    if (!fs.existsSync(BUILT_MANIFEST) || !fs.existsSync(ASSETS_DIR)) {
      throw new Error(MISSING_BUILD);
    }
    assetNames = readAssetNames();

    // CRXJS ships a tiny loader as the declared content script; it imports the real bundle
    // through chrome.runtime.getURL(). That indirection is what puts the bundle on the
    // extension origin, so the entry has to be read from it rather than guessed.
    const manifest = JSON.parse(fs.readFileSync(BUILT_MANIFEST, 'utf-8'));
    const loaderPath = manifest.content_scripts?.[0]?.js?.[0];
    expect(typeof loaderPath).toBe('string');

    const loader = fs.readFileSync(path.join(OUT_DIR, loaderPath), 'utf-8');
    const entryMatch = loader.match(/getURL\(\s*["'](?:\.\/)?assets\/([^"']+\.js)["']\s*\)/);
    expect(entryMatch).not.toBeNull();
    entryChunk = entryMatch[1];

    graph = reachableChunks(entryChunk, assetNames);
  });

  it('declares a content script that loads its bundle from the extension origin', () => {
    const manifest = JSON.parse(fs.readFileSync(BUILT_MANIFEST, 'utf-8'));
    const loaderPath = manifest.content_scripts[0].js[0];
    const loader = fs.readFileSync(path.join(OUT_DIR, loaderPath), 'utf-8');

    expect(loader).toContain('chrome.runtime.getURL');
    expect(rootAbsoluteAssetRefs(loader)).toEqual([]);
  });

  it('reaches more than one chunk, so code splitting is still in effect', () => {
    // A regression that eagerly bundled everything would collapse this to a single file and
    // "fix" the 404s by making every page pay for the heavy features.
    expect(graph.seen.size).toBeGreaterThan(10);
  });

  it('references only chunks that exist on disk, matching case exactly', () => {
    // Windows and macOS resolve filenames case-insensitively, so a case mismatch is invisible
    // locally and fatal in the browser. Comparing against the real directory listing catches it.
    expect(graph.missing).toEqual([]);
  });

  it('never references an asset by a root-absolute URL', () => {
    // "/assets/x.js" resolves against the *page* the content script was injected into.
    const offenders = [];
    for (const name of graph.seen) {
      const refs = rootAbsoluteAssetRefs(fs.readFileSync(path.join(ASSETS_DIR, name), 'utf-8'));
      if (refs.length > 0) {offenders.push({ chunk: name, refs });}
    }
    expect(offenders).toEqual([]);
  });

  it('carries no module-preload dependency lists', () => {
    // Vite emits __vite__mapDeps only when the preload helper is given dependencies to fetch,
    // and fetching them is what appended <link> tags to the visited page.
    const offenders = [...graph.seen].filter(name =>
      fs.readFileSync(path.join(ASSETS_DIR, name), 'utf-8').includes('__vite__mapDeps')
    );
    expect(offenders).toEqual([]);
  });
});
