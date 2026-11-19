# ADR 0012: LMS data is kept on the device only on the student's own device, and only the minimum

Date: 2026-11-19. Status: accepted (owner decision).

Builds on ADR 0011 (reading LMS data) and ADR 0006 (consent before data leaves the device). ADR 0014
lists the stores that exist under this rule.

## Context

ADR 0011 has AssisT read a student's courses, deadlines, assignments and feedback. This ADR decides
whether any of that is kept, and under what conditions.

The first plan was to keep nothing in 1.1: fetch when a card opens, hold the result in memory, and let
it go on page unload. That is still how most of it works. It changed for two features that cannot work
without memory between visits. "What changed since I last looked" compares this load of My week with
the last one. The feedback library collects comments across assignments and visits, and most LMSs
have no request for "all my feedback", so on them the library fills as the student opens assignments.

Some constraints did not change. Extension storage is not encrypted by the extension; it relies on the
operating system's disk protection. A shared computer is the likely way for one student's course data
to reach another person. There is no general storage adapter: `src/utils/storage-manager.js` holds
settings and `src/features/annotations/storage-adapter.js` serves annotations only.

## Decision

**LMS-derived data is kept only after the student says the device is their own, and only through one
module.**

1. **One module.** `src/features/companion/lms-data-store.js` is the only code that reads or writes
   LMS-derived data. It accepts a fixed list of store names and throws on any other, so "clear all"
   clears everything. No feature calls `chrome.storage` for LMS data directly.
2. **The device question.** The first time a feature would save, the card asks "Is this your own
   device?" inline, with two buttons that work from the keyboard. The answer is stored once per
   browser profile, not per LMS, and is not itself cleared by "clear all".
   - **Yes:** features may keep their stores.
   - **No, it's shared:** nothing is kept, and anything kept before is deleted at once.
   - **No answer:** nothing is kept. An unanswered question is not a yes.
     Reads return nothing and writes keep nothing unless the answer is yes. When a write is refused the
     feature carries on for the open page, holding what it has in memory.
3. **Local only.** `chrome.storage.local`. Never `chrome.storage.sync`, which leaves the device, and
   never storage the LMS page can read. Session-only storage was considered for the "no" answer and
   dropped: a content script cannot read `chrome.storage.session` unless its access level is changed,
   and holding the data in memory for the page gives the same result.
4. **Minimum fields.** Each store keeps the fewest fields it needs, set out in ADR 0014. No grades,
   scores, points or rubric ratings, no inbox, nothing about other students.
5. **Student control.** A "no" answer deletes everything. Each feature that keeps data has its own
   control to forget it ("Forget what I've seen" in My week, "Clear library" in the feedback library).
   Uninstalling the extension removes all of it.
6. **Nothing to a cloud AI without consent.** Stored or live LMS text reaches a cloud AI only through
   the route and per-destination consent in ADR 0006. On-device AI tiers send nothing off the device.
7. **No sync, export or telemetry.** Kept data is not written to logs or URLs, and is not sent to
   Fiavaion.
8. **Wording.** Text shown to students says what is kept and that it stays on this device. It does not
   say "encrypted".

Two rules in the first plan were not built. Entries are not keyed by LMS user id, because My week does
not read the user's profile and the device question already covers a shared browser profile. Entries
do not expire on a timer, because the week snapshot is overwritten on every successful load and the
feedback library is meant to last, with the student clearing it. Both can be added later.

## Alternatives considered

- **Keep nothing.** The simplest privacy position, and still the behaviour of every feature that does
  not need memory between visits. Rejected as the only rule because it rules out the two features
  above.
- **Cache LMS data for offline use.** Not built. It would bring expiry, per-user keys and larger
  stores for a convenience nobody has asked for.
- **Sync across a student's devices, or `chrome.storage.sync`.** Rejected. It uploads course data and
  would make Fiavaion, or Google, a holder of it.
- **Always session-only.** Safe, but it would empty the feedback library every time the browser
  closes.

## Consequences

A write re-checks the device answer after it lands, and takes itself back if the answer is no
longer "own", so a change to "shared" in the popup wins over a card that was writing at that
moment. Deleting is not guarded the same way: a card that had read its store just before the delete
can write its entry again a moment later. The answer is still "own" in that case, so nothing is
kept against the student's wishes, and the delete button removes it again.

AssisT's position is "reads your LMS while you use it, and remembers a little, on your own device,
only if you say so". On a shared computer, or before the question is answered, it keeps nothing.

The question is asked once per browser profile. A student who answers "yes" and later moves to a
shared machine in the same profile keeps their data there until they clear it.

The answer can be changed, and everything kept deleted, from Your data in the popup (see the
2026-11-19 amendment).

Because real encryption is not used, the stores hold only what a student could already see on the
LMS page, minus grades.

## Open

1. Whether to key stored data by LMS user id and expire it on a timer, if students are found to share
   a browser profile.
2. Whether the feedback library's text warrants encryption with a non-extractable key, or plain
   wording about disk protection is enough.

## Amendment, 2026-11-19

- Open item 1 is closed. Your data, in the popup's Advanced Options, now has a "Course data" part:
  it lists what is kept (one plain-words label per name in `LMS_DATA_NAMES`, enforced by a test),
  says the current own-device answer in words, and has one "Delete all my course data" button,
  confirmed in the popup, backed by `clearAllLmsData()`.
- The own-device answer can be changed there. Changing to "shared" deletes all kept course data in
  the same step. Changing to "own" keeps nothing until a course card next runs.
- The student's released grade is never shown or read aloud unasked. The This assignment card
  offers "Show my grade" / "Hide my grade"; the choice lives in memory for that card only, so every
  page starts hidden. A grade is still never stored.
