# Contributing to BlockDuino

Thanks for helping. BlockDuino is a free, in-browser Arduino Uno IDE for
students on school Chromebooks: blocks and C++ side by side, a compiler,
flasher, serial monitor and simulator, all running on the student's computer.
It is hosted as static files at https://blockduino.app.

## Before you start

- Read [ARCHITECTURE.md](ARCHITECTURE.md) for the design, and the decisions in
  [docs/adr/](docs/adr/). If your change goes against an ADR, say so and
  propose a new one rather than working around it.
- Look for an existing issue, or open one first for anything bigger than a
  small fix. Issues are triaged with these labels: `needs-triage`,
  `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`
  ([docs/agents/triage-labels.md](docs/agents/triage-labels.md)).

## Set up

Node 24 or newer.

```sh
npm install
npm run dev                 # http://localhost:5173/
npm test                    # unit + integration tests (Vitest)
npm run build               # type-check + production build into dist/
npm run test:e2e            # Playwright e2e against dist/ (build first)
npm run test:e2e:isolated   # the same, shielded from Docker network churn (Linux)
```

The first build copies the WebAssembly compiler (~25 MB) into `public/avr/`.

## How we work

- **Tests first.** Write a failing test, make it pass, then tidy up. Unit
  tests live in `tests/unit/`, tests against the real WebAssembly toolchain in
  `tests/integration/`, browser tests in `tests/e2e/`. Hardware (Web Serial)
  is tested against a fake board; please also try real changes to flashing on
  a real Uno and say which board you used.
- **One branch per change**, named like `feat/<what>` or `fix/<what>`, with
  small commits in the conventional style: `feat(sim): …`, `fix(compile): …`,
  `docs: …`, `test(e2e): …`.
- **Pull requests**: describe what changed and why, link the issue, and say
  what you tested. `npm test`, `npm run build` and the e2e suite must pass.
- **Record decisions.** If you settle a design question, add a short ADR in
  `docs/adr/` (next number, `NNNN-title.md`).

## Rules the code keeps

These come from who uses BlockDuino: children on locked-down school laptops.

- **No server, no accounts, no analytics, no third-party origins.** Every
  file is self-hosted. Nothing a student makes is stored or sent anywhere
  (ADR-0007): the IDE is ephemeral by design.
- **Never lose a student's code.** Converting between blocks and C++ goes
  through the shared AST only; anything outside the supported subset stays as
  raw C++, character for character (ADR-0001, ADR-0008).
- **Words for students.** Messages are plain and kind, say what happened and
  what to do next ("The board is busy. Close other tabs…"), never a raw error
  code. Technical detail goes under "Details for your teacher".
- **Chromebook-sized.** Everything fits 1366×768, buttons and toolbox
  entries are at least 44 px for touch screens, and it stays smooth on
  low-end hardware (heavy work runs in Web Workers).
- **TypeScript strict, plain DOM** (no UI framework), dependencies pinned and
  added only when they earn their size.

## Licence

BlockDuino is MIT-licensed ([LICENSE](LICENSE)). By contributing you agree
that your contribution is licensed under the same terms. The in-browser
compiler (GCC, GNU binutils, avr-libc, the Arduino core) is third-party
software under its own licences, mostly GPL/LGPL; see the About dialog.
