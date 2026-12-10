# ADR-0007: An ephemeral IDE: no projects, no sharing

Status: accepted. Replaces build step 9 ("Projects and sharing").

## Context

ARCHITECTURE.md planned to save projects in IndexedDB (idb-keyval), export
them as JSON, and share them, and starter circuits, through URL fragments.
The owner decided the site, hosted on GitHub Pages, is an **ephemeral IDE**:
a scratchpad for the lesson in front of the student, not a place to keep work.

## Decision

- Build step 9 is dropped. There is no `Project` type, no save/load, no
  share links, and no idb-keyval dependency.
- Programs and circuits live in memory for the life of the tab. A reload or a
  closed tab starts again from the Blink starter and an empty circuit.
- Because work is lost on leaving, the page asks "Leave site?" (the browser's
  own `beforeunload` prompt) once the student has changed anything. Nothing is
  stored to do this.
- What still leaves the browser is a file the student chooses to save: the
  compiled `.hex` ("Save .hex file", the no-Web-Serial fallback).
- The service worker still caches the app and the compiler. That is a cache
  of the site, not of student work.

## Consequences

- **Conflicts with ARCHITECTURE.md**, now updated: the Storage row, the
  `src/project` line in the repo layout, the `Project` type, build step 9,
  and "Saved with the project" / teacher starter-circuit share links in the
  simulator section.
- Teachers cannot hand out starter circuits as links. If that is wanted
  later, a share link can be added without storage (state in the URL
  fragment); it would need a new ADR.
- No student data is ever stored, which keeps the site simple for school
  privacy reviews.
