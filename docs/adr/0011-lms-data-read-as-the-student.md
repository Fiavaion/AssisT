# ADR 0011: The LMS's own data is read as the signed-in student, on the device

Date: 2026-11-19. Status: accepted (owner decision).

## Context

Release 1.1 builds support on what the learning management system (LMS) already knows about the
student: what is due, what is missing, what an assignment asks for, and what feedback came back.
Before 1.1 AssisT read page text from the DOM and kept only settings. Nothing in `src/` called an
LMS API.

The page DOM is a weak source. Class names and structure change without notice, themes differ, and
the page often lacks the data (a rubric, or missing work across courses). The LMS's own API is a
steadier surface.

Two facts have been checked on live sites. A same-origin request to the Canvas REST API, made from a
content script with the page's session, works for a student-view user at a real institution. Moodle's
timeline web-service call (`core_calendar_get_action_events_by_timesort` at `/lib/ajax/service.php`)
answers over the page session when it carries the page's `sesskey`. Neither route is documented for
extensions, and Instructure's API policy speaks to customer and partner applications, not to a
student's own browser.

Other Moodle data is not callable that way: assignment detail, course contents and grades were not
open to a page session on the version checked (Moodle main only). Google Classroom's API needs an
identity permission and app verification.

## Decision

**AssisT reads the LMS from the content script, as the student, on the device, through named
read-only clients.** A content-script fetch follows the page's own request rules, so a same-origin
call needs no host permission beyond the content script's own match patterns, and no CORS.

1. **Canvas** (`src/adapters/canvas-api.js`). GET only, relative URLs, `credentials: 'same-origin'`.
   The named reads are the planner, the student's missing submissions, their courses, one course, one
   assignment, their own submission with its comments and rubric assessment, their own submissions in
   a course, a course's modules and one course page. Ids are accepted only as digits (page slugs as
   letters, digits, hyphens and underscores), so nothing else can be spliced into a path. There is no
   generic "fetch this path" method.
2. **Moodle** (`src/adapters/moodle-api.js`). One function, the timeline call above, sent as a POST
   to the page's own origin and install path with the page's `sesskey` read from the DOM. The POST is
   the transport for a read; the function writes nothing. It asks for the 14 days either side of
   now. The assignment page itself (brief, due date, grade and feedback) is read from the DOM the
   student has open, because no callable service covers it.
3. **D2L Brightspace** (`src/adapters/brightspace-api.js`). GET only: enrolments, and the assignment
   folders of up to 30 courses, with API versions discovered at run time. It has not been run against
   a live tenant; its shapes come from D2L's documentation.
4. **Google Classroom and Blackboard.** No requests. Classroom's To-do page is read from the DOM the
   student has open (`src/adapters/classroom-study-items.js`). Blackboard gets a link to its calendar.
5. **Which LMS this is.** `detectLms()` in `src/adapters/lms-detect.js` decides by an anchored host
   match, or by a path and markers the LMS is known for, never by a substring alone, so a request is
   not sent to a page that only resembles an LMS.
6. **One neutral shape.** Each source turns its own objects into the study item in
   `src/adapters/study-item.js` (id, source, course, title, kind, due date, state, points, same-origin
   URL). Feature code sees no Canvas or Moodle field names. `assignment-detail.js` turns an assignment
   into plain text; page HTML is parsed or walked and never inserted.
7. **No service-worker broker.** ADR 0006 sends third-party calls through the service worker. An LMS
   is not a third party here: the session cookie, and for Moodle the `sesskey`, belong to the page,
   and a worker would need a host permission for every institution and still lack that context. ADR
   0006 is unchanged. Cross-origin pieces such as media hosts and vendor iframes are not read.

### Guardrails

These apply to every source above and are stated here once. Each is enforced by the code named, except
where marked.

- **Read-only.** Canvas and Brightspace send GET. Moodle sends the one POST described above. No client
  writes to the LMS.
- **The student's own data.** The clients ask for the signed-in student's records: `missing_submissions`
  for `self`, `submissions/self`, and the course submissions list without a student filter, which
  Canvas answers for the caller only. The feedback library keeps only courses the student takes as a student.
  Nothing reads rosters, other students' work, the inbox or conversations. The Messages path appears
  only as a link the student can open (`ask-lecturer.js`).
- **Nothing is requested until the student acts.** The cards mount a button on the page and send no
  request until the student opens the card (My week, This assignment) or presses a button (Gather my
  feedback, or building the course reading list in This page).
- **Throttled.** At most two requests in flight per client. A 429 is backed off, honouring
  `Retry-After` for up to a minute in total and giving up at once if the LMS asks for longer. Canvas
  also pauses for a second when `X-Rate-Limit-Remaining` is under 50. Paginated reads stop at a page
  cap (10 for Canvas, 5 for Moodle and Brightspace). Canvas follows `Link` headers only on the same origin; Brightspace follows its own paging bookmark.
- **Cancelled on close.** Every call takes an `AbortSignal` that cancels its fetches, its place in the
  queue and any back-off wait. Closing a card, or running its cleanup, aborts the load in flight.
- **Typed answers, no throwing.** A call resolves to `{ ok: true, data }` or `{ ok: false, reason }`
  with a reason such as `signed-out`, `forbidden`, `offline`, `rate-limited`, `error` or `aborted`.
  After a 401 the Canvas and Brightspace clients answer `signed-out` without asking again until the
  card is reopened or refreshed.
- **No prediction, ranking, monitoring or telemetry.** No code path grades, predicts, ranks or reports
  on a student, and none sends LMS data to Fiavaion or to staff. Data leaves the device only through
  the one route and consent in ADR 0006, which the AI features use.
- **Grades.** The cards do not show grades in My week or the feedback library. This assignment does show
  the student's own grade when the LMS has released it, beside their comments and rubric, because that
  is the LMS's own feedback to them. The feedback library never keeps a grade (ADR 0012).

## Alternatives considered

- **Scrape the DOM.** The DOM stays for mount points and for the data no service returns (Moodle
  assignment pages, Classroom's To-do page), but not as the main source.
- **OAuth developer keys or personal access tokens.** A key needs an administrator and a server for
  the code exchange. A pasted token means a student handling a credential, which conflicts with SC
  3.3.8 and with institutional policies on tokens.
- **An LTI 1.3 tool.** It needs an administrator, a developer key and a hosted endpoint, which breaks
  the free, student-installed model.
- **Moodle's mobile web service.** It needs the student's password at `/login/token.php`, and is often
  disabled under single sign-on.
- **Reading through the service worker.** See point 7.

## Consequences

Canvas and Moodle features work with no manifest change on hosts the content script already matches.

The route is undocumented. Instructure or an institution could change or block cookie-session API
calls. Every feature therefore degrades to a plain message and leaves the page as it was. The
throttling and read-only rules are the mitigation for there being no written position from Instructure.

Each new source needs a live check, an entry in the neutral shape and its own tests. Brightspace has
had none against a real tenant, and the Moodle function has been checked on Moodle main only.

The Chrome Web Store listing and the in-product text must say in plain words that AssisT reads the
student's LMS while they use it.

## Open

1. Whether to ask Instructure for a written position on a student's extension reading its own API.
2. Whether the Moodle timeline function is present and unchanged on 4.5 LTS and 5.x.
3. Brightspace needs a run against a live tenant before its card is described as working.
4. Where the study-item helpers live long term. They are in `src/adapters/`; `packages/lms-adapter`
   is an unused scaffold.
