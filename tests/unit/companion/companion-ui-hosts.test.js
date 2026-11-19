/**
 * @jest-environment jsdom
 *
 * isLmsHost gates the companion features that only belong on a learning site (study suite, lecture
 * notes, authorship, flashcards). It answers from the LMS registry: the hosts the manifest injects
 * into, matched as the host or one of its subdomains. A college's own Canvas or Moodle, which the
 * student adds from the popup, is not in the registry and is known by its page markers instead.
 */

import { isLmsHost } from '../../../src/features/companion/companion-ui.js';

const realLocation = window.location;

function setHost(hostname) {
  delete window.location;
  window.location = { hostname, pathname: '/' };
}

afterEach(() => {
  window.location = realLocation;
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  document.body.className = '';
});

describe('isLmsHost', () => {
  test.each([
    'uni.instructure.com',
    'x.canvas.com',
    'moodle.org',
    'school.moodlecloud.com',
    'classroom.google.com',
    // Docs is not an LMS, but these features have always shown on it; that is kept.
    'docs.google.com',
  ])('yes on %s', hostname => {
    setHost(hostname);
    expect(isLmsHost()).toBe(true);
  });

  test.each([
    'notmoodle.org.evil.test',
    'uni.instructure.com.example.test',
    'notmoodle.org',
    'example.com',
    // A name that starts "canvas." is not on the list, so the manifest does not inject there.
    'learn.canvas.net',
  ])('no on %s', hostname => {
    setHost(hostname);
    expect(isLmsHost()).toBe(false);
  });

  test('yes on a college-hosted Canvas, known by its app shell and navigation', () => {
    setHost('vle.college.example');
    document.body.innerHTML =
      '<div id="application" class="ic-app"><header class="ic-app-header"></header></div>';
    expect(isLmsHost()).toBe(true);
  });

  test('yes on a college-hosted Moodle, known by its sesskey, body class and keywords', () => {
    setHost('learn.college.example');
    document.head.innerHTML = '<meta name="keywords" content="moodle, Course: Art History">';
    document.body.className = 'path-course';
    document.body.innerHTML = '<input type="hidden" name="sesskey" value="x">';
    expect(isLmsHost()).toBe(true);
  });

  // A path is not proof enough to start the study tools or a writing history on a page.
  test('no on a page that only looks like Brightspace by its path', () => {
    delete window.location;
    window.location = { hostname: 'shop.example', pathname: '/d2l/home' };
    expect(isLmsHost()).toBe(false);
  });

  test('no on a page that carries only one Canvas marker', () => {
    setHost('blog.example');
    document.body.innerHTML = '<div id="application" class="ic-app"></div>';
    expect(isLmsHost()).toBe(false);
  });
});
