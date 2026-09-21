/**
 * Readers for the emitted extension, shared by the build-output suites in this directory.
 *
 * These suites check the bundle rather than the source, because the failures they exist to catch
 * only appear once Vite has resolved imports and hashed filenames: a chunk referenced by a name
 * that is not on disk, a chunk reference resolved against the visited page instead of the
 * extension, or a file shipped as raw source whose own imports were never shipped beside it.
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

/** Throws with a usable message when the suite is run without a build. */
function requireBuild() {
  if (!fs.existsSync(BUILT_MANIFEST) || !fs.existsSync(ASSETS_DIR)) {
    throw new Error(MISSING_BUILD);
  }
}

function readBuiltManifest() {
  return JSON.parse(fs.readFileSync(BUILT_MANIFEST, 'utf-8'));
}

/** Every filename actually in assets/, so membership tests are case-SENSITIVE on Windows/macOS. */
function readAssetNames() {
  return new Set(fs.readdirSync(ASSETS_DIR));
}

function readAsset(name) {
  return fs.readFileSync(path.join(ASSETS_DIR, name), 'utf-8');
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

/**
 * The chunk the declared content script actually runs. CRXJS ships a tiny loader as the manifest
 * entry and that loader imports the real bundle through chrome.runtime.getURL(), which is what puts
 * the bundle on the extension origin — so the entry has to be read from it rather than guessed.
 */
function contentScriptEntryChunk() {
  const loaderPath = readBuiltManifest().content_scripts[0].js[0];
  const loader = fs.readFileSync(path.join(OUT_DIR, loaderPath), 'utf-8');
  const entryMatch = loader.match(/getURL\(\s*["'](?:\.\/)?assets\/([^"']+\.js)["']\s*\)/);
  return entryMatch === null ? null : entryMatch[1];
}

function readContentScriptLoader() {
  const loaderPath = readBuiltManifest().content_scripts[0].js[0];
  return fs.readFileSync(path.join(OUT_DIR, loaderPath), 'utf-8');
}

/** Walks out from a chunk, following relative imports. Lazy chunks are followed too. */
function reachableChunks(entryFile, assetNames) {
  const seen = new Set();
  const missing = [];
  const queue = [entryFile];

  while (queue.length > 0) {
    const name = queue.shift();
    if (seen.has(name)) {
      continue;
    }
    seen.add(name);

    if (!assetNames.has(name)) {
      missing.push(name);
      continue;
    }
    for (const ref of relativeChunkRefs(readAsset(name))) {
      queue.push(ref);
    }
  }

  return { seen, missing };
}

/** Every .js file the build ships as raw source (everything outside assets/), relative to .vite. */
function rawCopiedScripts(subdir = '') {
  const root = path.join(OUT_DIR, 'src', subdir);
  if (!fs.existsSync(root)) {
    return [];
  }
  const found = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) {
        found.push(full);
      }
    }
  };
  walk(root);
  return found;
}

/**
 * Imports of a raw-copied script that the build never shipped. A raw copy is served as-is, so its
 * own imports have to exist as files beside it; when they do not, the browser blocks the load and
 * the whole module silently never runs.
 */
function unshippedImports(absFile) {
  const code = fs.readFileSync(absFile, 'utf-8');
  const pattern = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
  const broken = [];
  let match;
  while ((match = pattern.exec(code)) !== null) {
    const specifier = match[1];
    if (!specifier.startsWith('.')) {
      continue;
    }
    if (!fs.existsSync(path.resolve(path.dirname(absFile), specifier))) {
      broken.push(specifier);
    }
  }
  return broken;
}

module.exports = {
  OUT_DIR,
  ASSETS_DIR,
  contentScriptEntryChunk,
  readAsset,
  readAssetNames,
  readBuiltManifest,
  readContentScriptLoader,
  reachableChunks,
  rawCopiedScripts,
  relativeChunkRefs,
  requireBuild,
  rootAbsoluteAssetRefs,
  unshippedImports,
};
