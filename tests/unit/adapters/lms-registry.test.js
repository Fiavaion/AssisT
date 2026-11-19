/**
 * The one list of learning sites AssisT knows by name.
 *
 * The service worker, the popup, the companion features and lms-detect.js all ask it the same
 * question, so a look-alike URL is refused everywhere at once: a host matches only as itself or as
 * one of its subdomains, never because the name turns up somewhere else in the URL.
 */

const fs = require('fs');
const path = require('path');

import {
  LMS_HOSTS,
  hostEntry,
  isManifestHost,
  isManifestUrl,
  manifestMatchPatterns,
  patternsNameHost,
  sitePermissionPattern,
} from '../../../src/adapters/lms-registry.js';

const manifest = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', '..', 'manifest.json'), 'utf8')
);

describe('hostEntry', () => {
  test.each([
    ['uni.instructure.com', 'canvas'],
    ['instructure.com', 'canvas'],
    ['uni.edu.instructure.com', 'canvas'],
    ['school.moodlecloud.com', 'moodle'],
    ['moodle.org', 'moodle'],
    ['classroom.google.com', 'classroom'],
    ['UNI.INSTRUCTURE.COM', 'canvas'],
    ['uni.instructure.com.', 'canvas'],
  ])('%s is a %s host', (host, platform) => {
    expect(hostEntry(host)?.platform).toBe(platform);
  });

  test.each([
    ['a look-alike suffix', 'notmoodle.org.evil.test'],
    ['a name that only ends in the letters', 'notmoodle.org'],
    ['a look-alike Canvas host', 'uni.instructure.com.example.test'],
    ['a Classroom subdomain look-alike', 'classroom.google.com.example.test'],
    ['a subdomain of an exact-only host', 'x.classroom.google.com'],
    ['an unlisted institution host', 'canvas.someuni.ie'],
    ['an empty name', ''],
  ])('no entry for %s', (_name, host) => {
    expect(hostEntry(host)).toBeNull();
  });

  test('Google Docs is listed but is not an LMS', () => {
    const docs = hostEntry('docs.google.com');
    expect(docs).not.toBeNull();
    expect(docs.lms).toBe(false);
    expect(docs.platform).toBeNull();
    expect(LMS_HOSTS.filter(entry => entry.lms === false)).toEqual([docs]);
  });

  test('canvas.com is a Canvas host for page reading, but its name alone proves nothing', () => {
    expect(hostEntry('x.canvas.com')).toMatchObject({ platform: 'canvas', provesPlatform: false });
    expect(hostEntry('uni.instructure.com').provesPlatform).toBe(true);
  });
});

describe('isManifestUrl', () => {
  test.each([
    'https://uni.instructure.com/courses/7',
    'http://school.moodlecloud.com/my/',
    'https://classroom.google.com/u/0/h',
    'https://docs.google.com/document/d/1/edit',
  ])('yes for %s', url => {
    expect(isManifestUrl(url)).toBe(true);
  });

  test.each([
    'https://example.com/?next=instructure.com',
    'https://example.com/instructure.com/page',
    'https://notmoodle.org.evil.test/',
    'https://moodle.org.evil.test/',
    'https://canvas.someuni.ie/',
    'file:///C:/notes/instructure.com.html',
    'chrome://extensions/',
    'not a url',
    '',
    undefined,
  ])('no for %s', url => {
    expect(isManifestUrl(url)).toBe(false);
  });

  test('isManifestHost answers for a bare hostname', () => {
    expect(isManifestHost('uni.instructure.com')).toBe(true);
    expect(isManifestHost('instructure.com.evil.test')).toBe(false);
  });
});

describe('sitePermissionPattern', () => {
  test.each([
    ['https://canvas.someuni.ie/courses/1?x=2#y', 'https://canvas.someuni.ie/*'],
    ['http://moodle.someuni.ie:8080/my/', 'http://moodle.someuni.ie/*'],
    ['HTTPS://Canvas.SomeUni.ie/', 'https://canvas.someuni.ie/*'],
  ])('%s asks for %s', (url, pattern) => {
    expect(sitePermissionPattern(url)).toBe(pattern);
  });

  test.each(['file:///C:/a.html', 'chrome://newtab/', 'about:blank', 'nonsense', undefined])(
    'nothing to ask for on %s',
    url => {
      expect(sitePermissionPattern(url)).toBeNull();
    }
  );
});

// A host the manifest already holds for one of its own services (the AI model downloads, an
// optional API) is not a site the student added, though Chrome says AssisT has access to it.
describe('patternsNameHost', () => {
  const patterns = [
    'https://huggingface.co/*',
    'https://*.hf.co/*',
    'http://localhost:11434/*',
    '<all_urls>',
    '*://*/*',
  ];

  test.each([
    'https://huggingface.co/models',
    'https://cdn.hf.co/file',
    'https://hf.co/x',
    'http://localhost:11434/api/tags',
    'HTTPS://HuggingFace.co/',
  ])('%s is named', url => {
    expect(patternsNameHost(url, patterns)).toBe(true);
  });

  test.each([
    ['another site', 'https://canvas.someuni.ie/courses/7'],
    ['a look-alike suffix', 'https://huggingface.co.evil.test/'],
    ['a look-alike prefix', 'https://nothuggingface.co/'],
    ['another scheme', 'http://huggingface.co/'],
    ['another port', 'http://localhost:8085/my/'],
    ['a local file', 'file:///C:/a.html'],
    ['nonsense', 'nonsense'],
  ])('%s is not: %s', (_name, url) => {
    expect(patternsNameHost(url, patterns)).toBe(false);
  });

  test('the wildcard patterns name no host', () => {
    expect(patternsNameHost('https://example.com/', ['<all_urls>', '*://*/*'])).toBe(false);
  });
});

// The manifest is hand-written and is a change boundary, so it cannot be generated from the
// registry. This is what keeps the two from drifting apart.
describe('the manifest and the registry list the same sites', () => {
  test('the content script matches exactly the registry hosts', () => {
    expect([...manifest.content_scripts[0].matches].sort()).toEqual(
      [...manifestMatchPatterns()].sort()
    );
  });

  test('every registry host is a host permission, and no other any-scheme pattern is', () => {
    const anyScheme = manifest.host_permissions.filter(pattern => pattern.startsWith('*://'));
    expect(anyScheme.sort()).toEqual([...manifestMatchPatterns()].sort());
  });

  test('one origin can be asked for at run time, because all sites are optional', () => {
    expect(manifest.optional_host_permissions).toContain('<all_urls>');
  });
});
