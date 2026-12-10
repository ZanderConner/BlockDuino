# BlockDuino

A browser IDE for the Arduino Uno R3 that works like the micro:bit MakeCode
editor: drag blocks, see the matching Arduino C++ side by side, and (in later
build steps) compile and flash the board over USB from Chrome. The whole tool
is static files on GitHub Pages: $0, no server, no accounts, no third-party
origins.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and
[docs/adr/](docs/adr/) for decisions made while building it.

## Status

Build order from ARCHITECTURE.md:

- [x] 1. Scaffold and Pages deploy
- [x] 2. Blocks and the C++ generator
- [x] 3. Split editor: blocks and C++ stay in sync both ways
- [x] 4. Compiler: Verify builds the sketch in the browser (GCC as WebAssembly), cached offline
- [x] 5. Flasher: Download puts the program on an Uno over Web Serial (STK500v1, verified read-back). Needs a real-board test.
- [x] 6. Serial monitor and plotter: reconnect on their own after a flash; plotter reads the Arduino IDE format
- [x] 7. Simulator: Run executes the same .hex on avr8js; drag in parts, wire them, circuit check warns about wiring mistakes
- [x] 8. Text to blocks: type or paste C++ and the blocks follow; code with no block becomes grey raw C++, no characters lost
- ~~9. Projects and sharing~~ dropped: an ephemeral IDE, nothing is saved (ADR-0007)
- [ ] 10. Hardening

## Develop

Needs Node 20+ (CI uses 24).

```sh
npm install
npm run dev          # http://localhost:5173/BlockDuino/
npm test             # unit tests (Vitest)
npm run build        # type-check + production build into dist/
npm run test:e2e     # Playwright e2e against dist/ (run build first)
npm run test:e2e:isolated  # the same, shielded from host network changes (Linux)
node scripts/prepare-compiler.mjs   # copy the pruned compiler into public/avr/ (dev/build do this)
node scripts/serve-dist.mjs   # serve dist/ the way GitHub Pages does
```

On a Linux machine running Docker, containers starting and stopping make
Chromium cancel downloads (`net::ERR_NETWORK_CHANGED`), which can fail e2e
tests at random. `npm run test:e2e:isolated` runs them in a private network
namespace (loopback only, no root needed) where that cannot happen.

`?mode=advanced` unlocks the full toolbox; beginners get the short one.

## Deploy to GitHub Pages (free)

1. Push this repo to GitHub as a **public** repository.
2. Settings -> Pages -> Build and deployment -> Source = **GitHub Actions**.
3. Push to `main`. `.github/workflows/deploy.yml` runs `npm ci`, `npm test`
   and `npm run build`, then publishes `dist/` to
   `https://<user>.github.io/<repo>/`.

The workflow sets Vite's `base` to `/<repo>/` automatically. For a custom
domain, build with `BASE_PATH=/`.

## Layout

```text
src/ast/       AST types, blocks<->AST, AST->C++
src/blocks/    block definitions, pins, toolbox (beginner + advanced)
src/editor/    Blockly + Monaco setup, split view, sync controller, output strip
src/compile/   compile(): worker, pipeline, diagnostics, header pack
src/flash/     Intel HEX, STK500v1, Web Serial transport, port choice, Download flow
src/serial/    serial monitor, plotter, port connection
src/sim/       UnoMachine (avr8js), CPU worker, startSim(), Simulator tab
src/sw.ts      service worker (caches the compiler)
scripts/       prepare-compiler (build-time), serve-dist (Pages-like server)
src/project/   the starter program (Blink) shown on load
tests/unit/    Vitest
tests/integration/ the real WebAssembly toolchain, in node
tests/e2e/     Playwright (Chromium)
tests/fixtures/ programs used by the round-trip tests
```
