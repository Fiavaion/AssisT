/**
 * @jest-environment jsdom
 *
 * Which LMS a page belongs to. Hostnames are matched at the end of the name, never by substring,
 * so a look-alike host such as brightspace.com.example.test is not taken for the real thing.
 */

import {
  isBrightspacePage,
  isBlackboardUltraPage,
  detectLms,
} from '../../../src/adapters/lms-detect.js';

const at = url => new URL(url);

function docWith(html = '') {
  const doc = document.implementation.createHTMLDocument('page');
  doc.body.innerHTML = html;
  return doc;
}

describe('isBrightspacePage', () => {
  test.each([
    ['a brightspace.com tenant', 'https://uni.brightspace.com/', ''],
    ['a /d2l/ path on a self-hosted tenant', 'https://learn.uni.ac.uk/d2l/home', ''],
    ['a D2L navigation element', 'https://learn.uni.ac.uk/', '<d2l-navigation></d2l-navigation>'],
  ])('yes for %s', (_name, url, html) => {
    expect(isBrightspacePage(at(url), docWith(html))).toBe(true);
  });

  test.each([
    ['a look-alike host', 'https://brightspace.com.example.test/'],
    ['a host that only ends in the letters', 'https://notbrightspace.com/'],
    ['d2l further down a path', 'https://example.test/blog/d2l/post'],
    ['an ordinary page', 'https://example.test/'],
  ])('no for %s', (_name, url) => {
    expect(isBrightspacePage(at(url), docWith())).toBe(false);
  });
});

describe('isBlackboardUltraPage', () => {
  test('yes for an /ultra/ page on a blackboard.com host', () => {
    expect(isBlackboardUltraPage(at('https://uni.blackboard.com/ultra/stream'), docWith())).toBe(
      true
    );
  });

  test('yes for an /ultra/ page on a self-hosted Blackboard with its markers', () => {
    const doc = docWith('<bb-base-layout></bb-base-layout>');
    expect(isBlackboardUltraPage(at('https://learn.uni.ac.uk/ultra/course'), doc)).toBe(true);
  });

  test.each([
    ['/ultra/ alone on any host', 'https://example.test/ultra/stream'],
    ['a look-alike host', 'https://blackboard.com.example.test/ultra/stream'],
    ['Blackboard without Ultra', 'https://uni.blackboard.com/webapps/portal/frameset.jsp'],
  ])('no for %s', (_name, url) => {
    expect(isBlackboardUltraPage(at(url), docWith())).toBe(false);
  });
});

describe('detectLms', () => {
  test.each([
    ['canvas', 'https://uni.instructure.com/courses/7', ''],
    ['moodle', 'https://school.moodlecloud.com/my/', ''],
    ['brightspace', 'https://uni.brightspace.com/d2l/home', ''],
    ['blackboard', 'https://uni.blackboard.com/ultra/calendar', ''],
    ['classroom', 'https://classroom.google.com/a/not-turned-in/all', ''],
  ])('names %s', (expected, url, html) => {
    expect(detectLms(at(url), docWith(html))).toBe(expected);
  });

  test('a Brightspace page on a self-hosted name is Brightspace, whatever else it carries', () => {
    const doc = docWith('<div id="page-wrapper"></div>');
    expect(detectLms(at('https://learning.uni.ac.uk/d2l/home'), doc)).toBe('brightspace');
  });

  test('no LMS: null', () => {
    expect(detectLms(at('https://example.test/article'), docWith('<p>Hello</p>'))).toBeNull();
  });

  test('Google Docs is not an LMS', () => {
    expect(detectLms(at('https://docs.google.com/document/d/1/edit'), docWith())).toBeNull();
  });
});
