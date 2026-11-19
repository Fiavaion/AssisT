# ADR 0013: One list of learning sites, matched by hostname, and one site added at a time

Date: 2026-11-19. Status: accepted (owner decision).

Related: ADR 0009 (outside services are optional hosts), ADR 0011 (LMS data read as the student).

## Context

The question "is this page a learning site AssisT supports?" was answered in three places, and
they disagreed on how.

1. `manifest.json` lists six patterns, in the content script's `matches` and again in
   `host_permissions`: `instructure.com`, `canvas.com`, `moodle.org` and `moodlecloud.com` with
   their subdomains, and `classroom.google.com` and `docs.google.com` exactly.
2. The service worker held the same six names as plain strings and tested them with
   `url.includes`, so `https://example.com/?next=instructure.com` counted as Canvas. It decided
   which pages to leave to the manifest, so with access to all sites that page got no AssisT at all.
3. The companion features held the list again as hostname patterns, one of which accepted any name
   of the form `canvas.<anything>`. The popup held a fourth copy, again with `url.includes`.

`src/adapters/lms-detect.js` also named hosts, and its Classroom check was a substring of the
hostname too.

A college that hosts Canvas or Moodle on its own name, such as `canvas.someuni.ie`, matched none
of these. The only way to use AssisT there was to grant access to every site, which is far more
than a student needs and more than least privilege allows.

## Decision

**One registry, `src/adapters/lms-registry.js`.** It is plain data and small pure functions, with
no DOM code, because the service worker imports it. Each entry names a host, whether its
subdomains count, its platform, whether the name alone is proof enough to make requests to that
platform's API (ADR 0011), and whether it is a learning platform at all. The service worker, the
popup, the companion features and `lms-detect.js` all read it. The old lists are gone.

**A host matches as itself or, where the entry says so, as one of its subdomains.** Nothing is
matched as a substring of the URL or of the hostname, so `notmoodle.org.evil.test` is not Moodle
anywhere these lists were used. A host that matches only because a URL mentions it is treated as
an ordinary page.

**`docs.google.com` stays on the list and is flagged as not an LMS.** The manifest still injects
there for the reading and dictation work. Each consumer keeps the answer it gave before.

**The manifest stays hand-written and its permissions do not change.** The six static patterns are
unchanged, and so are `host_permissions`, `optional_host_permissions` and
`web_accessible_resources`. A unit test fails if the manifest's patterns and the registry's entries
ever disagree.

**A college's own site is added one origin at a time, from the popup.**

1. On an http(s) page the registry does not list, and that AssisT has no access to, the popup
   offers "Use AssisT on this learning site" and names the host. Using the existing `activeTab`
   access, it reads a few page markers, with the same rules `lms-detect.js` uses. If the page looks
   like Canvas or Moodle, the offer says which and stands on its own. Otherwise it is quieter and
   sits with the existing all-sites control.
2. The press calls `chrome.permissions.request` for that one origin from the press itself, since
   Chrome needs the user gesture. `optional_host_permissions` already holds `<all_urls>`, which
   allows asking for one origin. Nothing is asked for or injected before the press.
3. The same place offers to stop, which gives the origin back.

**Injection reuses the existing programmatic path.** The service worker used to inject a page the
manifest does not cover when it held `<all_urls>`. It now also injects a site the student added.
`chrome.permissions.contains` with the origin's pattern cannot decide that alone: it is also true
for a host AssisT holds for one of its own services (the AI model downloads it holds from install,
an online service the student allowed). `src/utils/site-access.js` therefore answers "all sites",
"this site, which the student added" or "neither", and a host named in the manifest's own host
permission lists is never a student-added site. The worker and the popup both ask it. When
one origin is granted, the open tabs on that origin get the script at once, through the same
catch-up sweep and the same one-attempt-per-tab guard. When it is removed, the worker behaves as it
does when access to all sites is removed. The injected file is the bundled one the manifest names.
`chrome.scripting.registerContentScripts` is not used. Chrome keeps the granted origin, so there is
nothing to register again after a restart or an update.

**Canvas and Moodle are recognised on any host by their own markers together.** `detectLms()` names
a registry host whose name proves its platform. On any other host it takes Canvas from its app
shell and global navigation together, and Moodle from its sesskey, a `path-` body class and its
keywords meta together. One marker alone, or a name that merely contains an LMS's, is not enough.

## Consequences

Adding a platform is one registry entry and, for a static pattern, one manifest line, kept in step
by the test.

A student on a college's own Canvas or Moodle gets AssisT after one prompt for that one site. Every
other site stays out of reach unless they choose access to all sites.

A page whose URL only mentions an LMS is now an ordinary page. With access to all sites it gets
AssisT, where before it got nothing.

The companion features gated to learning sites no longer appear on a host of the form
`canvas.<anything>` that is not on the list. They still appear on every listed host, Google Docs
included. On a college's own Canvas or Moodle that the student added they appear too, because the
page's markers prove the platform (the two-marker rule below). The looser signs `detectLms()`
accepts for Brightspace and Blackboard (a path, one element) are enough to offer a card there, but
not to start these features, one of which keeps a writing history.

The Canvas markers have not been checked against a live self-hosted tenant.

The popup may close while Chrome shows the prompt. The grant still takes effect and the worker
still injects the open tabs. Only the popup's confirmation is lost.
