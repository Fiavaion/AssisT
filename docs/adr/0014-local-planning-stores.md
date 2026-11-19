# ADR 0014: The stores the planning layer keeps on the device

Date: 2026-11-19. Status: accepted (owner decision).

Applies ADR 0012, which sets the rules for keeping LMS-derived data. This ADR lists what is kept and
what each store holds.

## Context

Two features of the planning layer need memory between visits, and ADR 0012 lets them keep it on the
student's own device. A third piece of state, Calm mode's switch, is not LMS data and is listed here
only to say where it lives.

## Decision

Two stores exist. Each is a key in `chrome.storage.local`, named in `LMS_DATA_NAMES` in
`src/features/companion/lms-data-store.js`, and subject to the device question in ADR 0012.

1. **`weekSnapshot`** (`src/features/companion/week-changes.js`). Lets My week say what changed since
   the student last looked: new work, a moved due date, work that has been handed in. Per LMS origin it
   holds, for each item, `{id, dueAt, state}`, the time it was saved and the date window it was
   loaded for. No titles and no course names. At most 300 items, nearest due date first. The window
   matters: work that merely slid into the rolling window is not reported as new. A snapshot saved
   without a window is read as the 14 days either side of its save time. It is overwritten on every
   fully successful load and written only on the student's own device. "Forget what I've seen" in My
   week deletes it.
2. **`feedbackLibrary`** (`src/features/companion/feedback-library-store.js`). Holds the lecturer's
   words so the student can read them together and see the points that recur. Each entry has the
   assignment title, the course name, a link, the date it was graded (or last saved), the lecturer's
   comments with their authors, and the rubric criteria's comments. At most the newest 200 entries.
   The student's own comments are left out, and so are grades, scores, points and rubric ratings. On
   Canvas the library is filled by one button press ("Gather my feedback"); elsewhere it fills as the
   student opens assignments in This assignment. When nothing may be written to the device the entries
   are held in memory for the open page only. "Clear library" deletes them.
3. **Calm mode** (`src/features/companion/calm-mode.js`) keeps one boolean under
   `companionCalmMode` in `chrome.storage.local`, and removes the key when it is off. It is a setting,
   not LMS data, so it is outside the device question. The on/off switches of the other companion
   features are separate settings under `companionFeatures`
   (`src/features/companion/companion-settings.js`).

A new store needs a new name in `LMS_DATA_NAMES`, an entry here, and a statement of its fields, so
that "clear all" and the minimum-fields rule keep covering everything.

## Alternatives considered

- **Merging the two stores.** They have different shapes, sizes and owners, and the student clears
  them separately.
- **Titles in the snapshot.** It would let My week name what changed without a fresh load, but it
  would keep more than the comparison needs.
- **Keeping grades in the library.** Rejected. The library exists to read the advice, not to build a
  record of marks.

## Consequences

Each store is small and bounded, so it cannot grow without limit. The library's text is the
lecturer's words about a student's work, so it is sensitive and stays on the device under ADR 0012.

The snapshot only helps from the second visit on. A student who answers "no" gets My week without the
"what changed" line and a library for the open page only.

## Open

1. The control that clears all stores at once is not built in the interface (ADR 0012). Each card
   clears its own store.
2. The device answer is asked once per browser profile, not per LMS.
